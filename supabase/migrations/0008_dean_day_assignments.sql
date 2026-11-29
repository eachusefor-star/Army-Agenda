-- =============================================================================
-- أجندة اليوم — Migration 0008: Per-Day Responsible Person for Dean Reception
-- Fully idempotent & safe to re-run (preserves all existing data, completion
-- locks, Master overrides, VAPID keys, and stored status values):
--   1. Creates public.dean_day_assignments (day PK, member_id, set_by, updated_at)
--      with RLS (all authenticated read/write) and Realtime enabled
--   2. Extends public.admin_actions to audit every Dean day assignment change
--      (old member, new member, who, when) via SECURITY DEFINER trigger
--   3. Allows owner_id = NULL strictly for Dean list tasks/logs (Daily stays NOT NULL)
--   4. Propagates Dean day assignment changes to all NOT-done Dean task_logs for
--      that day while keeping already-done tasks locked with original completed_by
--   5. Enforces Dean task_logs.owner_id strictly on the server via trigger (cannot
--      be bypassed from the client)
--   6. Updates ensure_day_logs(p_date) to default a new day to the previous day's
--      assigned person (still editable; respects explicitly cleared NULL days)
--   7. Updates claim_due_reminders() so Dean task reminders route to that day's person
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Table: public.dean_day_assignments
--    - member_id = NULL represents an explicitly cleared/unassigned day (so it
--      does NOT silently re-carryover from the previous day)
--    - Absence of a row for a day means "brand-new day" -> auto-carries over
--      the latest previous day's assigned member on first access
-- -----------------------------------------------------------------------------
create table if not exists public.dean_day_assignments (
  day date primary key,
  member_id smallint null references public.members(id) on delete set null,
  set_by uuid null references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_dean_day_assignments_member_day
  on public.dean_day_assignments (member_id, day desc)
  where member_id is not null;

revoke all on table public.dean_day_assignments from public, anon, authenticated;
alter table public.dean_day_assignments enable row level security;
grant select, insert, update on table public.dean_day_assignments to authenticated;
grant all on table public.dean_day_assignments to service_role;

drop policy if exists "authenticated_select_dean_day_assignments" on public.dean_day_assignments;
drop policy if exists "authenticated_insert_dean_day_assignments" on public.dean_day_assignments;
drop policy if exists "authenticated_update_dean_day_assignments" on public.dean_day_assignments;

create policy "authenticated_select_dean_day_assignments"
  on public.dean_day_assignments
  for select
  to authenticated
  using (true);

create policy "authenticated_insert_dean_day_assignments"
  on public.dean_day_assignments
  for insert
  to authenticated
  with check (true);

create policy "authenticated_update_dean_day_assignments"
  on public.dean_day_assignments
  for update
  to authenticated
  using (true)
  with check (true);

-- Enable Supabase Realtime on public.dean_day_assignments
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'dean_day_assignments'
    ) then
      alter publication supabase_realtime add table public.dean_day_assignments;
    end if;
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Extend public.admin_actions so every Dean day assignment change is logged
--    immutably in the existing audit table (old member, new member, who, when)
-- -----------------------------------------------------------------------------
alter table public.admin_actions
  alter column task_ref_id drop not null;

do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public'
       and t.relname = 'admin_actions'
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%reopen_done_task%'
  loop
    execute format('alter table public.admin_actions drop constraint if exists %I', v_conname);
  end loop;
end
$$;

alter table public.admin_actions
  add constraint chk_admin_actions_action
  check (
    action in (
      'reopen_done_task',
      'edit_done_task',
      'reassign_done_task',
      'delete_done_task',
      'set_dean_day_assignment'
    )
  );

-- -----------------------------------------------------------------------------
-- 3. Allow owner_id = NULL strictly for Dean list tasks & task_logs
--    (Daily list continues to require a non-null owner_id at the DB level)
-- -----------------------------------------------------------------------------
alter table public.tasks
  alter column owner_id drop not null;

alter table public.task_logs
  alter column owner_id drop not null;

alter table public.tasks
  drop constraint if exists chk_tasks_owner_required_for_daily;

alter table public.tasks
  add constraint chk_tasks_owner_required_for_daily
  check (list = 'dean' or owner_id is not null);

alter table public.task_logs
  drop constraint if exists chk_task_logs_owner_required_for_daily;

alter table public.task_logs
  add constraint chk_task_logs_owner_required_for_daily
  check (list = 'dean' or owner_id is not null);

-- -----------------------------------------------------------------------------
-- 4. Helper: ensure_dean_day_assignment(p_date)
--    - Returns the existing member_id if a row exists for p_date (even if NULL)
--    - Otherwise, carries over the latest previous day's member_id if one exists
--    - Returns NULL if no prior assignment exists yet
-- -----------------------------------------------------------------------------
create or replace function public.ensure_dean_day_assignment(p_date date)
returns smallint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target_date date := coalesce(p_date, (now() at time zone 'Africa/Cairo')::date);
  v_found boolean := false;
  v_member_id smallint := null;
  v_prev_member_id smallint := null;
begin
  perform pg_advisory_xact_lock(hashtext('dean_day_assignment:' || v_target_date::text));

  select true, d.member_id
    into v_found, v_member_id
    from public.dean_day_assignments d
   where d.day = v_target_date;

  if coalesce(v_found, false) then
    return v_member_id;
  end if;

  -- Default new day to the most recent previous day's assigned person (if any)
  select d.member_id
    into v_prev_member_id
    from public.dean_day_assignments d
   where d.day < v_target_date
     and d.member_id is not null
   order by d.day desc
   limit 1;

  if v_prev_member_id is not null then
    perform set_config('app.internal_dean_sync', '1', true);
    insert into public.dean_day_assignments (day, member_id, set_by, updated_at)
    values (v_target_date, v_prev_member_id, null, now())
    on conflict (day) do nothing;
    perform set_config('app.internal_dean_sync', '0', true);

    select d.member_id
      into v_member_id
      from public.dean_day_assignments d
     where d.day = v_target_date;

    return v_member_id;
  end if;

  return null;
end;
$$;

revoke all on function public.ensure_dean_day_assignment(date) from public, anon;
grant execute on function public.ensure_dean_day_assignment(date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Triggers on public.dean_day_assignments:
--    a) BEFORE INSERT OR UPDATE: always enforce set_by = auth.uid() & updated_at = now()
--    b) AFTER INSERT OR UPDATE: propagate member_id to all NOT-done Dean task_logs
--       for that day (never touching done tasks!), and log changes to admin_actions
-- -----------------------------------------------------------------------------
create or replace function public.enforce_dean_day_assignment_meta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_internal boolean := current_setting('app.internal_dean_sync', true) = '1';
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (v_uid is null and current_user in ('postgres', 'supabase_admin'));
begin
  new.updated_at := now();

  if v_internal or v_is_service then
    return new;
  end if;

  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Never trust client-supplied set_by
  new.set_by := v_uid;
  return new;
end;
$$;

drop trigger if exists trg_dean_day_assignments_meta on public.dean_day_assignments;
create trigger trg_dean_day_assignments_meta
  before insert or update on public.dean_day_assignments
  for each row
  execute function public.enforce_dean_day_assignment_meta();

create or replace function public.propagate_and_audit_dean_day_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_internal boolean := current_setting('app.internal_dean_sync', true) = '1';
  v_uid uuid := auth.uid();
  v_old_member_id smallint := case when tg_op = 'UPDATE' then old.member_id else null end;
  v_old_member_name text := null;
  v_new_member_name text := null;
begin
  if tg_op = 'UPDATE' and new.member_id is not distinct from old.member_id then
    return new;
  end if;

  -- 1. Propagate to all NOT-done Dean task_logs for this day ONLY.
  --    Tasks already marked 'done' keep their completed_by, done_at, owner_id & lock!
  perform set_config('app.internal_task_sync', '1', true);
  update public.task_logs
     set owner_id = new.member_id
   where list = 'dean'
     and log_date = new.day
     and status <> 'done';
  perform set_config('app.internal_task_sync', '0', true);

  -- 2. Audit every user-initiated assignment change in public.admin_actions
  if not v_internal and v_uid is not null then
    if v_old_member_id is not null then
      select m.name into v_old_member_name from public.members m where m.id = v_old_member_id;
    end if;
    if new.member_id is not null then
      select m.name into v_new_member_name from public.members m where m.id = new.member_id;
    end if;

    insert into public.admin_actions (
      master_user_id,
      task_id,
      task_ref_id,
      action,
      old_values,
      new_values
    ) values (
      v_uid,
      null,
      null,
      'set_dean_day_assignment',
      jsonb_build_object(
        'day', new.day,
        'member_id', v_old_member_id,
        'member_name', v_old_member_name
      ),
      jsonb_build_object(
        'day', new.day,
        'member_id', new.member_id,
        'member_name', v_new_member_name
      )
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_dean_day_assignments_propagate_and_audit on public.dean_day_assignments;
create trigger trg_dean_day_assignments_propagate_and_audit
  after insert or update of member_id on public.dean_day_assignments
  for each row
  execute function public.propagate_and_audit_dean_day_assignment();

-- -----------------------------------------------------------------------------
-- 6. Server-Side Enforcement Trigger on public.task_logs for Dean List
--    (Named trg_z_* so it runs AFTER trg_enforce_task_log_completion_ownership)
--    - Clients can NEVER forge or bypass owner_id on Dean task_logs
--    - Done Dean task_logs keep their existing owner_id & completion lock intact
-- -----------------------------------------------------------------------------
create or replace function public.enforce_dean_task_log_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_internal boolean := current_setting('app.internal_task_sync', true) = '1';
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (auth.uid() is null and current_user in ('postgres', 'supabase_admin'));
  v_day_member_id smallint := null;
begin
  if new.list <> 'dean' or v_internal or v_is_service then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.owner_id := public.ensure_dean_day_assignment(new.log_date);
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Preserve done task_logs completely untouched
    if old.status = 'done' and new.status = 'done' then
      new.owner_id := old.owner_id;
      return new;
    end if;

    -- For open (or freshly reopened) Dean task_logs, always enforce the day's assignment
    select d.member_id
      into v_day_member_id
      from public.dean_day_assignments d
     where d.day = new.log_date;

    new.owner_id := v_day_member_id;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_z_enforce_dean_task_log_owner on public.task_logs;
create trigger trg_z_enforce_dean_task_log_owner
  before insert or update on public.task_logs
  for each row
  execute function public.enforce_dean_task_log_owner();

-- -----------------------------------------------------------------------------
-- 7. Update sync_today_task_log_snapshot() on public.tasks
--    - Daily tasks sync title, owner_id, list to today's task_log (unchanged)
--    - Dean tasks sync title/list to open today+future task_logs WITHOUT
--      overwriting the day-level owner_id
-- -----------------------------------------------------------------------------
create or replace function public.sync_today_task_log_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  cairo_today date := (now() at time zone 'Africa/Cairo')::date;
begin
  if (new.title is distinct from old.title)
     or (new.owner_id is distinct from old.owner_id)
     or (new.list is distinct from old.list) then
    perform set_config('app.internal_task_sync', '1', true);

    if new.list = 'dean' then
      update public.task_logs
         set title_snapshot = new.title,
             list           = new.list
       where task_id = new.id
         and log_date >= cairo_today
         and status <> 'done';
    else
      update public.task_logs
         set title_snapshot = new.title,
             owner_id       = new.owner_id,
             list           = new.list
       where task_id = new.id
         and log_date = cairo_today;
    end if;

    perform set_config('app.internal_task_sync', '0', true);
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. Update ensure_day_logs(p_date)
--    - Resolves/auto-carries Dean day assignment from previous day if none exists
--    - Assigns Dean task_logs.owner_id = day's selected member (or NULL if unassigned)
--    - Keeps permanent cross-day completion locks for done tasks 100% unchanged
-- -----------------------------------------------------------------------------
create or replace function public.ensure_day_logs(p_date date default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target_date date := coalesce(p_date, (now() at time zone 'Africa/Cairo')::date);
  v_dean_member_id smallint := null;
  v_inserted_count integer := 0;
begin
  perform pg_advisory_xact_lock(hashtext('ensure_day_logs:' || v_target_date::text));

  -- Resolve (or auto-carryover from latest previous day) Dean reception assignee
  v_dean_member_id := public.ensure_dean_day_assignment(v_target_date);

  perform set_config('app.internal_task_sync', '1', true);

  insert into public.task_logs (
    task_id,
    log_date,
    list,
    title_snapshot,
    owner_id,
    status,
    done_by,
    done_at,
    completed_by
  )
  select
    t.id,
    v_target_date,
    t.list,
    t.title,
    case
      when t.list = 'dean' then v_dean_member_id
      else t.owner_id
    end as owner_id,
    case
      when t.completed_by is not null then 'done'::public.task_status_type
      else 'todo'::public.task_status_type
    end as status,
    case
      when t.completed_by is not null then (
        select m.id from public.members m where m.auth_user_id = t.completed_by limit 1
      )
      else null
    end as done_by,
    case
      when t.completed_by is not null then t.completed_at
      else null
    end as done_at,
    t.completed_by
  from public.tasks t
  where t.is_active = true
    and not exists (
      select 1
      from public.task_logs tl
      where tl.task_id = t.id
        and tl.log_date = v_target_date
    )
  on conflict (task_id, log_date) do nothing;

  get diagnostics v_inserted_count = row_count;

  -- Keep any existing open (not-done) Dean logs for v_target_date aligned with day assignment
  update public.task_logs
     set owner_id = v_dean_member_id
   where list = 'dean'
     and log_date = v_target_date
     and status <> 'done'
     and owner_id is distinct from v_dean_member_id;

  perform set_config('app.internal_task_sync', '0', true);
  return v_inserted_count;
end;
$$;

revoke all on function public.ensure_day_logs(date) from public, anon;
grant execute on function public.ensure_day_logs(date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 9. Update claim_due_reminders() so Dean task reminders route to that day's
--    Dean reception person (from dean_day_assignments for the reminder's Cairo date)
-- -----------------------------------------------------------------------------
create or replace function public.claim_due_reminders()
returns table (
  entity_type text,
  entity_id uuid,
  title text,
  list text,
  owner_member_id smallint,
  owner_user_id uuid,
  created_by_user_id uuid,
  remind_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with claimed_tasks as (
    update public.tasks t
       set reminder_sent_at = now()
     where t.is_active = true
       and t.remind_at is not null
       and t.remind_at <= now()
       and t.reminder_sent_at is null
    returning
      'task'::text as entity_type,
      t.id as entity_id,
      t.title as title,
      t.list::text as list,
      case
        when t.list = 'dean' then coalesce(
          (
            select d.member_id
              from public.dean_day_assignments d
             where d.day = (t.remind_at at time zone 'Africa/Cairo')::date
          ),
          t.owner_id
        )
        else t.owner_id
      end as owner_member_id,
      t.created_by_user_id as created_by_user_id,
      t.remind_at as remind_at
  ),
  claimed_notes as (
    update public.notes n
       set reminder_sent_at = now()
     where n.archived_at is null
       and n.is_done = false
       and n.remind_at is not null
       and n.remind_at <= now()
       and n.reminder_sent_at is null
    returning
      'note'::text as entity_type,
      n.id as entity_id,
      n.body as title,
      'notes'::text as list,
      n.created_by as owner_member_id,
      n.created_by_user_id as created_by_user_id,
      n.remind_at as remind_at
  ),
  combined as (
    select * from claimed_tasks
    union all
    select * from claimed_notes
  )
  select
    c.entity_type,
    c.entity_id,
    c.title,
    c.list,
    c.owner_member_id,
    m.auth_user_id as owner_user_id,
    c.created_by_user_id,
    c.remind_at
  from combined c
  left join public.members m on m.id = c.owner_member_id;
end;
$$;

revoke all on function public.claim_due_reminders() from public, anon, authenticated;
grant execute on function public.claim_due_reminders() to service_role;
