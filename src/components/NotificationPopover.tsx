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
  Languages,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  Send,
  Settings2,
  Smartphone,
  Sun,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { ThemePreference } from '../hooks/useTheme';
import type { BrowserPermissionState, TestPushResponse } from '../lib/pushClient';
import { toArabicNumber } from '../shared/cairoTime';
import { useStatusLabels } from '../shared/statusLabels';
import {
  MEMBER_STYLES,
  TEAM_MEMBERS,
  type Member,
  type NotificationPreferences,
  type NotificationRecord,
  type NotificationType,
} from '../shared/types';
import { BottomSheet } from './BottomSheet';
import { CompactListSkeleton } from './SkeletonCards';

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
  userDisplayName?: string | null;
  currentUserId?: string | null;
  members?: Member[];
  onLogout?: () => void;
  themePreference?: ThemePreference;
  onChangeThemePreference?: (next: ThemePreference) => void;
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
        bg: 'bg-amber-50 dark:bg-amber-500/15',
        text: 'text-amber-700 dark:text-amber-300',
        label: 'تذكير',
      };
    case 'mention':
      return {
        icon: AtSign,
        bg: 'bg-blue-50 dark:bg-blue-500/15',
        text: 'text-blue-700 dark:text-blue-300',
        label: 'إشارة',
      };
    case 'assignment':
      return {
        icon: ClipboardCheck,
        bg: 'bg-indigo-50 dark:bg-indigo-500/15',
        text: 'text-indigo-700 dark:text-indigo-300',
        label: 'إسناد مهمة',
      };
    case 'note':
      return {
        icon: MessageSquare,
        bg: 'bg-teal-50 dark:bg-teal-500/15',
        text: 'text-teal-700 dark:text-teal-300',
        label: 'ملاحظة جديدة',
      };
    default:
      return {
        icon: Bell,
        bg: 'bg-slate-100 dark:bg-slate-800',
        text: 'text-slate-600 dark:text-slate-300',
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
  userDisplayName,
  currentUserId,
  members = [],
  onLogout,
  themePreference,
  onChangeThemePreference,
}: NotificationSheetProps) {
  const [tab, setTab] = useState<SheetTab>('inbox');
  const { locale: statusLocale, setLocale: setStatusLocale } = useStatusLabels();
  const effectiveMembers = members.length > 0 ? members : [...TEAM_MEMBERS];

  const statusMeta = (() => {
    if (!pushSupported || permission === 'unsupported') {
      return {
        label: 'غير مدعومة',
        tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
        description:
          'هذا المتصفح لا يدعم Web Push. ما زال بإمكانك متابعة كل إشعاراتك هنا داخل مركز الإشعارات.',
      };
    }
    if (permission === 'denied') {
      return {
        label: 'محظورة',
        tone: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300',
        description:
          'تم حظر الإشعارات في إعدادات المتصفح. افتح إعدادات الموقع من شريط العنوان واسمح بالإشعارات ثم أعد التفعيل.',
      };
    }
    if (permission === 'granted' && deviceSubscribed) {
      return {
        label: 'مفعّلة',
        tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
        description:
          'هذا الجهاز مسجّل في إشعارات الخادم — ستصلك التذكيرات والإشارات والمهام المسندة إليك حتى لو التطبيق مغلق تماماً.',
      };
    }
    return {
      label: 'غير مفعّلة',
      tone: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
      description:
        'اضغط «تفعيل الإشعارات على هذا الجهاز» لاستلام الإشعارات من الخادم حتى عندما يكون التطبيق والمتصفح مغلقين.',
    };
  })();

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="مركز الإشعارات والإعدادات"
      subtitle="إشعارات موجّهة لحسابك وتفضيلات العرض والمظهر."
    >
      <div className="space-y-4">
        {/* Segmented Tabs: Inbox vs Settings */}
        <div
          role="tablist"
          aria-label="أقسام مركز الإشعارات"
          className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'inbox'}
            onClick={() => setTab('inbox')}
            className={`min-h-[44px] px-3 rounded-lg text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
              tab === 'inbox'
                ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Bell className="w-4 h-4" />
            <span>الإشعارات</span>
            {unreadCount > 0 && (
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-orange-600 text-white text-[11px] font-bold tabular-nums inline-flex items-center justify-center">
                {toArabicNumber(unreadCount)}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'settings'}
            onClick={() => setTab('settings')}
            className={`min-h-[44px] px-3 rounded-lg text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
              tab === 'settings'
                ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings2 className="w-4 h-4" />
            <span>الإعدادات</span>
            {!deviceSubscribed && (
              <span
                className="w-2 h-2 rounded-full bg-amber-500"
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
            {!deviceSubscribed && pushSupported && permission !== 'denied' && (
              <div className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)] px-3.5 py-2.5 flex items-center justify-between gap-3">
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  الإشعارات في الخلفية غير مفعّلة على هذا الجهاز بعد.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('settings')}
                  className="min-h-[36px] px-3 rounded-lg bg-blue-600 dark:bg-blue-500 text-white text-xs font-bold whitespace-nowrap active:scale-95 transition-all cursor-pointer"
                >
                  تفعيل
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                {unreadCount > 0
                  ? `${toArabicNumber(unreadCount)} غير مقروء`
                  : 'كل الإشعارات مقروءة'}
              </span>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>تحديد الكل كمقروء</span>
                </button>
              )}
            </div>

            {isLoadingNotifications ? (
              <CompactListSkeleton count={4} />
            ) : notifications.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[var(--border-strong)] py-10 px-4 text-center space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 mx-auto flex items-center justify-center">
                  <Bell className="w-5 h-5" />
                </div>
                <p className="text-sm font-bold text-[var(--text-primary)]">
                  لا توجد إشعارات حالياً
                </p>
                <p className="text-xs text-[var(--text-muted)] max-w-xs mx-auto leading-relaxed">
                  ستظهر هنا التذكيرات المجدولة، الإشارات (@الاسم)، والمهام المسندة إليك فور وصولها.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden">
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
                          ? 'bg-blue-50/60 dark:bg-blue-500/10 hover:bg-blue-50 dark:hover:bg-blue-500/15'
                          : 'hover:bg-[var(--bg-subtle)]/70'
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-xl ${style.bg} ${style.text} flex items-center justify-center shrink-0 mt-0.5`}
                      >
                        <TypeIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[var(--text-primary)] truncate">
                            {item.title}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap shrink-0">
                            {formatRelativeArabicTime(item.created_at)}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                          {item.body}
                        </p>
                        <div className="flex items-center gap-2 pt-0.5">
                          <span className={`text-[11px] font-semibold ${style.text}`}>
                            {style.label}
                          </span>
                          {item.push_sent_at && (
                            <span className="text-[10px] text-[var(--text-muted)]">
                              • أُرسل للجهاز
                            </span>
                          )}
                        </div>
                      </div>
                      {unread && (
                        <span
                          className="w-2.5 h-2.5 rounded-full bg-blue-600 dark:bg-blue-400 shrink-0 mt-2"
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
        {/* TAB 2: DISPLAY PREFERENCES, PUSH SUBSCRIPTION & ACCOUNT           */}
        {/* ================================================================= */}
        {tab === 'settings' && (
          <div className="space-y-4">
            {/* 0. Display Preferences: Status Label Language (EN/AR) & Theme (System/Light/Dark) */}
            <div className="rounded-2xl bg-[var(--bg-subtle)]/65 dark:bg-slate-900/70 border border-[var(--border-default)] p-4 space-y-3.5">
              {/* Status Labels Language Setting */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Languages className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="text-xs font-bold text-[var(--text-primary)]">
                    لغة شارات حالة المهام (للعرض فقط)
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)]">
                  <button
                    type="button"
                    onClick={() => setStatusLocale('en')}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      statusLocale === 'en'
                        ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <bdi dir="ltr">English (To Do / Done)</bdi>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusLocale('ar')}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      statusLocale === 'ar'
                        ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    العربية (قيد الانتظار / تم)
                  </button>
                </div>
              </div>

              {/* Theme Appearance Setting */}
              {themePreference && onChangeThemePreference && (
                <div className="space-y-2 pt-2 border-t border-[var(--border-default)]">
                  <span className="block text-xs font-bold text-[var(--text-primary)]">
                    مظهر التطبيق
                  </span>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)]">
                    {(
                      [
                        { id: 'system', label: 'النظام', icon: Monitor },
                        { id: 'light', label: 'فاتح', icon: Sun },
                        { id: 'dark', label: 'داكن', icon: Moon },
                      ] as const
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = themePreference === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeThemePreference(opt.id)}
                          className={`min-h-[40px] px-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                            active
                              ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 1. Member Identity Binding */}
            <div className="rounded-2xl bg-[var(--bg-subtle)]/65 dark:bg-slate-900/70 border border-[var(--border-default)] p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <label
                  htmlFor="notif-member-bind"
                  className="text-xs font-bold text-[var(--text-primary)]"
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
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:opacity-60"
              >
                <option value="">اختر اسمك لربط حسابك...</option>
                {effectiveMembers.map((m) => {
                  const takenByOther = Boolean(
                    m.auth_user_id && currentUserId && m.auth_user_id !== currentUserId
                  );
                  return (
                    <option key={m.id} value={m.id} disabled={takenByOther}>
                      {m.name} —{' '}
                      {takenByOther
                        ? 'مرتبط بحساب آخر'
                        : `استقبال إشارات @${m.name} والمهام المسندة إليّ`}
                    </option>
                  );
                })}
              </select>
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                لا يتم إرسال الإشعارات عشوائياً لكل الفريق؛ الخادم يرسل الإشعار فقط للشخص المُشار
                إليه أو المسندة إليه المهمة بناءً على ربط حسابه.
              </p>
            </div>

            {/* 2. Device Web Push Card */}
            <div className="rounded-2xl bg-[var(--bg-subtle)]/65 dark:bg-slate-900/70 border border-[var(--border-default)] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                    {permission === 'granted' && deviceSubscribed ? (
                      <BellRing className="w-5 h-5" />
                    ) : permission === 'denied' ? (
                      <BellOff className="w-5 h-5 text-red-600 dark:text-red-400" />
                    ) : (
                      <Bell className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold text-[var(--text-primary)]">
                        إشعارات الخلفية (Web Push)
                      </p>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${statusMeta.tone}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                      {statusMeta.description}
                    </p>
                  </div>
                </div>
              </div>

              <div className="text-xs text-[var(--text-secondary)] flex items-center justify-between pt-0.5">
                <span>الأجهزة المسجّلة لحسابك:</span>
                <span className="font-bold tabular-nums text-[var(--text-primary)]">
                  {toArabicNumber(deviceCount)}
                </span>
              </div>

              {pushStatusNote && (
                <div className="rounded-xl px-3 py-2.5 text-xs bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{pushStatusNote}</span>
                </div>
              )}

              <div
                className={`rounded-xl px-3 py-2.5 text-xs flex items-start gap-2 leading-relaxed ${
                  iosNeedsInstall
                    ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35'
                    : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-default)]'
                }`}
              >
                <Smartphone className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  على <strong>iPhone</strong>: يجب تثبيت التطبيق أولاً عبر زر المشاركة ←{' '}
                  <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong> ثم فتحه من
                  الأيقونة لتفعيل الإشعارات.
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                {!deviceSubscribed && pushSupported && permission !== 'denied' && (
                  <button
                    type="button"
                    disabled={pushBusy || iosNeedsInstall}
                    onClick={() => void onEnableOnThisDevice()}
                    className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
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
                    className="flex-1 min-h-[44px] px-4 py-2 rounded-xl border border-red-200 dark:border-red-500/35 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-500/12 text-sm font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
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
            <div className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden">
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
              <ToggleRow
                label="ملاحظات الفريق"
                description="عندما يرسل أحد أعضاء الفريق ملاحظة جديدة مع تفعيل إشعار الجميع."
                checked={preferences.notes_enabled}
                disabled={savingPreferences}
                onChange={(checked) => onUpdatePreferences({ notes_enabled: checked })}
              />
            </div>

            {/* 4. Optional Quiet Hours (Cairo Time) */}
            <div className="rounded-2xl bg-[var(--bg-subtle)]/65 dark:bg-slate-900/70 border border-[var(--border-default)] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Moon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span className="text-xs font-bold text-[var(--text-primary)]">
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
                    className="min-h-[36px] px-2.5 rounded-lg text-xs text-[var(--text-muted)] hover:text-red-600 inline-flex items-center gap-1 cursor-pointer"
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
                    className="block text-[11px] text-[var(--text-muted)] mb-1"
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
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="quiet-end"
                    className="block text-[11px] text-[var(--text-muted)] mb-1"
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
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-primary)]"
                  />
                </div>
              </div>
            </div>

            {/* 5. Test Push & HTTP Status Diagnostics */}
            <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4 space-y-3">
              <div>
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  اختبار الإشعار الحقيقي (Web Push)
                </div>
                <div className="text-xs text-[var(--text-muted)] mt-0.5">
                  يرسل إشعاراً حقيقياً لأجهزتك المسجّلة فقط ويعرض كود HTTP من خدمة الإشعارات.
                </div>
              </div>

              <button
                type="button"
                disabled={testSending}
                onClick={() => void onSendTestPush()}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 dark:bg-blue-500/15 dark:hover:bg-blue-500/22 border border-blue-200 dark:border-blue-500/35 text-sm font-bold text-blue-700 dark:text-blue-300 inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>{testSending ? 'جاري الإرسال...' : 'إرسال إشعار تجريبي'}</span>
              </button>

              {lastTestResult && (
                <div className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)] p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
                      {lastTestResult.sent > 0 ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                      )}
                      <span>
                        {lastTestResult.sent > 0
                          ? `تم التسليم إلى ${toArabicNumber(lastTestResult.sent)} جهاز`
                          : lastTestResult.skippedReason === 'no_devices' ||
                              lastTestResult.skippedReason === 'no_subscriptions'
                            ? 'لا توجد أجهزة مسجّلة لحسابك بعد'
                            : lastTestResult.skippedReason === 'vapid_not_configured'
                              ? 'مفاتيح VAPID غير مضبوطة على الخادم'
                              : lastTestResult.error || 'تعذر التسليم'}
                      </span>
                    </span>
                    {lastTestResult.httpStatus && (
                      <span className="font-mono text-[11px] text-[var(--text-muted)]" dir="ltr">
                        API {lastTestResult.httpStatus}
                      </span>
                    )}
                  </div>

                  {lastTestResult.results.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-[var(--border-default)]">
                      {lastTestResult.results.map((r, idx) => (
                        <div
                          key={`${r.endpointHost}-${idx}`}
                          className="flex items-center justify-between gap-2 font-mono text-[11px]"
                          dir="ltr"
                        >
                          <span className="truncate text-[var(--text-secondary)]">
                            {r.endpointHost}
                          </span>
                          <span
                            className={`font-bold shrink-0 ${
                              r.success
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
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

            {/* 6. Account & Logout / Switch Account Card */}
            {onLogout && (
              <div className="rounded-2xl bg-[var(--bg-subtle)]/65 dark:bg-slate-900/70 border border-[var(--border-default)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {(() => {
                    const st = boundMemberId ? MEMBER_STYLES[boundMemberId] : null;
                    return (
                      <span
                        className={`w-9 h-9 rounded-full inline-flex items-center justify-center font-bold text-sm shrink-0 ${
                          st ? `${st.bg} ${st.text}` : 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {st?.initial || (userDisplayName || userEmail || 'ع').slice(0, 1)}
                      </span>
                    );
                  })()}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                      {userDisplayName || 'الحساب المسجّل حالياً'}
                    </div>
                    {userEmail && (
                      <div
                        className="text-xs text-[var(--text-muted)] truncate mt-0.5"
                        dir="ltr"
                      >
                        {userEmail}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-red-200 dark:border-red-500/35 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-500/12 text-xs font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                  <span>تسجيل الخروج / تبديل الحساب</span>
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
      className="w-full min-h-[56px] px-4 py-3 flex items-center justify-between gap-4 text-start hover:bg-[var(--bg-subtle)]/60 transition-colors cursor-pointer disabled:opacity-60"
    >
      <div>
        <div className="text-sm font-semibold text-[var(--text-primary)]">{label}</div>
        <div className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
          {description}
        </div>
      </div>
      <span
        className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 inline-flex items-center ${
          checked
            ? 'bg-blue-600 dark:bg-blue-500 justify-start'
            : 'bg-slate-300 dark:bg-slate-700 justify-end'
        }`}
      >
        <span className="w-5 h-5 rounded-full bg-white shadow-sm inline-flex items-center justify-center">
          {checked && <Check className="w-3 h-3 text-blue-600" />}
        </span>
      </span>
    </button>
  );
}
