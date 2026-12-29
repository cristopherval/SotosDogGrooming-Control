-- ============================================================================
-- Register from the customer's phone (kiosk QR) — Soto's Dog Grooming / DogControl
--
-- Run ONCE in Supabase → SQL Editor → New query → paste everything → Run.
-- It is safe to run again (re-runnable): it never deletes data.
--
-- ADDITIVE ONLY: one small anti-spam table and two functions. The dogs table
-- and its policies are untouched.
--
-- Who can do what
--   • Logged-in shop account: unchanged.
--   • A customer who scanned the kiosk QR (anon, no login): NO table access.
--     They can only call two functions:
--       registro_terminos() → the breed and color NAMES already in use (to
--                             search them), with how many dogs have each.
--                             No dog, owner or phone ever leaves the database.
--       registro_crear(...) → adds ONE dog with pending = true, so it lands in
--                             "New dogs to review" exactly like the tablet does.
--                             At most 6 per hour from the same connection.
-- ============================================================================


-- 1. Anti-spam log (no policies: nobody reads it directly) -------------------
create table if not exists public.registro_log (
  id        bigint generated always as identity primary key,
  ip        text,
  creado_en timestamptz not null default now()
);
alter table public.registro_log enable row level security;


-- 2. Known breeds and colors (names only, approved dogs only) ----------------
create or replace function public.registro_terminos() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'breed', coalesce((
      select jsonb_agg(jsonb_build_array(v, n) order by n desc)
      from (select btrim(d.breed) v, count(*) n from public.dogs d
             where coalesce(d.pending, false) = false and btrim(coalesce(d.breed, '')) <> ''
             group by btrim(d.breed) order by count(*) desc limit 400) x), '[]'::jsonb),
    'color', coalesce((
      select jsonb_agg(jsonb_build_array(v, n) order by n desc)
      from (select btrim(d.color) v, count(*) n from public.dogs d
             where coalesce(d.pending, false) = false and btrim(coalesce(d.color, '')) <> ''
             group by btrim(d.color) order by count(*) desc limit 400) x), '[]'::jsonb)
  );
$$;


-- 3. Register one dog, waiting for the shop's review -------------------------
create or replace function public.registro_crear(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_headers jsonb; v_ip text; v_id text; v_bday date;
  v_name text; v_first text; v_last text; v_phone text; v_breed text; v_color text; v_sex text;
  v_cut text;
begin
  -- one connection can't flood the review list
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  v_ip := coalesce(nullif(btrim(split_part(v_headers->>'x-forwarded-for', ',', 1)), ''),
                   v_headers->>'cf-connecting-ip', 'unknown');
  if v_ip <> 'unknown' and (select count(*) from public.registro_log l
       where l.ip = v_ip and l.creado_en > now() - interval '1 hour') >= 6 then
    raise exception 'DEMASIADOS_REGISTROS' using errcode = 'P0001';
  end if;

  -- answers: trimmed, single spaces, length-capped
  v_name  := regexp_replace(btrim(coalesce(p->>'name', '')), '\s+', ' ', 'g');
  v_first := regexp_replace(btrim(coalesce(p->>'ownerFirst', '')), '\s+', ' ', 'g');
  v_last  := nullif(regexp_replace(btrim(coalesce(p->>'ownerLast', '')), '\s+', ' ', 'g'), '');
  v_phone := nullif(regexp_replace(btrim(coalesce(p->>'phone', '')), '\s+', ' ', 'g'), '');
  v_breed := nullif(regexp_replace(btrim(coalesce(p->>'breed', '')), '\s+', ' ', 'g'), '');
  v_color := nullif(regexp_replace(btrim(coalesce(p->>'color', '')), '\s+', ' ', 'g'), '');
  v_sex   := nullif(p->>'sex', '');
  -- how they'd like the cut, in their own words (line breaks kept, capped)
  v_cut   := nullif(left(btrim(coalesce(p->>'cutRequest', '')), 500), '');
  if char_length(v_name) not between 1 and 50
     or char_length(v_first) not between 1 and 60
     or char_length(coalesce(v_last, '')) > 60
     or char_length(coalesce(v_phone, '')) > 25
     or char_length(coalesce(v_breed, '')) > 50
     or char_length(coalesce(v_color, '')) > 50
     or (v_sex is not null and v_sex not in ('Male', 'Female')) then
    raise exception 'DATOS_INVALIDOS' using errcode = 'P0001';
  end if;
  begin
    v_bday := nullif(p->>'birthday', '')::date;
  exception when others then
    v_bday := null;
  end;
  if v_bday > current_date or v_bday < date '1990-01-01' then v_bday := null; end if;

  v_id := 'dog_qr_' || replace(gen_random_uuid()::text, '-', '');
  insert into public.dogs (id, name, breed, color, sex, birthday, owner_first, owner_last, phone,
                           cut_request, photos, vaccines, care, pending)
  values (v_id, v_name, v_breed, v_color, v_sex, v_bday, v_first, v_last, v_phone,
          v_cut, '{"list": [], "cover": ""}'::jsonb, '{}'::jsonb, '{}'::jsonb, true);

  insert into public.registro_log (ip) values (v_ip);
  delete from public.registro_log where creado_en < now() - interval '2 days';
  return jsonb_build_object('id', v_id);
end $$;


-- 4. Who may call what -------------------------------------------------------
-- Postgres lets everyone execute new functions by default: close that first.
revoke execute on function public.registro_terminos(), public.registro_crear(jsonb)
  from public, anon, authenticated;
grant execute on function public.registro_terminos(), public.registro_crear(jsonb)
  to anon, authenticated;
