-- finanzas.sql — Finanzas: gastos y plantillas de gastos.
--
-- Ejecutar UNA vez en Supabase → SQL Editor → New query → Run.
-- Es seguro volver a ejecutarlo (usa "if not exists").
--
-- Los ingresos NO necesitan tabla nueva: salen del precio de cada visita
-- (tabla appointments, columna price). Aquí solo van los gastos.
--
-- Las fotos de las plantillas se guardan en el bucket que ya existe
-- (dog-photos), dentro de la carpeta expenses/. No hace falta crear otro.

-- Plantillas: los gastos frecuentes (Shampoo, Renta, Luz…) con su foto y su
-- monto habitual, para registrarlos con un toque.
create table if not exists public.expense_templates (
  id         text primary key,
  name       text not null,
  amount     numeric(12,2),          -- monto habitual (se puede cambiar al registrar)
  photo      text,                   -- URL pública de la foto
  sort       integer default 0,
  created_at timestamptz default now()
);

-- Gastos registrados.
create table if not exists public.expenses (
  id          text primary key,
  date        date not null,
  name        text not null,
  amount      numeric(12,2) not null default 0,
  notes       text,
  photo       text,                  -- copia de la foto de la plantilla (o vacía)
  template_id text references public.expense_templates(id) on delete set null,
  created_at  timestamptz default now()
);

create index if not exists expenses_date_idx on public.expenses (date);

-- Seguridad: igual que el resto de tablas, solo usuarios con sesión iniciada.
alter table public.expense_templates enable row level security;
alter table public.expenses          enable row level security;

drop policy if exists "auth full access" on public.expense_templates;
drop policy if exists "auth full access" on public.expenses;
create policy "auth full access" on public.expense_templates for all to authenticated using (true) with check (true);
create policy "auth full access" on public.expenses          for all to authenticated using (true) with check (true);
