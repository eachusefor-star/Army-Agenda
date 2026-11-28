import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CLIENT_ID } from '../lib/api';
import { cairoClock, msUntilCairo9PM, toArabicNumber } from '../shared/cairoTime';
import { getMemberName, type RealtimeEvent, type TaskLogItem } from '../shared/types';

export interface NotificationPrefs {
  eveningReminder: boolean;
  notesAlert: boolean;
  mentionsAlert: boolean;
  myMemberId: number | null;
}

const PREFS_KEY = 'agenda-notification-prefs-v1';
const EVENING_NOTIFIED_KEY_PREFIX = 'agenda-9pm-notified-';

const DEFAULT_PREFS: NotificationPrefs = {
  eveningReminder: true,
  notesAlert: true,
  mentionsAlert: true,
  myMemberId: null,
};

function loadPrefs(): NotificationPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      eveningReminder: parsed.eveningReminder ?? true,
      notesAlert: parsed.notesAlert ?? true,
      mentionsAlert: parsed.mentionsAlert ?? true,
      myMemberId: typeof parsed.myMemberId === 'number' ? parsed.myMemberId : null,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

function isUserFocusedOnApp(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState === 'visible' && document.hasFocus();
}

export interface EveningBannerState {
  visible: boolean;
  pendingCount: number;
  deanPending: number;
  dailyPending: number;
}

interface UseNotificationsOptions {
  todayDate: string;
  deanTasks: TaskLogItem[];
  dailyTasks: TaskLogItem[];
  onNavigateTab: (tab: 'dean' | 'daily' | 'notes') => void;
}

export function useNotifications({
  todayDate,
  deanTasks,
  dailyTasks,
  onNavigateTab,
}: UseNotificationsOptions) {
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    getNotificationPermission
  );
  const [prefs, setPrefs] = useState<NotificationPrefs>(loadPrefs);
  const [eveningBanner, setEveningBanner] = useState<EveningBannerState>({
    visible: false,
    pendingCount: 0,
    deanPending: 0,
    dailyPending: 0,
  });

  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const pendingCountsRef = useRef({ deanPending: 0, dailyPending: 0, total: 0 });
  const deanPending = deanTasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;
  const dailyPending = dailyTasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;
  const totalPending = deanPending + dailyPending;
  pendingCountsRef.current = { deanPending, dailyPending, total: totalPending };

  const updatePrefs = useCallback((patch: Partial<NotificationPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const requestPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPermission('unsupported');
      toast.info('المتصفح لا يدعم إشعارات النظام — ستصلك التنبيهات داخل التطبيق.');
      return 'unsupported' as const;
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted') {
        toast.success('تم تفعيل إشعارات المتصفح بنجاح.');
      } else if (result === 'denied') {
        toast.error('تم حظر إشعارات المتصفح. يمكنك تفعيلها من إعدادات الموقع.');
      }
      return result;
    } catch {
      return getNotificationPermission();
    }
  }, []);

  /**
   * Focus-aware dispatcher:
   * - If the user is NOT focused on the tab (hidden or blurred) AND browser permission is granted,
   *   dispatches a native Web Notification that focuses the window & jumps to the target tab on click.
   * - If the user IS actively focused on the app, avoids noisy OS popups and shows a calm in-app toast.
   */
  const dispatchAlert = useCallback(
    (opts: {
      title: string;
      body: string;
      tag: string;
      targetTab: 'dean' | 'daily' | 'notes';
      forceOsWhenGranted?: boolean;
    }) => {
      const focused = isUserFocusedOnApp();
      const canUseOs =
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted';

      if (canUseOs && (!focused || opts.forceOsWhenGranted)) {
        try {
          const n = new Notification(opts.title, {
            body: opts.body,
            tag: opts.tag,
            dir: 'rtl',
            lang: 'ar',
          });
          n.onclick = () => {
            window.focus();
            onNavigateTab(opts.targetTab);
            n.close();
          };
          if (!focused) return;
        } catch {
          // Fall back cleanly to in-app toast if OS Notification constructor throws
        }
      }

      toast.info(opts.title, {
        description: opts.body,
        action: {
          label: 'عرض',
          onClick: () => onNavigateTab(opts.targetTab),
        },
        duration: 6000,
      });
    },
    [onNavigateTab]
  );

  // Trigger 9:00 PM Cairo check once per Cairo evening if any tasks remain todo/doing
  const checkEveningPending = useCallback(
    (forceShow = false) => {
      const currentPrefs = prefsRef.current;
      if (!forceShow && !currentPrefs.eveningReminder) return;

      const clock = cairoClock();
      if (!forceShow && clock.hour < 21) return;

      const { deanPending: dp, dailyPending: lp, total } = pendingCountsRef.current;
      if (total === 0) {
        setEveningBanner((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }

      const storageKey = `${EVENING_NOTIFIED_KEY_PREFIX}${clock.dateStr}`;
      if (!forceShow) {
        try {
          if (localStorage.getItem(storageKey) === '1') return;
          localStorage.setItem(storageKey, '1');
        } catch {
          // ignore
        }
      }

      const parts: string[] = [];
      if (dp > 0) parts.push(`${toArabicNumber(dp)} في استقبال العميد`);
      if (lp > 0) parts.push(`${toArabicNumber(lp)} في المهام اليومية`);
      const summaryBody = `لسه فيه ${toArabicNumber(total)} مهام مفتوحة (${parts.join(' و ')}) بعد الساعة ٩ مساءً بتوقيت القاهرة.`;

      const targetTab = dp > 0 ? 'dean' : 'daily';

      if (isUserFocusedOnApp() && !forceShow) {
        setEveningBanner({
          visible: true,
          pendingCount: total,
          deanPending: dp,
          dailyPending: lp,
        });
      } else {
        setEveningBanner({
          visible: true,
          pendingCount: total,
          deanPending: dp,
          dailyPending: lp,
        });
        dispatchAlert({
          title: 'تذكير المساء — مهام لسه ما خلصتش',
          body: summaryBody,
          tag: `agenda-9pm-${clock.dateStr}`,
          targetTab,
          forceOsWhenGranted: forceShow,
        });
      }
    },
    [dispatchAlert]
  );

  // Schedule exact timer for 21:00 Africa/Cairo today + re-check when date changes
  useEffect(() => {
    const ms = msUntilCairo9PM();
    if (ms === 0) {
      checkEveningPending(false);
      return;
    }

    const timer = window.setTimeout(() => {
      checkEveningPending(false);
    }, ms);

    return () => window.clearTimeout(timer);
  }, [todayDate, checkEveningPending, totalPending]);

  // Auto-hide evening banner if all pending tasks get completed
  useEffect(() => {
    if (totalPending === 0 && eveningBanner.visible) {
      setEveningBanner({ visible: false, pendingCount: 0, deanPending: 0, dailyPending: 0 });
    } else if (eveningBanner.visible && totalPending !== eveningBanner.pendingCount) {
      setEveningBanner({
        visible: true,
        pendingCount: totalPending,
        deanPending,
        dailyPending,
      });
    }
  }, [totalPending, deanPending, dailyPending, eveningBanner.visible, eveningBanner.pendingCount]);

  // Handle incoming WebSocket events for live notes & @mentions (respecting focus & clientId)
  const handleRealtimeNotification = useCallback(
    (event: RealtimeEvent) => {
      // Never notify the tab that initiated the mutation
      if (event.clientId && event.clientId === CLIENT_ID) return;

      const currentPrefs = prefsRef.current;
      const myName = currentPrefs.myMemberId ? getMemberName(currentPrefs.myMemberId) : null;
      const mentions = event.mentions ?? [];

      const relevantMention =
        mentions.length > 0 && (!myName || mentions.includes(myName));

      if (event.type === 'notes:changed' && event.action === 'created' && event.note) {
        if (relevantMention && currentPrefs.mentionsAlert) {
          const who = myName && mentions.includes(myName) ? `ذكرك` : `ذكر ${mentions.join('، ')}`;
          dispatchAlert({
            title: `إشارة في ملاحظة جديدة (${who})`,
            body: event.note.body.slice(0, 120),
            tag: `note-mention-${event.note.id}`,
            targetTab: 'notes',
          });
          return;
        }

        if (currentPrefs.notesAlert) {
          const importancePrefix = event.note.type === 'important' ? 'ملاحظة هامة جديدة' : 'ملاحظة جديدة للفريق';
          dispatchAlert({
            title: importancePrefix,
            body: event.note.body.slice(0, 120),
            tag: `note-${event.note.id}`,
            targetTab: 'notes',
          });
        }
        return;
      }

      if (relevantMention && currentPrefs.mentionsAlert) {
        if (event.type === 'notes:changed' && event.note) {
          dispatchAlert({
            title: `إشارة في ملاحظة (${mentions.join('، ')})`,
            body: event.note.body.slice(0, 120),
            tag: `note-edit-mention-${event.note.id}`,
            targetTab: 'notes',
          });
        } else if (event.type === 'tasks:changed' && event.taskTitle) {
          dispatchAlert({
            title: `إشارة في مهمة (${mentions.join('، ')})`,
            body: event.taskTitle.slice(0, 120),
            tag: `task-mention-${Date.now()}`,
            targetTab: event.list === 'dean' ? 'dean' : 'daily',
          });
        }
      }
    },
    [dispatchAlert]
  );

  const dismissEveningBanner = useCallback(() => {
    setEveningBanner((prev) => ({ ...prev, visible: false }));
  }, []);

  const triggerTestNotification = useCallback(() => {
    const count = pendingCountsRef.current.total;
    dispatchAlert({
      title: 'تجربة تنبيهات أجندة اليوم',
      body:
        count > 0
          ? `التنبيهات شغالة! حالياً فيه ${toArabicNumber(count)} مهام مفتوحة اليوم.`
          : 'التنبيهات شغالة بنجاح! ستصلك تنبيهات المهام بعد ٩ مساءً والملاحظات والإشارات.',
      tag: `agenda-test-${Date.now()}`,
      targetTab: 'dean',
      forceOsWhenGranted: true,
    });
  }, [dispatchAlert]);

  return {
    permission,
    prefs,
    eveningBanner,
    updatePrefs,
    requestPermission,
    dismissEveningBanner,
    handleRealtimeNotification,
    triggerTestNotification,
    checkEveningPending,
  };
}
