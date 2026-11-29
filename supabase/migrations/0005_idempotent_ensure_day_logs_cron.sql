-- =============================================================================
-- أجندة اليوم — Migration 0005: Fully Idempotent ensure_day_logs + Cairo Midnight pg_cron
-- - Guarantees zero duplicate rows even under repeated or concurrent invocations
-- - Defaults p_date to current Africa/Cairo calendar date when omitted
-- - Schedules pg_cron to execute at exact 00:00 Africa/Cairo year-round
--   (handles both Egypt Standard Time UTC+2 and Daylight Saving Time UTC+3)
-- =============================================================================

create extension if not exists pg_cron with schema extensions;

-- 1. Guarantee composite uniqueness on (task_id, log_date) without duplicating existing PK
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.task_logs'::regclass
      and contype in ('p', 'u')
  ) then
    create unique index if not exists uq_task_logs_task_id_log_date
      on public.task_logs (task_id, log_date);
  end if;
end
$$;

-- 2. Fully idempotent, concurrency-safe ensure_day_logs
create or replace function public.ensure_day_logs(p_date date default null)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_target_date date := coalesce(p_date, (now() at time zone 'Africa/Cairo')::date);
  v_inserted_count integer := 0;
begin
  -- Serialize concurrent calls for the same calendar day within the transaction
  perform pg_advisory_xact_lock(hashtext('ensure_day_logs:' || v_target_date::text));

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
    v_target_date,
    t.list,
    t.title,
    t.owner_id,
    'todo'::public.task_status_type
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
  return v_inserted_count;
end;
$$;

revoke all on function public.ensure_day_logs(date) from public, anon;
grant execute on function public.ensure_day_logs(date) to authenticated, service_role;

-- 3. Schedule automatic execution at exact 00:00 Africa/Cairo (handles DST UTC+2 / UTC+3)
select cron.unschedule('agenda-ensure-day-logs-cairo-midnight')
where exists (
  select 1 from cron.job where jobname = 'agenda-ensure-day-logs-cairo-midnight'
);

select cron.schedule(
  'agenda-ensure-day-logs-cairo-midnight',
  '0 21,22 * * *',
  $$
  select case
    when extract(hour from (now() at time zone 'Africa/Cairo')) = 0
    then public.ensure_day_logs((now() at time zone 'Africa/Cairo')::date)
  end;
  $$
);
