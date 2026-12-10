-- ============================================================================
-- Migration 0013: Silence Dean Reception ('dean') Alarms & Late Escalations
-- Dean Reception is an optional organizational checklist and must NEVER
-- generate late-task alarms, reminders, or team escalations.
-- Notes reminders and Daily Tasks notifications remain 100% active.
-- ============================================================================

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
       and tl.list = 'daily'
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
       and tl.list = 'daily'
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
      tl.owner_id,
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
       and tl.list = 'daily'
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
      tl.owner_id,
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

-- Also ensure claim_due_reminders() ignores Dean Reception ('dean') tasks
-- while keeping Daily Tasks and Notes reminders 100% active.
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
       and t.list <> 'dean'
       and t.remind_at is not null
       and t.remind_at <= now()
       and t.reminder_sent_at is null
    returning
      'task'::text as entity_type,
      t.id as entity_id,
      t.title as title,
      t.list::text as list,
      t.owner_id as owner_member_id,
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
