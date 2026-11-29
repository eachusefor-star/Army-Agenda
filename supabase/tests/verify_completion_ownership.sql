-- =============================================================================
-- أجندة اليوم — Completion Ownership & Master Admin Verification Suite
-- Run in Supabase SQL Editor AFTER applying migration 0006.
-- Wrapped in BEGIN ... ROLLBACK so zero test rows remain in production.
-- =============================================================================

-- =============================================================================
-- STEP 0 (Run separately OUTSIDE this transaction ONCE to assign YOUR Master):
--   INSERT INTO public.user_roles (user_id, role)
--   VALUES ('<YOUR_USER_ID>', 'master')
--   ON CONFLICT (user_id) DO UPDATE SET role = 'master', updated_at = now();
-- =============================================================================

begin;

do $$
declare
  v_user_a uuid := '11111111-1111-4111-8111-111111111111'; -- Completer (not assignee)
  v_user_b uuid := '22222222-2222-4222-8222-222222222222'; -- Original assignee (member 1)
  v_user_c uuid := '33333333-3333-4333-8333-333333333333'; -- Normal team member
  v_master uuid := '44444444-4444-4444-8444-444444444444'; -- Master Admin
  v_task_id uuid;
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_tomorrow date := ((now() at time zone 'Africa/Cairo')::date + 1);
  v_completed_by uuid;
  v_completed_at timestamptz;
  v_status public.task_status_type;
  v_reopened_at timestamptz;
  v_audit_count integer;
  v_status_log_count integer;
  v_blocked boolean;
begin
  -- ---------------------------------------------------------------------------
  -- Setup 4 temporary auth users + bind assignee (User B) to member 1
  -- ---------------------------------------------------------------------------
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_user_a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'user_a@test.local', 'x', now(), '{}', '{"display_name":"أحمد"}', now(), now()),
    (v_user_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'user_b@test.local', 'x', now(), '{}', '{"display_name":"مازن"}', now(), now()),
    (v_user_c, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'user_c@test.local', 'x', now(), '{}', '{"display_name":"عمرو"}', now(), now()),
    (v_master, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'master@test.local', 'x', now(), '{}', '{"display_name":"الماستر"}', now(), now());

  -- Assign Master role as database owner (postgres)
  insert into public.user_roles (user_id, role)
  values (v_master, 'master')
  on conflict (user_id) do update set role = 'master';

  -- Create a test task assigned to member 1 (User B)
  insert into public.tasks (list, title, owner_id, position, is_active)
  values ('daily', 'مهمة اختبار الملكية', 1, 999, true)
  returning id into v_task_id;

  insert into public.task_logs (task_id, log_date, list, title_snapshot, owner_id, status)
  values (v_task_id, v_today, 'daily', 'مهمة اختبار الملكية', 1, 'todo');

  -- ===========================================================================
  -- TEST (f): Client CANNOT manually set completed_by / completed_at on tasks or task_logs
  -- ===========================================================================
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);

  v_blocked := false;
  begin
    update public.tasks
       set completed_by = v_user_b,
           completed_at = now()
     where id = v_task_id;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (f1): Client was allowed to forge tasks.completed_by!';

  v_blocked := false;
  begin
    update public.task_logs
       set status = 'done',
           completed_by = v_user_b
     where task_id = v_task_id and log_date = v_today;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (f2): Client was allowed to forge task_logs.completed_by!';

  -- ===========================================================================
  -- User A marks the task as done (trigger auto-sets completed_by = v_user_a & completed_at = now())
  -- ===========================================================================
  update public.task_logs
     set status = 'done'
   where task_id = v_task_id and log_date = v_today;

  select completed_by, completed_at into v_completed_by, v_completed_at
    from public.tasks where id = v_task_id;
  assert v_completed_by = v_user_a, 'FAIL: Trigger did not set tasks.completed_by = auth.uid()!';
  assert v_completed_at is not null, 'FAIL: Trigger did not set tasks.completed_at = now()!';

  -- Verify permanent cross-day lock: ensure_day_logs(tomorrow) keeps it 'done' & locked!
  perform public.ensure_day_logs(v_tomorrow);
  select status, completed_by into v_status, v_completed_by
    from public.task_logs where task_id = v_task_id and log_date = v_tomorrow;
  assert v_status = 'done' and v_completed_by = v_user_a,
    'FAIL (permanent lock): ensure_day_logs reset a done task instead of keeping it locked!';

  -- ===========================================================================
  -- TEST (a): Normal user C CANNOT reopen, edit, or delete User A's done task
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_c::text, 'role', 'authenticated')::text, true);

  v_blocked := false;
  begin
    update public.task_logs set status = 'todo' where task_id = v_task_id and log_date = v_today;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (a1): User C was allowed to reopen User A''s done task!';

  v_blocked := false;
  begin
    update public.tasks set title = 'عنوان مخترق' where id = v_task_id;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (a2): User C was allowed to edit User A''s done task!';

  v_blocked := false;
  begin
    update public.tasks set is_active = false where id = v_task_id;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (a3): User C was allowed to soft-delete User A''s done task!';

  -- ===========================================================================
  -- TEST (b): Original assignee (User B) CANNOT undo completion done by User A
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);

  v_blocked := false;
  begin
    update public.task_logs set status = 'doing' where task_id = v_task_id and log_date = v_today;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (b1): Assignee (User B) was allowed to reopen task completed by User A!';

  v_blocked := false;
  begin
    update public.tasks set owner_id = 3 where id = v_task_id;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (b2): Assignee (User B) was allowed to edit task completed by User A!';

  -- ===========================================================================
  -- TEST (d): Normal user CANNOT grant themselves the master role
  -- ===========================================================================
  v_blocked := false;
  begin
    insert into public.user_roles (user_id, role) values (v_user_b, 'master');
  exception when insufficient_privilege or sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (d): Normal user was allowed to self-promote to master!';

  -- ===========================================================================
  -- TEST (c1): Completer (User A) CAN reopen their own done task, then re-complete
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  update public.task_logs set status = 'todo' where task_id = v_task_id and log_date = v_today;
  select completed_by into v_completed_by from public.tasks where id = v_task_id;
  assert v_completed_by is null, 'FAIL (c1): Completer reopen did not clear tasks.completed_by!';

  -- Re-complete by User A so Master can test admin override
  update public.task_logs set status = 'done' where task_id = v_task_id and log_date = v_today;

  -- ===========================================================================
  -- TEST (c2) & (e): Master Admin CAN edit and reopen User A's done task,
  --                  AND every master override is logged in admin_actions & task_status_log
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_master::text, 'role', 'authenticated')::text, true);

  -- Master edits a done task completed by User A
  update public.tasks set title = 'مهمة معدّلة بواسطة الماستر' where id = v_task_id;

  -- Master reopens a done task completed by User A
  update public.task_logs set status = 'todo' where task_id = v_task_id and log_date = v_today;

  select completed_by, reopened_by_admin_at into v_completed_by, v_reopened_at
    from public.tasks where id = v_task_id;
  assert v_completed_by is null, 'FAIL (c2): Master reopen did not unlock task!';
  assert v_reopened_at is not null, 'FAIL (c2): Master reopen did not set reopened_by_admin_at!';

  select count(*) into v_audit_count
    from public.admin_actions
   where task_ref_id = v_task_id and master_user_id = v_master;
  assert v_audit_count = 2,
    format('FAIL (e1): Expected 2 admin_actions rows (edit + reopen), found %s!', v_audit_count);

  select count(*) into v_status_log_count
    from public.task_status_log
   where task_id = v_task_id;
  assert v_status_log_count >= 4,
    format('FAIL (e2): Expected >= 4 task_status_log rows, found %s!', v_status_log_count);

  -- Verify audit tables are strictly read-only for authenticated users
  v_blocked := false;
  begin
    delete from public.admin_actions where task_ref_id = v_task_id;
  exception when insufficient_privilege or sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (e3): Authenticated user was allowed to delete from admin_actions!';

  -- ===========================================================================
  -- TEST (g): Migration 0007 — members is read-only & claiming an already-linked
  --           member is rejected with MEMBER_ALREADY_LINKED (23505)
  -- ===========================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);

  v_blocked := false;
  begin
    update public.members set auth_user_id = v_user_a where id = 1;
  exception when insufficient_privilege or sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (g1): Authenticated user was allowed to directly UPDATE public.members!';

  -- Direct update of profiles.member_id must also be blocked
  v_blocked := false;
  begin
    update public.profiles set member_id = 1 where user_id = v_user_a;
  exception when insufficient_privilege or sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (g2): Authenticated user was allowed to directly UPDATE profiles.member_id!';

  -- Free member 4 temporarily (rolled back at end) and test exclusive claim
  reset role;
  update public.members set auth_user_id = null where id = 4;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  perform public.bind_member_to_current_user(4::smallint);

  -- User C tries to steal member 4 -> MUST fail with 23505
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_c::text, 'role', 'authenticated')::text, true);
  v_blocked := false;
  begin
    perform public.bind_member_to_current_user(4::smallint);
  exception when unique_violation or sqlstate '23505' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL (g3): User C was allowed to steal an already-linked team member!';

  -- ===========================================================================
  -- TEST (h): created_by_user_id is forced to auth.uid() server-side on tasks
  -- ===========================================================================
  insert into public.tasks (list, title, owner_id, position, is_active, created_by_user_id)
  values ('daily', 'اختبار هوية المنشئ', 1, 998, true, v_user_a)
  returning created_by_user_id into v_completed_by;
  assert v_completed_by = v_user_c,
    'FAIL (h): Server trigger did not override client-supplied created_by_user_id with auth.uid()!';

  raise notice 'ALL COMPLETION OWNERSHIP, MASTER ADMIN, IDENTITY LINKING, AND RLS AUDIT TESTS PASSED!';
end
$$;

rollback;
