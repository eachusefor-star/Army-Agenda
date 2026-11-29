import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CLIENT_ID } from '../lib/api';
import { playNotificationChime, registerAudioUnlock } from '../lib/notificationSound';
import {
  dispatchTeamPush,
  getDeviceId,
  subscribeDeviceToWebPush,
  type PushRegistrationStatus,
} from '../lib/pushClient';
import { cairoClock, msUntilCairo9PM, toArabicNumber } from '../shared/cairoTime';
import {
  buildNotificationFromEvent,
  createNotificationEventId,
} from '../shared/notificationCopy';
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
  isAuthenticated: boolean;
  todayDate: string;
  deanTasks: TaskLogItem[];
  dailyTasks: TaskLogItem[];
  onNavigateTab: (tab: 'dean' | 'daily' | 'notes') => void;
}

export function useNotifications({
  isAuthenticated,
  todayDate,
  deanTasks,
  dailyTasks,
  onNavigateTab,
}: UseNotificationsOptions) {
  const queryClient = useQueryClient();
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    getNotificationPermission
  );
  const [pushStatus, setPushStatus] = useState<PushRegistrationStatus>('idle');
  const [pushError, setPushError] = useState<string | null>(null);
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

  // Track recently seen alert keys (eventId / tag) so Broadcast + postgres_changes + Web Push never duplicate
  const seenAlertsRef = useRef<Map<string, number>>(new Map());

  const markAndCheckDuplicate = useCallback((keys: Array<string | undefined>): boolean => {
    const now = Date.now();
    const map = seenAlertsRef.current;
    for (const [k, ts] of map.entries()) {
      if (now - ts > 20_000) map.delete(k);
    }
    const validKeys = keys.filter((k): k is string => Boolean(k && k.length > 0));
    if (validKeys.some((k) => map.has(k))) {
      return true;
    }
    for (const k of validKeys) {
      map.set(k, now);
    }
    return false;
  }, []);

  const pendingCountsRef = useRef({ deanPending: 0, dailyPending: 0, total: 0 });
  const deanPending = deanTasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;
  const dailyPending = dailyTasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;
  const totalPending = deanPending + dailyPending;
  pendingCountsRef.current = { deanPending, dailyPending, total: totalPending };

  // Sync Web Push subscription with server whenever authenticated & permission granted (or member changes)
  const syncPushSubscription = useCallback(async (memberId: number | null) => {
    const res = await subscribeDeviceToWebPush(memberId);
    setPushStatus(res.status);
    setPushError(res.error ?? null);
    return res;
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    if (permission === 'granted') {
      void syncPushSubscription(prefs.myMemberId);
    } else if (permission === 'denied') {
      setPushStatus('denied');
    } else if (permission === 'unsupported') {
      setPushStatus('unsupported');
    } else {
      setPushStatus('unsubscribed');
    }
  }, [isAuthenticated, permission, prefs.myMemberId, syncPushSubscription]);

  // Connect to active Service Worker & unlock Web Audio on first user interaction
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
      const data = event.data as {
        type?: string;
        tab?: 'dean' | 'daily' | 'notes';
        eventId?: string;
        tag?: string;
        title?: string;
        body?: string;
        urgent?: boolean;
      } | null;

      if (data?.type === 'NOTIFICATION_NAVIGATE' && data.tab) {
        onNavigateTab(data.tab);
        return;
      }

      if (data?.type === 'PUSH_RECEIVED') {
        // Record eventId/tag so Realtime channel won't fire a duplicate OS notification
        const alreadyHandled = markAndCheckDuplicate([data.eventId, data.tag]);
        void queryClient.invalidateQueries({ queryKey: ['day'] });
        void queryClient.invalidateQueries({ queryKey: ['notes'] });

        if (!alreadyHandled && prefsRef.current.soundEnabled) {
          playNotificationChime(Boolean(data.urgent));
        }
        if (!alreadyHandled && isUserFocusedOnApp() && data.title) {
          toast.info(data.title, {
            description: data.body,
            action: data.tab
              ? {
                  label: 'عرض',
                  onClick: () => onNavigateTab(data.tab!),
                }
              : undefined,
            duration: 6000,
          });
        }
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      mounted = false;
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [onNavigateTab, queryClient, markAndCheckDuplicate]);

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
      setPushStatus('unsupported');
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
        const pushRes = await syncPushSubscription(prefsRef.current.myMemberId);
        if (pushRes.status === 'subscribed') {
          toast.success(
            'تم تفعيل الإشعارات بنجاح — ستصلك الإشعارات حتى لو التطبيق مقفول!'
          );
        } else if (pushRes.status === 'ios_requires_install') {
          toast.info(
            'على iPhone، ثبّت التطبيق على الشاشة الرئيسية أولاً لتصلك الإشعارات والتطبيق مقفول.'
          );
        } else {
          toast.success(
            'تم تفعيل إشعارات المتصفح بنجاح — ستظهر الإشعارات خارج التطبيق مع صوت.'
          );
        }
      } else if (result === 'denied') {
        setPushStatus('denied');
        toast.error('تم حظر إشعارات المتصفح. يمكنك تفعيلها من إعدادات الموقع.');
      }
      return result;
    } catch {
      return getNotificationPermission();
    }
  }, [syncPushSubscription]);

  /**
   * Sends a real native OS notification in the system notification shade/tray
   * and plays a crisp notification chime sound.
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

      try {
        const reg =
          swRegistrationRef.current ||
          ('serviceWorker' in navigator
            ? await navigator.serviceWorker.getRegistration('/')
            : undefined);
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

      if (currentPrefs.soundEnabled) {
        playNotificationChime(Boolean(opts.urgent));
      }

      const shouldSendOs =
        canUseOs &&
        (!focused || currentPrefs.alwaysShowOsNotification || Boolean(opts.forceOsWhenGranted));

      if (shouldSendOs) {
        void showSystemNotification(opts);
      }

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

  // Schedule exact timer for 21:00 Africa/Cairo today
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

  // Handle incoming realtime events (Broadcast / WebSocket / postgres_changes)
  const handleRealtimeNotification = useCallback(
    (event: RealtimeEvent) => {
      const myDeviceId = getDeviceId();
      if (event.clientId && (event.clientId === CLIENT_ID || event.clientId === myDeviceId)) {
        return;
      }

      const currentPrefs = prefsRef.current;
      const myName = currentPrefs.myMemberId ? getMemberName(currentPrefs.myMemberId) : null;
      const mentions = event.mentions ?? [];
      const relevantMention = mentions.length > 0 && (!myName || mentions.includes(myName));

      // Respect user category toggles
      if (event.type === 'notes:changed') {
        if (relevantMention && !currentPrefs.mentionsAlert && !currentPrefs.notesAlert) return;
        if (!relevantMention && !currentPrefs.notesAlert) return;
      } else if (event.type === 'tasks:changed' || event.type === 'logs:changed') {
        if (relevantMention && !currentPrefs.mentionsAlert && !currentPrefs.tasksAlert) return;
        if (!relevantMention && !currentPrefs.tasksAlert) return;
      }

      const copy = buildNotificationFromEvent(event, { myMemberId: currentPrefs.myMemberId });
      if (!copy) return;

      // Deduplicate against Web Push / Broadcast / postgres_changes
      if (markAndCheckDuplicate([event.eventId, copy.eventId, copy.tag])) {
        return;
      }

      dispatchAlert({
        title: copy.title,
        body: copy.body,
        tag: copy.tag,
        targetTab: copy.tab,
        urgent: copy.urgent,
      });
    },
    [dispatchAlert, markAndCheckDuplicate]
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

  const triggerTeamPushTest = useCallback(async () => {
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      await requestPermission();
    }

    const senderName = prefsRef.current.myMemberId
      ? getMemberName(prefsRef.current.myMemberId)
      : 'أحد أعضاء الفريق';

    const res = await dispatchTeamPush({
      eventId: createNotificationEventId('team-test'),
      title: `إشعار تجريبي للفريق من ${senderName}`,
      body: 'إشعارات الخلفية شغالة على كل الأجهزة حتى والتطبيق مقفول!',
      tab: 'dean',
      tag: `agenda-team-test-${Date.now()}`,
      urgent: false,
      includeSelf: true,
    });

    if (res.ok && res.sent > 0) {
      toast.success(`تم إرسال الإشعار لـ ${toArabicNumber(res.sent)} جهاز مسجّل بنجاح.`);
    } else if (res.reason === 'vapid_not_configured') {
      toast.error(
        'مفاتيح VAPID غير مضافة بعد في إعدادات Vercel — أضف VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY.'
      );
    } else {
      toast.info(
        'لا توجد أجهزة مسجّلة في الخلفية بعد. فعّل الإشعارات على كل جهاز من الأجهزة الأربعة أولاً.'
      );
    }
  }, [requestPermission]);

  return {
    permission,
    pushStatus,
    pushError,
    prefs,
    eveningBanner,
    updatePrefs,
    requestPermission,
    syncPushSubscription: () => syncPushSubscription(prefsRef.current.myMemberId),
    dismissEveningBanner,
    handleRealtimeNotification,
    triggerTestNotification,
    triggerTeamPushTest,
    checkEveningPending,
  };
}
