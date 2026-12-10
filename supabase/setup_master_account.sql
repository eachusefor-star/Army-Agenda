-- =============================================================================
-- أجندة اليوم — إنشاء وتفعيل حساب Master كامل الصلاحيات
-- =============================================================================
-- عدّل البريد الإلكتروني وكلمة المرور والاسم في أول 3 سطور داخل DECLARE ثم
-- شغّل السكربت مرة واحدة في Supabase SQL Editor.
--
-- يدعم الحالتين تلقائياً:
--   1) إذا لم يكن الحساب موجوداً في auth.users → ينشئه بالكامل مع auth.identities
--      ويؤكد البريد تلقائياً حتى يعمل الدخول فوراً بدون أي أخطاء.
--   2) إذا كان الحساب موجوداً بالفعل → يحدّث كلمة المرور ويؤكد البريد ويفعّل
--      صلاحية Master في user_roles ويبقيه مستقلاً بدون حجز مقعد أحد الأعضاء الـ 4.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

do $$
declare
  -- ✏️ عدّل البيانات التالية قبل التشغيل:
  v_email        text := lower(trim('master@army.com'));
  v_password     text := 'Master@@2026';
  v_display_name text := 'المدير (Master)';

  v_instance_id  uuid;
  v_user_id      uuid;
  v_pw_hash      text;
begin
  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'يرجى إدخال بريد إلكتروني صحيح في v_email';
  end if;

  if length(v_password) < 8 then
    raise exception 'يرجى اختيار كلمة مرور قوية (8 أحرف على الأقل) في v_password';
  end if;

  select coalesce(
    (select instance_id from auth.users limit 1),
    '00000000-0000-0000-0000-000000000000'::uuid
  )
  into v_instance_id;

  v_pw_hash := extensions.crypt(v_password, extensions.gen_salt('bf'));

  select id into v_user_id
  from auth.users
  where lower(email) = v_email
  limit 1;

  if v_user_id is null then
    v_user_id := gen_random_uuid();

    insert into auth.users (
      instance_id,
      id,
      aud,
      role,
      email,
      encrypted_password,
      email_confirmed_at,
      raw_app_meta_data,
      raw_user_meta_data,
      created_at,
      updated_at,
      confirmation_token,
      email_change,
      email_change_token_new,
      recovery_token,
      is_sso_user,
      is_anonymous
    )
    values (
      v_instance_id,
      v_user_id,
      'authenticated',
      'authenticated',
      v_email,
      v_pw_hash,
      now(),
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
      jsonb_build_object('display_name', v_display_name, 'full_name', v_display_name),
      now(),
      now(),
      '',
      '',
      '',
      '',
      false,
      false
    );
  else
    -- إصلاح أي حساب موجود مسبقاً (تحديث كلمة المرور + تأكيد البريد + منع قيم NULL في حقول التوكن)
    update auth.users
    set
      encrypted_password     = v_pw_hash,
      email_confirmed_at     = coalesce(email_confirmed_at, now()),
      confirmation_token     = coalesce(confirmation_token, ''),
      email_change           = coalesce(email_change, ''),
      email_change_token_new = coalesce(email_change_token_new, ''),
      recovery_token         = coalesce(recovery_token, ''),
      raw_app_meta_data      = coalesce(raw_app_meta_data, '{}'::jsonb)
                               || jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
      raw_user_meta_data     = coalesce(raw_user_meta_data, '{}'::jsonb)
                               || jsonb_build_object('display_name', v_display_name, 'full_name', v_display_name),
      banned_until           = null,
      deleted_at             = null,
      updated_at             = now()
    where id = v_user_id;
  end if;

  -- ضمان وجود سجل الهوية في auth.identities (ضروري جداً لنجاح تسجيل الدخول في Supabase Auth)
  if not exists (
    select 1
    from auth.identities
    where user_id = v_user_id
      and provider = 'email'
  ) then
    insert into auth.identities (
      id,
      user_id,
      provider_id,
      identity_data,
      provider,
      last_sign_in_at,
      created_at,
      updated_at
    )
    values (
      gen_random_uuid(),
      v_user_id,
      v_user_id::text,
      jsonb_build_object(
        'sub', v_user_id::text,
        'email', v_email,
        'email_verified', true,
        'phone_verified', false
      ),
      'email',
      now(),
      now(),
      now()
    );
  end if;

  -- إنشاء/تحديث البروفايل (بدون حجز أحد مقاعد الفريق الأربعة إذا كان حساب Master مستقلاً)
  insert into public.profiles (user_id, display_name, email, avatar_initial)
  values (v_user_id, v_display_name, v_email, left(v_display_name, 1))
  on conflict (user_id) do update
    set display_name   = excluded.display_name,
        email          = excluded.email,
        avatar_initial = excluded.avatar_initial,
        updated_at     = now();

  -- تفعيل صلاحية Master في جدول الصلاحيات المحمي
  insert into public.user_roles (user_id, role)
  values (v_user_id, 'master')
  on conflict (user_id) do update
    set role       = 'master',
        updated_at = now();

  -- تهيئة تفضيلات الإشعارات الافتراضية للحساب
  insert into public.notification_preferences (user_id)
  values (v_user_id)
  on conflict (user_id) do nothing;
end
$$;

-- التحقق النهائي: يجب أن يظهر الحساب بحالة role = 'master' و email_confirmed = true
select
  u.id as user_id,
  u.email,
  (u.email_confirmed_at is not null) as email_confirmed,
  exists (
    select 1 from auth.identities i
    where i.user_id = u.id and i.provider = 'email'
  ) as has_email_identity,
  p.display_name,
  p.member_id,
  ur.role
from auth.users u
left join public.profiles p on p.user_id = u.id
left join public.user_roles ur on ur.user_id = u.id
where ur.role = 'master'
order by u.created_at desc;
