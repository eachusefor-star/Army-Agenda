-- =============================================================================
-- أجندة اليوم — Migration 0003: Server-Side Web Push Notification Architecture
-- Strict per-user RLS on push_subscriptions, notifications,
-- notification_preferences, push_delivery_logs; remind_at / reminder_sent_at on
-- tasks & notes; atomic idempotent claim_due_reminders() RPC; and member->user
-- identity binding so mentions & assignments resolve by auth.users(id) UUID.
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Link fixed team members (1..4) to Supabase Auth users (auth.users.id)
-- -----------------------------------------------------------------------------
alter table public.members
  add column if not exists auth_user_id uuid unique references auth.users(id) on delete set null;

create index if not exists idx_members_auth_user_id
  on public.members (auth_user_id);

-- Authenticated user can claim/switch their team member identity
create or replace function public.bind_member_to_current_user(p_member_id smallint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_member_id is null then
    update public.members
       set auth_user_id = null
     where auth_user_id = v_uid;
    return;
  end if;

  -- Detach previous member linked to this user
  update public.members
     set auth_user_id = null
   where auth_user_id = v_uid
     and id <> p_member_id;

  -- Bind chosen member to current auth user
  update public.members
     set auth_user_id = v_uid
   where id = p_member_id;
end;
$$;

revoke all on function public.bind_member_to_current_user(smallint) from public, anon;
grant execute on function public.bind_member_to_current_user(smallint) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Add reminder timestamps & creator user_id to existing tasks & notes tables
-- -----------------------------------------------------------------------------
alter table public.tasks
  add column if not exists remind_at timestamptz null,
  add column if not exists reminder_sent_at timestamptz null,
  add column if not exists created_by_user_id uuid null references auth.users(id) on delete set null;

alter table public.notes
  add column if not exists remind_at timestamptz null,
  add column if not exists reminder_sent_at timestamptz null,
  add column if not exists created_by_user_id uuid null references auth.users(id) on delete set null;

create index if not exists idx_tasks_due_reminders
  on public.tasks (remind_at)
  where remind_at is not null and reminder_sent_at is null and is_active = true;

create index if not exists idx_notes_due_reminders
  on public.notes (remind_at)
  where remind_at is not null and reminder_sent_at is null and archived_at is null;

-- -----------------------------------------------------------------------------
-- 3. push_subscriptions (multiple devices per user; strict per-user RLS)
--    Rebuilds earlier legacy table if it lacked user_id.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'push_subscriptions'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'push_subscriptions' and column_name = 'user_id'
  ) then
    drop table public.push_subscriptions;
  end if;
end
$$;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_user_id
  on public.push_subscriptions (user_id);

revoke all on table public.push_subscriptions from public, anon;
alter table public.push_subscriptions enable row level security;
grant select, insert, update, delete on table public.push_subscriptions to authenticated, service_role;

drop policy if exists "authenticated_push_subscriptions_all" on public.push_subscriptions;
drop policy if exists "users_select_own_push_subscriptions" on public.push_subscriptions;
drop policy if exists "users_insert_own_push_subscriptions" on public.push_subscriptions;
drop policy if exists "users_update_own_push_subscriptions" on public.push_subscriptions;
drop policy if exists "users_delete_own_push_subscriptions" on public.push_subscriptions;

create policy "users_select_own_push_subscriptions"
  on public.push_subscriptions for select to authenticated
  using (auth.uid() = user_id);

create policy "users_insert_own_push_subscriptions"
  on public.push_subscriptions for insert to authenticated
  with check (auth.uid() = user_id);

create policy "users_update_own_push_subscriptions"
  on public.push_subscriptions for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users_delete_own_push_subscriptions"
  on public.push_subscriptions for delete to authenticated
  using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 4. notifications (targeted per recipient user_id; read/update own rows only)
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('reminder', 'mention', 'assignment', 'general')),
  title text not null,
  body text not null,
  url text not null default '/',
  entity_type text null,
  entity_id text null,
  created_by uuid null references auth.users(id) on delete set null,
  read_at timestamptz null,
  push_sent_at timestamptz null,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_created
  on public.notifications (user_id, created_at desc);

create index if not exists idx_notifications_user_unread
  on public.notifications (user_id)
  where read_at is null;

revoke all on table public.notifications from public, anon;
alter table public.notifications enable row level security;
grant select, update on table public.notifications to authenticated;
grant select, insert, update, delete on table public.notifications to service_role;

drop policy if exists "users_select_own_notifications" on public.notifications;
drop policy if exists "users_update_own_notifications" on public.notifications;

create policy "users_select_own_notifications"
  on public.notifications for select to authenticated
  using (auth.uid() = user_id);

create policy "users_update_own_notifications"
  on public.notifications for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 5. notification_preferences (per-user toggles & optional quiet hours)
-- -----------------------------------------------------------------------------
create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reminders_enabled boolean not null default true,
  mentions_enabled boolean not null default true,
  assignments_enabled boolean not null default true,
  quiet_hours_start time null,
  quiet_hours_end time null,
  updated_at timestamptz not null default now()
);

revoke all on table public.notification_preferences from public, anon;
alter table public.notification_preferences enable row level security;
grant select, insert, update on table public.notification_preferences to authenticated;
grant select, insert, update, delete on table public.notification_preferences to service_role;

drop policy if exists "users_select_own_notification_preferences" on public.notification_preferences;
drop policy if exists "users_insert_own_notification_preferences" on public.notification_preferences;
drop policy if exists "users_update_own_notification_preferences" on public.notification_preferences;

create policy "users_select_own_notification_preferences"
  on public.notification_preferences for select to authenticated
  using (auth.uid() = user_id);

create policy "users_insert_own_notification_preferences"
  on public.notification_preferences for insert to authenticated
  with check (auth.uid() = user_id);

create policy "users_update_own_notification_preferences"
  on public.notification_preferences for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 6. push_delivery_logs (server-side monitoring log of every push attempt)
-- -----------------------------------------------------------------------------
create table if not exists public.push_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid null references public.notifications(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  endpoint_host text null,
  success boolean not null,
  status_code integer null,
  error_message text null,
  created_at timestamptz not null default now()
);

create index if not exists idx_push_delivery_logs_user_created
  on public.push_delivery_logs (user_id, created_at desc);

revoke all on table public.push_delivery_logs from public, anon;
alter table public.push_delivery_logs enable row level security;
grant select on table public.push_delivery_logs to authenticated;
grant select, insert, update, delete on table public.push_delivery_logs to service_role;

drop policy if exists "users_select_own_push_delivery_logs" on public.push_delivery_logs;
create policy "users_select_own_push_delivery_logs"
  on public.push_delivery_logs for select to authenticated
  using (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 7. Idempotent Atomic Reminder Claim RPC (called ONLY by service_role cron)
--    Atomically sets reminder_sent_at = now() inside UPDATE ... RETURNING so
--    concurrent/overlapping cron runs NEVER send the same reminder twice.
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

-- -----------------------------------------------------------------------------
-- 8. Enable Supabase Realtime on public.notifications for in-app Notification Center
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
    ) then
      alter publication supabase_realtime add table public.notifications;
    end if;
  end if;
end
$$;
