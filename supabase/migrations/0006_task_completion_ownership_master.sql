-- =============================================================================
-- أجندة اليوم — Migration 0006:
-- Server-Enforced Task Completion Ownership, Permanent Cross-Day Lock,
-- Individual User Profiles, Master Admin Role, and Immutable Audit Logs
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Individual User Profiles (linked to auth.users & team member 1..4)
--    Provides display_name resolution with automatic email-prefix fallback.
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  email text null,
  avatar_initial text null,
  member_id smallint unique null references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_member_id
  on public.profiles (member_id);

revoke all on table public.profiles from public, anon;
alter table public.profiles enable row level security;
grant select, insert, update on table public.profiles to authenticated;
grant all on table public.profiles to service_role;

drop policy if exists "authenticated_select_profiles" on public.profiles;
drop policy if exists "users_insert_own_profile" on public.profiles;
drop policy if exists "users_update_own_profile" on public.profiles;

create policy "authenticated_select_profiles"
  on public.profiles for select to authenticated
  using (true);

create policy "users_insert_own_profile"
  on public.profiles for insert to authenticated
  with check (auth.uid() = user_id);

create policy "users_update_own_profile"
  on public.profiles for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Backfill profiles for any already-existing auth.users
insert into public.profiles (user_id, display_name, email, avatar_initial, member_id)
select
  u.id,
  coalesce(
    m.name,
    nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'عضو'
  ) as display_name,
  u.email,
  left(
    coalesce(
      m.name,
      nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
      nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
      'ع'
    ),
    1
  ) as avatar_initial,
  m.id as member_id
from auth.users u
left join public.members m on m.auth_user_id = u.id
on conflict (user_id) do update
set
  email = excluded.email,
  member_id = coalesce(public.profiles.member_id, excluded.member_id),
  display_name = coalesce(nullif(trim(public.profiles.display_name), ''), excluded.display_name),
  updated_at = now();

-- Auto-create profile (and bind requested member_id if available) on new signup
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
  begin
    if nullif(trim(new.raw_user_meta_data ->> 'member_id'), '') is not null then
      v_requested_member_id := (new.raw_user_meta_data ->> 'member_id')::smallint;
    end if;
  exception when others then
    v_requested_member_id := null;
  end;

  if v_requested_member_id is not null then
    -- Only auto-bind if that member exists and is currently unbound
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

  return new;
end;
$$;

drop trigger if exists trg_auth_users_handle_new_user on auth.users;
create trigger trg_auth_users_handle_new_user
  after insert on auth.users
  for each row
  execute function public.handle_new_auth_user();

-- Keep bind_member_to_current_user synced with public.profiles as well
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
  v_fallback_name text;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select email into v_email from auth.users where id = v_uid;
  v_fallback_name := coalesce(nullif(split_part(coalesce(v_email, ''), '@', 1), ''), 'عضو');

  if p_member_id is null then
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
    return;
  end if;

  select name into v_member_name from public.members where id = p_member_id;
  if v_member_name is null then
    raise exception 'Invalid team member ID' using errcode = '22023';
  end if;

  -- Detach previous member linked to this user
  update public.members
     set auth_user_id = null
   where auth_user_id = v_uid
     and id <> p_member_id;

  -- Detach previous profile linked to the chosen member (if reassigned)
  update public.profiles
     set member_id = null,
         updated_at = now()
   where member_id = p_member_id
     and user_id <> v_uid;

  -- Bind chosen member to current auth user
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
end;
$$;

revoke all on function public.bind_member_to_current_user(smallint) from public, anon;
grant execute on function public.bind_member_to_current_user(smallint) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Server-Only Master Admin Roles (user_roles)
--    - Read-only for authenticated users (own role only)
--    - ZERO client insert/update/delete permissions; assignable ONLY via manual SQL
-- -----------------------------------------------------------------------------
create table if not exists public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('master', 'member')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

revoke all on table public.user_roles from public, anon, authenticated;
alter table public.user_roles enable row level security;
grant select on table public.user_roles to authenticated;
grant all on table public.user_roles to service_role;

drop policy if exists "users_select_own_role" on public.user_roles;
create policy "users_select_own_role"
  on public.user_roles for select to authenticated
  using (auth.uid() = user_id);

-- Defense-in-depth trigger: block any authenticated client from writing to user_roles
create or replace function public.block_client_role_mutations()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') = 'authenticated' then
    raise exception 'FORBIDDEN_ROLE_CHANGE: User roles cannot be modified from the client.'
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_block_client_role_mutations on public.user_roles;
create trigger trg_block_client_role_mutations
  before insert or update or delete on public.user_roles
  for each row
  execute function public.block_client_role_mutations();

-- Authoritative server-side role checker (used by triggers and RLS)
create or replace function public.is_master(p_uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = coalesce(p_uid, auth.uid())
      and ur.role = 'master'
  );
$$;

revoke all on function public.is_master(uuid) from public, anon;
grant execute on function public.is_master(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Add Completion Ownership & Admin Reopen Columns to tasks & task_logs
-- -----------------------------------------------------------------------------
alter table public.tasks
  add column if not exists completed_by uuid null references auth.users(id) on delete set null,
  add column if not exists completed_at timestamptz null,
  add column if not exists reopened_by_admin_at timestamptz null,
  add column if not exists reopened_by_admin_user_id uuid null references auth.users(id) on delete set null;

alter table public.task_logs
  add column if not exists completed_by uuid null references auth.users(id) on delete set null;

create index if not exists idx_tasks_completed_by
  on public.tasks (completed_by)
  where completed_by is not null;

create index if not exists idx_task_logs_completed_by
  on public.task_logs (completed_by)
  where completed_by is not null;

-- -----------------------------------------------------------------------------
-- 4. Immutable Audit Tables: task_status_log & admin_actions
--    - Read-only for authenticated users; ZERO client insert/update/delete grants
--    - Populated EXCLUSIVELY by SECURITY DEFINER database triggers
-- -----------------------------------------------------------------------------
create table if not exists public.task_status_log (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  log_date date null,
  user_id uuid null references auth.users(id) on delete set null,
  old_status public.task_status_type null,
  new_status public.task_status_type not null,
  is_admin_override boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_task_status_log_task_created
  on public.task_status_log (task_id, created_at desc);

create index if not exists idx_task_status_log_created
  on public.task_status_log (created_at desc);

revoke all on table public.task_status_log from public, anon, authenticated;
alter table public.task_status_log enable row level security;
grant select on table public.task_status_log to authenticated;
grant all on table public.task_status_log to service_role;

drop policy if exists "authenticated_read_task_status_log" on public.task_status_log;
create policy "authenticated_read_task_status_log"
  on public.task_status_log for select to authenticated
  using (true);

create table if not exists public.admin_actions (
  id uuid primary key default gen_random_uuid(),
  master_user_id uuid not null references auth.users(id) on delete restrict,
  task_id uuid null references public.tasks(id) on delete set null,
  task_ref_id uuid not null,
  action text not null check (
    action in ('reopen_done_task', 'edit_done_task', 'reassign_done_task', 'delete_done_task')
  ),
  old_values jsonb not null default '{}'::jsonb,
  new_values jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_actions_created
  on public.admin_actions (created_at desc);

create index if not exists idx_admin_actions_task_ref
  on public.admin_actions (task_ref_id, created_at desc);

revoke all on table public.admin_actions from public, anon, authenticated;
alter table public.admin_actions enable row level security;
grant select on table public.admin_actions to authenticated;
grant all on table public.admin_actions to service_role;

drop policy if exists "authenticated_read_admin_actions" on public.admin_actions;
create policy "authenticated_read_admin_actions"
  on public.admin_actions for select to authenticated
  using (true);

-- -----------------------------------------------------------------------------
-- 5. Permanent Cross-Day Lock in ensure_day_logs()
--    - Tasks marked done (tasks.completed_by IS NOT NULL) stay 'done' across days
--      with their original completed_by & completed_at (NO midnight reset!)
--    - Open tasks (tasks.completed_by IS NULL) initialize as 'todo'
-- -----------------------------------------------------------------------------
create or replace function public.ensure_day_logs(p_date date default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target_date date := coalesce(p_date, (now() at time zone 'Africa/Cairo')::date);
  v_inserted_count integer := 0;
begin
  perform pg_advisory_xact_lock(hashtext('ensure_day_logs:' || v_target_date::text));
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
    t.owner_id,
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
  perform set_config('app.internal_task_sync', '0', true);
  return v_inserted_count;
end;
$$;

revoke all on function public.ensure_day_logs(date) from public, anon;
grant execute on function public.ensure_day_logs(date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Keep sync_today_task_log_snapshot compatible with locked tasks (when
--    edited by completed_by or master)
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
    update public.task_logs
       set title_snapshot = new.title,
           owner_id       = new.owner_id,
           list           = new.list
     where task_id = new.id
       and log_date = cairo_today;
    perform set_config('app.internal_task_sync', '0', true);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sync_today_task_log_snapshot on public.tasks;
create trigger trg_sync_today_task_log_snapshot
  after update of title, owner_id, list on public.tasks
  for each row
  execute function public.sync_today_task_log_snapshot();

-- -----------------------------------------------------------------------------
-- 7. Database-Level Completion Ownership Trigger on public.task_logs
--    - Automatically sets completed_by = auth.uid() & done_at = now() on -> done
--    - Rejects any manual client attempt to set/tamper completed_by or done_at
--    - Blocks anyone except completed_by OR master from modifying/reopening/deleting
--    - Syncs tasks.completed_by / tasks.completed_at permanently across days
--    - Logs every status change to task_status_log and master overrides to admin_actions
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
  v_task_completed_by uuid;
  v_task_title text;
  v_effective_completer uuid;
  v_is_completer boolean;
  v_is_master boolean;
  v_is_override boolean;
  v_actor_member_id smallint;
begin
  if v_internal or v_is_service then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  -- INSERT guard: clients may never forge completed_by or done_at directly
  if tg_op = 'INSERT' then
    if new.completed_by is not null or new.done_at is not null then
      raise exception 'FORBIDDEN_FIELD: completed_by and completed_at are managed automatically by the server.'
        using errcode = '42501';
    end if;

    if new.status = 'done' then
      if v_uid is null then
        raise exception 'Authentication required' using errcode = '42501';
      end if;
      select m.id into v_actor_member_id
        from public.members m
       where m.auth_user_id = v_uid
       limit 1;

      new.completed_by := v_uid;
      new.done_at := now();
      new.done_by := v_actor_member_id;

      perform set_config('app.internal_task_sync', '1', true);
      update public.tasks
         set completed_by = v_uid,
             completed_at = new.done_at,
             reopened_by_admin_at = null,
             reopened_by_admin_user_id = null
       where id = new.task_id;
      perform set_config('app.internal_task_sync', '0', true);

      insert into public.task_status_log (
        task_id, log_date, user_id, old_status, new_status, is_admin_override
      ) values (
        new.task_id, new.log_date, v_uid, null, new.status, false
      );
    end if;

    return new;
  end if;

  -- Load authoritative task completion metadata
  select t.completed_by, t.title
    into v_task_completed_by, v_task_title
    from public.tasks t
   where t.id = old.task_id;

  v_effective_completer := coalesce(old.completed_by, v_task_completed_by);
  v_is_completer := (v_uid is not null and v_effective_completer is not null and v_uid = v_effective_completer);
  v_is_master := (v_uid is not null and public.is_master(v_uid));

  -- DELETE guard
  if tg_op = 'DELETE' then
    if (old.status = 'done' or v_effective_completer is not null)
       and not v_is_completer
       and not v_is_master then
      raise exception 'COMPLETION_LOCKED: Only the user who completed this task or a master admin can delete it.'
        using errcode = '42501';
    end if;
    return old;
  end if;

  -- UPDATE guard #1: Reject any direct client tampering with completed_by or done_at
  if (new.completed_by is distinct from old.completed_by)
     or (new.done_at is distinct from old.done_at) then
    raise exception 'FORBIDDEN_FIELD: completed_by and completed_at cannot be set manually by the client.'
      using errcode = '42501';
  end if;

  -- UPDATE guard #2: If currently done, ONLY completed_by OR master can touch it
  if old.status = 'done' then
    if v_effective_completer is not null
       and not v_is_completer
       and not v_is_master then
      raise exception 'COMPLETION_LOCKED: Only the user who completed this task or a master admin can modify or reopen it.'
        using errcode = '42501';
    end if;

    -- Prevent forging done_by while keeping status = 'done'
    if new.status = 'done' then
      new.completed_by := old.completed_by;
      new.done_at := old.done_at;
      new.done_by := old.done_by;
      return new;
    end if;

    -- Reopening a done task (done -> todo / doing)
    v_is_override := (v_is_master and not v_is_completer and v_effective_completer is not null);

    new.completed_by := null;
    new.done_by := null;
    new.done_at := null;

    perform set_config('app.internal_task_sync', '1', true);
    update public.tasks
       set completed_by = null,
           completed_at = null,
           reopened_by_admin_at = case when v_is_override then now() else reopened_by_admin_at end,
           reopened_by_admin_user_id = case when v_is_override then v_uid else reopened_by_admin_user_id end
     where id = new.task_id;
    perform set_config('app.internal_task_sync', '0', true);

    insert into public.task_status_log (
      task_id, log_date, user_id, old_status, new_status, is_admin_override
    ) values (
      new.task_id, new.log_date, v_uid, old.status, new.status, v_is_override
    );

    if v_is_override then
      insert into public.admin_actions (
        master_user_id, task_id, task_ref_id, action, old_values, new_values
      ) values (
        v_uid,
        new.task_id,
        new.task_id,
        'reopen_done_task',
        jsonb_build_object(
          'title', v_task_title,
          'log_date', old.log_date,
          'status', old.status,
          'completed_by', v_effective_completer,
          'completed_at', old.done_at
        ),
        jsonb_build_object(
          'title', v_task_title,
          'log_date', new.log_date,
          'status', new.status,
          'completed_by', null,
          'completed_at', null
        )
      );
    end if;

    return new;
  end if;

  -- UPDATE guard #3: Transitioning FROM open (todo/doing) TO done
  if old.status <> 'done' and new.status = 'done' then
    if v_uid is null then
      raise exception 'Authentication required' using errcode = '42501';
    end if;

    select m.id into v_actor_member_id
      from public.members m
     where m.auth_user_id = v_uid
     limit 1;

    new.completed_by := v_uid;
    new.done_at := now();
    new.done_by := v_actor_member_id;

    perform set_config('app.internal_task_sync', '1', true);
    update public.tasks
       set completed_by = v_uid,
           completed_at = new.done_at,
           reopened_by_admin_at = null,
           reopened_by_admin_user_id = null
     where id = new.task_id;
    perform set_config('app.internal_task_sync', '0', true);

    insert into public.task_status_log (
      task_id, log_date, user_id, old_status, new_status, is_admin_override
    ) values (
      new.task_id, new.log_date, v_uid, old.status, new.status, false
    );

    return new;
  end if;

  -- UPDATE guard #4: Transitioning between todo <-> doing
  if new.status is distinct from old.status then
    new.completed_by := null;
    new.done_by := null;
    new.done_at := null;

    insert into public.task_status_log (
      task_id, log_date, user_id, old_status, new_status, is_admin_override
    ) values (
      new.task_id, new.log_date, v_uid, old.status, new.status, false
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_task_log_completion_ownership on public.task_logs;
create trigger trg_enforce_task_log_completion_ownership
  before insert or update or delete on public.task_logs
  for each row
  execute function public.enforce_task_log_completion_ownership();

-- -----------------------------------------------------------------------------
-- 8. Database-Level Completion Ownership Trigger on public.tasks
--    - Blocks manual client writes to completed_by, completed_at, reopened_by_admin_*
--    - Blocks editing, reassigning, soft-deleting, or hard-deleting a done task
--      by anyone except completed_by OR master (even the original assignee!)
--    - Logs every master override on a done task to public.admin_actions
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
  v_is_completer boolean;
  v_is_master boolean;
  v_only_position boolean;
  v_action text;
begin
  if v_internal or v_is_service then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  -- INSERT guard: clients cannot forge completion metadata on creation
  if tg_op = 'INSERT' then
    if new.completed_by is not null
       or new.completed_at is not null
       or new.reopened_by_admin_at is not null
       or new.reopened_by_admin_user_id is not null then
      raise exception 'FORBIDDEN_FIELD: completed_by and completed_at cannot be set manually by the client.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  v_is_completer := (v_uid is not null and old.completed_by is not null and v_uid = old.completed_by);
  v_is_master := (v_uid is not null and public.is_master(v_uid));

  -- DELETE guard
  if tg_op = 'DELETE' then
    if old.completed_by is not null then
      if not v_is_completer and not v_is_master then
        raise exception 'COMPLETION_LOCKED: Only the user who completed this task or a master admin can delete it.'
          using errcode = '42501';
      end if;

      if v_is_master and not v_is_completer then
        insert into public.admin_actions (
          master_user_id, task_id, task_ref_id, action, old_values, new_values
        ) values (
          v_uid,
          null,
          old.id,
          'delete_done_task',
          jsonb_build_object(
            'title', old.title,
            'list', old.list,
            'owner_id', old.owner_id,
            'is_active', old.is_active,
            'completed_by', old.completed_by,
            'completed_at', old.completed_at
          ),
          jsonb_build_object('deleted', true)
        );
      end if;
    end if;
    return old;
  end if;

  -- UPDATE guard #1: Reject any direct client tampering with completion/reopen metadata
  if (new.completed_by is distinct from old.completed_by)
     or (new.completed_at is distinct from old.completed_at)
     or (new.reopened_by_admin_at is distinct from old.reopened_by_admin_at)
     or (new.reopened_by_admin_user_id is distinct from old.reopened_by_admin_user_id) then
    raise exception 'FORBIDDEN_FIELD: completed_by and completed_at are managed automatically by the server.'
      using errcode = '42501';
  end if;

  -- UPDATE guard #2: If task is currently done (completed_by IS NOT NULL), lock edits & soft-deletes
  if old.completed_by is not null then
    v_only_position := (
      new.title is not distinct from old.title
      and new.owner_id is not distinct from old.owner_id
      and new.list is not distinct from old.list
      and new.is_active is not distinct from old.is_active
      and new.remind_at is not distinct from old.remind_at
      and new.reminder_sent_at is not distinct from old.reminder_sent_at
    );

    if not v_only_position then
      if not v_is_completer and not v_is_master then
        raise exception 'COMPLETION_LOCKED: Only the user who completed this task or a master admin can edit or delete it.'
          using errcode = '42501';
      end if;

      -- Audit master override on another user's done task
      if v_is_master and not v_is_completer then
        if old.is_active = true and new.is_active = false then
          v_action := 'delete_done_task';
        elsif new.owner_id is distinct from old.owner_id
              and new.title is not distinct from old.title
              and new.list is not distinct from old.list
              and new.is_active is not distinct from old.is_active then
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
            'is_active', old.is_active,
            'remind_at', old.remind_at,
            'completed_by', old.completed_by,
            'completed_at', old.completed_at
          ),
          jsonb_build_object(
            'title', new.title,
            'list', new.list,
            'owner_id', new.owner_id,
            'is_active', new.is_active,
            'remind_at', new.remind_at,
            'completed_by', new.completed_by,
            'completed_at', new.completed_at
          )
        );
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_task_completion_ownership on public.tasks;
create trigger trg_enforce_task_completion_ownership
  before insert or update or delete on public.tasks
  for each row
  execute function public.enforce_task_completion_ownership();

-- -----------------------------------------------------------------------------
-- 9. Tighten INSERT RLS on tasks & task_logs (defense-in-depth alongside triggers)
-- -----------------------------------------------------------------------------
drop policy if exists "authenticated_tasks_all" on public.tasks;
drop policy if exists "authenticated_tasks_select" on public.tasks;
drop policy if exists "authenticated_tasks_insert" on public.tasks;
drop policy if exists "authenticated_tasks_update" on public.tasks;
drop policy if exists "authenticated_tasks_delete" on public.tasks;

create policy "authenticated_tasks_select"
  on public.tasks for select to authenticated
  using (true);

create policy "authenticated_tasks_insert"
  on public.tasks for insert to authenticated
  with check (
    completed_by is null
    and completed_at is null
    and reopened_by_admin_at is null
    and reopened_by_admin_user_id is null
  );

create policy "authenticated_tasks_update"
  on public.tasks for update to authenticated
  using (true)
  with check (true);

create policy "authenticated_tasks_delete"
  on public.tasks for delete to authenticated
  using (true);

drop policy if exists "authenticated_task_logs_all" on public.task_logs;
drop policy if exists "authenticated_task_logs_select" on public.task_logs;
drop policy if exists "authenticated_task_logs_insert" on public.task_logs;
drop policy if exists "authenticated_task_logs_update" on public.task_logs;
drop policy if exists "authenticated_task_logs_delete" on public.task_logs;

create policy "authenticated_task_logs_select"
  on public.task_logs for select to authenticated
  using (true);

create policy "authenticated_task_logs_insert"
  on public.task_logs for insert to authenticated
  with check (completed_by is null and done_at is null);

create policy "authenticated_task_logs_update"
  on public.task_logs for update to authenticated
  using (true)
  with check (true);

create policy "authenticated_task_logs_delete"
  on public.task_logs for delete to authenticated
  using (true);

-- -----------------------------------------------------------------------------
-- 10. Add Realtime publication for profiles & admin_actions
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
    ) then
      alter publication supabase_realtime add table public.profiles;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'admin_actions'
    ) then
      alter publication supabase_realtime add table public.admin_actions;
    end if;
  end if;
end
$$;
