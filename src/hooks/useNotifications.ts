import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import {
  fetchDeviceSubscriptionStatus,
  getBrowserPermission,
  isIOSNeedsHomeScreenInstall,
  isPushSupportedInBrowser,
  sendTestPushToMyDevices,
  syncOrCreateDeviceSubscription,
  unsubscribeCurrentDevice,
  type BrowserPermissionState,
  type TestPushResponse,
} from '../lib/pushClient';
import type { NotificationPreferences } from '../shared/types';

interface UseNotificationsOptions {
  isAuthenticated: boolean;
  userId?: string | null;
  onNavigateUrl: (url: string) => void;
}

const DEFAULT_PREFERENCES: NotificationPreferences = {
  reminders_enabled: true,
  mentions_enabled: true,
  assignments_enabled: true,
  quiet_hours_start: null,
  quiet_hours_end: null,
};

/**
 * Frontend controller for the server-side Web Push notification system & in-app Notification Center.
 * - ZERO browser timers, ZERO polling, ZERO client-side notification dispatch.
 * - Never prompts for Notification permission on page load (only via explicit button click).
 * - Re-saves existing PushSubscription on login and handles rotated subscriptions cleanly.
 */
export function useNotifications({
  isAuthenticated,
  userId,
  onNavigateUrl,
}: UseNotificationsOptions) {
  const qc = useQueryClient();

  const [permission, setPermission] = useState<BrowserPermissionState>(getBrowserPermission);
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [deviceCount, setDeviceCount] = useState(0);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatusNote, setPushStatusNote] = useState<string | null>(null);
  const [lastTestResult, setLastTestResult] = useState<TestPushResponse | null>(null);
  const [testSending, setTestSending] = useState(false);

  const pushSupported = isPushSupportedInBrowser();
  const iosNeedsInstall = isIOSNeedsHomeScreenInstall();

  // In-app Notification Center query (synced live via Supabase Realtime — no polling)
  const notificationsQuery = useQuery({
    queryKey: ['notifications', userId ?? 'anon'],
    queryFn: () => api.getNotifications(),
    enabled: isAuthenticated,
  });

  // Per-user notification preferences (persisted in Supabase notification_preferences)
  const preferencesQuery = useQuery({
    queryKey: ['notification-preferences', userId ?? 'anon'],
    queryFn: () => api.getNotificationPreferences(),
    enabled: isAuthenticated,
  });

  // Member identity bound to auth.uid() (so @mentions and assignments resolve by user_id UUID)
  const boundMemberQuery = useQuery({
    queryKey: ['bound-member-id', userId ?? 'anon'],
    queryFn: () => api.getMyBoundMemberId(),
    enabled: isAuthenticated,
  });

  const notifications = notificationsQuery.data?.notifications ?? [];
  const unreadCount = notifications.filter((n) => !n.read_at).length;
  const preferences = preferencesQuery.data?.preferences ?? DEFAULT_PREFERENCES;
  const boundMemberId = boundMemberQuery.data ?? null;

  const refreshDeviceStatus = useCallback(async () => {
    setPermission(getBrowserPermission());
    const status = await fetchDeviceSubscriptionStatus();
    setDeviceSubscribed(status.deviceSubscribed);
    setDeviceCount(status.deviceCount);
  }, []);

  // Re-save existing PushSubscription on login (ONLY when permission is already granted — never prompts on load)
  useEffect(() => {
    if (!isAuthenticated) return;
    const currentPerm = getBrowserPermission();
    setPermission(currentPerm);

    if (currentPerm === 'granted' && pushSupported && !iosNeedsInstall) {
      void syncOrCreateDeviceSubscription().then((res) => {
        if (res.ok && res.subscribed) {
          setPushStatusNote(null);
        } else if (res.code === 'not_configured') {
          setPushStatusNote('مفاتيح VAPID غير مهيأة بعد على الخادم.');
        } else if (res.code === 'missing_schema') {
          setPushStatusNote(res.error || 'يرجى تشغيل ملف التحديث 0003 في Supabase.');
        }
        void refreshDeviceStatus();
      });
    } else {
      void refreshDeviceStatus();
    }
  }, [isAuthenticated, userId, pushSupported, iosNeedsInstall, refreshDeviceStatus]);

  // Handle Service Worker deep-link navigation when user taps a push notification
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        url?: string;
        notificationId?: string;
      } | null;
      if (data?.type === 'NOTIFICATION_NAVIGATE') {
        if (data.url) onNavigateUrl(data.url);
        if (data.notificationId) {
          void api.markNotificationRead(data.notificationId).then(() => {
            void qc.invalidateQueries({ queryKey: ['notifications'] });
          });
        }
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [onNavigateUrl, qc]);

  // Explicit user-triggered permission request & Web Push subscription
  const enableOnThisDevice = useCallback(async () => {
    if (iosNeedsInstall) {
      toast.info('على iPhone: أضف التطبيق أولاً إلى الشاشة الرئيسية ثم افتحه لتفعيل الإشعارات.');
      return;
    }
    if (!pushSupported) {
      setPermission('unsupported');
      toast.error('هذا المتصفح لا يدعم إشعارات Web Push.');
      return;
    }

    setPushBusy(true);
    setPushStatusNote(null);
    try {
      let perm = Notification.permission;
      if (perm === 'default') {
        perm = await Notification.requestPermission();
      }
      setPermission(perm);

      if (perm === 'denied') {
        toast.error('تم حظر الإشعارات من المتصفح. يمكنك السماح بها من إعدادات الموقع.');
        return;
      }
      if (perm !== 'granted') return;

      const res = await syncOrCreateDeviceSubscription();
      if (res.ok && res.subscribed) {
        toast.success('تم تفعيل إشعارات الخلفية على هذا الجهاز بنجاح.');
      } else {
        const msg =
          res.code === 'not_configured'
            ? 'مفاتيح VAPID غير مضبوطة على الخادم بعد.'
            : res.error || 'تعذر حفظ اشتراك الإشعارات على الخادم.';
        setPushStatusNote(msg);
        toast.error(msg);
      }
      await refreshDeviceStatus();
    } finally {
      setPushBusy(false);
    }
  }, [iosNeedsInstall, pushSupported, refreshDeviceStatus]);

  // Disable push notifications on the current device only (deletes subscription row)
  const disableOnThisDevice = useCallback(async () => {
    setPushBusy(true);
    try {
      const res = await unsubscribeCurrentDevice();
      if (res.ok) {
        setDeviceSubscribed(false);
        setLastTestResult(null);
        toast.success('تم إيقاف الإشعارات على هذا الجهاز.');
      } else {
        toast.error(res.error || 'تعذر إيقاف الإشعارات.');
      }
      await refreshDeviceStatus();
    } finally {
      setPushBusy(false);
    }
  }, [refreshDeviceStatus]);

  const markReadMutation = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: () => api.markAllNotificationsRead(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      toast.success('تم تحديد كل الإشعارات كمقروءة.');
    },
  });

  const updatePreferencesMutation = useMutation({
    mutationFn: (patch: Partial<NotificationPreferences>) =>
      api.updateNotificationPreferences(patch),
    onSuccess: (res) => {
      qc.setQueryData(['notification-preferences', userId ?? 'anon'], res);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر حفظ تفضيلات الإشعارات.');
    },
  });

  const bindMemberMutation = useMutation({
    mutationFn: (memberId: number | null) => api.bindMemberIdentity(memberId),
    onSuccess: (_res, memberId) => {
      qc.setQueryData(['bound-member-id', userId ?? 'anon'], memberId);
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['day'] });
      void refreshDeviceStatus();
      toast.success('تم ربط حسابك بهوية العضو بنجاح.');
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر ربط هوية العضو.');
    },
  });

  const sendTestPush = useCallback(async () => {
    setTestSending(true);
    try {
      const res = await sendTestPushToMyDevices();
      setLastTestResult(res);
      void qc.invalidateQueries({ queryKey: ['notifications'] });

      if (res.ok && res.sent > 0) {
        const firstStatus = res.results.find((r) => r.success)?.statusCode ?? 201;
        toast.success(`تم إرسال الإشعار التجريبي بنجاح (HTTP ${firstStatus}).`);
      } else if (res.skippedReason === 'no_subscriptions') {
        toast.info('فعّل الإشعارات على هذا الجهاز أولاً ثم أعد المحاولة.');
      } else if (res.skippedReason === 'vapid_not_configured') {
        toast.error('مفاتيح VAPID غير مهيأة على الخادم بعد.');
      } else {
        const firstErrStatus = res.results.find((r) => !r.success)?.statusCode;
        toast.error(
          firstErrStatus
            ? `فشل الإرسال من خدمة الإشعارات (HTTP ${firstErrStatus}).`
            : res.error || 'تعذر إرسال الإشعار التجريبي.'
        );
      }
    } finally {
      setTestSending(false);
    }
  }, [qc]);

  return {
    notifications,
    unreadCount,
    isLoadingNotifications: notificationsQuery.isLoading,
    preferences,
    savingPreferences: updatePreferencesMutation.isPending,
    boundMemberId,
    bindingMember: bindMemberMutation.isPending,
    permission,
    pushSupported,
    iosNeedsInstall,
    deviceSubscribed,
    deviceCount,
    pushBusy,
    pushStatusNote,
    lastTestResult,
    testSending,
    enableOnThisDevice,
    disableOnThisDevice,
    sendTestPush,
    markRead: (id: string) => markReadMutation.mutate(id),
    markAllRead: () => markAllReadMutation.mutate(),
    updatePreferences: (patch: Partial<NotificationPreferences>) =>
      updatePreferencesMutation.mutate(patch),
    bindMember: (memberId: number | null) => bindMemberMutation.mutate(memberId),
  };
}
