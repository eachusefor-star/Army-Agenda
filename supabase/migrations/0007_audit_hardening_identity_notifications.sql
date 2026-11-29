-- =============================================================================
-- أجندة اليوم — Migration 0007: End-to-End Security, Identity & Push Hardening
-- Fully idempotent & non-destructive (preserves all existing user data & links):
--   1. Non-destructively syncs public.profiles <-> public.members without deleting links
--   2. Locks public.members to SELECT-only for authenticated clients
--   3. Enforces strict 1-to-1 bidirectional constraints between auth.users, profiles, members
--   4. Prevents claiming/stealing an already-linked team member (MEMBER_ALREADY_LINKED)
--   5. Enforces server-derived created_by_user_id = auth.uid() on tasks & notes
--   6. Restricts authenticated updates on public.notifications to read_at ONLY
--   7. Adds skip_reason column to push_delivery_logs & index for 24h push safety-net
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Non-Destructive Sync: Align public.profiles with public.members
--    (Preserves every existing members.auth_user_id link; clears only conflicting
--     stale profiles.member_id pointers before enforcing 1-to-1 uniqueness.)
-- -----------------------------------------------------------------------------
do $$
begin
  perform set_config('app.internal_member_sync', '1', true);

  -- Clear any profiles.member_id that disagrees with members.auth_user_id
  -- (e.g., if a profile pointed to a member now owned by a different user)
  update public.profiles p
     set member_id = null,
         updated_at = now()
   where p.member_id is not null
     and not exists (
       select 1
         from public.members m
        where m.id = p.member_id
          and m.auth_user_id = p.user_id
     );

  -- Ensure every user linked in public.members has a matching public.profiles row
  insert into public.profiles (user_id, display_name, email, avatar_initial, member_id)
  select
    u.id,
    m.name,
    u.email,
    left(m.name, 1),
    m.id
  from public.members m
  join auth.users u on u.id = m.auth_user_id
  where m.auth_user_id is not null
  on conflict (user_id) do update
  set
    member_id = excluded.member_id,
    display_name = excluded.display_name,
    avatar_initial = excluded.avatar_initial,
    email = coalesce(excluded.email, public.profiles.email),
    updated_at = now();

  perform set_config('app.internal_member_sync', '0', true);
end
$$;

-- Enforce strict 1-to-1 partial unique indexes in both directions
create unique index if not exists uq_members_auth_user_id
  on public.members (auth_user_id)
  where auth_user_id is not null;

create unique index if not exists uq_profiles_member_id
  on public.profiles (member_id)
  where member_id is not null;

-- -----------------------------------------------------------------------------
-- 2. Lock Down public.members RLS (SELECT-Only for Authenticated Clients)
--    Fixes overly permissive authenticated_members_all (FOR ALL) from 0001_init.
-- -----------------------------------------------------------------------------
revoke all on table public.members from public, anon, authenticated;
alter table public.members enable row level security;
grant select on table public.members to authenticated;
grant all on table public.members to service_role;

drop policy if exists "authenticated_members_all" on public.members;
drop policy if exists "authenticated_select_members" on public.members;

create policy "authenticated_select_members"
  on public.members
  for select
  to authenticated
  using (true);

-- -----------------------------------------------------------------------------
-- 3. Protect public.profiles.member_id from Direct Client Tampering
--    Clients must use bind_member_to_current_user() so both tables always agree.
-- -----------------------------------------------------------------------------
create or replace function public.protect_profile_member_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_internal boolean := current_setting('app.internal_member_sync', true) = '1';
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (auth.uid() is null and current_user in ('postgres', 'supabase_admin'));
begin
  if v_internal or v_is_service then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.member_id is not null then
      raise exception 'FORBIDDEN_FIELD: member_id must be linked via bind_member_to_current_user().'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.member_id is distinct from old.member_id then
      raise exception 'FORBIDDEN_FIELD: member_id must be linked via bind_member_to_current_user().'
        using errcode = '42501';
    end if;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_profile_member_id on public.profiles;
create trigger trg_protect_profile_member_id
  before insert or update on public.profiles
  for each row
  execute function public.protect_profile_member_id();

-- Ensure handle_new_auth_user sets app.internal_member_sync so profile creation succeeds
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_requested_member_id smallint := null;
  v_bound_member_id smallint := null;
  v_member_name text := null;
  v_display_name text;
begin
  perform set_config('app.internal_member_sync', '1', true);

  begin
    if nullif(trim(new.raw_user_meta_data ->> 'member_id'), '') is not null then
      v_requested_member_id := (new.raw_user_meta_data ->> 'member_id')::smallint;
    end if;
  exception when others then
    v_requested_member_id := null;
  end;

  if v_requested_member_id is not null then
    -- Only auto-bind if that member exists and is currently unbound (never steal!)
    update public.members
       set auth_user_id = new.id
     where id = v_requested_member_id
       and auth_user_id is null
    returning id, name into v_bound_member_id, v_member_name;
  end if;

  v_display_name := coalesce(
    v_member_name,
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'عضو'
  );

  insert into public.profiles (user_id, display_name, email, avatar_initial, member_id)
  values (new.id, v_display_name, new.email, left(v_display_name, 1), v_bound_member_id)
  on conflict (user_id) do update
  set
    display_name = excluded.display_name,
    email = excluded.email,
    avatar_initial = excluded.avatar_initial,
    member_id = coalesce(excluded.member_id, public.profiles.member_id),
    updated_at = now();

  perform set_config('app.internal_member_sync', '0', true);
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Harden bind_member_to_current_user(): Strictly Prevent Member Hijacking
--    - Rejects linking to a member already linked to a different auth_user_id
--    - Keeps public.members.auth_user_id and public.profiles.member_id in sync
-- -----------------------------------------------------------------------------
create or replace function public.bind_member_to_current_user(p_member_id smallint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_member_name text;
  v_existing_owner uuid;
  v_fallback_name text;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Serialize concurrent linking requests
  perform pg_advisory_xact_lock(hashtext('bind_member_to_current_user'));
  perform set_config('app.internal_member_sync', '1', true);

  select email into v_email from auth.users where id = v_uid;
  v_fallback_name := coalesce(nullif(split_part(coalesce(v_email, ''), '@', 1), ''), 'عضو');

  if p_member_id is null then
    -- Allow user to unlink ONLY their own linked member
    update public.members
       set auth_user_id = null
     where auth_user_id = v_uid;

    insert into public.profiles (user_id, display_name, email, avatar_initial, member_id)
    values (v_uid, v_fallback_name, v_email, left(v_fallback_name, 1), null)
    on conflict (user_id) do update
    set
      member_id = null,
      display_name = v_fallback_name,
      avatar_initial = left(v_fallback_name, 1),
      email = v_email,
      updated_at = now();

    perform set_config('app.internal_member_sync', '0', true);
    return;
  end if;

  -- Lock target member row and verify availability
  select name, auth_user_id
    into v_member_name, v_existing_owner
    from public.members
   where id = p_member_id
   for update;

  if v_member_name is null then
    perform set_config('app.internal_member_sync', '0', true);
    raise exception 'Invalid team member ID' using errcode = '22023';
  end if;

  if v_existing_owner is not null and v_existing_owner <> v_uid then
    perform set_config('app.internal_member_sync', '0', true);
    raise exception 'MEMBER_ALREADY_LINKED: This team member is already linked to another account.'
      using errcode = '23505';
  end if;

  -- Detach any previous member linked to THIS user (never touches another user!)
  update public.members
     set auth_user_id = null
   where auth_user_id = v_uid
     and id <> p_member_id;

  -- Bind chosen available member to current auth user
  update public.members
     set auth_user_id = v_uid
   where id = p_member_id;

  insert into public.profiles (user_id, display_name, email, avatar_initial, member_id)
  values (v_uid, v_member_name, v_email, left(v_member_name, 1), p_member_id)
  on conflict (user_id) do update
  set
    member_id = p_member_id,
    display_name = v_member_name,
    avatar_initial = left(v_member_name, 1),
    email = v_email,
    updated_at = now();

  perform set_config('app.internal_member_sync', '0', true);
end;
$$;

revoke all on function public.bind_member_to_current_user(smallint) from public, anon;
grant execute on function public.bind_member_to_current_user(smallint) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Enforce Server-Derived created_by_user_id = auth.uid() on tasks & notes
--    Never trust client-supplied user_id columns.
-- -----------------------------------------------------------------------------
create or replace function public.enforce_server_created_by_user_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (v_uid is null and current_user in ('postgres', 'supabase_admin'));
begin
  if v_is_service then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.created_by_user_id := v_uid;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    new.created_by_user_id := old.created_by_user_id;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_tasks_enforce_created_by on public.tasks;
create trigger trg_tasks_enforce_created_by
  before insert or update on public.tasks
  for each row
  execute function public.enforce_server_created_by_user_id();

drop trigger if exists trg_notes_enforce_created_by on public.notes;
create trigger trg_notes_enforce_created_by
  before insert or update on public.notes
  for each row
  execute function public.enforce_server_created_by_user_id();

-- -----------------------------------------------------------------------------
-- 6. Restrict Authenticated Updates on public.notifications to read_at ONLY
--    Prevents clients from tampering with title, body, url, user_id, push_sent_at.
-- -----------------------------------------------------------------------------
create or replace function public.restrict_notification_client_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (auth.uid() is null and current_user in ('postgres', 'supabase_admin'));
begin
  if v_is_service then
    return new;
  end if;

  if (new.id is distinct from old.id)
     or (new.user_id is distinct from old.user_id)
     or (new.type is distinct from old.type)
     or (new.title is distinct from old.title)
     or (new.body is distinct from old.body)
     or (new.url is distinct from old.url)
     or (new.entity_type is distinct from old.entity_type)
     or (new.entity_id is distinct from old.entity_id)
     or (new.created_by is distinct from old.created_by)
     or (new.push_sent_at is distinct from old.push_sent_at)
     or (new.created_at is distinct from old.created_at) then
    raise exception 'FORBIDDEN_FIELD: Only read_at can be updated on notifications.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_restrict_notification_client_update on public.notifications;
create trigger trg_restrict_notification_client_update
  before update on public.notifications
  for each row
  execute function public.restrict_notification_client_update();

-- -----------------------------------------------------------------------------
-- 7. Push Delivery Observability & 24h Safety-Net Index
--    Adds skip_reason column for explicit logging of skipped push attempts
--    ('no_devices', 'quiet_hours', 'disabled_preference', etc.).
-- -----------------------------------------------------------------------------
alter table public.push_delivery_logs
  add column if not exists skip_reason text null;

create index if not exists idx_notifications_unsent_recent
  on public.notifications (created_at asc)
  where push_sent_at is null;

create index if not exists idx_push_delivery_logs_notif_skip
  on public.push_delivery_logs (notification_id, skip_reason)
  where notification_id is not null;

-- -----------------------------------------------------------------------------
-- 8. Ensure pg_cron Cairo Midnight Job Uses cron.schedule Without cron.job.jobname
--    (Safe no-op if pg_cron extension is not installed or restricted)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule(
      'agenda-ensure-day-logs-cairo-midnight',
      '0 21,22 * * *',
      $cron$
      select case
        when extract(hour from (now() at time zone 'Africa/Cairo')) = 0
        then public.ensure_day_logs((now() at time zone 'Africa/Cairo')::date)
      end;
      $cron$
    );
  end if;
exception when others then
  raise notice 'Skipping pg_cron schedule update: %', sqlerrm;
end
$$;
