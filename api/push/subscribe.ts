import type { IncomingMessage } from 'http';
import {
  getSupabaseConfig,
  isValidPushEndpoint,
  readJsonBody,
  sendJson,
  verifySupabaseBearer,
  type VercelResponse,
} from '../_pushUtils.js';

interface SubscribeBody {
  endpoint?: string;
  keys?: {
    p256dh?: string;
    auth?: string;
  };
}

/**
 * User-scoped Push Subscription management (enforced by Supabase RLS: auth.uid() = user_id).
 * - GET: returns number of subscribed devices for the current user
 * - POST: upserts current device's PushSubscription under auth.userId
 * - DELETE: removes current device's subscription for auth.userId
 */
export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: VercelResponse
): Promise<void> {
  try {
    if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

  const cfg = getSupabaseConfig();
  if (!cfg) {
    sendJson(res, 503, { ok: false, error: 'Supabase is not configured on the server.' });
    return;
  }

  const auth = await verifySupabaseBearer(req);
  if (!auth) {
    sendJson(res, 401, { ok: false, error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' });
    return;
  }

  if (req.method === 'GET') {
    const listRes = await fetch(
      `${cfg.origin}/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(auth.userId)}&select=id,endpoint,last_used_at`,
      {
        method: 'GET',
        headers: {
          apikey: cfg.anonKey,
          Authorization: `Bearer ${auth.token}`,
        },
      }
    );
    if (!listRes.ok) {
      sendJson(res, 200, { ok: false, deviceCount: 0, endpoints: [] });
      return;
    }
    const rows = (await listRes.json()) as Array<{
      id: string;
      endpoint: string;
      last_used_at: string;
    }>;
    sendJson(res, 200, {
      ok: true,
      deviceCount: rows.length,
      endpoints: rows.map((r) => r.endpoint),
    });
    return;
  }

  const rawBody = (await readJsonBody(req)) as SubscribeBody | null;
  if (!rawBody || typeof rawBody !== 'object') {
    sendJson(res, 400, { ok: false, error: 'بيانات الاشتراك غير صالحة.' });
    return;
  }

  const endpoint = typeof rawBody.endpoint === 'string' ? rawBody.endpoint.trim() : '';
  if (!isValidPushEndpoint(endpoint)) {
    sendJson(res, 400, { ok: false, error: 'رابط إشعارات الجهاز غير صالح.' });
    return;
  }

  if (req.method === 'DELETE') {
    const delRes = await fetch(
      `${cfg.origin}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&user_id=eq.${encodeURIComponent(auth.userId)}`,
      {
        method: 'DELETE',
        headers: {
          apikey: cfg.anonKey,
          Authorization: `Bearer ${auth.token}`,
        },
      }
    );
    sendJson(res, delRes.ok ? 200 : 500, { ok: delRes.ok });
    return;
  }

  const p256dh = typeof rawBody.keys?.p256dh === 'string' ? rawBody.keys.p256dh.trim() : '';
  const authSecret = typeof rawBody.keys?.auth === 'string' ? rawBody.keys.auth.trim() : '';
  if (!p256dh || !authSecret || p256dh.length > 512 || authSecret.length > 512) {
    sendJson(res, 400, { ok: false, error: 'مفاتيح التشفير ناقصة.' });
    return;
  }

  const userAgent =
    typeof req.headers['user-agent'] === 'string'
      ? req.headers['user-agent'].slice(0, 240)
      : null;

  // Use service_role on the server (after verifying auth.userId via Supabase Auth) so
  // re-subscribing a device after switching accounts cleanly re-binds the endpoint to auth.userId.
  const writeApiKey = cfg.serviceRoleKey || cfg.anonKey;
  const writeBearer = cfg.serviceRoleKey || auth.token;

  const upsertRes = await fetch(
    `${cfg.origin}/rest/v1/push_subscriptions?on_conflict=endpoint`,
    {
      method: 'POST',
      headers: {
        apikey: writeApiKey,
        Authorization: `Bearer ${writeBearer}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        user_id: auth.userId,
        endpoint,
        p256dh,
        auth: authSecret,
        user_agent: userAgent,
        last_used_at: new Date().toISOString(),
      }),
    }
  );

  if (!upsertRes.ok) {
    const errText = await upsertRes.text().catch(() => '');
    console.error('[push/subscribe] upsert failed:', upsertRes.status, errText);

    const missingSchema =
      errText.includes('PGRST205') ||
      errText.includes('PGRST204') ||
      errText.includes('42P01') ||
      errText.includes('42703') ||
      errText.includes('Could not find the table') ||
      errText.includes('does not exist');

    sendJson(res, missingSchema ? 503 : 500, {
      ok: false,
      code: missingSchema ? 'MISSING_SCHEMA' : 'DB_ERROR',
      error: missingSchema
        ? 'شغّل ملف التحديث 0003_server_notifications_architecture.sql في Supabase أولاً.'
        : `تعذر حفظ اشتراك الإشعارات (${upsertRes.status}).`,
    });
    return;
  }

  sendJson(res, 200, { ok: true, userId: auth.userId });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[push/subscribe] unhandled error:', err);
    sendJson(res, 500, { ok: false, error: message });
  }
}
