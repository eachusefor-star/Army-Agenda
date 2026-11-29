-- =============================================================================
-- أجندة اليوم — Migration 0002: Web Push Subscriptions (Background Notifications)
-- Run this in Supabase SQL Editor if you already applied 0001_init.sql.
-- Enables OS push notifications across all team devices even when the app is closed.
-- =============================================================================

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

-- Strict Row Level Security: authenticated & service_role ONLY (zero anon access)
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
