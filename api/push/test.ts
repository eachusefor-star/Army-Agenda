import type { IncomingMessage } from 'http';
import {
  deliverPushForNotification,
  getSupabaseConfig,
  sendJson,
  verifySupabaseBearer,
  type VercelResponse,
} from '../_pushUtils.js';

/**
 * Authenticated self-test endpoint.
 * Sends a real Web Push strictly to the signed-in user's own registered device(s)
 * and returns the exact HTTP status code returned by the push service.
 */
export default async function handler(
  req: IncomingMessage,
  res: VercelResponse
): Promise<void> {
  try {
    if (req.method !== 'POST') {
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
    sendJson(res, 401, { ok: false, error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }

  // Optionally record the test notification in the user's Notification Center when service_role is available
  let notificationId: string | undefined;
  const title = 'أجندة اليوم — إشعار تجريبي من الخادم';
  const body = 'تم استلام الإشعار مباشرة عبر Web Push بنجاح — هيوصلك حتى والتطبيق مقفول!';

  if (cfg.serviceRoleKey) {
    try {
      const insertRes = await fetch(`${cfg.origin}/rest/v1/notifications`, {
        method: 'POST',
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          user_id: auth.userId,
          type: 'general',
          title,
          body,
          url: '/?tab=daily',
          entity_type: 'test',
          entity_id: `test-${Date.now()}`,
          created_by: auth.userId,
        }),
      });
      if (insertRes.ok) {
        const inserted = (await insertRes.json()) as Array<{ id: string }>;
        notificationId = inserted[0]?.id;
      }
    } catch {
      // non-fatal
    }
  }

  const delivery = await deliverPushForNotification({
    directPayload: {
      userId: auth.userId,
      type: 'general',
      title,
      body,
      url: '/?tab=daily',
      tag: `agenda-test-${auth.userId.slice(0, 8)}`,
      notificationId,
    },
    userBearerOverride: auth.token,
    bypassPreferences: true,
  });

  sendJson(res, 200, {
    ok: delivery.ok,
    sent: delivery.sent,
    skippedReason: delivery.skippedReason,
    results: delivery.results,
  });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[push/test] unhandled error:', err);
    sendJson(res, 500, { ok: false, sent: 0, results: [], error: message });
  }
}
