-- =============================================================================
-- أجندة اليوم (Daily Team Agenda) — Self-Sufficient Supabase Migration
-- Includes: Enums, Tables, Seed Members, Indexes, ensure_day_logs RPC,
-- Today Snapshot Sync Trigger, Strict RLS (authenticated only, zero anon),
-- Explicit Grants, and Realtime Publication.
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Enums
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'task_list_type') then
    create type public.task_list_type as enum ('dean', 'daily');
  end if;

  if not exists (select 1 from pg_type where typname = 'task_status_type') then
    create type public.task_status_type as enum ('todo', 'doing', 'done');
  end if;

  if not exists (select 1 from pg_type where typname = 'note_type') then
    create type public.note_type as enum ('general', 'important');
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Tables
-- -----------------------------------------------------------------------------

-- Fixed team members (dropdown values only, not auth accounts)
create table if not exists public.members (
  id smallint primary key,
  name text not null unique
);

insert into public.members (id, name)
values
  (1, 'مازن'),
  (2, 'عبدالرحمن'),
  (3, 'عمرو'),
  (4, 'لبيب')
on conflict (id) do update set name = excluded.name;

-- Persistent task definitions (never hard-deleted; soft delete via is_active)
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  list public.task_list_type not null,
  title text not null check (char_length(trim(title)) > 0),
  owner_id smallint not null references public.members(id),
  position integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- One log row per task per Cairo calendar day (NO ON DELETE CASCADE)
create table if not exists public.task_logs (
  task_id uuid not null references public.tasks(id) on delete restrict,
  log_date date not null,
  list public.task_list_type not null,
  title_snapshot text not null,
  owner_id smallint not null references public.members(id),
  status public.task_status_type not null default 'todo',
  done_by smallint null references public.members(id),
  done_at timestamptz null,
  primary key (task_id, log_date)
);

-- Persistent team notes (not reset daily; soft delete via archived_at)
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  body text not null check (char_length(trim(body)) > 0),
  type public.note_type null,
  note_date date null,
  is_done boolean not null default false,
  done_at timestamptz null,
  created_by smallint null references public.members(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz null
);

-- -----------------------------------------------------------------------------
-- 3. Indexes
-- -----------------------------------------------------------------------------
create index if not exists idx_task_logs_log_date
  on public.task_logs (log_date);

create index if not exists idx_notes_archived_type
  on public.notes (archived_at, type);

create index if not exists idx_tasks_list_active_pos
  on public.tasks (list, is_active, position);

-- -----------------------------------------------------------------------------
-- 4. Functions & Triggers
-- -----------------------------------------------------------------------------

-- Idempotent daily log generator (called on app load and at Cairo midnight)
create or replace function public.ensure_day_logs(p_date date)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  inserted_count integer := 0;
begin
  insert into public.task_logs (
    task_id,
    log_date,
    list,
    title_snapshot,
    owner_id,
    status
  )
  select
    t.id,
    p_date,
    t.list,
    t.title,
    t.owner_id,
    'todo'::public.task_status_type
  from public.tasks t
  where t.is_active = true
  on conflict (task_id, log_date) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

-- Keep ONLY today's (Africa/Cairo) log snapshot in sync when a task is edited today
-- Past days remain immutable snapshots for accurate historical reporting.
create or replace function public.sync_today_task_log_snapshot()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  cairo_today date := (now() at time zone 'Africa/Cairo')::date;
begin
  if (new.title is distinct from old.title)
     or (new.owner_id is distinct from old.owner_id)
     or (new.list is distinct from old.list) then
    update public.task_logs
       set title_snapshot = new.title,
           owner_id       = new.owner_id,
           list           = new.list
     where task_id = new.id
       and log_date = cairo_today;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sync_today_task_log_snapshot on public.tasks;
create trigger trg_sync_today_task_log_snapshot
  after update of title, owner_id, list on public.tasks
  for each row
  execute function public.sync_today_task_log_snapshot();

-- -----------------------------------------------------------------------------
-- 5. Row Level Security (RLS) & Explicit Privileges (NO anon access)
-- -----------------------------------------------------------------------------

-- Ensure schema usage only for authenticated & service_role
grant usage on schema public to authenticated, service_role;

-- ---- members ----
revoke all on table public.members from public, anon;
alter table public.members enable row level security;
grant select, insert, update, delete on table public.members to authenticated, service_role;

drop policy if exists "authenticated_members_all" on public.members;
create policy "authenticated_members_all"
  on public.members
  for all
  to authenticated
  using (true)
  with check (true);

-- ---- tasks ----
revoke all on table public.tasks from public, anon;
alter table public.tasks enable row level security;
grant select, insert, update, delete on table public.tasks to authenticated, service_role;

drop policy if exists "authenticated_tasks_all" on public.tasks;
create policy "authenticated_tasks_all"
  on public.tasks
  for all
  to authenticated
  using (true)
  with check (true);

-- ---- task_logs ----
revoke all on table public.task_logs from public, anon;
alter table public.task_logs enable row level security;
grant select, insert, update, delete on table public.task_logs to authenticated, service_role;

drop policy if exists "authenticated_task_logs_all" on public.task_logs;
create policy "authenticated_task_logs_all"
  on public.task_logs
  for all
  to authenticated
  using (true)
  with check (true);

-- ---- notes ----
revoke all on table public.notes from public, anon;
alter table public.notes enable row level security;
grant select, insert, update, delete on table public.notes to authenticated, service_role;

drop policy if exists "authenticated_notes_all" on public.notes;
create policy "authenticated_notes_all"
  on public.notes
  for all
  to authenticated
  using (true)
  with check (true);

-- ---- push_subscriptions (Web Push endpoints for background OS notifications) ----
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  member_id smallint null references public.members(id),
  client_id text null,
  user_agent text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_member
  on public.push_subscriptions (member_id);

revoke all on table public.push_subscriptions from public, anon;
alter table public.push_subscriptions enable row level security;
grant select, insert, update, delete on table public.push_subscriptions to authenticated, service_role;

drop policy if exists "authenticated_push_subscriptions_all" on public.push_subscriptions;
create policy "authenticated_push_subscriptions_all"
  on public.push_subscriptions
  for all
  to authenticated
  using (true)
  with check (true);

-- ---- RPC Function Execute Grants ----
revoke all on function public.ensure_day_logs(date) from public, anon;
grant execute on function public.ensure_day_logs(date) to authenticated, service_role;

revoke all on function public.sync_today_task_log_snapshot() from public, anon;
grant execute on function public.sync_today_task_log_snapshot() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Realtime Publication (live sync for task_logs, tasks, and notes)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'task_logs'
    ) then
      alter publication supabase_realtime add table public.task_logs;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tasks'
    ) then
      alter publication supabase_realtime add table public.tasks;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notes'
    ) then
      alter publication supabase_realtime add table public.notes;
    end if;
  end if;
end
$$;
