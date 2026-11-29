import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Send,
  Smartphone,
  Volume2,
} from 'lucide-react';
import type { NotificationPrefs } from '../hooks/useNotifications';
import type { PushRegistrationStatus } from '../lib/pushClient';
import { TEAM_MEMBERS } from '../shared/types';
import { BottomSheet } from './BottomSheet';

interface NotificationSheetProps {
  open: boolean;
  onClose: () => void;
  permission: NotificationPermission | 'unsupported';
  pushStatus: PushRegistrationStatus;
  pushError: string | null;
  prefs: NotificationPrefs;
  onUpdatePrefs: (patch: Partial<NotificationPrefs>) => void;
  onRequestPermission: () => Promise<NotificationPermission | 'unsupported'>;
  onRetryPushSync: () => Promise<unknown>;
  onTestNotification: () => void;
  onTestTeamPush: () => void;
  onCheckEveningNow: () => void;
}

export function NotificationSheet({
  open,
  onClose,
  permission,
  pushStatus,
  pushError,
  prefs,
  onUpdatePrefs,
  onRequestPermission,
  onRetryPushSync,
  onTestNotification,
  onTestTeamPush,
  onCheckEveningNow,
}: NotificationSheetProps) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="التنبيهات وإشعارات الخلفية"
      subtitle="إشعارات فورية لكل الفريق بصوت واهتزاز — توصل حتى لو التطبيق مقفول."
    >
      <div className="space-y-4">
        {/* Browser / OS Notifications Permission Card */}
        <div className="rounded-2xl bg-[#FAF8F4] dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235] p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0F6B63]/10 dark:bg-[#3CC1B1]/15 text-[#0F6B63] dark:text-[#3CC1B1] flex items-center justify-center shrink-0">
              {permission === 'granted' ? (
                <BellRing className="w-5 h-5" />
              ) : permission === 'denied' ? (
                <BellOff className="w-5 h-5 text-[#C2410C]" />
              ) : (
                <Bell className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                إشعارات النظام والخلفية (Web Push)
              </p>
              <p className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-0.5 leading-relaxed">
                {permission === 'granted' &&
                  'إذن الإشعارات مفعّل على هذا الجهاز — لازم كل عضو من الأربعة يفعّله مرة واحدة على موبايله.'}
                {permission === 'default' &&
                  'اضغط تفعيل عشان الإشعارات توصلك في قائمة إشعارات الموبايل حتى لو التطبيق مقفول تماماً.'}
                {permission === 'denied' &&
                  'محظورة من المتصفح حالياً. افتح إعدادات الموقع من أيقونة القفل واسمح بالإشعارات.'}
                {permission === 'unsupported' &&
                  'متصفحك لا يدعم إشعارات الخلفية — ستصلك التنبيهات بالصوت داخل التطبيق.'}
              </p>
            </div>
          </div>

          {/* Background Push Registration Status */}
          {permission === 'granted' && (
            <div
              className={`rounded-xl px-3 py-2.5 text-xs flex items-start gap-2 leading-relaxed ${
                pushStatus === 'subscribed'
                  ? 'bg-[#1E8E5A]/10 text-[#156540] dark:bg-[#22C55E]/15 dark:text-[#7CE7AE]'
                  : 'bg-[#B7791F]/10 text-[#8A5A11] dark:bg-[#D69E2E]/15 dark:text-[#F4CB7C]'
              }`}
            >
              {pushStatus === 'subscribed' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    هذا الجهاز مسجّل في <strong>إشعارات الخلفية</strong> — هيوصلك الإشعار حتى لو
                    قفلت المتصفح أو الموبايل مقفول.
                  </span>
                </>
              ) : pushStatus === 'ios_requires_install' ? (
                <>
                  <Smartphone className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    على <strong>iPhone</strong>: أضف التطبيق أولاً للشاشة الرئيسية (Share ← Add to
                    Home Screen) وافتحه من الأيقونة لتفعيل إشعارات الخلفية.
                  </span>
                </>
              ) : pushStatus === 'not_configured' ? (
                <>
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    إشعارات الخلفية تحتاج إضافة <code>VAPID_PUBLIC_KEY</code> و
                    <code>VAPID_PRIVATE_KEY</code> في متغيرات Vercel (الإشعارات شغالة حالياً أثناء
                    فتح التطبيق).
                  </span>
                </>
              ) : pushStatus === 'missing_table' ? (
                <>
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {pushError ||
                      'شغّل ملف 0002_push_subscriptions.sql في Supabase SQL Editor لتفعيل إشعارات الخلفية.'}
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="flex-1 space-y-1.5">
                    <div>
                      {pushError || 'جاري ربط الجهاز بإشعارات الخلفية...'}
                    </div>
                    <button
                      type="button"
                      onClick={() => void onRetryPushSync()}
                      className="underline font-semibold cursor-pointer"
                    >
                      إعادة محاولة الربط
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {permission === 'default' && (
            <button
              type="button"
              onClick={() => void onRequestPermission()}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] text-sm font-semibold transition-colors cursor-pointer"
            >
              تفعيل إشعارات الجهاز والخلفية
            </button>
          )}
        </div>

        {/* Viewer Identity (for personalized @mention alerts & device tagging) */}
        <div>
          <label
            htmlFor="notif-member-select"
            className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
          >
            أنا مين؟ (لتخصيص تنبيهات الإشارة @الاسم وربط جهازك)
          </label>
          <select
            id="notif-member-select"
            value={prefs.myMemberId ?? ''}
            onChange={(e) =>
              onUpdatePrefs({
                myMemberId: e.target.value ? Number(e.target.value) : null,
              })
            }
            className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-[#FAF8F4] dark:bg-[#121B1D] px-3.5 text-sm font-medium text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40"
          >
            <option value="">كل الفريق (استقبال كل الإشعارات والإشارات)</option>
            {TEAM_MEMBERS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} — تنبيهي عند @{m.name}
              </option>
            ))}
          </select>
        </div>

        {/* Toggle Preferences */}
        <div className="divide-y divide-[#EFEAE0] dark:divide-[#233134] rounded-2xl border border-[#E6E0D4] dark:border-[#243235] bg-white dark:bg-[#172123] overflow-hidden">
          <ToggleRow
            label="صوت الإشعارات"
            description="تشغيل نغمة تنبيه واضحة مع كل إشعار جديد."
            checked={prefs.soundEnabled}
            onChange={(checked) => onUpdatePrefs({ soundEnabled: checked })}
          />
          <ToggleRow
            label="إظهار في قائمة إشعارات الجهاز دائماً"
            description="يظهر الإشعار خارجياً في قائمة النظام حتى لو الصفحة مفتوحة قدامك."
            checked={prefs.alwaysShowOsNotification}
            onChange={(checked) => onUpdatePrefs({ alwaysShowOsNotification: checked })}
          />
          <ToggleRow
            label="تنبيه عند إضافة ملاحظة جديدة"
            description="إشعار فوري لما حد من الفريق يضيف ملاحظة في تبويب الملاحظات."
            checked={prefs.notesAlert}
            onChange={(checked) => onUpdatePrefs({ notesAlert: checked })}
          />
          <ToggleRow
            label="تنبيه الإشارات (@الاسم)"
            description="إشعار فوري مميز عند ذكرك أو ذكر أحد الأعضاء في أي مهمة أو ملاحظة."
            checked={prefs.mentionsAlert}
            onChange={(checked) => onUpdatePrefs({ mentionsAlert: checked })}
          />
          <ToggleRow
            label="تنبيه المهام الجديدة والمنجزة"
            description="إشعار يوضح اسم المهمة والمسؤول المسندة إليه عند الإضافة أو التحديث أو الإنجاز."
            checked={prefs.tasksAlert}
            onChange={(checked) => onUpdatePrefs({ tasksAlert: checked })}
          />
          <ToggleRow
            label="تذكير ٩:٠٠ مساءً بتوقيت القاهرة"
            description="ينبّهك لو لسه فيه مهام حالتها «لسه» أو «شغال» بعد الساعة ٩ مساءً."
            checked={prefs.eveningReminder}
            onChange={(checked) => onUpdatePrefs({ eveningReminder: checked })}
          />
        </div>

        {/* Quick Verification Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={onTestTeamPush}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Send className="w-4 h-4" />
            <span>اختبار إشعار لكل الأجهزة</span>
          </button>

          <button
            type="button"
            onClick={onTestNotification}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63]/10 hover:bg-[#0F6B63]/16 dark:bg-[#3CC1B1]/15 dark:hover:bg-[#3CC1B1]/22 border border-[#0F6B63]/25 dark:border-[#3CC1B1]/30 text-sm font-semibold text-[#0F6B63] dark:text-[#6EE0D2] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Volume2 className="w-4 h-4" />
            <span>اختبار محلي بالصوت</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onCheckEveningNow();
              onClose();
            }}
            className="sm:col-span-2 min-h-[44px] px-4 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#28373A] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] text-sm font-semibold text-[#1B2A2F] dark:text-[#E8EFEF] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Clock className="w-4 h-4 text-[#B7791F] dark:text-[#ECC06D]" />
            <span>فحص المهام المفتوحة الآن</span>
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full min-h-[56px] px-4 py-3 flex items-center justify-between gap-4 text-start hover:bg-[#FAF8F4] dark:hover:bg-[#1B2729] transition-colors cursor-pointer"
    >
      <div>
        <div className="text-sm font-semibold text-[#1B2A2F] dark:text-[#E8EFEF]">{label}</div>
        <div className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-0.5 leading-relaxed">
          {description}
        </div>
      </div>
      <span
        className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 inline-flex items-center ${
          checked
            ? 'bg-[#0F6B63] dark:bg-[#3CC1B1] justify-start'
            : 'bg-[#D8D0C1] dark:bg-[#2C3B3E] justify-end'
        }`}
      >
        <span className="w-5 h-5 rounded-full bg-white dark:bg-[#101617] shadow-sm inline-flex items-center justify-center">
          {checked && <Check className="w-3 h-3 text-[#0F6B63] dark:text-[#3CC1B1]" />}
        </span>
      </span>
    </button>
  );
}
