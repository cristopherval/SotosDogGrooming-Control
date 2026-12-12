-- ============================================================================
-- Online booking (citas) — Soto's Dog Grooming / DogControl
--
-- Run ONCE in Supabase → SQL Editor → New query → paste everything → Run.
-- It is safe to run again (re-runnable): it never deletes data.
--
-- ADDITIVE ONLY: creates new tables (citas, bloqueos, ajustes_reserva,
-- reservas_log) and functions. dogs / clients / appointments are untouched,
-- so the version of the app in use keeps working exactly as before.
--
-- Who can do what
--   • Logged-in shop account (authenticated): full access to the new tables,
--     like every other table of the app.
--   • Public visitors of sotosdoggrooming.com/book (anon): NO table access.
--     They can only call five functions: reserva_config, reserva_dias,
--     reserva_horas, reserva_ocupado and reserva_crear. Those never return
--     another client's name or phone, only times.
--
-- The salon is a two-station line: one person BATHS, another CUTS, and the
-- cut always comes after the bath. Each booked dog takes the bather for
-- [hora, hora + min_bano) and then, if it has a haircut, the cutter for
-- [hora_corte, hora_corte + min_corte). Same rules as the landing's
-- tests/booking-slots.js and DogControl's js/booking-engine.js — keep them in sync.
-- ============================================================================


-- 1. Settings the owner edits from DogControl (one row) ----------------------
create table if not exists public.ajustes_reserva (
  id smallint primary key default 1 check (id = 1),
  config jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.ajustes_reserva (id, config) values (1, $json$
{
  "rules": {
    "onlineEnabled": true,
    "timeZone": "America/Chicago",
    "openDays": [1, 2, 3, 4, 5, 6],
    "open": "08:00",
    "lastDropOff": "16:00",
    "close": "18:00",
    "finishBeforeClose": true,
    "slotStepMin": 30,
    "daysAhead": 6,
    "minNoticeMin": 60,
    "maxCutWaitMin": 30,
    "maxDogsPerBooking": 4,
    "maxActiveBookingsPerPhone": 2
  },
  "sizes": [
    { "id": "S", "label": "Small",  "hint": "up to 20 lb" },
    { "id": "M", "label": "Medium", "hint": "20–50 lb" },
    { "id": "L", "label": "Large",  "hint": "50+ lb" }
  ],
  "services": [
    { "id": "bathdry", "label": "Bath and Dry", "desc": "Bath, blow-dry & brush-out",         "station": "bath", "min": 45 },
    { "id": "haircut", "label": "Haircut",      "desc": "Haircut & styling (after the bath)", "station": "cut",  "min": 60, "requires": ["bathdry"] },
    { "id": "nail",    "label": "Nail trim",    "desc": "",                                   "station": "bath", "min": 5 },
    { "id": "ears",    "label": "Ear cleaning", "desc": "",                                   "station": "bath", "min": 5 },
    { "id": "deshed",  "label": "De-shedding",  "desc": "Done during the bath",               "station": "bath", "min": 15, "requires": ["bathdry"] },
    { "id": "flea",    "label": "Flea shampoo", "desc": "Done during the bath",               "station": "bath", "min": 15, "requires": ["bathdry"] }
  ],
  "presets": [
    { "id": "full", "label": "Full groom", "services": ["bathdry", "haircut", "nail", "ears"] }
  ]
}
$json$::jsonb)
on conflict (id) do nothing;


-- 2. Appointments (one row per dog; dogs booked together share `codigo`) -----
create table if not exists public.citas (
  id              text primary key default ('cita_' || replace(gen_random_uuid()::text, '-', '')),
  codigo          text not null,
  nombre_contacto text not null default '',
  telefono        text,
  nombre_mascota  text not null check (char_length(nombre_mascota) between 1 and 50),
  raza            text check (raza is null or char_length(raza) <= 50),
  tamano          text check (tamano is null or tamano in ('S', 'M', 'L')),
  servicios       jsonb not null default '[]'::jsonb check (jsonb_typeof(servicios) = 'array'),
  notas           text check (notas is null or char_length(notas) <= 500),
  fecha           date not null,
  hora            time not null,                       -- drop-off = bath start
  min_bano        int  not null default 0 check (min_bano between 0 and 720),
  hora_corte      time,                                -- planned cut start (null = no cut)
  min_corte       int  not null default 0 check (min_corte between 0 and 720),
  estado          text not null default 'Pendiente'
                  check (estado in ('Pendiente', 'Confirmada', 'Cancelada', 'Atendida')),
  origen          text not null default 'Web' check (origen in ('Web', 'Manual')),
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now(),
  -- Links into the rest of DogControl (filled by the shop, never by the public)
  dog_id          text references public.dogs(id)         on delete set null,
  client_id       text references public.clients(id)      on delete set null,
  visit_id        text references public.appointments(id) on delete set null,
  check (char_length(nombre_contacto) <= 100),
  check (telefono is null or char_length(telefono) <= 20),
  -- A web booking always carries a valid US phone and a name.
  check (origen <> 'Web' or (telefono ~ '^\(?[0-9]{3}\)?[- ]?[0-9]{3}-?[0-9]{4}$' and char_length(nombre_contacto) >= 1)),
  check (min_corte = 0 or hora_corte is not null)
);
create index if not exists citas_fecha_idx    on public.citas (fecha);
create index if not exists citas_telefono_idx on public.citas (telefono);
create index if not exists citas_codigo_idx   on public.citas (codigo);


-- 3. Blocked time (owner: "no bookings 10:00–11:00", holidays…) -------------
create table if not exists public.bloqueos (
  id          text primary key default ('blq_' || replace(gen_random_uuid()::text, '-', '')),
  fecha       date not null,
  hora_inicio time not null,
  hora_fin    time not null,
  estacion    text not null default 'ambas' check (estacion in ('bano', 'corte', 'ambas')),
  motivo      text check (motivo is null or char_length(motivo) <= 200),
  creado_en   timestamptz not null default now(),
  check (hora_fin > hora_inicio)
);
create index if not exists bloqueos_fecha_idx on public.bloqueos (fecha);


-- 4. Anti-spam log for public bookings (no policies: nobody reads it directly)
create table if not exists public.reservas_log (
  id        bigint generated always as identity primary key,
  ip        text,
  telefono  text,
  creado_en timestamptz not null default now()
);


-- 5. Security: same rule as the rest of the app (logged-in = full access) ---
alter table public.ajustes_reserva enable row level security;
alter table public.citas           enable row level security;
alter table public.bloqueos        enable row level security;
alter table public.reservas_log    enable row level security;

drop policy if exists "auth full access" on public.ajustes_reserva;
drop policy if exists "auth full access" on public.citas;
drop policy if exists "auth full access" on public.bloqueos;
create policy "auth full access" on public.ajustes_reserva for all to authenticated using (true) with check (true);
create policy "auth full access" on public.citas           for all to authenticated using (true) with check (true);
create policy "auth full access" on public.bloqueos        for all to authenticated using (true) with check (true);

-- Belt and braces: the public role gets no table privileges at all.
revoke all on public.ajustes_reserva, public.citas, public.bloqueos, public.reservas_log from anon;
revoke all on public.reservas_log from authenticated;

create or replace function public.citas_tocar() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.actualizado_en := now();
  return new;
end $$;
drop trigger if exists citas_tocar on public.citas;
create trigger citas_tocar before update on public.citas
  for each row execute function public.citas_tocar();


-- 6. Small helpers -----------------------------------------------------------
-- 'HH:MM' → minutes since midnight
create or replace function public.reserva_min(p text) returns int
language sql immutable set search_path = '' as $$
  select split_part(p, ':', 1)::int * 60 + split_part(p, ':', 2)::int
$$;
-- time → minutes since midnight
create or replace function public.reserva_min_t(p time) returns int
language sql immutable set search_path = '' as $$
  select extract(hour from p)::int * 60 + extract(minute from p)::int
$$;
-- minutes → 'HH:MM'
create or replace function public.reserva_hhmm(p int) returns text
language sql immutable set search_path = '' as $$
  select lpad((p / 60)::text, 2, '0') || ':' || lpad((p % 60)::text, 2, '0')
$$;
-- Any US phone ('+1 281 223 7882', '281.223.7882'…) → '(281) 223-7882', or null.
create or replace function public.reserva_tel(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if char_length(v_d) = 11 and left(v_d, 1) = '1' then v_d := substr(v_d, 2); end if;
  if char_length(v_d) <> 10 or left(v_d, 1) !~ '[2-9]' then return null; end if;
  return '(' || substr(v_d, 1, 3) || ') ' || substr(v_d, 4, 3) || '-' || substr(v_d, 7, 4);
end $$;


-- 7. Durations: dogs [{tamano, servicios:[ids]}] → [{bano, corte, servicios, tamano}]
--    Adds required services (haircut → bathdry) and sums minutes per station.
create or replace function public.reserva_duraciones(p_perros jsonb, p_cfg jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_out  jsonb := '[]'::jsonb;
  v_p    jsonb;
  v_s    jsonb;
  v_tam  text;
  v_ids  text[];
  v_ids2 text[];
  v_m    int;
  v_b    int;
  v_c    int;
  v_max  int := coalesce((p_cfg->'rules'->>'maxDogsPerBooking')::int, 4);
begin
  if p_perros is null or jsonb_typeof(p_perros) <> 'array'
     or jsonb_array_length(p_perros) = 0 or jsonb_array_length(p_perros) > v_max then
    raise exception 'PERROS_INVALIDOS' using errcode = 'P0001';
  end if;

  for v_p in select value from jsonb_array_elements(p_perros) loop
    v_tam := v_p->>'tamano';
    if v_tam is null or not exists (
      select 1 from jsonb_array_elements(p_cfg->'sizes') z where z->>'id' = v_tam) then
      raise exception 'PERROS_INVALIDOS' using errcode = 'P0001';
    end if;
    if jsonb_typeof(v_p->'servicios') is distinct from 'array'
       or jsonb_array_length(v_p->'servicios') = 0 or jsonb_array_length(v_p->'servicios') > 20 then
      raise exception 'PERROS_INVALIDOS' using errcode = 'P0001';
    end if;

    select array_agg(x) into v_ids from jsonb_array_elements_text(v_p->'servicios') x;
    if exists (select 1 from unnest(v_ids) x
               where not exists (select 1 from jsonb_array_elements(p_cfg->'services') q where q->>'id' = x)) then
      raise exception 'PERROS_INVALIDOS' using errcode = 'P0001';
    end if;

    -- chosen services + what they require, in the order of the settings
    select array_agg(svc->>'id' order by ord) into v_ids2
      from jsonb_array_elements(p_cfg->'services') with ordinality as t(svc, ord)
     where svc->>'id' = any (v_ids)
        or exists (select 1
                     from unnest(v_ids) x
                     join jsonb_array_elements(p_cfg->'services') q on q->>'id' = x
                    where coalesce(q->'requires', '[]'::jsonb) ? (svc->>'id'));

    v_b := 0; v_c := 0;
    for v_s in select value from jsonb_array_elements(p_cfg->'services') where value->>'id' = any (v_ids2) loop
      v_m := case jsonb_typeof(v_s->'min')
               when 'number' then (v_s->>'min')::int
               when 'object' then (v_s->'min'->>v_tam)::int
             end;
      if v_m is null or v_m < 0 then raise exception 'PERROS_INVALIDOS' using errcode = 'P0001'; end if;
      if v_s->>'station' = 'cut' then v_c := v_c + v_m;
      elsif v_s->>'station' = 'bath' then v_b := v_b + v_m;
      else raise exception 'PERROS_INVALIDOS' using errcode = 'P0001';
      end if;
    end loop;
    if v_b + v_c = 0 then raise exception 'PERROS_INVALIDOS' using errcode = 'P0001'; end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'bano', v_b, 'corte', v_c, 'servicios', to_jsonb(v_ids2), 'tamano', v_tam));
  end loop;
  return v_out;
end $$;


-- 8. Taken time on a date, per station ('bano' | 'corte'), as minute ranges.
--    Pending + confirmed appointments and the owner's blocks.
--    p_excluir: a booking code to ignore (when the shop re-plans that booking).
create or replace function public.reserva_ocupado_rangos(p_fecha date, p_estacion text, p_excluir text default null)
returns int4range[]
language sql stable set search_path = '' as $$
  select coalesce(array_agg(x.r), '{}'::int4range[]) from (
    select int4range(public.reserva_min_t(c.hora), public.reserva_min_t(c.hora) + c.min_bano) as r
      from public.citas c
     where p_estacion = 'bano' and c.fecha = p_fecha and c.min_bano > 0
       and c.estado in ('Pendiente', 'Confirmada')
       and (p_excluir is null or c.codigo <> p_excluir)
    union all
    select int4range(public.reserva_min_t(c.hora_corte), public.reserva_min_t(c.hora_corte) + c.min_corte)
      from public.citas c
     where p_estacion = 'corte' and c.fecha = p_fecha and c.min_corte > 0 and c.hora_corte is not null
       and c.estado in ('Pendiente', 'Confirmada')
       and (p_excluir is null or c.codigo <> p_excluir)
    union all
    select int4range(public.reserva_min_t(b.hora_inicio), public.reserva_min_t(b.hora_fin))
      from public.bloqueos b
     where b.fecha = p_fecha and (b.estacion = 'ambas' or b.estacion = p_estacion)
  ) x
$$;


-- 9. Place a group of dogs starting at p_inicio (minutes). Returns
--    [{bano_ini, bano, corte_ini, corte}] or null if it doesn't fit.
create or replace function public.reserva_plan(
  p_inicio int, p_dur jsonb, p_bano int4range[], p_corte int4range[], p_rules jsonb
) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_cierre   int     := public.reserva_min(p_rules->>'close');
  v_espera   int     := coalesce((p_rules->>'maxCutWaitMin')::int, 30);
  v_terminar boolean := coalesce((p_rules->>'finishBeforeClose')::boolean, true);
  v_cursor   int     := p_inicio;
  v_grupo    int4range[] := '{}';
  v_out      jsonb   := '[]'::jsonb;
  v_d        jsonb;
  v_b int; v_c int; v_bs int; v_be int; v_cs int; v_fin int; v_k int;
begin
  for v_d in select value from jsonb_array_elements(p_dur) loop
    v_b := (v_d->>'bano')::int;
    v_c := (v_d->>'corte')::int;
    v_bs := v_cursor;
    v_be := v_bs + v_b;
    if v_bs >= v_cierre then return null; end if;
    if v_b > 0 and exists (select 1 from unnest(p_bano) r where r && int4range(v_bs, v_be)) then
      return null;
    end if;
    v_cursor := v_be;
    v_cs := null;
    v_fin := v_be;
    if v_c > 0 then
      -- the cutter may take the dog up to maxCutWaitMin after its bath
      for v_k in 0 .. (v_espera / 5) loop
        if not exists (select 1 from unnest(p_corte || v_grupo) r
                        where r && int4range(v_be + v_k * 5, v_be + v_k * 5 + v_c)) then
          v_cs := v_be + v_k * 5;
          exit;
        end if;
      end loop;
      if v_cs is null then return null; end if;
      v_grupo := v_grupo || int4range(v_cs, v_cs + v_c);
      v_fin := v_cs + v_c;
    end if;
    if v_terminar and v_fin > v_cierre then return null; end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'bano_ini', v_bs, 'bano', v_b, 'corte_ini', v_cs, 'corte', v_c));
  end loop;
  return v_out;
end $$;


-- 10. Start times ('HH:MM') where the whole group fits on p_fecha.
--     p_publico = true applies the web rules (booking window, minimum notice).
create or replace function public.reserva_horas_motor(
  p_fecha date, p_dur jsonb, p_cfg jsonb, p_publico boolean, p_excluir text default null
) returns text[]
language plpgsql stable set search_path = '' as $$
declare
  v_r     jsonb     := p_cfg->'rules';
  v_ahora timestamp := now() at time zone coalesce(v_r->>'timeZone', 'America/Chicago');
  v_hoy   date      := v_ahora::date;
  v_open  int := public.reserva_min(v_r->>'open');
  v_close int := public.reserva_min(v_r->>'close');
  v_last  int := public.reserva_min(coalesce(v_r->>'lastDropOff', v_r->>'close'));
  v_step  int := greatest(5, coalesce((v_r->>'slotStepMin')::int, 30));
  v_desde int := -1;
  v_bano  int4range[];
  v_corte int4range[];
  v_out   text[] := '{}';
  v_t     int;
begin
  if p_dur is null or jsonb_array_length(p_dur) = 0 then return v_out; end if;
  if p_fecha < v_hoy then return v_out; end if;
  if not (v_r->'openDays' @> to_jsonb(extract(dow from p_fecha)::int)) then return v_out; end if;
  if p_publico and p_fecha > v_hoy + coalesce((v_r->>'daysAhead')::int, 6) then return v_out; end if;
  if p_fecha = v_hoy then
    v_desde := extract(hour from v_ahora)::int * 60 + extract(minute from v_ahora)::int
             + case when p_publico then coalesce((v_r->>'minNoticeMin')::int, 60) else 0 end;
  end if;

  v_bano  := public.reserva_ocupado_rangos(p_fecha, 'bano', p_excluir);
  v_corte := public.reserva_ocupado_rangos(p_fecha, 'corte', p_excluir);
  v_t := v_open;
  while v_t <= v_last and v_t < v_close loop
    if v_t >= v_desde and public.reserva_plan(v_t, p_dur, v_bano, v_corte, v_r) is not null then
      v_out := v_out || public.reserva_hhmm(v_t);
    end if;
    v_t := v_t + v_step;
  end loop;
  return v_out;
end $$;


-- ============================================================================
-- 11. PUBLIC functions (what sotosdoggrooming.com/book calls)
-- ============================================================================

-- Settings the booking page needs (services, sizes, hours). Nothing private.
create or replace function public.reserva_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select config from public.ajustes_reserva where id = 1
$$;

-- The bookable days for these dogs: [{fecha, abierto, hay}]
create or replace function public.reserva_dias(p_perros jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cfg jsonb; v_r jsonb; v_hoy date; v_dur jsonb; v_f date;
  v_abierto boolean; v_hay boolean; v_on boolean;
  v_out jsonb := '[]'::jsonb;
begin
  select config into v_cfg from public.ajustes_reserva where id = 1;
  v_r := v_cfg->'rules';
  v_on := coalesce((v_r->>'onlineEnabled')::boolean, true);
  v_hoy := (now() at time zone coalesce(v_r->>'timeZone', 'America/Chicago'))::date;
  begin
    v_dur := public.reserva_duraciones(p_perros, v_cfg);
  exception when others then
    v_dur := null;
  end;
  for i in 0 .. coalesce((v_r->>'daysAhead')::int, 6) loop
    v_f := v_hoy + i;
    v_abierto := v_r->'openDays' @> to_jsonb(extract(dow from v_f)::int);
    v_hay := v_on and v_abierto and v_dur is not null
             and cardinality(public.reserva_horas_motor(v_f, v_dur, v_cfg, true)) > 0;
    v_out := v_out || jsonb_build_array(jsonb_build_object('fecha', v_f, 'abierto', v_abierto, 'hay', v_hay));
  end loop;
  return v_out;
end $$;

-- Start times ('HH:MM') on p_fecha where all these dogs fit: ["08:00", …]
create or replace function public.reserva_horas(p_fecha date, p_perros jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cfg jsonb; v_dur jsonb;
begin
  select config into v_cfg from public.ajustes_reserva where id = 1;
  if not coalesce((v_cfg->'rules'->>'onlineEnabled')::boolean, true) then return '[]'::jsonb; end if;
  begin
    v_dur := public.reserva_duraciones(p_perros, v_cfg);
  exception when others then
    return '[]'::jsonb;
  end;
  return to_jsonb(public.reserva_horas_motor(p_fecha, v_dur, v_cfg, true));
end $$;

-- Taken ranges on a date, WITHOUT personal data: [{estacion, inicio, fin}]
create or replace function public.reserva_ocupado(p_fecha date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cfg jsonb; v_hoy date;
begin
  select config into v_cfg from public.ajustes_reserva where id = 1;
  v_hoy := (now() at time zone coalesce(v_cfg->'rules'->>'timeZone', 'America/Chicago'))::date;
  if p_fecha < v_hoy or p_fecha > v_hoy + coalesce((v_cfg->'rules'->>'daysAhead')::int, 6) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('estacion', e.estacion,
                                        'inicio', public.reserva_hhmm(lower(e.r)),
                                        'fin', public.reserva_hhmm(upper(e.r)))
                     order by lower(e.r))
      from (select 'bano' as estacion, unnest(public.reserva_ocupado_rangos(p_fecha, 'bano')) as r
            union all
            select 'corte', unnest(public.reserva_ocupado_rangos(p_fecha, 'corte'))) e
     where not isempty(e.r)
  ), '[]'::jsonb);
end $$;

-- Create a booking REQUEST (always 'Pendiente', origen 'Web').
-- p_datos: {nombre_contacto, telefono, notas, fecha, hora,
--           perros: [{nombre_mascota, raza, tamano, servicios: [ids]}]}
-- Errors (message = code): RESERVAS_CERRADAS, NOMBRE_INVALIDO, TELEFONO_INVALIDO,
--   NOTAS_INVALIDAS, PERROS_INVALIDOS, FECHA_INVALIDA, HORA_OCUPADA,
--   LIMITE_IP, LIMITE_TELEFONO
create or replace function public.reserva_crear(p_datos jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_cfg jsonb; v_r jsonb; v_hoy date;
  v_nombre text; v_tel text; v_notas text; v_perros jsonb; v_dur jsonb;
  v_fecha date; v_hora text; v_plan jsonb; v_ip text; v_headers jsonb;
  v_codigo text; v_alfabeto text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_pp jsonb; v_d jsonb; v_pl jsonb; v_fin int; v_res jsonb := '[]'::jsonb;
  v_nm text; v_raza text;
begin
  select config into v_cfg from public.ajustes_reserva where id = 1;
  v_r := v_cfg->'rules';
  if not coalesce((v_r->>'onlineEnabled')::boolean, true) then
    raise exception 'RESERVAS_CERRADAS' using errcode = 'P0001';
  end if;
  v_hoy := (now() at time zone coalesce(v_r->>'timeZone', 'America/Chicago'))::date;

  -- contact
  v_nombre := regexp_replace(btrim(coalesce(p_datos->>'nombre_contacto', '')), '\s+', ' ', 'g');
  if char_length(v_nombre) < 2 or char_length(v_nombre) > 100 then
    raise exception 'NOMBRE_INVALIDO' using errcode = 'P0001';
  end if;
  v_tel := public.reserva_tel(p_datos->>'telefono');
  if v_tel is null then raise exception 'TELEFONO_INVALIDO' using errcode = 'P0001'; end if;
  v_notas := nullif(btrim(coalesce(p_datos->>'notas', '')), '');
  if char_length(v_notas) > 500 then raise exception 'NOTAS_INVALIDAS' using errcode = 'P0001'; end if;

  -- dogs (names here, sizes + services in reserva_duraciones)
  v_perros := p_datos->'perros';
  if jsonb_typeof(v_perros) is distinct from 'array' then
    raise exception 'PERROS_INVALIDOS' using errcode = 'P0001';
  end if;
  for v_pp in select value from jsonb_array_elements(v_perros) loop
    v_nm := regexp_replace(btrim(coalesce(v_pp->>'nombre_mascota', '')), '\s+', ' ', 'g');
    v_raza := regexp_replace(btrim(coalesce(v_pp->>'raza', '')), '\s+', ' ', 'g');
    if char_length(v_nm) < 1 or char_length(v_nm) > 50 or char_length(v_raza) > 50 then
      raise exception 'PERROS_INVALIDOS' using errcode = 'P0001';
    end if;
  end loop;
  v_dur := public.reserva_duraciones(v_perros, v_cfg);

  -- day + time
  begin
    v_fecha := (p_datos->>'fecha')::date;
  exception when others then
    raise exception 'FECHA_INVALIDA' using errcode = 'P0001';
  end;
  if v_fecha is null or v_fecha < v_hoy or v_fecha > v_hoy + coalesce((v_r->>'daysAhead')::int, 6)
     or not (v_r->'openDays' @> to_jsonb(extract(dow from v_fecha)::int)) then
    raise exception 'FECHA_INVALIDA' using errcode = 'P0001';
  end if;
  v_hora := coalesce(p_datos->>'hora', '');
  if v_hora !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'HORA_OCUPADA' using errcode = 'P0001';
  end if;

  -- anti-spam: 5 requests per IP per hour, N upcoming requests per phone
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  v_ip := coalesce(nullif(btrim(split_part(v_headers->>'x-forwarded-for', ',', 1)), ''),
                   v_headers->>'cf-connecting-ip', 'unknown');
  if (select count(*) from public.reservas_log l
       where l.ip = v_ip and v_ip <> 'unknown' and l.creado_en > now() - interval '1 hour') >= 5 then
    raise exception 'LIMITE_IP' using errcode = 'P0001';
  end if;
  if (select count(distinct c.codigo) from public.citas c
       where c.telefono = v_tel and c.fecha >= v_hoy and c.estado in ('Pendiente', 'Confirmada'))
     >= coalesce((v_r->>'maxActiveBookingsPerPhone')::int, 2) then
    raise exception 'LIMITE_TELEFONO' using errcode = 'P0001';
  end if;

  -- One booking per day at a time: lock, then re-check that the time is still free.
  perform pg_advisory_xact_lock(hashtext('citas:' || v_fecha::text));
  if not (v_hora = any (public.reserva_horas_motor(v_fecha, v_dur, v_cfg, true))) then
    raise exception 'HORA_OCUPADA' using errcode = 'P0001';
  end if;
  v_plan := public.reserva_plan(public.reserva_min(v_hora), v_dur,
                                public.reserva_ocupado_rangos(v_fecha, 'bano'),
                                public.reserva_ocupado_rangos(v_fecha, 'corte'), v_r);
  if v_plan is null then raise exception 'HORA_OCUPADA' using errcode = 'P0001'; end if;

  -- code shared by the dogs of this request
  loop
    v_codigo := '';
    for i in 1 .. 5 loop
      v_codigo := v_codigo || substr(v_alfabeto, 1 + floor(random() * char_length(v_alfabeto))::int, 1);
    end loop;
    exit when not exists (select 1 from public.citas c where c.codigo = v_codigo);
  end loop;

  for i in 0 .. jsonb_array_length(v_dur) - 1 loop
    v_pp := v_perros->i;
    v_d  := v_dur->i;
    v_pl := v_plan->i;
    v_nm := regexp_replace(btrim(v_pp->>'nombre_mascota'), '\s+', ' ', 'g');
    v_raza := nullif(regexp_replace(btrim(coalesce(v_pp->>'raza', '')), '\s+', ' ', 'g'), '');
    v_fin := case when v_pl->>'corte_ini' is null
                  then (v_pl->>'bano_ini')::int + (v_pl->>'bano')::int
                  else (v_pl->>'corte_ini')::int + (v_pl->>'corte')::int end;
    insert into public.citas (codigo, nombre_contacto, telefono, nombre_mascota, raza, tamano, servicios,
                              notas, fecha, hora, min_bano, hora_corte, min_corte, estado, origen)
    values (v_codigo, v_nombre, v_tel, v_nm, v_raza, v_d->>'tamano', v_d->'servicios',
            v_notas, v_fecha,
            public.reserva_hhmm((v_pl->>'bano_ini')::int)::time, (v_pl->>'bano')::int,
            case when v_pl->>'corte_ini' is null then null
                 else public.reserva_hhmm((v_pl->>'corte_ini')::int)::time end,
            (v_pl->>'corte')::int, 'Pendiente', 'Web');
    v_res := v_res || jsonb_build_array(jsonb_build_object(
      'nombre_mascota', v_nm, 'raza', v_raza, 'tamano', v_d->>'tamano', 'servicios', v_d->'servicios',
      'hora', public.reserva_hhmm((v_pl->>'bano_ini')::int),
      'hora_corte', case when v_pl->>'corte_ini' is null then null
                         else public.reserva_hhmm((v_pl->>'corte_ini')::int) end,
      'fin', public.reserva_hhmm(v_fin)));
  end loop;

  insert into public.reservas_log (ip, telefono) values (v_ip, v_tel);
  delete from public.reservas_log where creado_en < now() - interval '2 days';

  return jsonb_build_object(
    'codigo', v_codigo, 'estado', 'Pendiente', 'nombre_contacto', v_nombre, 'telefono', v_tel,
    'fecha', v_fecha, 'hora', v_hora, 'notas', v_notas, 'perros', v_res);
end $$;


-- 12. For the SHOP (logged in): free start times for any date, ignoring the
--     web's booking window and minimum notice. The owner may still pick any
--     time by hand; these are only suggestions.
create or replace function public.agenda_horas_libres(p_fecha date, p_perros jsonb, p_excluir text default null)
returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_cfg jsonb;
begin
  select config into v_cfg from public.ajustes_reserva where id = 1;
  return to_jsonb(public.reserva_horas_motor(p_fecha, public.reserva_duraciones(p_perros, v_cfg), v_cfg, false, p_excluir));
end $$;


-- 13. Who may call what ----------------------------------------------------
-- Postgres lets everyone execute new functions by default: close that first.
revoke execute on function
  public.citas_tocar(),
  public.reserva_min(text), public.reserva_min_t(time), public.reserva_hhmm(int), public.reserva_tel(text),
  public.reserva_duraciones(jsonb, jsonb),
  public.reserva_ocupado_rangos(date, text, text),
  public.reserva_plan(int, jsonb, int4range[], int4range[], jsonb),
  public.reserva_horas_motor(date, jsonb, jsonb, boolean, text),
  public.reserva_config(), public.reserva_dias(jsonb), public.reserva_horas(date, jsonb),
  public.reserva_ocupado(date), public.reserva_crear(jsonb),
  public.agenda_horas_libres(date, jsonb, text)
from public, anon, authenticated;

-- The booking page (anyone) …
grant execute on function
  public.reserva_config(), public.reserva_dias(jsonb), public.reserva_horas(date, jsonb),
  public.reserva_ocupado(date), public.reserva_crear(jsonb)
to anon, authenticated;

-- … and the shop's panel. agenda_horas_libres runs with the caller's rights
-- (RLS applies), so it also needs the helpers it calls.
grant execute on function
  public.agenda_horas_libres(date, jsonb, text),
  public.reserva_min(text), public.reserva_min_t(time), public.reserva_hhmm(int),
  public.reserva_duraciones(jsonb, jsonb),
  public.reserva_ocupado_rangos(date, text, text),
  public.reserva_plan(int, jsonb, int4range[], int4range[], jsonb),
  public.reserva_horas_motor(date, jsonb, jsonb, boolean, text)
to authenticated;


-- 14. Live updates: the panel hears new bookings without reloading -----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'citas') then
    alter publication supabase_realtime add table public.citas;
  end if;
end $$;
