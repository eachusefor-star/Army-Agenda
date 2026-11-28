import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CLIENT_ID } from '../lib/api';
import { playNotificationChime, registerAudioUnlock } from '../lib/notificationSound';
import { cairoClock, msUntilCairo9PM, toArabicNumber } from '../shared/cairoTime';
import { getMemberName, type RealtimeEvent, type TaskLogItem } from '../shared/types';

export interface NotificationPrefs {
  eveningReminder: boolean;
  notesAlert: boolean;
  mentionsAlert: boolean;
  tasksAlert: boolean;
  soundEnabled: boolean;
  alwaysShowOsNotification: boolean;
  myMemberId: number | null;
}

const PREFS_KEY = 'agenda-notification-prefs-v2';
const EVENING_NOTIFIED_KEY_PREFIX = 'agenda-9pm-notified-';

const DEFAULT_PREFS: NotificationPrefs = {
  eveningReminder: true,
  notesAlert: true,
  mentionsAlert: true,
  tasksAlert: true,
  soundEnabled: true,
  alwaysShowOsNotification: true,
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
      tasksAlert: parsed.tasksAlert ?? true,
      soundEnabled: parsed.soundEnabled ?? true,
      alwaysShowOsNotification: parsed.alwaysShowOsNotification ?? true,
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

  const swRegistrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const pendingCountsRef = useRef({ deanPending: 0, dailyPending: 0, total: 0 });
  const deanPending = deanTasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;
  const dailyPending = dailyTasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;
  const totalPending = deanPending + dailyPending;
  pendingCountsRef.current = { deanPending, dailyPending, total: totalPending };

  // Connect to active Service Worker (registered in production by main.tsx) for OS notification tray support
  // and unlock Web Audio on first user interaction.
  useEffect(() => {
    registerAudioUnlock();

    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let mounted = true;
    navigator.serviceWorker
      .getRegistration('/')
      .then((reg) => {
        if (mounted && reg) swRegistrationRef.current = reg;
      })
      .catch(() => {});

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; tab?: 'dean' | 'daily' | 'notes' } | null;
      if (data?.type === 'NOTIFICATION_NAVIGATE' && data.tab) {
        onNavigateTab(data.tab);
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      mounted = false;
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [onNavigateTab]);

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
      toast.info('المتصفح لا يدعم إشعارات النظام — ستصلك التنبيهات مع الصوت داخل التطبيق.');
      return 'unsupported' as const;
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted') {
        if (prefsRef.current.soundEnabled) {
          playNotificationChime(false);
        }
        toast.success('تم تفعيل إشعارات النظام بنجاح — ستظهر الإشعارات خارج التطبيق مع صوت.');
      } else if (result === 'denied') {
        toast.error('تم حظر إشعارات المتصفح. يمكنك تفعيلها من إعدادات الموقع.');
      }
      return result;
    } catch {
      return getNotificationPermission();
    }
  }, []);

  /**
   * Sends a real native OS notification in the system notification shade/tray
   * (via ServiceWorkerRegistration.showNotification for Android + desktop, falling back
   * to window.Notification) and plays a crisp notification chime sound.
   */
  const showSystemNotification = useCallback(
    async (opts: {
      title: string;
      body: string;
      tag: string;
      targetTab: 'dean' | 'daily' | 'notes';
      urgent?: boolean;
    }) => {
      const notifOptions: NotificationOptions & {
        renotify?: boolean;
        vibrate?: number[];
      } = {
        body: opts.body,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: opts.tag,
        dir: 'rtl',
        lang: 'ar',
        silent: false,
        renotify: true,
        vibrate: opts.urgent ? [220, 90, 220, 90, 220] : [180, 90, 180],
        data: { tab: opts.targetTab },
      };

      // Prefer active Service Worker registration so notifications appear in Android & Desktop notification trays
      try {
        const reg =
          swRegistrationRef.current ||
          ('serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/') : undefined);
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(opts.title, notifOptions);
          return true;
        }
      } catch {
        // Fallback below
      }

      try {
        const n = new Notification(opts.title, {
          body: opts.body,
          icon: '/icons/icon-192.png',
          tag: opts.tag,
          dir: 'rtl',
          lang: 'ar',
          silent: false,
        });
        n.onclick = () => {
          window.focus();
          onNavigateTab(opts.targetTab);
          n.close();
        };
        return true;
      } catch {
        return false;
      }
    },
    [onNavigateTab]
  );

  const dispatchAlert = useCallback(
    (opts: {
      title: string;
      body: string;
      tag: string;
      targetTab: 'dean' | 'daily' | 'notes';
      urgent?: boolean;
      forceOsWhenGranted?: boolean;
    }) => {
      const currentPrefs = prefsRef.current;
      const focused = isUserFocusedOnApp();
      const canUseOs =
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted';

      // Play crisp notification chime sound if enabled
      if (currentPrefs.soundEnabled) {
        playNotificationChime(Boolean(opts.urgent));
      }

      // Show in system notification shade/tray whenever permitted & (unfocused OR alwaysShowOsNotification OR forced)
      const shouldSendOs =
        canUseOs &&
        (!focused || currentPrefs.alwaysShowOsNotification || Boolean(opts.forceOsWhenGranted));

      if (shouldSendOs) {
        void showSystemNotification(opts);
      }

      // Also display a calm in-app toast when the user is looking at the app
      if (focused || !canUseOs) {
        toast.info(opts.title, {
          description: opts.body,
          action: {
            label: 'عرض',
            onClick: () => onNavigateTab(opts.targetTab),
          },
          duration: 6000,
        });
      }
    },
    [onNavigateTab, showSystemNotification]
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
        urgent: true,
        forceOsWhenGranted: forceShow,
      });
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

  // Handle incoming realtime events for live notes, @mentions, new tasks, and completed tasks
  const handleRealtimeNotification = useCallback(
    (event: RealtimeEvent) => {
      // Never notify the tab that initiated the mutation
      if (event.clientId && event.clientId === CLIENT_ID) return;

      const currentPrefs = prefsRef.current;
      const myName = currentPrefs.myMemberId ? getMemberName(currentPrefs.myMemberId) : null;
      const mentions = event.mentions ?? [];

      const relevantMention =
        mentions.length > 0 && (!myName || mentions.includes(myName));

      // 1. New note (with or without mention)
      if (event.type === 'notes:changed' && event.action === 'created' && event.note) {
        if (relevantMention && currentPrefs.mentionsAlert) {
          const who = myName && mentions.includes(myName) ? 'ذكرك' : `ذكر ${mentions.join('، ')}`;
          dispatchAlert({
            title: `إشارة في ملاحظة جديدة (${who})`,
            body: event.note.body.slice(0, 140),
            tag: `note-mention-${event.note.id}`,
            targetTab: 'notes',
            urgent: true,
          });
          return;
        }

        if (currentPrefs.notesAlert) {
          const importancePrefix =
            event.note.type === 'important' ? 'ملاحظة هامة جديدة' : 'ملاحظة جديدة للفريق';
          dispatchAlert({
            title: importancePrefix,
            body: event.note.body.slice(0, 140),
            tag: `note-${event.note.id}`,
            targetTab: 'notes',
            urgent: event.note.type === 'important',
          });
        }
        return;
      }

      // 2. Mention on edited note or created/edited task
      if (relevantMention && currentPrefs.mentionsAlert) {
        if (event.type === 'notes:changed' && event.note) {
          dispatchAlert({
            title: `إشارة في ملاحظة (${mentions.join('، ')})`,
            body: event.note.body.slice(0, 140),
            tag: `note-edit-mention-${event.note.id}`,
            targetTab: 'notes',
            urgent: true,
          });
          return;
        }
        if (event.type === 'tasks:changed' && event.taskTitle) {
          dispatchAlert({
            title: `إشارة في مهمة (${mentions.join('، ')})`,
            body: event.taskTitle.slice(0, 140),
            tag: `task-mention-${Date.now()}`,
            targetTab: event.list === 'dean' ? 'dean' : 'daily',
            urgent: true,
          });
          return;
        }
      }

      // 3. Teammate added a new task
      if (
        event.type === 'tasks:changed' &&
        event.action === 'created' &&
        event.taskTitle &&
        currentPrefs.tasksAlert
      ) {
        const sectionName = event.list === 'dean' ? 'استقبال العميد' : 'المهام اليومية';
        dispatchAlert({
          title: `مهمة جديدة في ${sectionName}`,
          body: event.taskTitle.slice(0, 140),
          tag: `task-new-${Date.now()}`,
          targetTab: event.list === 'dean' ? 'dean' : 'daily',
        });
        return;
      }

      // 4. Teammate completed a task
      if (
        event.type === 'logs:changed' &&
        event.taskStatus === 'done' &&
        event.taskTitle &&
        currentPrefs.tasksAlert
      ) {
        const byText = event.actorName ? `بواسطة ${event.actorName}` : '';
        dispatchAlert({
          title: `تم إنجاز مهمة ${byText}`.trim(),
          body: event.taskTitle.slice(0, 140),
          tag: `task-done-${Date.now()}`,
          targetTab: event.list === 'dean' ? 'dean' : 'daily',
        });
      }
    },
    [dispatchAlert]
  );

  const dismissEveningBanner = useCallback(() => {
    setEveningBanner((prev) => ({ ...prev, visible: false }));
  }, []);

  const triggerTestNotification = useCallback(async () => {
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      await requestPermission();
    }

    const count = pendingCountsRef.current.total;
    dispatchAlert({
      title: 'أجندة اليوم — إشعار تجريبي',
      body:
        count > 0
          ? `الإشعارات الخارجية والصوت شغالين! حالياً فيه ${toArabicNumber(count)} مهام مفتوحة اليوم.`
          : 'الإشعارات الخارجية والصوت شغالين بنجاح زي باقي التطبيقات!',
      tag: `agenda-test-${Date.now()}`,
      targetTab: 'notes',
      urgent: false,
      forceOsWhenGranted: true,
    });
  }, [dispatchAlert, requestPermission]);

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
