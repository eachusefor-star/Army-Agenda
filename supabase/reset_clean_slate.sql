-- =============================================================================
-- أجندة اليوم — تنظيف قاعدة البيانات وتصفير البيانات التشغيلية (على أبيض)
-- =============================================================================
-- شغّل هذا السكربت مرة واحدة من Supabase SQL Editor عندما تريد بدء العمل
-- على صفحة بيضاء نظيفة بدون أي مهام أو ملاحظات أو إشعارات تجريبية.
--
-- ✅ الجداول التي يتم الحفاظ عليها بالكامل (لا تُمس نهائياً):
--    1. auth.users                 (حسابات الدخول وكلمات المرور)
--    2. public.members             (أسماء أعضاء الفريق الأربعة وربطهم بحساباتهم)
--    3. public.profiles            (الملفات الشخصية والأسماء الظاهرة)
--    4. public.user_roles          (صلاحيات الأعضاء و Master)
--    5. public.notification_preferences (تفضيلات الإشعارات لكل مستخدم)
--    6. public.push_subscriptions  (اجهزة Web Push المسجلة حالياً)
--
-- 🧹 الجداول التشغيلية التي يتم تصفيرها بالكامل (12 جدول):
--    tasks, task_logs, task_status_log, notes, note_read_state,
--    dean_day_assignments, weekly_commitments, notifications,
--    push_delivery_logs, admin_actions, voice_usage_logs, voice_idempotency_keys
-- =============================================================================

begin;

truncate table
  public.task_logs,
  public.task_status_log,
  public.notes,
  public.note_read_state,
  public.dean_day_assignments,
  public.weekly_commitments,
  public.push_delivery_logs,
  public.notifications,
  public.admin_actions,
  public.voice_usage_logs,
  public.voice_idempotency_keys,
  public.tasks
restart identity;

commit;

-- =============================================================================
-- فحص سريع بعد التنظيف: يعرض كل الجداول الموجودة في public وعدد الصفوف بكل جدول
-- وتنبيه فوري لو كان هناك أي جدول غريب خارج الجداول الـ 17 المعتمدة للتطبيق.
-- =============================================================================
with expected_tables(table_name, category) as (
  values
    ('members',                  'أساسي — محفوظ'),
    ('profiles',                 'أساسي — محفوظ'),
    ('user_roles',               'أساسي — محفوظ'),
    ('notification_preferences', 'إعدادات — محفوظ'),
    ('push_subscriptions',       'إشعارات الأجهزة — محفوظ'),
    ('tasks',                    'تشغيلي — تم التصفير'),
    ('task_logs',                'تشغيلي — تم التصفير'),
    ('task_status_log',          'تشغيلي — تم التصفير'),
    ('notes',                    'تشغيلي — تم التصفير'),
    ('note_read_state',          'تشغيلي — تم التصفير'),
    ('dean_day_assignments',     'تشغيلي — تم التصفير'),
    ('weekly_commitments',       'تشغيلي — تم التصفير'),
    ('notifications',            'تشغيلي — تم التصفير'),
    ('push_delivery_logs',       'تشغيلي — تم التصفير'),
    ('admin_actions',            'تشغيلي — تم التصفير'),
    ('voice_usage_logs',         'تشغيلي — تم التصفير'),
    ('voice_idempotency_keys',   'تشغيلي — تم التصفير')
)
select
  t.tablename as table_name,
  coalesce(e.category, '⚠️ جدول إضافي غير مستخدم في الكود') as status,
  (xpath('/row/cnt/text()', query_to_xml(format('select count(*) as cnt from public.%I', t.tablename), false, true, '')))[1]::text::int as row_count
from pg_tables t
left join expected_tables e on e.table_name = t.tablename
where t.schemaname = 'public'
order by
  case when e.category is null then 0 when e.category like 'أساسي%' or e.category like 'إعدادات%' or e.category like 'إشعارات%' then 1 else 2 end,
  t.tablename;
