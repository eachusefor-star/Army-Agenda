-- =============================================================================
-- بيانات تجريبية اختيارية لـ «أجندة اليوم» (تُشغّل مرة واحدة بعد 0001_init.sql)
-- =============================================================================

insert into public.tasks (list, title, owner_id, position, is_active)
select v.list::public.task_list_type, v.title, v.owner_id, v.position, true
from (
  values
    ('dean', 'تجهيز قاعة الاجتماعات وتجربة الصوت والشاشة قبل وصول العميد', 1, 0),
    ('dean', 'مراجعة ملف جدول أعمال الاجتماع وطباعة النسخ الورقية', 2, 1),
    ('dean', 'تجهيز الضيافة (مياه، قهوة، شاي) والتنسيق مع البوفيه', 3, 2),
    ('dean', 'التنسيق مع الأمن لتأمين مكان ركن سيارة العميد والوفد المرافق', 4, 3),
    ('dean', 'استقبال العميد عند المدخل الرئيسي ومرافقته حتى المكتب', 1, 4),
    ('daily', 'فتح المكتب وتشغيل التكييفات والإضاءة ومراجعة النظافة الصباحية', 4, 0),
    ('daily', 'متابعة البريد الوارد والخطابات الرسمية وتوزيعها على الأقسام', 2, 1),
    ('daily', 'مراجعة جدول المواعيد اليومي وتأكيد حضور الضيوف والاجتماعات', 1, 2),
    ('daily', 'جرد مستلزمات الطباعة والورق والأحبار قبل نهاية اليوم', 3, 3),
    ('daily', 'إغلاق الأجهزة والملفات السرية وتأمين المكتب نهاية الدوام', 4, 4)
) as v(list, title, owner_id, position)
where not exists (select 1 from public.tasks limit 1);

insert into public.notes (body, type, note_date, is_done, created_by)
select v.body, v.type::public.note_type, v.note_date, false, v.created_by
from (
  values
    ('ورق الطباعة A4 وحبر الطابعة الليزر قربوا يخلصوا — محتاجين نطلب كرتونتين قبل الأحد @عمرو', 'important', ((now() at time zone 'Africa/Cairo')::date + 1), 1),
    ('مراجعة جهاز العرض في القاعة الكبرى عشان كابل الـ HDMI كان بيفصل @مازن', 'important', (now() at time zone 'Africa/Cairo')::date, 2),
    ('شراء بن تركي وعبوات مياه صغيرة لضيافة مكتب العميد', 'general', ((now() at time zone 'Africa/Cairo')::date + 2), 3),
    ('ترتيب أرشيف الفواتير الشهرية وتسليمه للشؤون المالية', null, null, 4)
) as v(body, type, note_date, created_by)
where not exists (select 1 from public.notes limit 1);

-- إنشاء سجلات اليوم الحالي بتوقيت القاهرة
select public.ensure_day_logs((now() at time zone 'Africa/Cairo')::date);
