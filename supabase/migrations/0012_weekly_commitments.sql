-- =============================================================================
-- أجندة اليوم — Migration 0012: Weekly Commitments Schedule (جدول الالتزامات الأسبوعية)
--
-- Fully idempotent & safe to re-run.
--   1. Creates public.weekly_commitments (real calendar date, nullable time,
--      required title, audit metadata created_by/created_at/updated_by/updated_at)
--   2. Indexes commitment_date (plus time/created_at ordering)
--   3. Adds updated_at / updated_by trigger
--   4. Enforces Supabase RLS: all authenticated team members (and Master) can
--      read, insert, update, and delete commitments
--   5. Enables Supabase Realtime on public.weekly_commitments
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Table: public.weekly_commitments
--    Uses a real calendar date (NOT the 2:00 AM work-day boundary).
--    Weeks (Saturday -> Friday) are derived from commitment_date on query/UI.
-- -----------------------------------------------------------------------------
create table if not exists public.weekly_commitments (
  id uuid primary key default gen_random_uuid(),
  commitment_date date not null,
  commitment_time time null,
  title text not null check (length(btrim(title)) > 0),
  created_by uuid null references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid null references auth.users(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 2. Index on commitment_date (supports range queries per week + time sorting)
-- -----------------------------------------------------------------------------
create index if not exists idx_weekly_commitments_date
  on public.weekly_commitments (commitment_date, commitment_time asc nulls last, created_at asc);

-- -----------------------------------------------------------------------------
-- 3. Automatic updated_at & updated_by trigger
-- -----------------------------------------------------------------------------
create or replace function public.trg_weekly_commitments_set_updated()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_weekly_commitments_before_update on public.weekly_commitments;
create trigger trg_weekly_commitments_before_update
  before update on public.weekly_commitments
  for each row
  execute function public.trg_weekly_commitments_set_updated();

-- -----------------------------------------------------------------------------
-- 4. Row-Level Security (RLS): all authenticated team members & Master can read/write
-- -----------------------------------------------------------------------------
revoke all on table public.weekly_commitments from public, anon, authenticated;
alter table public.weekly_commitments enable row level security;

grant select, insert, update, delete on table public.weekly_commitments to authenticated;
grant all on table public.weekly_commitments to service_role;

drop policy if exists "authenticated_select_weekly_commitments" on public.weekly_commitments;
drop policy if exists "authenticated_insert_weekly_commitments" on public.weekly_commitments;
drop policy if exists "authenticated_update_weekly_commitments" on public.weekly_commitments;
drop policy if exists "authenticated_delete_weekly_commitments" on public.weekly_commitments;

create policy "authenticated_select_weekly_commitments"
  on public.weekly_commitments
  for select
  to authenticated
  using (true);

create policy "authenticated_insert_weekly_commitments"
  on public.weekly_commitments
  for insert
  to authenticated
  with check (true);

create policy "authenticated_update_weekly_commitments"
  on public.weekly_commitments
  for update
  to authenticated
  using (true)
  with check (true);

create policy "authenticated_delete_weekly_commitments"
  on public.weekly_commitments
  for delete
  to authenticated
  using (true);

-- -----------------------------------------------------------------------------
-- 5. Enable Supabase Realtime on public.weekly_commitments
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'weekly_commitments'
    ) then
      alter publication supabase_realtime add table public.weekly_commitments;
    end if;
  end if;
end
$$;
