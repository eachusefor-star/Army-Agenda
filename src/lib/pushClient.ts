import type { PushNotificationPayload } from '../shared/types';
import { getAuthToken } from './api';
import { isSupabaseEnabled, supabase } from './supabase';

const DEVICE_ID_KEY = 'agenda-device-client-id-v1';

export type PushRegistrationStatus =
  | 'idle'
  | 'subscribed'
  | 'unsubscribed'
  | 'not_configured'
  | 'missing_table'
  | 'ios_requires_install'
  | 'unsupported'
  | 'denied'
  | 'error';

export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const next =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, next);
    return next;
  } catch {
    return `dev-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent.toLowerCase();
  return (
    /iphone|ipad|ipod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true
  );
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

async function getActiveBearerToken(): Promise<string | null> {
  if (isSupabaseEnabled && supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    } catch {
      return null;
    }
  }
  return getAuthToken();
}

export async function subscribeDeviceToWebPush(
  memberId: number | null
): Promise<{ status: PushRegistrationStatus; error?: string }> {
  if (typeof window === 'undefined') {
    return { status: 'unsupported' };
  }

  // On iOS, Web Push only works after installing the PWA to the Home Screen (iOS 16.4+)
  if (isIOSDevice() && !isStandalonePWA()) {
    return { status: 'ios_requires_install' };
  }

  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return { status: 'unsupported' };
  }

  if (Notification.permission === 'denied') {
    return { status: 'denied' };
  }

  if (Notification.permission !== 'granted') {
    return { status: 'unsubscribed' };
  }

  try {
    const keyRes = await fetch('/api/push/vapid-public-key', {
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      cache: 'no-store',
    });
    if (!keyRes.ok) {
      return { status: 'not_configured' };
    }
    const keyData = (await keyRes.json()) as {
      configured?: boolean;
      publicKey?: string | null;
    };
    if (!keyData.configured || !keyData.publicKey) {
      return { status: 'not_configured' };
    }

    // Ensure Service Worker is active (already registered in production by main.tsx)
    let registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) {
      registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    }
    const readyReg = await navigator.serviceWorker.ready;
    const swReg = readyReg || registration;

    const applicationServerKey = urlBase64ToUint8Array(keyData.publicKey);
    let subscription = await swReg.pushManager.getSubscription();

    // If existing subscription belongs to a different VAPID key, rotate cleanly
    if (subscription?.options?.applicationServerKey) {
      const existingBytes = new Uint8Array(subscription.options.applicationServerKey);
      const mismatch =
        existingBytes.length !== applicationServerKey.length ||
        existingBytes.some((b, idx) => b !== applicationServerKey[idx]);
      if (mismatch) {
        await subscription.unsubscribe().catch(() => {});
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await swReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey.buffer as ArrayBuffer,
      });
    }

    const subJson = subscription.toJSON();
    if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      return { status: 'error', error: 'تعذر قراءة مفاتيح الاشتراك من المتصفح.' };
    }

    const token = await getActiveBearerToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({
        endpoint: subJson.endpoint,
        keys: {
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        },
        memberId,
        clientId: getDeviceId(),
      }),
    });

    if (!saveRes.ok) {
      const errBody = (await saveRes.json().catch(() => ({}))) as {
        code?: string;
        error?: string;
      };
      if (errBody.code === 'MISSING_PUSH_TABLE') {
        return { status: 'missing_table', error: errBody.error };
      }
      return { status: 'error', error: errBody.error || 'تعذر حفظ اشتراك الجهاز.' };
    }

    return { status: 'subscribed' };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'تعذر تفعيل إشعارات الخلفية.',
    };
  }
}

export async function dispatchTeamPush(
  payload: Omit<PushNotificationPayload, 'senderClientId'> & { includeSelf?: boolean }
): Promise<{ ok: boolean; sent: number; totalDevices?: number; reason?: string }> {
  try {
    const token = await getActiveBearerToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch('/api/push/send', {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({
        eventId: payload.eventId,
        title: payload.title,
        body: payload.body,
        tab: payload.tab,
        tag: payload.tag,
        urgent: Boolean(payload.urgent),
        senderClientId: getDeviceId(),
        includeSelf: Boolean(payload.includeSelf),
      }),
    });

    if (!res.ok) {
      return { ok: false, sent: 0, reason: `http_${res.status}` };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      sent?: number;
      totalDevices?: number;
      reason?: string;
    };
    return {
      ok: Boolean(data.ok),
      sent: data.sent ?? 0,
      totalDevices: data.totalDevices,
      reason: data.reason,
    };
  } catch {
    return { ok: false, sent: 0, reason: 'network_error' };
  }
}
