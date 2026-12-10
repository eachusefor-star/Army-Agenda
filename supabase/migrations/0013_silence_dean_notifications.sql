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
