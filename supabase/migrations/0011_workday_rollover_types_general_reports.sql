-- =============================================================================
-- أجندة اليوم — Migration 0011:
-- Work Day (2:00 AM Cairo), Task Types (routine/sudden), General Tasks,
-- Server-Side Daily Rollover, Two-Stage Late Notifications, Note-to-Task
-- Conversion, Optional Reasons, Future-Date Scheduling, and Master RLS
--
-- Fully idempotent & safe to re-run. Preserves all existing data, VAPID keys,
-- notifications, Dean day assignments, and existing status values.
-- =============================================================================

create extension if not exists "pgcrypto";
create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

-- -----------------------------------------------------------------------------
-- 0. Add 'cancelled' to task_status_type enum (preserves todo, doing, done)
-- -----------------------------------------------------------------------------
alter type public.task_status_type add value if not exists 'cancelled';

-- -----------------------------------------------------------------------------
-- 1. Shared Work Day Helper: public.work_date(timestamptz)
--    Work day runs 02:00 AM -> 02:00 AM next day (Africa/Cairo).
--    Anything between 12:00 AM and 01:59 AM counts toward the previous work day.
-- -----------------------------------------------------------------------------
create or replace function public.work_date(p_ts timestamptz default now())
returns date
language sql
stable
as $$
  select ((coalesce(p_ts, now()) at time zone 'Africa/Cairo') - interval '2 hours')::date;
$$;

grant execute on function public.work_date(timestamptz) to anon, authenticated, service_role;

-- Helper: maps a time-of-day from a reference timestamp in Africa/Cairo onto p_target_date
create or replace function public.map_due_time_to_work_date(
  p_ref_ts timestamptz,
  p_target_date date
)
returns timestamptz
language sql
stable
as $$
  select case
    when p_ref_ts is null or p_target_date is null then null
    else (
      (
        (
          case
            when extract(hour from (p_ref_ts at time zone 'Africa/Cairo')) < 2
              then p_target_date + 1
            else p_target_date
          end
        ) + (p_ref_ts at time zone 'Africa/Cairo')::time
      ) at time zone 'Africa/Cairo'
    )
  end;
$$;

grant execute on function public.map_due_time_to_work_date(timestamptz, date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Extend public.tasks (task_type, is_general, work_date)
--    Migration rule: every existing task becomes 'routine'.
-- -----------------------------------------------------------------------------
alter table public.tasks
  add column if not exists task_type text not null default 'routine',
  add column if not exists is_general boolean not null default false,
  add column if not exists work_date date not null default public.work_date(now());

alter table public.tasks
  drop constraint if exists chk_tasks_task_type;
alter table public.tasks
  add constraint chk_tasks_task_type
  check (task_type in ('routine', 'sudden'));

-- Allow owner_id = NULL for Dean tasks AND general tasks
alter table public.tasks
  drop constraint if exists chk_tasks_owner_required_for_daily;
alter table public.tasks
  add constraint chk_tasks_owner_required_for_daily
  check (list = 'dean' or is_general = true or owner_id is not null);

-- Backfill existing tasks' work_date to their earliest recorded date so routine tasks
-- remain visible across existing history and today
update public.tasks t
   set work_date = least(
     t.work_date,
     coalesce(
       (select min(tl.log_date) from public.task_logs tl where tl.task_id = t.id),
       public.work_date(t.created_at)
     )
   )
 where t.task_type = 'routine';

create index if not exists idx_tasks_active_type_work_date
  on public.tasks (task_type, work_date)
  where is_active = true;

-- -----------------------------------------------------------------------------
-- 3. Extend public.task_logs (instance-level type, general, completion, carryover,
--    late notifications, optional reasons)
-- -----------------------------------------------------------------------------
alter table public.task_logs
  add column if not exists task_type text not null default 'routine',
  add column if not exists is_general boolean not null default false,
  add column if not exists completed_at timestamptz null,
  add column if not exists carried_from date null,
  add column if not exists due_at timestamptz null,
  add column if not exists notified_assignee_at timestamptz null,
  add column if not exists notified_team_at timestamptz null,
  add column if not exists reason_note text null,
  add column if not exists reason_by uuid null references auth.users(id) on delete set null,
  add column if not exists reason_at timestamptz null;

alter table public.task_logs
  drop constraint if exists chk_task_logs_task_type;
alter table public.task_logs
  add constraint chk_task_logs_task_type
  check (task_type in ('routine', 'sudden'));

alter table public.task_logs
  drop constraint if exists chk_task_logs_owner_required_for_daily;
alter table public.task_logs
  add constraint chk_task_logs_owner_required_for_daily
  check (list = 'dean' or is_general = true or owner_id is not null);

alter table public.task_logs
  drop constraint if exists chk_task_logs_reason_length;
alter table public.task_logs
  add constraint chk_task_logs_reason_length
  check (reason_note is null or char_length(reason_note) <= 500);

-- Backfill completed_at from existing done_at
update public.task_logs
   set completed_at = done_at
 where completed_at is null
   and done_at is not null;

-- Backfill due_at for current/future open logs whose parent task already has remind_at
update public.task_logs tl
   set due_at = t.remind_at
  from public.tasks t
 where tl.task_id = t.id
   and tl.due_at is null
   and t.remind_at is not null
   and tl.log_date >= public.work_date(now())
   and tl.status in ('todo', 'doing');

-- Partial indexes for fast 5-minute late-notification queries & Yesterday Report
create index if not exists idx_task_logs_late_stage1
  on public.task_logs (due_at)
  where status in ('todo', 'doing')
    and due_at is not null
    and notified_assignee_at is null;

create index if not exists idx_task_logs_late_stage2
  on public.task_logs (due_at)
  where status in ('todo', 'doing')
    and due_at is not null
    and notified_team_at is null;

create index if not exists idx_task_logs_date_status
  on public.task_logs (log_date, status);

-- -----------------------------------------------------------------------------
-- 4. Extend public.notes with converted_task_id (prevent duplicate conversions)
-- -----------------------------------------------------------------------------
alter table public.notes
  add column if not exists converted_task_id uuid null references public.tasks(id) on delete set null;

create index if not exists idx_notes_converted_task_id
  on public.notes (converted_task_id)
  where converted_task_id is not null;

-- Preserve converted_task_id against manual client tampering in notes integrity trigger
create or replace function public.enforce_notes_chat_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_internal boolean := current_setting('app.internal_note_convert', true) = '1';
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (v_uid is null and current_user in ('postgres', 'supabase_admin'));
  v_member_id smallint := null;
begin
  if v_internal or v_is_service then
    return new;
  end if;

  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    select m.id
      into v_member_id
      from public.members m
     where m.auth_user_id = v_uid
     limit 1;

    new.created_by_user_id := v_uid;
    new.created_by := v_member_id;
    new.edited_at := null;
    new.converted_task_id := null;
    new.body := trim(new.body);

    if char_length(new.body) = 0 then
      raise exception 'Note body cannot be empty' using errcode = '22023';
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Only the original author OR Master may edit a note's body/metadata
    if old.created_by_user_id is distinct from v_uid and not public.is_master(v_uid) then
      raise exception 'Only the author or master can edit this note.' using errcode = '42501';
    end if;

    new.created_by_user_id := old.created_by_user_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.converted_task_id := old.converted_task_id;
    new.body := trim(new.body);

    if char_length(new.body) = 0 then
      raise exception 'Note body cannot be empty' using errcode = '22023';
    end if;

    if new.body is distinct from old.body then
      new.edited_at := now();
    else
      new.edited_at := old.edited_at;
    end if;

    return new;
  end if;

  return new;
end;
$$;

-- Allow Master to also update notes via RLS (alongside author)
drop policy if exists "notes_update_author_only" on public.notes;
create policy "notes_update_author_only"
  on public.notes
  for update
  to authenticated
  using (auth.uid() = created_by_user_id or public.is_master(auth.uid()))
  with check (auth.uid() = created_by_user_id or public.is_master(auth.uid()));

-- -----------------------------------------------------------------------------
-- 5. Atomic Note-to-Task Conversion RPC (prevents double conversion & keeps
--    original note untouched while letting any team member convert a note)
-- -----------------------------------------------------------------------------
create or replace function public.convert_note_to_task(
  p_note_id uuid,
  p_list public.task_list_type default 'daily',
  p_title text default null,
  p_task_type text default 'sudden',
  p_is_general boolean default false,
  p_owner_id smallint default null,
  p_work_date date default null,
  p_due_at timestamptz default null
)
returns table (
  task_id uuid,
  log_date date,
  list public.task_list_type,
  title_snapshot text,
  owner_id smallint,
  task_type text,
  is_general boolean,
  due_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_note record;
  v_title text;
  v_task_type text := case when p_task_type = 'routine' then 'routine' else 'sudden' end;
  v_is_general boolean := case when p_list = 'dean' then false else coalesce(p_is_general, false) end;
  v_target_date date := coalesce(p_work_date, public.work_date(now()));
  v_task_owner_id smallint;
  v_log_owner_id smallint;
  v_next_pos integer := 0;
  v_new_task_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select n.id, n.body, n.converted_task_id
    into v_note
    from public.notes n
   where n.id = p_note_id
   for update;

  if not found then
    raise exception 'NOTE_NOT_FOUND: Note does not exist.' using errcode = 'P0002';
  end if;

  if v_note.converted_task_id is not null then
    raise exception 'NOTE_ALREADY_CONVERTED: This note has already been converted to a task.'
      using errcode = '23505';
  end if;

  v_title := trim(coalesce(nullif(trim(p_title), ''), v_note.body));
  if char_length(v_title) = 0 then
    raise exception 'Task title cannot be empty.' using errcode = '22023';
  end if;
  v_title := left(v_title, 220);

  if p_list = 'dean' then
    v_task_owner_id := null;
    v_log_owner_id := public.ensure_dean_day_assignment(v_target_date);
  elsif v_is_general then
    v_task_owner_id := null;
    v_log_owner_id := null;
  else
    v_task_owner_id := coalesce(p_owner_id, 1);
    v_log_owner_id := v_task_owner_id;
  end if;

  select coalesce(max(t.position), -1) + 1
    into v_next_pos
    from public.tasks t
   where t.list = p_list
     and t.is_active = true;

  perform set_config('app.internal_task_sync', '1', true);
  perform set_config('app.internal_note_convert', '1', true);

  insert into public.tasks (
    list,
    title,
    owner_id,
    position,
    is_active,
    remind_at,
    reminder_sent_at,
    created_by_user_id,
    task_type,
    is_general,
    work_date
  ) values (
    p_list,
    v_title,
    v_task_owner_id,
    v_next_pos,
    true,
    p_due_at,
    null,
    v_uid,
    v_task_type,
    v_is_general,
    v_target_date
  )
  returning id into v_new_task_id;

  insert into public.task_logs (
    task_id,
    log_date,
    list,
    title_snapshot,
    owner_id,
    status,
    task_type,
    is_general,
    due_at
  ) values (
    v_new_task_id,
    v_target_date,
    p_list,
    v_title,
    v_log_owner_id,
    'todo',
    v_task_type,
    v_is_general,
    p_due_at
  )
  on conflict (task_id, log_date) do nothing;

  update public.notes
     set converted_task_id = v_new_task_id
   where id = p_note_id;

  perform set_config('app.internal_task_sync', '0', true);
  perform set_config('app.internal_note_convert', '0', true);

  return query
  select
    v_new_task_id,
    v_target_date,
    p_list,
    v_title,
    v_log_owner_id,
    v_task_type,
    v_is_general,
    p_due_at;
end;
$$;

revoke all on function public.convert_note_to_task(uuid, public.task_list_type, text, text, boolean, smallint, date, timestamptz) from public, anon;
grant execute on function public.convert_note_to_task(uuid, public.task_list_type, text, text, boolean, smallint, date, timestamptz) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Extend public.admin_actions allowed action types
-- -----------------------------------------------------------------------------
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
      'set_dean_day_assignment',
      'edit_yesterday_report',
      'cancel_task',
      'edit_reason',
      'move_task_date'
    )
  );

-- -----------------------------------------------------------------------------
-- 7. Update ensure_dean_day_assignment to use public.work_date(now())
-- -----------------------------------------------------------------------------
create or replace function public.ensure_dean_day_assignment(p_date date)
returns smallint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target_date date := coalesce(p_date, public.work_date(now()));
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

-- -----------------------------------------------------------------------------
-- 8. Update sync_today_task_log_snapshot() to use work_date() and sync
--    task_type, is_general, due_at ONLY on current/future open logs
--    (never mutates past days or done/cancelled rows)
-- -----------------------------------------------------------------------------
create or replace function public.sync_today_task_log_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.work_date(now());
begin
  if (new.title is distinct from old.title)
     or (new.owner_id is distinct from old.owner_id)
     or (new.list is distinct from old.list)
     or (new.task_type is distinct from old.task_type)
     or (new.is_general is distinct from old.is_general)
     or (new.remind_at is distinct from old.remind_at) then
    perform set_config('app.internal_task_sync', '1', true);

    if new.list = 'dean' then
      update public.task_logs
         set title_snapshot = new.title,
             list           = new.list,
             task_type      = new.task_type,
             is_general     = false,
             due_at         = case
                                when new.remind_at is null then null
                                when new.task_type = 'routine'
                                  then public.map_due_time_to_work_date(new.remind_at, log_date)
                                else new.remind_at
                              end,
             notified_assignee_at = case when new.remind_at is distinct from old.remind_at then null else notified_assignee_at end,
             notified_team_at     = case when new.remind_at is distinct from old.remind_at then null else notified_team_at end
       where task_id = new.id
         and log_date >= v_today
         and status in ('todo', 'doing');
    else
      update public.task_logs
         set title_snapshot = new.title,
             owner_id       = case when new.is_general then null else new.owner_id end,
             list           = new.list,
             task_type      = new.task_type,
             is_general     = new.is_general,
             due_at         = case
                                when new.remind_at is null then null
                                when new.task_type = 'routine'
                                  then public.map_due_time_to_work_date(new.remind_at, log_date)
                                else new.remind_at
                              end,
             notified_assignee_at = case when new.remind_at is distinct from old.remind_at then null else notified_assignee_at end,
             notified_team_at     = case when new.remind_at is distinct from old.remind_at then null else notified_team_at end
       where task_id = new.id
         and log_date >= v_today
         and status in ('todo', 'doing');
    end if;

    perform set_config('app.internal_task_sync', '0', true);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sync_today_task_log_snapshot on public.tasks;
create trigger trg_sync_today_task_log_snapshot
  after update of title, owner_id, list, task_type, is_general, remind_at on public.tasks
  for each row
  execute function public.sync_today_task_log_snapshot();

-- -----------------------------------------------------------------------------
-- 9. Server-Enforced RLS & Trigger on public.task_logs
--    - Past work days (< public.work_date(now())): READ-ONLY for regular members,
--      FULL EDIT/DELETE for Master (audited to admin_actions).
--    - Same-day completion lock: only completed_by or Master can reopen/edit a
--      done task within that work day; routine tasks start fresh next work day.
--    - General tasks: any member can mark Done; server records completed_by & completed_at.
--    - Optional reason_note: assignee on overdue/carried-over tasks OR Master anywhere;
--      server stamps reason_by & reason_at.
--    - Cancel ('cancelled'): allowed for Master anywhere, and for members on
--      carried-over or open tasks on current/future work days.
-- -----------------------------------------------------------------------------
create or replace function public.enforce_task_log_completion_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_internal boolean := current_setting('app.internal_task_sync', true) = '1';
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (v_uid is null and current_user in ('postgres', 'supabase_admin'));
  v_today date := public.work_date(now());
  v_is_master boolean := (v_uid is not null and public.is_master(v_uid));
  v_is_completer boolean;
  v_is_override boolean;
  v_actor_member_id smallint := null;
  v_is_assignee boolean := false;
  v_is_overdue_or_carried boolean := false;
begin
  if v_internal or v_is_service then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select m.id
    into v_actor_member_id
    from public.members m
   where m.auth_user_id = v_uid
   limit 1;

  -- INSERT guard
  if tg_op = 'INSERT' then
    if new.log_date < v_today and not v_is_master then
      raise exception 'PAST_DAY_READ_ONLY: Past work days cannot be modified.'
        using errcode = '42501';
    end if;

    if new.completed_by is not null
       or new.completed_at is not null
       or new.done_at is not null
       or new.reason_by is not null
       or new.reason_at is not null
       or new.notified_assignee_at is not null
       or new.notified_team_at is not null then
      raise exception 'FORBIDDEN_FIELD: Server-managed fields cannot be set manually.'
        using errcode = '42501';
    end if;

    if new.carried_from is not null and not v_is_master then
      raise exception 'FORBIDDEN_FIELD: carried_from is managed by daily rollover.'
        using errcode = '42501';
    end if;

    if new.status::text = 'done' then
      new.completed_by := v_uid;
      new.completed_at := now();
      new.done_at := new.completed_at;
      new.done_by := v_actor_member_id;

      insert into public.task_status_log (
        task_id, log_date, user_id, old_status, new_status, is_admin_override
      ) values (
        new.task_id, new.log_date, v_uid, null, new.status, false
      );
    end if;

    if nullif(trim(coalesce(new.reason_note, '')), '') is not null then
      new.reason_note := trim(new.reason_note);
      new.reason_by := v_uid;
      new.reason_at := now();
    else
      new.reason_note := null;
    end if;

    return new;
  end if;

  -- Past-day immutability guard (regular members blocked; Master allowed & audited)
  if old.log_date < v_today and not v_is_master then
    raise exception 'PAST_DAY_READ_ONLY: Past work days are read-only.'
      using errcode = '42501';
  end if;

  v_is_completer := (old.completed_by is not null and v_uid = old.completed_by);

  -- DELETE guard
  if tg_op = 'DELETE' then
    if not v_is_master then
      if old.status::text = 'done' and old.completed_by is not null and not v_is_completer then
        raise exception 'COMPLETION_LOCKED: Only the user who completed this task or Master can delete it.'
          using errcode = '42501';
      end if;
    else
      if old.log_date < v_today or (old.status::text = 'done' and not v_is_completer) then
        insert into public.admin_actions (
          master_user_id, task_id, task_ref_id, action, old_values, new_values
        ) values (
          v_uid,
          old.task_id,
          old.task_id,
          case when old.log_date < v_today then 'edit_yesterday_report' else 'delete_done_task' end,
          jsonb_build_object(
            'title', old.title_snapshot,
            'log_date', old.log_date,
            'status', old.status,
            'owner_id', old.owner_id,
            'is_general', old.is_general
          ),
          jsonb_build_object('deleted', true)
        );
      end if;
    end if;
    return old;
  end if;

  -- UPDATE guard #1: Reject direct client tampering with server-stamped columns
  if (new.completed_by is distinct from old.completed_by)
     or (new.completed_at is distinct from old.completed_at)
     or (new.done_at is distinct from old.done_at)
     or (new.reason_by is distinct from old.reason_by)
     or (new.reason_at is distinct from old.reason_at)
     or (new.notified_assignee_at is distinct from old.notified_assignee_at)
     or (new.notified_team_at is distinct from old.notified_team_at) then
    raise exception 'FORBIDDEN_FIELD: Server-managed timestamps and actor fields cannot be edited manually.'
      using errcode = '42501';
  end if;

  if (new.carried_from is distinct from old.carried_from) and not v_is_master then
    raise exception 'FORBIDDEN_FIELD: carried_from cannot be edited manually.'
      using errcode = '42501';
  end if;

  -- Non-master users cannot alter structural snapshot fields directly on task_logs
  if not v_is_master then
    if (new.title_snapshot is distinct from old.title_snapshot)
       or (new.owner_id is distinct from old.owner_id)
       or (new.is_general is distinct from old.is_general)
       or (new.task_type is distinct from old.task_type)
       or (new.log_date is distinct from old.log_date) then
      raise exception 'FORBIDDEN_FIELD: Only Master can edit report task fields directly.'
        using errcode = '42501';
    end if;
  end if;

  -- Optional reason_note update validation & server stamping
  if new.reason_note is distinct from old.reason_note then
    new.reason_note := nullif(trim(coalesce(new.reason_note, '')), '');

    if not v_is_master then
      v_is_assignee := (
        old.is_general = true
        or (v_actor_member_id is not null and old.owner_id = v_actor_member_id)
      );
      v_is_overdue_or_carried := (
        old.carried_from is not null
        or (old.due_at is not null and old.due_at < now())
      );

      if not v_is_assignee or not v_is_overdue_or_carried then
        raise exception 'REASON_NOT_ALLOWED: Only the assignee on an overdue or carried-over task (or Master) can set a reason.'
          using errcode = '42501';
      end if;
    end if;

    if new.reason_note is null then
      new.reason_by := null;
      new.reason_at := null;
    else
      new.reason_by := v_uid;
      new.reason_at := now();
    end if;

    if v_is_master and old.log_date >= v_today then
      insert into public.admin_actions (
        master_user_id, task_id, task_ref_id, action, old_values, new_values
      ) values (
        v_uid,
        new.task_id,
        new.task_id,
        'edit_reason',
        jsonb_build_object('log_date', old.log_date, 'reason_note', old.reason_note),
        jsonb_build_object('log_date', new.log_date, 'reason_note', new.reason_note)
      );
    end if;
  end if;

  -- UPDATE guard #2: Same-day completion lock when currently done
  if old.status::text = 'done' then
    if old.completed_by is not null and not v_is_completer and not v_is_master then
      raise exception 'COMPLETION_LOCKED: Only the user who completed this task or Master can modify or reopen it.'
        using errcode = '42501';
    end if;

    if new.status::text = 'done' then
      new.completed_by := old.completed_by;
      new.completed_at := old.completed_at;
      new.done_at := old.done_at;
      new.done_by := old.done_by;
    else
      -- Reopening or cancelling a done task
      v_is_override := (v_is_master and not v_is_completer and old.completed_by is not null);

      new.completed_by := null;
      new.completed_at := null;
      new.done_by := null;
      new.done_at := null;

      if v_is_override then
        perform set_config('app.internal_task_sync', '1', true);
        update public.tasks
           set reopened_by_admin_at = now(),
               reopened_by_admin_user_id = v_uid
         where id = new.task_id;
        perform set_config('app.internal_task_sync', '0', true);
      end if;

      insert into public.task_status_log (
        task_id, log_date, user_id, old_status, new_status, is_admin_override
      ) values (
        new.task_id, new.log_date, v_uid, old.status, new.status, v_is_override
      );

      if v_is_override and old.log_date >= v_today then
        insert into public.admin_actions (
          master_user_id, task_id, task_ref_id, action, old_values, new_values
        ) values (
          v_uid,
          new.task_id,
          new.task_id,
          case when new.status::text = 'cancelled' then 'cancel_task' else 'reopen_done_task' end,
          jsonb_build_object(
            'title', old.title_snapshot,
            'log_date', old.log_date,
            'status', old.status,
            'completed_by', old.completed_by,
            'completed_at', old.completed_at
          ),
          jsonb_build_object(
            'title', new.title_snapshot,
            'log_date', new.log_date,
            'status', new.status,
            'completed_by', null,
            'completed_at', null
          )
        );
      end if;
    end if;

  -- UPDATE guard #3: Transitioning FROM open/cancelled TO done
  elsif old.status::text <> 'done' and new.status::text = 'done' then
    new.completed_by := v_uid;
    new.completed_at := now();
    new.done_at := new.completed_at;
    new.done_by := v_actor_member_id;

    insert into public.task_status_log (
      task_id, log_date, user_id, old_status, new_status, is_admin_override
    ) values (
      new.task_id, new.log_date, v_uid, old.status, new.status, (v_is_master and old.log_date < v_today)
    );

  -- UPDATE guard #4: Transitioning between todo / doing / cancelled
  elsif new.status is distinct from old.status then
    new.completed_by := null;
    new.completed_at := null;
    new.done_by := null;
    new.done_at := null;

    insert into public.task_status_log (
      task_id, log_date, user_id, old_status, new_status, is_admin_override
    ) values (
      new.task_id, new.log_date, v_uid, old.status, new.status, (v_is_master and old.log_date < v_today)
    );
  end if;

  -- Audit any Master edits on past days (Yesterday Report)
  if v_is_master and old.log_date < v_today then
    insert into public.admin_actions (
      master_user_id, task_id, task_ref_id, action, old_values, new_values
    ) values (
      v_uid,
      new.task_id,
      new.task_id,
      'edit_yesterday_report',
      jsonb_build_object(
        'title', old.title_snapshot,
        'log_date', old.log_date,
        'status', old.status,
        'owner_id', old.owner_id,
        'is_general', old.is_general,
        'task_type', old.task_type,
        'reason_note', old.reason_note
      ),
      jsonb_build_object(
        'title', new.title_snapshot,
        'log_date', new.log_date,
        'status', new.status,
        'owner_id', new.owner_id,
        'is_general', new.is_general,
        'task_type', new.task_type,
        'reason_note', new.reason_note
      )
    );
  end if;

  return new;
end;
$$;

-- Also update Dean task_log owner trigger so Master can reassign Dean tasks in Yesterday Report
create or replace function public.enforce_dean_task_log_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_internal boolean := current_setting('app.internal_task_sync', true) = '1';
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (v_uid is null and current_user in ('postgres', 'supabase_admin'));
  v_is_master boolean := (v_uid is not null and public.is_master(v_uid));
  v_today date := public.work_date(now());
  v_day_member_id smallint := null;
begin
  if new.list <> 'dean' or v_internal or v_is_service then
    return new;
  end if;

  -- Master editing a past day in Yesterday Report may explicitly reassign owner_id
  if v_is_master and tg_op = 'UPDATE' and old.log_date < v_today then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.owner_id := public.ensure_dean_day_assignment(new.log_date);
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.status::text = 'done' and new.status::text = 'done' then
      new.owner_id := old.owner_id;
      return new;
    end if;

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

-- Update public.tasks completion ownership trigger so lock is same-day (today's log),
-- NOT permanent cross-day, while Master retains full override & audit logging.
create or replace function public.enforce_task_completion_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_internal boolean := current_setting('app.internal_task_sync', true) = '1';
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (v_uid is null and current_user in ('postgres', 'supabase_admin'));
  v_today date := public.work_date(now());
  v_today_completer uuid := null;
  v_is_completer boolean := false;
  v_is_master boolean := (v_uid is not null and public.is_master(v_uid));
  v_only_position boolean;
  v_action text;
begin
  if v_internal or v_is_service then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.completed_by is not null
       or new.completed_at is not null
       or new.reopened_by_admin_at is not null
       or new.reopened_by_admin_user_id is not null then
      raise exception 'FORBIDDEN_FIELD: completed_by and completed_at cannot be set manually by the client.'
        using errcode = '42501';
    end if;
    if new.is_general = true then
      new.owner_id := null;
    end if;
    return new;
  end if;

  -- Check same-day completion lock on today's work_date task_log
  select tl.completed_by
    into v_today_completer
    from public.task_logs tl
   where tl.task_id = old.id
     and tl.log_date = v_today
     and tl.status::text = 'done'
   limit 1;

  v_is_completer := (v_uid is not null and v_today_completer is not null and v_uid = v_today_completer);

  if tg_op = 'DELETE' then
    if v_today_completer is not null and not v_is_completer and not v_is_master then
      raise exception 'COMPLETION_LOCKED: Only the user who completed this task today or Master can delete it.'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if (new.completed_by is distinct from old.completed_by)
     or (new.completed_at is distinct from old.completed_at)
     or (new.reopened_by_admin_at is distinct from old.reopened_by_admin_at)
     or (new.reopened_by_admin_user_id is distinct from old.reopened_by_admin_user_id) then
    raise exception 'FORBIDDEN_FIELD: completed_by and completed_at are managed automatically by the server.'
      using errcode = '42501';
  end if;

  if new.is_general = true then
    new.owner_id := null;
  end if;

  if v_today_completer is not null then
    v_only_position := (
      new.title is not distinct from old.title
      and new.owner_id is not distinct from old.owner_id
      and new.list is not distinct from old.list
      and new.is_active is not distinct from old.is_active
      and new.remind_at is not distinct from old.remind_at
      and new.task_type is not distinct from old.task_type
      and new.is_general is not distinct from old.is_general
      and new.work_date is not distinct from old.work_date
    );

    if not v_only_position then
      if not v_is_completer and not v_is_master then
        raise exception 'COMPLETION_LOCKED: Only the user who completed this task today or Master can edit or delete it.'
          using errcode = '42501';
      end if;

      if v_is_master and not v_is_completer then
        if old.is_active = true and new.is_active = false then
          v_action := 'delete_done_task';
        elsif new.owner_id is distinct from old.owner_id
              and new.title is not distinct from old.title then
          v_action := 'reassign_done_task';
        else
          v_action := 'edit_done_task';
        end if;

        insert into public.admin_actions (
          master_user_id, task_id, task_ref_id, action, old_values, new_values
        ) values (
          v_uid,
          old.id,
          old.id,
          v_action,
          jsonb_build_object(
            'title', old.title,
            'list', old.list,
            'owner_id', old.owner_id,
            'is_general', old.is_general,
            'task_type', old.task_type,
            'work_date', old.work_date,
            'is_active', old.is_active
          ),
          jsonb_build_object(
            'title', new.title,
            'list', new.list,
            'owner_id', new.owner_id,
            'is_general', new.is_general,
            'task_type', new.task_type,
            'work_date', new.work_date,
            'is_active', new.is_active
          )
        );
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- Defense-in-depth RLS policies on public.task_logs (explicitly encodes past-day Master-only rule)
drop policy if exists "authenticated_task_logs_insert" on public.task_logs;
drop policy if exists "authenticated_task_logs_update" on public.task_logs;
drop policy if exists "authenticated_task_logs_delete" on public.task_logs;

create policy "authenticated_task_logs_insert"
  on public.task_logs for insert to authenticated
  with check (
    completed_by is null
    and completed_at is null
    and done_at is null
    and (log_date >= public.work_date(now()) or public.is_master(auth.uid()))
  );

create policy "authenticated_task_logs_update"
  on public.task_logs for update to authenticated
  using (log_date >= public.work_date(now()) or public.is_master(auth.uid()))
  with check (log_date >= public.work_date(now()) or public.is_master(auth.uid()));

create policy "authenticated_task_logs_delete"
  on public.task_logs for delete to authenticated
  using (log_date >= public.work_date(now()) or public.is_master(auth.uid()));

-- -----------------------------------------------------------------------------
-- 10. Master-only RPC: move_task_log_date(p_task_id, p_from_date, p_to_date)
--     Atomically moves a task instance to another work day (audited)
-- -----------------------------------------------------------------------------
create or replace function public.move_task_log_date(
  p_task_id uuid,
  p_from_date date,
  p_to_date date
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.task_logs%rowtype;
begin
  if v_uid is null or not public.is_master(v_uid) then
    raise exception 'Only Master can move a task to another work day.' using errcode = '42501';
  end if;

  if p_from_date = p_to_date then
    return;
  end if;

  select * into v_row
    from public.task_logs
   where task_id = p_task_id
     and log_date = p_from_date
   for update;

  if not found then
    raise exception 'Task instance not found.' using errcode = 'P0002';
  end if;

  perform set_config('app.internal_task_sync', '1', true);

  -- Insert into target date (or update if already exists), then remove old date row
  insert into public.task_logs (
    task_id, log_date, list, title_snapshot, owner_id, status,
    done_by, done_at, completed_by, completed_at,
    task_type, is_general, carried_from, due_at,
    notified_assignee_at, notified_team_at,
    reason_note, reason_by, reason_at
  ) values (
    v_row.task_id, p_to_date, v_row.list, v_row.title_snapshot, v_row.owner_id, v_row.status,
    v_row.done_by, v_row.done_at, v_row.completed_by, v_row.completed_at,
    v_row.task_type, v_row.is_general, v_row.carried_from, v_row.due_at,
    null, null,
    v_row.reason_note, v_row.reason_by, v_row.reason_at
  )
  on conflict (task_id, log_date) do update
    set status = excluded.status,
        owner_id = excluded.owner_id,
        is_general = excluded.is_general,
        task_type = excluded.task_type,
        title_snapshot = excluded.title_snapshot,
        reason_note = excluded.reason_note,
        reason_by = excluded.reason_by,
        reason_at = excluded.reason_at;

  delete from public.task_logs
   where task_id = p_task_id
     and log_date = p_from_date;

  -- For sudden tasks, also update parent task's scheduled work_date
  update public.tasks
     set work_date = p_to_date
   where id = p_task_id
     and task_type = 'sudden';

  perform set_config('app.internal_task_sync', '0', true);

  insert into public.admin_actions (
    master_user_id, task_id, task_ref_id, action, old_values, new_values
  ) values (
    v_uid,
    p_task_id,
    p_task_id,
    'move_task_date',
    jsonb_build_object('log_date', p_from_date, 'title', v_row.title_snapshot),
    jsonb_build_object('log_date', p_to_date, 'title', v_row.title_snapshot)
  );
end;
$$;

revoke all on function public.move_task_log_date(uuid, date, date) from public, anon;
grant execute on function public.move_task_log_date(uuid, date, date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 11. SINGLE SERVER-SIDE DAILY ROLLOVER FUNCTION:
--     public.run_daily_rollover(p_target_date date default null, p_force boolean default false)
--     - Scheduled at BOTH 23:00 UTC and 00:00 UTC ('0 0,23 * * *') so Egypt's
--       winter (UTC+2 -> 00:00 UTC) and summer DST (UTC+3 -> 23:00 UTC) work
--       automatically year-round with zero manual schedule changes.
--     - Computes effective time as (now() + interval '5 minutes') so a few
--       seconds of cron clock drift around 01:59:58 Cairo never skips or targets
--       the wrong work day.
--     - Unless p_force = true, exits immediately when Cairo local hour <> 2.
--     - Idempotent & concurrency-safe (advisory lock + ON CONFLICT DO NOTHING).
--     - NEVER edits or deletes past day rows.
--     - Fresh 'todo' rows for active routine tasks where work_date <= v_target_date
--       (unfinished routine tasks do NOT carry over; they stay in yesterday as not done).
--     - Carries over unfinished ('todo','doing') sudden & general tasks from yesterday
--       as new rows for v_target_date with carried_from = original work_date.
--     - Creates instances for sudden tasks explicitly scheduled for v_target_date.
--     - NEVER duplicates or prematurely rolls over future-dated tasks.
-- -----------------------------------------------------------------------------
drop function if exists public.run_daily_rollover(date);

create or replace function public.run_daily_rollover(
  p_target_date date default null,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_effective_now timestamptz := now() + interval '5 minutes';
  v_cairo_hour integer := extract(hour from (v_effective_now at time zone 'Africa/Cairo'))::integer;
  v_target_date date := coalesce(p_target_date, public.work_date(v_effective_now));
  v_prev_date date := v_target_date - 1;
  v_dean_member_id smallint := null;
  v_routine_inserted integer := 0;
  v_carried_inserted integer := 0;
  v_sudden_inserted integer := 0;
begin
  -- Scheduled runs fire at both 23:00 UTC and 00:00 UTC; exit immediately unless
  -- Cairo local hour is 2 (handles both winter UTC+2 and summer DST UTC+3).
  if not coalesce(p_force, false) and v_cairo_hour <> 2 then
    return jsonb_build_object(
      'skipped', true,
      'reason', 'not_cairo_hour_2',
      'cairo_hour', v_cairo_hour,
      'target_date', v_target_date
    );
  end if;

  perform pg_advisory_xact_lock(hashtext('daily_rollover:' || v_target_date::text));

  v_dean_member_id := public.ensure_dean_day_assignment(v_target_date);

  perform set_config('app.internal_task_sync', '1', true);

  -- A) Carry over unfinished SUDDEN and GENERAL tasks from v_prev_date
  --    (Run BEFORE routine insert so a routine general task that was unfinished carries
  --     its carried_from marker cleanly, OR keep routine tasks fresh and carry over
  --     unfinished sudden + non-routine/general tasks as required:
  --     "Routine tasks: unfinished routine tasks do NOT carry over.
  --      Sudden & general tasks: unfinished ones carry over automatically.")
  insert into public.task_logs (
    task_id,
    log_date,
    list,
    title_snapshot,
    owner_id,
    status,
    task_type,
    is_general,
    carried_from,
    due_at,
    notified_assignee_at,
    notified_team_at
  )
  select
    prev.task_id,
    v_target_date,
    prev.list,
    coalesce(t.title, prev.title_snapshot),
    case
      when prev.is_general then null
      when prev.list = 'dean' then coalesce(prev.owner_id, v_dean_member_id)
      else prev.owner_id
    end as owner_id,
    'todo'::public.task_status_type,
    prev.task_type,
    prev.is_general,
    coalesce(prev.carried_from, prev.log_date) as carried_from,
    prev.due_at,
    prev.notified_assignee_at,
    prev.notified_team_at
  from public.task_logs prev
  join public.tasks t on t.id = prev.task_id
  where prev.log_date = v_prev_date
    and prev.status in ('todo', 'doing')
    and t.is_active = true
    and t.work_date <= v_prev_date
    and (prev.task_type = 'sudden' or prev.is_general = true)
    and not exists (
      select 1
      from public.task_logs existing
      where existing.task_id = prev.task_id
        and existing.log_date = v_target_date
    )
  on conflict (task_id, log_date) do nothing;

  get diagnostics v_carried_inserted = row_count;

  -- B) Fresh 'todo' instances for active ROUTINE tasks whose start work_date has arrived
  insert into public.task_logs (
    task_id,
    log_date,
    list,
    title_snapshot,
    owner_id,
    status,
    task_type,
    is_general,
    carried_from,
    due_at
  )
  select
    t.id,
    v_target_date,
    t.list,
    t.title,
    case
      when t.list = 'dean' then v_dean_member_id
      when t.is_general then null
      else t.owner_id
    end as owner_id,
    'todo'::public.task_status_type,
    'routine',
    t.is_general,
    null,
    case
      when t.remind_at is null then null
      when v_target_date >= public.work_date(t.remind_at)
        then public.map_due_time_to_work_date(t.remind_at, v_target_date)
      else null
    end as due_at
  from public.tasks t
  where t.is_active = true
    and t.task_type = 'routine'
    and t.work_date <= v_target_date
    and not exists (
      select 1
      from public.task_logs existing
      where existing.task_id = t.id
        and existing.log_date = v_target_date
    )
  on conflict (task_id, log_date) do nothing;

  get diagnostics v_routine_inserted = row_count;

  -- C) Active SUDDEN tasks explicitly scheduled for v_target_date
  insert into public.task_logs (
    task_id,
    log_date,
    list,
    title_snapshot,
    owner_id,
    status,
    task_type,
    is_general,
    carried_from,
    due_at
  )
  select
    t.id,
    v_target_date,
    t.list,
    t.title,
    case
      when t.list = 'dean' then v_dean_member_id
      when t.is_general then null
      else t.owner_id
    end as owner_id,
    'todo'::public.task_status_type,
    'sudden',
    t.is_general,
    null,
    t.remind_at
  from public.tasks t
  where t.is_active = true
    and t.task_type = 'sudden'
    and t.work_date = v_target_date
    and not exists (
      select 1
      from public.task_logs existing
      where existing.task_id = t.id
        and existing.log_date = v_target_date
    )
  on conflict (task_id, log_date) do nothing;

  get diagnostics v_sudden_inserted = row_count;

  -- Keep open Dean logs for v_target_date aligned with day assignment
  update public.task_logs
     set owner_id = v_dean_member_id
   where list = 'dean'
     and log_date = v_target_date
     and status in ('todo', 'doing')
     and owner_id is distinct from v_dean_member_id;

  perform set_config('app.internal_task_sync', '0', true);

  return jsonb_build_object(
    'skipped', false,
    'target_date', v_target_date,
    'cairo_hour', v_cairo_hour,
    'routine_inserted', v_routine_inserted,
    'carried_over', v_carried_inserted,
    'scheduled_sudden_inserted', v_sudden_inserted
  );
end;
$$;

revoke all on function public.run_daily_rollover(date, boolean) from public, anon, authenticated;
grant execute on function public.run_daily_rollover(date, boolean) to service_role;

-- -----------------------------------------------------------------------------
-- 12. Restrict ensure_day_logs(p_date) to service_role ONLY
--     Clients NEVER generate routine tasks as a fallback; all daily instance
--     creation runs strictly on the server via pg_cron -> run_daily_rollover().
-- -----------------------------------------------------------------------------
create or replace function public.ensure_day_logs(p_date date default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.work_date(now());
  v_target_date date := coalesce(p_date, v_today);
  v_summary jsonb;
begin
  if v_target_date < v_today then
    return 0;
  end if;

  if v_target_date = v_today then
    v_summary := public.run_daily_rollover(v_target_date, true);
    return coalesce((v_summary ->> 'routine_inserted')::integer, 0)
         + coalesce((v_summary ->> 'carried_over')::integer, 0)
         + coalesce((v_summary ->> 'scheduled_sudden_inserted')::integer, 0);
  end if;

  return 0;
end;
$$;

revoke all on function public.ensure_day_logs(date) from public, anon, authenticated;
grant execute on function public.ensure_day_logs(date) to service_role;

-- -----------------------------------------------------------------------------
-- 13. TWO-STAGE LATE-TASK NOTIFICATIONS RPC: public.claim_late_task_notifications()
--     Called every 5 minutes by /api/cron/late-tasks (uses partial indexes).
--     - Stage 1 (at due_at): notify assignee (or whole team directly if is_general)
--     - Stage 2 (at due_at + 1 hour, still open): escalate to whole team
--     - Stops immediately when status is 'done' or 'cancelled'
--     - Ignores future work days (log_date > public.work_date(now()))
-- -----------------------------------------------------------------------------
create or replace function public.claim_late_task_notifications()
returns table (
  task_id uuid,
  log_date date,
  list text,
  title_snapshot text,
  owner_id smallint,
  owner_user_id uuid,
  is_general boolean,
  due_at timestamptz,
  stage text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.work_date(now());
begin
  perform set_config('app.internal_task_sync', '1', true);

  return query
  with stage1_general as (
    update public.task_logs tl
       set notified_assignee_at = now(),
           notified_team_at = now()
      from public.tasks t
     where tl.task_id = t.id
       and t.is_active = true
       and tl.log_date <= v_today
       and tl.status in ('todo', 'doing')
       and tl.is_general = true
       and tl.due_at is not null
       and tl.due_at <= now()
       and tl.notified_team_at is null
    returning
      tl.task_id,
      tl.log_date,
      tl.list::text,
      tl.title_snapshot,
      tl.owner_id,
      tl.is_general,
      tl.due_at,
      'general_team'::text as stage
  ),
  stage2_escalation as (
    update public.task_logs tl
       set notified_assignee_at = coalesce(tl.notified_assignee_at, now()),
           notified_team_at = now()
      from public.tasks t
     where tl.task_id = t.id
       and t.is_active = true
       and tl.log_date <= v_today
       and tl.status in ('todo', 'doing')
       and tl.is_general = false
       and tl.due_at is not null
       and tl.due_at <= (now() - interval '1 hour')
       and tl.notified_team_at is null
    returning
      tl.task_id,
      tl.log_date,
      tl.list::text,
      tl.title_snapshot,
      case
        when tl.list = 'dean' then coalesce(
          tl.owner_id,
          (select d.member_id from public.dean_day_assignments d where d.day = tl.log_date)
        )
        else tl.owner_id
      end as owner_id,
      tl.is_general,
      tl.due_at,
      'team_escalation'::text as stage
  ),
  stage1_assignee as (
    update public.task_logs tl
       set notified_assignee_at = now()
      from public.tasks t
     where tl.task_id = t.id
       and t.is_active = true
       and tl.log_date <= v_today
       and tl.status in ('todo', 'doing')
       and tl.is_general = false
       and tl.due_at is not null
       and tl.due_at <= now()
       and tl.notified_assignee_at is null
       and not exists (
         select 1 from stage2_escalation s2
          where s2.task_id = tl.task_id and s2.log_date = tl.log_date
       )
    returning
      tl.task_id,
      tl.log_date,
      tl.list::text,
      tl.title_snapshot,
      case
        when tl.list = 'dean' then coalesce(
          tl.owner_id,
          (select d.member_id from public.dean_day_assignments d where d.day = tl.log_date)
        )
        else tl.owner_id
      end as owner_id,
      tl.is_general,
      tl.due_at,
      'assignee'::text as stage
  ),
  combined as (
    select * from stage1_general
    union all
    select * from stage2_escalation
    union all
    select * from stage1_assignee
  )
  select
    c.task_id,
    c.log_date,
    c.list,
    c.title_snapshot,
    c.owner_id,
    m.auth_user_id as owner_user_id,
    c.is_general,
    c.due_at,
    c.stage
  from combined c
  left join public.members m on m.id = c.owner_id;

  perform set_config('app.internal_task_sync', '0', true);
end;
$$;

revoke all on function public.claim_late_task_notifications() from public, anon, authenticated;
grant execute on function public.claim_late_task_notifications() to service_role;

-- Update claim_due_reminders() to avoid double-notifying tasks already handled by
-- the two-stage claim_late_task_notifications() job (keeps note reminders intact)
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
  with claimed_notes as (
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
  from claimed_notes c
  left join public.members m on m.id = c.owner_member_id;
end;
$$;

revoke all on function public.claim_due_reminders() from public, anon, authenticated;
grant execute on function public.claim_due_reminders() to service_role;

-- -----------------------------------------------------------------------------
-- 14. PG_CRON SCHEDULES
--     Job #1: Daily Rollover ('0 0,23 * * *' — fires at BOTH 23:00 UTC and 00:00 UTC)
--             - Summer DST (Cairo UTC+3): 2:00 AM Cairo = 23:00 UTC -> runs;
--               at 00:00 UTC (3:00 AM Cairo) -> exits immediately.
--             - Winter (Cairo UTC+2): 2:00 AM Cairo = 00:00 UTC -> runs;
--               at 23:00 UTC (1:00 AM Cairo) -> exits immediately.
--             - Target work date is computed as work_date(now() + interval '5 minutes')
--               to protect against a few seconds of clock drift around 02:00 AM.
--             - No seasonal schedule changes are ever needed.
--
--             Manual testing in Supabase SQL Editor:
--               1) Test the hour-2 guard (exits with skipped=true outside 2 AM Cairo):
--                    select public.run_daily_rollover();
--               2) Force-run rollover immediately for today's work day (idempotent):
--                    select public.run_daily_rollover(public.work_date(now() + interval '5 minutes'), true);
--               3) Force-run for any specific date (idempotent):
--                    select public.run_daily_rollover('2026-12-01', true);
--
--     Job #2: Late Tasks Push Check — runs every 5 minutes via pg_net
--             BEFORE ENABLING JOB #2: replace YOUR_VERCEL_DOMAIN and YOUR_CRON_SECRET
-- -----------------------------------------------------------------------------
select cron.unschedule('agenda-ensure-day-logs-cairo-midnight')
where exists (
  select 1 from cron.job where jobname = 'agenda-ensure-day-logs-cairo-midnight'
);

select cron.unschedule('agenda-daily-rollover')
where exists (
  select 1 from cron.job where jobname = 'agenda-daily-rollover'
);

-- DST-proof schedule: runs at both 23:00 UTC and 00:00 UTC; function exits immediately unless Cairo hour = 2
select cron.schedule(
  'agenda-daily-rollover',
  '0 0,23 * * *',
  $$
  select public.run_daily_rollover();
  $$
);

-- 5-Minute Late-Task Notification Dispatcher (uncomment & replace placeholders when deploying)
-- select cron.unschedule('agenda-late-tasks-every-5min')
-- where exists (
--   select 1 from cron.job where jobname = 'agenda-late-tasks-every-5min'
-- );
-- select cron.schedule(
--   'agenda-late-tasks-every-5min',
--   '*/5 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://YOUR_VERCEL_DOMAIN/api/cron/late-tasks',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer YOUR_CRON_SECRET'
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
