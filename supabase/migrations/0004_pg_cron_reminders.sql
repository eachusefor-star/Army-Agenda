-- =============================================================================
-- أجندة اليوم — Migration 0004: 1-Minute Server-Side Reminder Cron (Supabase pg_cron)
-- Works on Supabase Free Tier (runs every minute — zero browser timers needed!).
--
-- BEFORE RUNNING:
--   1. Replace YOUR_VERCEL_DOMAIN with your deployed Vercel domain (e.g. my-agenda.vercel.app)
--   2. Replace YOUR_CRON_SECRET with the exact CRON_SECRET env var set in Vercel
-- =============================================================================

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

-- Remove previous schedule if re-running
select cron.unschedule('agenda-due-reminders-every-minute')
where exists (
  select 1 from cron.job where jobname = 'agenda-due-reminders-every-minute'
);

-- Call Vercel's idempotent /api/cron/reminders endpoint every minute
select cron.schedule(
  'agenda-due-reminders-every-minute',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR_VERCEL_DOMAIN/api/cron/reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer YOUR_CRON_SECRET'
    ),
    body := '{}'::jsonb
  );
  $$
);
