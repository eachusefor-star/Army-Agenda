import { Bell, BellOff, BellRing, Check, Clock, Volume2 } from 'lucide-react';
import { TEAM_MEMBERS } from '../shared/types';
import type { NotificationPrefs } from '../hooks/useNotifications';
import { BottomSheet } from './BottomSheet';

interface NotificationSheetProps {
  open: boolean;
  onClose: () => void;
  permission: NotificationPermission | 'unsupported';
  prefs: NotificationPrefs;
  onUpdatePrefs: (patch: Partial<NotificationPrefs>) => void;
  onRequestPermission: () => Promise<NotificationPermission | 'unsupported'>;
  onTestNotification: () => void;
  onCheckEveningNow: () => void;
}

export function NotificationSheet({
  open,
  onClose,
  permission,
  prefs,
  onUpdatePrefs,
  onRequestPermission,
  onTestNotification,
  onCheckEveningNow,
}: NotificationSheetProps) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="التنبيهات والإشعارات"
      subtitle="إشعارات خارجية في قائمة إشعارات الجهاز مع صوت واهتزاز للملاحظات والإشارات والمهام."
    >
      <div className="space-y-5">
        {/* Browser / OS Notifications Permission Card */}
        <div className="rounded-2xl bg-[#FAF8F4] dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235] p-4">
          <div className="flex items-start justify-between gap-3">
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
              <div>
                <p className="font-display text-sm font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                  إشعارات قائمة النظام (خارج التطبيق)
                </p>
                <p className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-0.5 leading-relaxed">
                  {permission === 'granted' &&
                    'مفعّلة — هتظهر الإشعارات في قائمة إشعارات الموبايل والكمبيوتر مع صوت واهتزاز.'}
                  {permission === 'default' &&
                    'اضغط تفعيل عشان الإشعارات تظهر بره في قائمة إشعارات جهازك مع صوت زي باقي التطبيقات.'}
                  {permission === 'denied' &&
                    'محظورة من المتصفح حالياً. يمكنك السماح بها من أيقونة القفل بجانب العنوان.'}
                  {permission === 'unsupported' &&
                    'متصفحك لا يدعم إشعارات النظام — ستصلك التنبيهات بالصوت داخل التطبيق.'}
                </p>
              </div>
            </div>
          </div>

          {permission === 'default' && (
            <button
              type="button"
              onClick={() => void onRequestPermission()}
              className="mt-3 w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] text-sm font-semibold transition-colors cursor-pointer"
            >
              تفعيل إشعارات الجهاز والصوت
            </button>
          )}
        </div>

        {/* Viewer Identity (for personalized @mention alerts) */}
        <div>
          <label
            htmlFor="notif-member-select"
            className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
          >
            أنا مين؟ (لتخصيص تنبيهات الإشارة @الاسم)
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
            <option value="">كل الفريق (استقبال كل الإشارات)</option>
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
            description="إشعار لما حد من الفريق يضيف مهمة جديدة أو يخلص مهمة."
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
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onTestNotification}
            className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63]/10 hover:bg-[#0F6B63]/16 dark:bg-[#3CC1B1]/15 dark:hover:bg-[#3CC1B1]/22 border border-[#0F6B63]/25 dark:border-[#3CC1B1]/30 text-sm font-semibold text-[#0F6B63] dark:text-[#6EE0D2] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Volume2 className="w-4 h-4" />
            <span>اختبار الإشعار والصوت</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onCheckEveningNow();
              onClose();
            }}
            className="flex-1 min-h-[44px] px-4 py-2 rounded-xl border border-[#E6E0D4] dark:border-[#28373A] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] text-sm font-semibold text-[#1B2A2F] dark:text-[#E8EFEF] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Clock className="w-4 h-4 text-[#B7791F] dark:text-[#ECC06D]" />
            <span>فحص المهام المفتوحة</span>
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
