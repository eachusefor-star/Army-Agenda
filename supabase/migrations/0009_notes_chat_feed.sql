-- =============================================================================
-- أجندة اليوم — Migration 0009: Team-Wide Chat-Style Notes Feed
-- Fully idempotent & safe to re-run (preserves existing notes & all other features):
--   1. Adds edited_at to public.notes & backfills created_by_user_id from members
--   2. Enforces strict RLS on public.notes:
--        - SELECT: all authenticated members
--        - INSERT: authenticated (trigger enforces created_by_user_id = auth.uid())
--        - UPDATE: author ONLY (auth.uid() = created_by_user_id); trigger sets edited_at
--        - DELETE: author OR master (auth.uid() = created_by_user_id OR is_master)
--   3. Creates public.note_read_state (per-user unread tracking & "new notes" divider)
--   4. Adds 'note' notification type + push_tag column to public.notifications
--      (powers 2-minute anti-spam collapsing per author)
--   5. Adds notes_enabled (default true) to public.notification_preferences
--   6. Preserves all existing tasks, task_logs, completion locks, VAPID, & statuses
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. public.notes: add edited_at + backfill author user_id for legacy rows
-- -----------------------------------------------------------------------------
alter table public.notes
  add column if not exists created_by_user_id uuid null references auth.users(id) on delete set null;

alter table public.notes
  add column if not exists edited_at timestamptz null;

-- Backfill created_by_user_id for any legacy notes that only had created_by (member id)
update public.notes n
   set created_by_user_id = m.auth_user_id
  from public.members m
 where n.created_by_user_id is null
   and n.created_by is not null
   and m.id = n.created_by
   and m.auth_user_id is not null;

create index if not exists idx_notes_active_created_asc
  on public.notes (created_at asc)
  where archived_at is null;

create index if not exists idx_notes_created_by_user_id
  on public.notes (created_by_user_id);

-- -----------------------------------------------------------------------------
-- 2. Trigger on public.notes: enforce author identity & automatic edited_at
--    - INSERT: forces created_by_user_id = auth.uid(), auto-fills created_by from
--      author's linked member (no client-chosen assignee/author), edited_at = null
--    - UPDATE: locks created_by_user_id, created_by, created_at; sets edited_at
--      automatically whenever body changes
-- -----------------------------------------------------------------------------
create or replace function public.enforce_notes_chat_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_is_service boolean := (v_role = 'service_role') or (v_uid is null and current_user in ('postgres', 'supabase_admin'));
  v_member_id smallint := null;
begin
  if v_is_service then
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
    new.body := trim(new.body);

    if char_length(new.body) = 0 then
      raise exception 'Note body cannot be empty' using errcode = '22023';
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Only the original author may edit a note's body/metadata
    if old.created_by_user_id is distinct from v_uid then
      raise exception 'Only the author can edit this note.' using errcode = '42501';
    end if;

    new.created_by_user_id := old.created_by_user_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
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

-- Replace older created_by trigger with unified chat integrity trigger
drop trigger if exists trg_notes_enforce_created_by on public.notes;
drop trigger if exists trg_notes_chat_integrity on public.notes;
create trigger trg_notes_chat_integrity
  before insert or update on public.notes
  for each row
  execute function public.enforce_notes_chat_integrity();

-- -----------------------------------------------------------------------------
-- 3. Strict RLS on public.notes
--    - SELECT: every authenticated member sees all team notes
--    - INSERT: every authenticated member (author enforced to auth.uid())
--    - UPDATE: author ONLY (auth.uid() = created_by_user_id)
--    - DELETE: author OR master (auth.uid() = created_by_user_id OR is_master)
-- -----------------------------------------------------------------------------
revoke all on table public.notes from public, anon;
alter table public.notes enable row level security;
grant select, insert, update, delete on table public.notes to authenticated, service_role;

drop policy if exists "authenticated_notes_all" on public.notes;
drop policy if exists "notes_select_authenticated" on public.notes;
drop policy if exists "notes_insert_own" on public.notes;
drop policy if exists "notes_update_author_only" on public.notes;
drop policy if exists "notes_delete_author_or_master" on public.notes;

create policy "notes_select_authenticated"
  on public.notes
  for select
  to authenticated
  using (true);

create policy "notes_insert_own"
  on public.notes
  for insert
  to authenticated
  with check (
    auth.uid() is not null
    and (created_by_user_id is null or created_by_user_id = auth.uid())
  );

create policy "notes_update_author_only"
  on public.notes
  for update
  to authenticated
  using (auth.uid() = created_by_user_id)
  with check (auth.uid() = created_by_user_id);

create policy "notes_delete_author_or_master"
  on public.notes
  for delete
  to authenticated
  using (
    auth.uid() = created_by_user_id
    or public.is_master(auth.uid())
  );

-- -----------------------------------------------------------------------------
-- 4. public.note_read_state: per-user unread badge & "new notes" divider cursor
-- -----------------------------------------------------------------------------
create table if not exists public.note_read_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

revoke all on table public.note_read_state from public, anon;
alter table public.note_read_state enable row level security;
grant select, insert, update on table public.note_read_state to authenticated;
grant all on table public.note_read_state to service_role;

drop policy if exists "users_select_own_note_read_state" on public.note_read_state;
drop policy if exists "users_insert_own_note_read_state" on public.note_read_state;
drop policy if exists "users_update_own_note_read_state" on public.note_read_state;

create policy "users_select_own_note_read_state"
  on public.note_read_state
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy "users_insert_own_note_read_state"
  on public.note_read_state
  for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "users_update_own_note_read_state"
  on public.note_read_state
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- 5. public.notifications: allow type = 'note' + add push_tag for 2-min collapsing
-- -----------------------------------------------------------------------------
do $$
declare
  v_conname text;
begin
  -- Drop any existing check constraint specifically on public.notifications(type)
  for v_conname in
    select c.conname
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      join pg_attribute a on a.attrelid = t.oid and a.attnum = any(c.conkey)
     where n.nspname = 'public'
       and t.relname = 'notifications'
       and c.contype = 'c'
       and a.attname = 'type'
  loop
    execute format('alter table public.notifications drop constraint if exists %I', v_conname);
  end loop;
end
$$;

alter table public.notifications
  add constraint chk_notifications_type
  check (type in ('reminder', 'mention', 'assignment', 'note', 'general'));

alter table public.notifications
  add column if not exists push_tag text null;

create index if not exists idx_notifications_note_collapse
  on public.notifications (user_id, created_by, type, created_at desc)
  where type = 'note';

-- Update client update restriction trigger so push_tag is also immutable from clients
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
     or (new.push_tag is distinct from old.push_tag)
     or (new.created_at is distinct from old.created_at) then
    raise exception 'FORBIDDEN_FIELD: Only read_at can be updated on notifications.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. public.notification_preferences: add notes_enabled (default true)
-- -----------------------------------------------------------------------------
alter table public.notification_preferences
  add column if not exists notes_enabled boolean not null default true;

-- -----------------------------------------------------------------------------
-- 7. Realtime Publication: ensure notes & note_read_state are published
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notes'
    ) then
      alter publication supabase_realtime add table public.notes;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'note_read_state'
    ) then
      alter publication supabase_realtime add table public.note_read_state;
    end if;
  end if;
end
$$;
