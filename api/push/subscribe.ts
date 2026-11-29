import type { IncomingMessage } from 'http';
import {
  getSupabaseConfig,
  isValidPushEndpoint,
  readJsonBody,
  sendJson,
  verifySupabaseBearer,
  type VercelResponse,
} from '../_pushUtils';

interface SubscribeBody {
  endpoint?: string;
  keys?: {
    p256dh?: string;
    auth?: string;
  };
  memberId?: number | null;
  clientId?: string | null;
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: VercelResponse
): Promise<void> {
  if (req.method !== 'POST' && req.method !== 'DELETE') {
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
      `${cfg.origin}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`,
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

  const memberId =
    typeof rawBody.memberId === 'number' &&
    Number.isInteger(rawBody.memberId) &&
    rawBody.memberId >= 1 &&
    rawBody.memberId <= 4
      ? rawBody.memberId
      : null;

  const clientId =
    typeof rawBody.clientId === 'string' ? rawBody.clientId.trim().slice(0, 80) : null;
  const userAgent =
    typeof req.headers['user-agent'] === 'string'
      ? req.headers['user-agent'].slice(0, 240)
      : null;

  const upsertRes = await fetch(
    `${cfg.origin}/rest/v1/push_subscriptions?on_conflict=endpoint`,
    {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${auth.token}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        endpoint,
        p256dh,
        auth: authSecret,
        member_id: memberId,
        client_id: clientId,
        user_agent: userAgent,
        updated_at: new Date().toISOString(),
      }),
    }
  );

  if (!upsertRes.ok) {
    const errText = await upsertRes.text().catch(() => '');
    const missingTable = errText.includes('push_subscriptions');
    sendJson(res, missingTable ? 503 : 500, {
      ok: false,
      code: missingTable ? 'MISSING_PUSH_TABLE' : 'DB_ERROR',
      error: missingTable
        ? 'جدول push_subscriptions غير موجود بعد في Supabase — شغّل ملف 0002_push_subscriptions.sql.'
        : 'تعذر حفظ اشتراك الإشعارات.',
    });
    return;
  }

  sendJson(res, 200, { ok: true });
}
