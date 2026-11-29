import {
  AlertTriangle,
  AtSign,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  LogOut,
  Moon,
  Send,
  Settings2,
  Smartphone,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { BrowserPermissionState, TestPushResponse } from '../lib/pushClient';
import { toArabicNumber } from '../shared/cairoTime';
import {
  TEAM_MEMBERS,
  type NotificationPreferences,
  type NotificationRecord,
  type NotificationType,
} from '../shared/types';
import { BottomSheet } from './BottomSheet';

interface NotificationSheetProps {
  open: boolean;
  onClose: () => void;
  notifications: NotificationRecord[];
  unreadCount: number;
  isLoadingNotifications: boolean;
  preferences: NotificationPreferences;
  savingPreferences: boolean;
  boundMemberId: number | null;
  bindingMember: boolean;
  permission: BrowserPermissionState;
  pushSupported: boolean;
  iosNeedsInstall: boolean;
  deviceSubscribed: boolean;
  deviceCount: number;
  pushBusy: boolean;
  pushStatusNote: string | null;
  lastTestResult: TestPushResponse | null;
  testSending: boolean;
  onEnableOnThisDevice: () => Promise<void>;
  onDisableOnThisDevice: () => Promise<void>;
  onSendTestPush: () => Promise<void>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onUpdatePreferences: (patch: Partial<NotificationPreferences>) => void;
  onBindMember: (memberId: number | null) => void;
  onOpenUrl: (url: string) => void;
  userEmail?: string | null;
  onLogout?: () => void;
}

type SheetTab = 'inbox' | 'settings';

function formatRelativeArabicTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `منذ ${toArabicNumber(diffMin)} د`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `منذ ${toArabicNumber(diffHr)} س`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `منذ ${toArabicNumber(diffDay)} يوم`;
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return iso.slice(0, 10);
  }
}

function getTypeStyle(type: NotificationType): {
  icon: typeof Bell;
  bg: string;
  text: string;
  label: string;
} {
  switch (type) {
    case 'reminder':
      return {
        icon: Clock,
        bg: 'bg-[#B7791F]/12 dark:bg-[#D69E2E]/18',
        text: 'text-[#966114] dark:text-[#ECC06D]',
        label: 'تذكير',
      };
    case 'mention':
      return {
        icon: AtSign,
        bg: 'bg-[#0F6B63]/12 dark:bg-[#3CC1B1]/18',
        text: 'text-[#0F6B63] dark:text-[#52D9C9]',
        label: 'إشارة',
      };
    case 'assignment':
      return {
        icon: ClipboardCheck,
        bg: 'bg-[#2563A8]/12 dark:bg-[#3B82F6]/18',
        text: 'text-[#1E508A] dark:text-[#82B8FA]',
        label: 'إسناد مهمة',
      };
    default:
      return {
        icon: Bell,
        bg: 'bg-[#EFEAE0] dark:bg-[#223033]',
        text: 'text-[#4B5858] dark:text-[#B5C4C3]',
        label: 'إشعار',
      };
  }
}

export function NotificationSheet({
  open,
  onClose,
  notifications,
  unreadCount,
  isLoadingNotifications,
  preferences,
  savingPreferences,
  boundMemberId,
  bindingMember,
  permission,
  pushSupported,
  iosNeedsInstall,
  deviceSubscribed,
  deviceCount,
  pushBusy,
  pushStatusNote,
  lastTestResult,
  testSending,
  onEnableOnThisDevice,
  onDisableOnThisDevice,
  onSendTestPush,
  onMarkRead,
  onMarkAllRead,
  onUpdatePreferences,
  onBindMember,
  onOpenUrl,
  userEmail,
  onLogout,
}: NotificationSheetProps) {
  const [tab, setTab] = useState<SheetTab>('inbox');

  const statusMeta = (() => {
    if (!pushSupported || permission === 'unsupported') {
      return {
        label: 'غير مدعومة',
        tone: 'bg-[#EFEAE0] text-[#5B6666] dark:bg-[#243235] dark:text-[#96A8A7]',
        description:
          'هذا المتصفح لا يدعم Web Push. ما زال بإمكانك متابعة كل إشعاراتك هنا داخل مركز الإشعارات.',
      };
    }
    if (permission === 'denied') {
      return {
        label: 'محظورة',
        tone: 'bg-[#C2410C]/12 text-[#A53508] dark:bg-[#EA580C]/20 dark:text-[#FDBA8C]',
        description:
          'تم حظر الإشعارات في إعدادات المتصفح. افتح إعدادات الموقع من شريط العنوان واسمح بالإشعارات ثم أعد التفعيل.',
      };
    }
    if (permission === 'granted' && deviceSubscribed) {
      return {
        label: 'مفعّلة',
        tone: 'bg-[#1E8E5A]/12 text-[#156540] dark:bg-[#22C55E]/18 dark:text-[#7CE7AE]',
        description:
          'هذا الجهاز مسجّل في إشعارات الخادم — ستصلك التذكيرات والإشارات والمهام المسندة إليك حتى لو التطبيق مغلق تماماً.',
      };
    }
    return {
      label: 'غير مفعّلة',
      tone: 'bg-[#B7791F]/12 text-[#8A5A11] dark:bg-[#D69E2E]/18 dark:text-[#F4CB7C]',
      description:
        'اضغط «تفعيل الإشعارات على هذا الجهاز» لاستلام الإشعارات من الخادم حتى عندما يكون التطبيق والمتصفح مغلقين.',
    };
  })();

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="مركز الإشعارات والإعدادات"
      subtitle="إشعارات موجّهة لحسابك فقط عبر الخادم — تعمل حتى لو التطبيق مغلق."
    >
      <div className="space-y-4">
        {/* Segmented Tabs: Inbox vs Settings */}
        <div
          role="tablist"
          aria-label="أقسام مركز الإشعارات"
          className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#EFEAE0]/80 dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'inbox'}
            onClick={() => setTab('inbox')}
            className={`min-h-[44px] px-3 rounded-lg text-sm font-display font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              tab === 'inbox'
                ? 'bg-white dark:bg-[#1C282B] text-[#0F6B63] dark:text-[#52D9C9] shadow-xs'
                : 'text-[#6B7776] dark:text-[#96A8A7] hover:text-[#1B2A2F] dark:hover:text-[#E8EFEF]'
            }`}
          >
            <Bell className="w-4 h-4" />
            <span>الإشعارات</span>
            {unreadCount > 0 && (
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#C2410C] text-white text-[11px] font-bold tabular-nums inline-flex items-center justify-center">
                {toArabicNumber(unreadCount)}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'settings'}
            onClick={() => setTab('settings')}
            className={`min-h-[44px] px-3 rounded-lg text-sm font-display font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              tab === 'settings'
                ? 'bg-white dark:bg-[#1C282B] text-[#0F6B63] dark:text-[#52D9C9] shadow-xs'
                : 'text-[#6B7776] dark:text-[#96A8A7] hover:text-[#1B2A2F] dark:hover:text-[#E8EFEF]'
            }`}
          >
            <Settings2 className="w-4 h-4" />
            <span>الإعدادات</span>
            {!deviceSubscribed && (
              <span
                className="w-2 h-2 rounded-full bg-[#B7791F] dark:bg-[#ECC06D]"
                aria-hidden="true"
              />
            )}
          </button>
        </div>

        {/* ================================================================= */}
        {/* TAB 1: IN-APP NOTIFICATION CENTER                                  */}
        {/* ================================================================= */}
        {tab === 'inbox' && (
          <div className="space-y-3">
            {/* Quick prompt if device push isn't active yet */}
            {!deviceSubscribed && pushSupported && permission !== 'denied' && (
              <div className="rounded-xl bg-[#FAF8F4] dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235] px-3.5 py-2.5 flex items-center justify-between gap-3">
                <p className="text-xs text-[#556362] dark:text-[#A3B4B3] leading-relaxed">
                  الإشعارات في الخلفية غير مفعّلة على هذا الجهاز بعد.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('settings')}
                  className="min-h-[36px] px-3 rounded-lg bg-[#0F6B63] dark:bg-[#3CC1B1] text-white dark:text-[#0E1818] text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  تفعيل
                </button>
              </div>
            )}

            {/* Header bar with mark-all-read */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#6B7776] dark:text-[#96A8A7]">
                {unreadCount > 0
                  ? `${toArabicNumber(unreadCount)} غير مقروء`
                  : 'كل الإشعارات مقروءة'}
              </span>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-[#0F6B63] dark:text-[#52D9C9] hover:bg-[#0F6B63]/10 dark:hover:bg-[#3CC1B1]/15 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>تحديد الكل كمقروء</span>
                </button>
              )}
            </div>

            {isLoadingNotifications ? (
              <div className="py-10 flex items-center justify-center">
                <div className="w-6 h-6 rounded-full border-2 border-[#0F6B63] dark:border-[#3CC1B1] border-t-transparent animate-spin" />
              </div>
            ) : notifications.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#DFD8CA] dark:border-[#263437] py-10 px-4 text-center space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-[#EFEAE0] dark:bg-[#1A2527] text-[#6B7776] dark:text-[#8E9F9E] mx-auto flex items-center justify-center">
                  <Bell className="w-5 h-5" />
                </div>
                <p className="font-display text-sm font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                  لا توجد إشعارات حالياً
                </p>
                <p className="text-xs text-[#6B7776] dark:text-[#96A8A7] max-w-xs mx-auto leading-relaxed">
                  ستظهر هنا التذكيرات المجدولة، الإشارات (@الاسم)، والمهام المسندة إليك فور وصولها.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#EFEAE0] dark:divide-[#233134] rounded-2xl border border-[#E6E0D4] dark:border-[#243235] bg-white dark:bg-[#172123] overflow-hidden">
                {notifications.map((item) => {
                  const style = getTypeStyle(item.type);
                  const TypeIcon = style.icon;
                  const unread = !item.read_at;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (unread) onMarkRead(item.id);
                        onOpenUrl(item.url || '/');
                        onClose();
                      }}
                      className={`w-full px-3.5 py-3 text-start flex items-start gap-3 transition-colors cursor-pointer ${
                        unread
                          ? 'bg-[#0F6B63]/[0.04] dark:bg-[#3CC1B1]/[0.06] hover:bg-[#0F6B63]/[0.08] dark:hover:bg-[#3CC1B1]/[0.1]'
                          : 'hover:bg-[#FAF8F4] dark:hover:bg-[#1B2729]'
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-xl ${style.bg} ${style.text} flex items-center justify-center shrink-0 mt-0.5`}
                      >
                        <TypeIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-bold text-[#1B2A2F] dark:text-[#E8EFEF] truncate">
                            {item.title}
                          </span>
                          <span className="text-[11px] text-[#7A8685] dark:text-[#8E9F9E] whitespace-nowrap shrink-0">
                            {formatRelativeArabicTime(item.created_at)}
                          </span>
                        </div>
                        <p className="text-xs text-[#4F5D5C] dark:text-[#B4C4C3] leading-relaxed line-clamp-2">
                          {item.body}
                        </p>
                        <div className="flex items-center gap-2 pt-0.5">
                          <span className={`text-[11px] font-semibold ${style.text}`}>
                            {style.label}
                          </span>
                          {item.push_sent_at && (
                            <span className="text-[10px] text-[#7A8685] dark:text-[#8E9F9E]">
                              • أُرسل للجهاز
                            </span>
                          )}
                        </div>
                      </div>
                      {unread && (
                        <span
                          className="w-2.5 h-2.5 rounded-full bg-[#0F6B63] dark:bg-[#3CC1B1] shrink-0 mt-2"
                          aria-label="غير مقروء"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* TAB 2: PUSH SUBSCRIPTION, MEMBER LINK, PREFERENCES & TEST          */}
        {/* ================================================================= */}
        {tab === 'settings' && (
          <div className="space-y-4">
            {/* 1. Member Identity Binding */}
            <div className="rounded-2xl bg-[#FAF8F4] dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235] p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#0F6B63] dark:text-[#3CC1B1] shrink-0" />
                <label
                  htmlFor="notif-member-bind"
                  className="text-xs font-bold text-[#1B2A2F] dark:text-[#E8EFEF]"
                >
                  ربط حسابك باسمك في الفريق (ضروري للإشارات وإسناد المهام)
                </label>
              </div>
              <select
                id="notif-member-bind"
                value={boundMemberId ?? ''}
                disabled={bindingMember}
                onChange={(e) =>
                  onBindMember(e.target.value ? Number(e.target.value) : null)
                }
                className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-white dark:bg-[#172123] px-3.5 text-sm font-medium text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40 disabled:opacity-60"
              >
                <option value="">اختر اسمك لربط حسابك...</option>
                {TEAM_MEMBERS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} — استقبال إشارات @{m.name} والمهام المسندة إليّ
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-[#6B7776] dark:text-[#96A8A7] leading-relaxed">
                لا يتم إرسال الإشعارات عشوائياً لكل الفريق؛ الخادم يرسل الإشعار فقط للشخص المُشار
                إليه أو المسندة إليه المهمة بناءً على ربط حسابه.
              </p>
            </div>

            {/* 2. Device Web Push Card */}
            <div className="rounded-2xl bg-[#FAF8F4] dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#0F6B63]/10 dark:bg-[#3CC1B1]/15 text-[#0F6B63] dark:text-[#3CC1B1] flex items-center justify-center shrink-0">
                    {permission === 'granted' && deviceSubscribed ? (
                      <BellRing className="w-5 h-5" />
                    ) : permission === 'denied' ? (
                      <BellOff className="w-5 h-5 text-[#C2410C]" />
                    ) : (
                      <Bell className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-display text-sm font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                        إشعارات الخلفية (Web Push)
                      </p>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${statusMeta.tone}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-1 leading-relaxed">
                      {statusMeta.description}
                    </p>
                  </div>
                </div>
              </div>

              {/* Registered device count */}
              <div className="text-xs text-[#5B6867] dark:text-[#9FB0AF] flex items-center justify-between pt-0.5">
                <span>الأجهزة المسجّلة لحسابك:</span>
                <span className="font-display font-bold tabular-nums text-[#1B2A2F] dark:text-[#E8EFEF]">
                  {toArabicNumber(deviceCount)}
                </span>
              </div>

              {/* Error or warning note */}
              {pushStatusNote && (
                <div className="rounded-xl px-3 py-2.5 text-xs bg-[#B7791F]/12 text-[#8A5A11] dark:bg-[#D69E2E]/15 dark:text-[#F4CB7C] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{pushStatusNote}</span>
                </div>
              )}

              {/* iOS Add to Home Screen Hint */}
              <div
                className={`rounded-xl px-3 py-2.5 text-xs flex items-start gap-2 leading-relaxed ${
                  iosNeedsInstall
                    ? 'bg-[#B7791F]/12 text-[#8A5A11] dark:bg-[#D69E2E]/18 dark:text-[#F4CB7C] border border-[#B7791F]/25'
                    : 'bg-white/70 dark:bg-[#172123] text-[#6B7776] dark:text-[#96A8A7] border border-[#EFEAE0] dark:border-[#233134]'
                }`}
              >
                <Smartphone className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  على <strong>iPhone</strong>: يجب تثبيت التطبيق أولاً عبر زر المشاركة ←{' '}
                  <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong> ثم فتحه من
                  الأيقونة لتفعيل الإشعارات.
                </span>
              </div>

              {/* Explicit Enable / Disable Buttons (NEVER called on page load) */}
              <div className="flex flex-col sm:flex-row gap-2">
                {!deviceSubscribed && pushSupported && permission !== 'denied' && (
                  <button
                    type="button"
                    disabled={pushBusy || iosNeedsInstall}
                    onClick={() => void onEnableOnThisDevice()}
                    className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <BellRing className="w-4 h-4" />
                    <span>
                      {pushBusy ? 'جاري التفعيل...' : 'تفعيل الإشعارات على هذا الجهاز'}
                    </span>
                  </button>
                )}

                {deviceSubscribed && (
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void onDisableOnThisDevice()}
                    className="flex-1 min-h-[44px] px-4 py-2 rounded-xl border border-[#C2410C]/35 text-[#A53508] dark:text-[#FDBA8C] hover:bg-[#C2410C]/8 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>
                      {pushBusy ? 'جاري الإيقاف...' : 'إيقاف الإشعارات على هذا الجهاز'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* 3. Notification Category Preferences */}
            <div className="divide-y divide-[#EFEAE0] dark:divide-[#233134] rounded-2xl border border-[#E6E0D4] dark:border-[#243235] bg-white dark:bg-[#172123] overflow-hidden">
              <ToggleRow
                label="التذكيرات المجدولة"
                description="تنبيهات المهام والملاحظات التي حددت لها وقت تذكير عبر الخادم."
                checked={preferences.reminders_enabled}
                disabled={savingPreferences}
                onChange={(checked) => onUpdatePreferences({ reminders_enabled: checked })}
              />
              <ToggleRow
                label="الإشارات (@الاسم)"
                description="عندما يذكرك أحد أعضاء الفريق في مهمة أو ملاحظة."
                checked={preferences.mentions_enabled}
                disabled={savingPreferences}
                onChange={(checked) => onUpdatePreferences({ mentions_enabled: checked })}
              />
              <ToggleRow
                label="إسناد المهام"
                description="عندما يتم إسناد مهمة جديدة أو تحويل مسؤولية مهمة إليك."
                checked={preferences.assignments_enabled}
                disabled={savingPreferences}
                onChange={(checked) => onUpdatePreferences({ assignments_enabled: checked })}
              />
            </div>

            {/* 4. Optional Quiet Hours (Cairo Time) */}
            <div className="rounded-2xl bg-[#FAF8F4] dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Moon className="w-4 h-4 text-[#0F6B63] dark:text-[#3CC1B1]" />
                  <span className="text-xs font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                    ساعات الهدوء (اختياري — بتوقيت القاهرة)
                  </span>
                </div>
                {(preferences.quiet_hours_start || preferences.quiet_hours_end) && (
                  <button
                    type="button"
                    disabled={savingPreferences}
                    onClick={() =>
                      onUpdatePreferences({ quiet_hours_start: null, quiet_hours_end: null })
                    }
                    className="min-h-[32px] px-2 rounded-lg text-xs text-[#6B7776] hover:text-[#C2410C] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>إلغاء</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="quiet-start"
                    className="block text-[11px] text-[#6B7776] dark:text-[#96A8A7] mb-1"
                  >
                    من الساعة
                  </label>
                  <input
                    id="quiet-start"
                    type="time"
                    value={preferences.quiet_hours_start ?? ''}
                    disabled={savingPreferences}
                    onChange={(e) =>
                      onUpdatePreferences({ quiet_hours_start: e.target.value || null })
                    }
                    className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-white dark:bg-[#172123] px-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="quiet-end"
                    className="block text-[11px] text-[#6B7776] dark:text-[#96A8A7] mb-1"
                  >
                    حتى الساعة
                  </label>
                  <input
                    id="quiet-end"
                    type="time"
                    value={preferences.quiet_hours_end ?? ''}
                    disabled={savingPreferences}
                    onChange={(e) =>
                      onUpdatePreferences({ quiet_hours_end: e.target.value || null })
                    }
                    className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-white dark:bg-[#172123] px-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF]"
                  />
                </div>
              </div>
            </div>

            {/* 5. Test Push & HTTP Status Diagnostics */}
            <div className="rounded-2xl border border-[#E6E0D4] dark:border-[#243235] bg-white dark:bg-[#172123] p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                    اختبار الإشعار الحقيقي (Web Push)
                  </div>
                  <div className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-0.5">
                    يرسل إشعاراً حقيقياً لأجهزتك المسجّلة فقط ويعرض كود HTTP من خدمة الإشعارات.
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={testSending}
                onClick={() => void onSendTestPush()}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63]/10 hover:bg-[#0F6B63]/16 dark:bg-[#3CC1B1]/15 dark:hover:bg-[#3CC1B1]/22 border border-[#0F6B63]/25 dark:border-[#3CC1B1]/30 text-sm font-bold text-[#0F6B63] dark:text-[#6EE0D2] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>{testSending ? 'جاري الإرسال...' : 'إرسال إشعار تجريبي'}</span>
              </button>

              {lastTestResult && (
                <div className="rounded-xl bg-[#FAF8F4] dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235] p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="inline-flex items-center gap-1.5 text-[#1B2A2F] dark:text-[#E8EFEF]">
                      {lastTestResult.sent > 0 ? (
                        <CheckCircle2 className="w-4 h-4 text-[#1E8E5A]" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-[#C2410C]" />
                      )}
                      <span>
                        {lastTestResult.sent > 0
                          ? `تم التسليم إلى ${toArabicNumber(lastTestResult.sent)} جهاز`
                          : lastTestResult.skippedReason === 'no_subscriptions'
                            ? 'لا توجد أجهزة مسجّلة لحسابك بعد'
                            : lastTestResult.skippedReason === 'vapid_not_configured'
                              ? 'مفاتيح VAPID غير مضبوطة على الخادم'
                              : lastTestResult.error || 'تعذر التسليم'}
                      </span>
                    </span>
                    {lastTestResult.httpStatus && (
                      <span className="font-mono text-[11px] text-[#6B7776] dark:text-[#96A8A7]" dir="ltr">
                        API {lastTestResult.httpStatus}
                      </span>
                    )}
                  </div>

                  {lastTestResult.results.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-[#EFEAE0] dark:border-[#233134]">
                      {lastTestResult.results.map((r, idx) => (
                        <div
                          key={`${r.endpointHost}-${idx}`}
                          className="flex items-center justify-between gap-2 font-mono text-[11px]"
                          dir="ltr"
                        >
                          <span className="truncate text-[#556362] dark:text-[#9FB0AF]">
                            {r.endpointHost}
                          </span>
                          <span
                            className={`font-bold shrink-0 ${
                              r.success
                                ? 'text-[#156540] dark:text-[#7CE7AE]'
                                : 'text-[#C2410C] dark:text-[#FDBA8C]'
                            }`}
                          >
                            HTTP {r.statusCode ?? 'ERR'}
                            {r.pruned ? ' (removed)' : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 6. Account & Logout Card (always reachable on mobile & desktop) */}
            {onLogout && (
              <div className="rounded-2xl bg-[#FAF8F4] dark:bg-[#121B1D] border border-[#E6E0D4] dark:border-[#243235] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                    الحساب المسجّل حالياً
                  </div>
                  {userEmail && (
                    <div
                      className="text-xs text-[#6B7776] dark:text-[#96A8A7] truncate mt-0.5"
                      dir="ltr"
                    >
                      {userEmail}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-[#C2410C]/35 text-[#A53508] dark:text-[#FDBA8C] hover:bg-[#C2410C]/10 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                  <span>تسجيل الخروج</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="w-full min-h-[56px] px-4 py-3 flex items-center justify-between gap-4 text-start hover:bg-[#FAF8F4] dark:hover:bg-[#1B2729] transition-colors cursor-pointer disabled:opacity-60"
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
