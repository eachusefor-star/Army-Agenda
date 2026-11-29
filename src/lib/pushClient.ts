import type { PushDeliveryResult } from '../shared/types';
import { isSupabaseEnabled, supabase } from './supabase';

export type BrowserPermissionState = NotificationPermission | 'unsupported';

export function getBrowserPermission(): BrowserPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isPushSupportedInBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  return (
    /iphone|ipad|ipod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
  );
}

export function isIOSNeedsHomeScreenInstall(): boolean {
  return isIOSDevice() && !isStandalonePWA();
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Builds authenticated headers strictly from the active Supabase Auth access token.
 * The server verifies this Bearer token live against Supabase Auth (/auth/v1/user).
 */
async function getSupabaseAuthHeaders(): Promise<Record<string, string> | null> {
  if (!isSupabaseEnabled || !supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) return null;
    return {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Authorization: `Bearer ${accessToken}`,
    };
  } catch {
    return null;
  }
}

export interface SubscribeResult {
  ok: boolean;
  subscribed: boolean;
  code?: 'ios_requires_install' | 'unsupported' | 'denied' | 'not_configured' | 'missing_schema' | 'error';
  error?: string;
}

/**
 * Subscribes the current browser/device via pushManager.subscribe using the server's
 * VAPID public key and binds the subscription strictly to the CURRENT authenticated user
 * in `push_subscriptions` (re-binding the endpoint cleanly if a different user previously
 * used this device). Handles VAPID key rotation automatically.
 * Caller must ensure Notification.permission === 'granted' first (never prompts on load).
 */
export async function syncOrCreateDeviceSubscription(): Promise<SubscribeResult> {
  if (isIOSNeedsHomeScreenInstall()) {
    return { ok: false, subscribed: false, code: 'ios_requires_install' };
  }
  if (!isPushSupportedInBrowser()) {
    return { ok: false, subscribed: false, code: 'unsupported' };
  }
  if (Notification.permission === 'denied') {
    return { ok: false, subscribed: false, code: 'denied' };
  }
  if (Notification.permission !== 'granted') {
    return { ok: false, subscribed: false };
  }

  try {
    const headers = await getSupabaseAuthHeaders();
    if (!headers) {
      return { ok: false, subscribed: false, code: 'error', error: 'يرجى تسجيل الدخول أولاً.' };
    }

    const keyRes = await fetch('/api/push/vapid-public-key', {
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      cache: 'no-store',
    });
    if (!keyRes.ok) {
      return { ok: false, subscribed: false, code: 'not_configured' };
    }
    const keyData = (await keyRes.json()) as {
      configured?: boolean;
      publicKey?: string | null;
    };
    if (!keyData.configured || !keyData.publicKey) {
      return { ok: false, subscribed: false, code: 'not_configured' };
    }

    let reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg) {
      reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    }
    const readyReg = (await navigator.serviceWorker.ready) || reg;

    const applicationServerKey = urlBase64ToUint8Array(keyData.publicKey);
    let subscription = await readyReg.pushManager.getSubscription();

    // Rotate cleanly if the VAPID public key changed
    if (subscription?.options?.applicationServerKey) {
      const existingBytes = new Uint8Array(subscription.options.applicationServerKey);
      const mismatch =
        existingBytes.length !== applicationServerKey.length ||
        existingBytes.some((b, i) => b !== applicationServerKey[i]);
      if (mismatch) {
        await subscription.unsubscribe().catch(() => {});
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await readyReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey.buffer as ArrayBuffer,
      });
    }

    const subJson = subscription.toJSON();
    if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      return {
        ok: false,
        subscribed: false,
        code: 'error',
        error: 'تعذر قراءة مفاتيح الاشتراك من المتصفح.',
      };
    }

    // Always POST on login / re-check so if User B logs in on User A's device,
    // ON CONFLICT (endpoint) re-binds the endpoint strictly to User B's auth.uid().
    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers,
      cache: 'no-store',
      body: JSON.stringify({
        endpoint: subJson.endpoint,
        keys: {
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        },
      }),
    });

    if (!saveRes.ok) {
      const errBody = (await saveRes.json().catch(() => ({}))) as {
        code?: string;
        error?: string;
      };
      if (errBody.code === 'MISSING_SCHEMA') {
        return {
          ok: false,
          subscribed: false,
          code: 'missing_schema',
          error: errBody.error,
        };
      }
      return {
        ok: false,
        subscribed: false,
        code: 'error',
        error: errBody.error || 'تعذر حفظ اشتراك الجهاز على الخادم.',
      };
    }

    return { ok: true, subscribed: true };
  } catch (err) {
    return {
      ok: false,
      subscribed: false,
      code: 'error',
      error: err instanceof Error ? err.message : 'تعذر تفعيل الإشعارات على هذا الجهاز.',
    };
  }
}

/**
 * Disables push notifications on the current device ONLY (explicit user disable).
 */
export async function unsubscribeCurrentDevice(): Promise<{ ok: boolean; error?: string }> {
  if (!isPushSupportedInBrowser()) return { ok: true };
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      const headers = await getSupabaseAuthHeaders();
      if (headers) {
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers,
          cache: 'no-store',
          body: JSON.stringify({ endpoint: sub.endpoint }),
        }).catch(() => {});
      }
      await sub.unsubscribe().catch(() => {});
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر إيقاف الإشعارات على هذا الجهاز.',
    };
  }
}

export async function fetchDeviceSubscriptionStatus(): Promise<{
  deviceSubscribed: boolean;
  deviceCount: number;
  hasBrowserSub: boolean;
}> {
  if (!isPushSupportedInBrowser()) {
    return { deviceSubscribed: false, deviceCount: 0, hasBrowserSub: false };
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const headers = await getSupabaseAuthHeaders();
    if (!headers) {
      return { deviceSubscribed: false, deviceCount: 0, hasBrowserSub: Boolean(sub) };
    }
    const res = await fetch('/api/push/subscribe', {
      method: 'GET',
      headers,
      cache: 'no-store',
    });
    if (!res.ok) {
      return { deviceSubscribed: false, deviceCount: 0, hasBrowserSub: Boolean(sub) };
    }
    const data = (await res.json()) as {
      deviceCount?: number;
      endpoints?: string[];
    };
    const endpoints = data.endpoints ?? [];
    const deviceSubscribed = Boolean(sub && endpoints.includes(sub.endpoint));
    return {
      deviceSubscribed,
      deviceCount: data.deviceCount ?? endpoints.length,
      hasBrowserSub: Boolean(sub),
    };
  } catch {
    return { deviceSubscribed: false, deviceCount: 0, hasBrowserSub: false };
  }
}

export interface TestPushResponse {
  ok: boolean;
  sent: number;
  httpStatus?: number;
  skippedReason?: string;
  results: PushDeliveryResult[];
  error?: string;
}

/**
 * Triggers a real Web Push strictly to the signed-in user's own registered devices via /api/push/test
 * and returns the exact push service HTTP status code(s).
 */
export async function sendTestPushToMyDevices(): Promise<TestPushResponse> {
  try {
    const headers = await getSupabaseAuthHeaders();
    if (!headers) {
      return { ok: false, sent: 0, results: [], error: 'يرجى تسجيل الدخول أولاً.' };
    }
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers,
      cache: 'no-store',
      body: JSON.stringify({}),
    });
    const data = (await res.json().catch(() => ({}))) as TestPushResponse;
    if (!res.ok) {
      return {
        ok: false,
        sent: 0,
        httpStatus: res.status,
        results: [],
        error: data.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: Boolean(data.ok),
      sent: data.sent ?? 0,
      httpStatus: res.status,
      skippedReason: data.skippedReason,
      results: Array.isArray(data.results) ? data.results : [],
    };
  } catch (err) {
    return {
      ok: false,
      sent: 0,
      results: [],
      error: err instanceof Error ? err.message : 'تعذر الاتصال بالخادم.',
    };
  }
}

export type ServerNotificationEventPayload =
  | {
      entityType: 'task' | 'note';
      entityId: string;
      action: 'created' | 'updated' | 'completed' | 'admin_reopened';
      previousOwnerId?: number | null;
      logDate?: string;
      notifyEveryone?: boolean;
    }
  | {
      entityType: 'dean_day_assignment';
      day: string;
    };

/**
 * Awaits the server-side targeted notification trigger (with a 6s safety timeout so UI never hangs).
 * Sends only the entity reference + action; the server reads authoritative records from Postgres.
 */
export async function triggerServerNotificationEvent(
  payload: ServerNotificationEventPayload
): Promise<void> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 6000);
  try {
    const headers = await getSupabaseAuthHeaders();
    if (!headers) return;
    await fetch('/api/notifications/events', {
      method: 'POST',
      headers,
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
  } catch {
    // non-fatal so DB mutations never appear rolled back if push endpoint times out
  } finally {
    window.clearTimeout(timeout);
  }
}
