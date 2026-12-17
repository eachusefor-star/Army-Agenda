-- =============================================================================
-- أجندة اليوم — Migration 0014:
-- Alarm-Style Weekly Repeat Days (`repeat_days`) on `public.tasks`
--
-- Day-of-week numbering matches PostgreSQL `extract(dow from date)` and JS
-- `Date.prototype.getUTCDay()`:
--   0 = Sunday (الأحد)
--   1 = Monday (الإثنين)
--   2 = Tuesday (الثلاثاء)
--   3 = Wednesday (الأربعاء)
--   4 = Thursday (الخميس)
--   5 = Friday (الجمعة)
--   6 = Saturday (السبت)
--
-- Semantics:
--   - `repeat_days IS NULL`:
--       * routine tasks -> every day of the week (all 7 days, backward-compatible)
--       * sudden tasks  -> one-time task on `work_date` (carries over if open)
--   - `repeat_days` = non-empty subset of [0..6]:
--       * task spawns automatically at 02:00 AM Cairo rollover ONLY on matching weekdays
--
-- Fully idempotent & safe to re-run. Preserves all existing tasks, logs, and rules.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Add `repeat_days smallint[]` to `public.tasks`
-- -----------------------------------------------------------------------------
alter table public.tasks
  add column if not exists repeat_days smallint[] null;

alter table public.tasks
  drop constraint if exists chk_tasks_repeat_days;

alter table public.tasks
  add constraint chk_tasks_repeat_days
  check (
    repeat_days is null
    or (
      cardinality(repeat_days) between 1 and 7
      and repeat_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]
    )
  );

-- -----------------------------------------------------------------------------
-- 2. Immutable helper: checks whether a date matches `repeat_days`
-- -----------------------------------------------------------------------------
create or replace function public.task_matches_repeat_day(
  p_repeat_days smallint[],
  p_target_date date
)
returns boolean
language sql
immutable
as $$
  select p_repeat_days is null
      or cardinality(p_repeat_days) = 0
      or (extract(dow from p_target_date)::smallint = any(p_repeat_days));
$$;

grant execute on function public.task_matches_repeat_day(smallint[], date) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Update `enforce_task_completion_ownership()` to account for `repeat_days`
-- -----------------------------------------------------------------------------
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
      and new.repeat_days is not distinct from old.repeat_days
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
            'repeat_days', old.repeat_days,
            'is_active', old.is_active
          ),
          jsonb_build_object(
            'title', new.title,
            'list', new.list,
            'owner_id', new.owner_id,
            'is_general', new.is_general,
            'task_type', new.task_type,
            'work_date', new.work_date,
            'repeat_days', new.repeat_days,
            'is_active', new.is_active
          )
        );
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Update `convert_note_to_task(...)` to accept optional `p_repeat_days`
-- -----------------------------------------------------------------------------
drop function if exists public.convert_note_to_task(
  uuid, public.task_list_type, text, text, boolean, smallint, date, timestamptz
);

create or replace function public.convert_note_to_task(
  p_note_id uuid,
  p_list public.task_list_type default 'daily',
  p_title text default null,
  p_task_type text default 'sudden',
  p_is_general boolean default false,
  p_owner_id smallint default null,
  p_work_date date default null,
  p_due_at timestamptz default null,
  p_repeat_days smallint[] default null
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
  v_repeat_days smallint[] := case
    when p_repeat_days is null or cardinality(p_repeat_days) = 0 or cardinality(p_repeat_days) >= 7 then null
    else p_repeat_days
  end;
  v_task_owner_id smallint;
  v_log_owner_id smallint;
  v_next_pos integer := 0;
  v_new_task_id uuid;
  v_first_log_date date := v_target_date;
  v_offset integer;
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

  -- If custom repeat_days are set and v_target_date does not match, schedule the first instance on the next matching day
  if v_repeat_days is not null and not public.task_matches_repeat_day(v_repeat_days, v_target_date) then
    for v_offset in 1..6 loop
      if public.task_matches_repeat_day(v_repeat_days, v_target_date + v_offset) then
        v_first_log_date := v_target_date + v_offset;
        exit;
      end if;
    end loop;
  end if;

  if p_list = 'dean' then
    v_task_owner_id := null;
    v_log_owner_id := public.ensure_dean_day_assignment(v_first_log_date);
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
    work_date,
    repeat_days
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
    v_target_date,
    v_repeat_days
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
    v_first_log_date,
    p_list,
    v_title,
    v_log_owner_id,
    'todo',
    v_task_type,
    v_is_general,
    case
      when p_due_at is null then null
      when v_first_log_date <> v_target_date then public.map_due_time_to_work_date(p_due_at, v_first_log_date)
      else p_due_at
    end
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
    v_first_log_date,
    p_list,
    v_title,
    v_log_owner_id,
    v_task_type,
    v_is_general,
    p_due_at;
end;
$$;

revoke all on function public.convert_note_to_task(
  uuid, public.task_list_type, text, text, boolean, smallint, date, timestamptz, smallint[]
) from public, anon;

grant execute on function public.convert_note_to_task(
  uuid, public.task_list_type, text, text, boolean, smallint, date, timestamptz, smallint[]
) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Update `run_daily_rollover()` to respect `repeat_days` for both routine
--    and optionally-repeating sudden tasks
-- -----------------------------------------------------------------------------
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

  -- B) Fresh 'todo' instances for active ROUTINE tasks whose start date has arrived
  --    AND whose `repeat_days` include v_target_date's day of week (NULL = all 7 days)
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
    and public.task_matches_repeat_day(t.repeat_days, v_target_date)
    and not exists (
      select 1
      from public.task_logs existing
      where existing.task_id = t.id
        and existing.log_date = v_target_date
    )
  on conflict (task_id, log_date) do nothing;

  get diagnostics v_routine_inserted = row_count;

  -- C) Active SUDDEN tasks explicitly scheduled for v_target_date, OR repeating on v_target_date's weekday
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
    case
      when t.remind_at is null then null
      when t.repeat_days is not null
        then public.map_due_time_to_work_date(t.remind_at, v_target_date)
      else t.remind_at
    end as due_at
  from public.tasks t
  where t.is_active = true
    and t.task_type = 'sudden'
    and (
      t.work_date = v_target_date
      or (
        t.repeat_days is not null
        and t.work_date <= v_target_date
        and public.task_matches_repeat_day(t.repeat_days, v_target_date)
      )
    )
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
