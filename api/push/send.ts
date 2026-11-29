import type { IncomingMessage } from 'http';
import {
  configureWebPush,
  getSupabaseConfig,
  readJsonBody,
  sendJson,
  verifySupabaseBearer,
  webpush,
  type VercelResponse,
} from '../_pushUtils';

interface PushSubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  member_id: number | null;
  client_id: string | null;
}

interface SendPushBody {
  eventId?: string;
  title?: string;
  body?: string;
  tab?: 'dean' | 'daily' | 'notes';
  tag?: string;
  urgent?: boolean;
  senderClientId?: string;
  includeSelf?: boolean;
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: VercelResponse
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  if (!configureWebPush()) {
    sendJson(res, 200, { ok: false, skipped: true, reason: 'vapid_not_configured', sent: 0 });
    return;
  }

  const cfg = getSupabaseConfig();
  if (!cfg) {
    sendJson(res, 503, { ok: false, error: 'Supabase is not configured on the server.' });
    return;
  }

  const auth = await verifySupabaseBearer(req);
  if (!auth) {
    sendJson(res, 401, { ok: false, error: 'غير مصرح.' });
    return;
  }

  const rawBody = (await readJsonBody(req)) as SendPushBody | null;
  const title = typeof rawBody?.title === 'string' ? rawBody.title.trim().slice(0, 140) : '';
  const body = typeof rawBody?.body === 'string' ? rawBody.body.trim().slice(0, 260) : '';
  if (!title) {
    sendJson(res, 400, { ok: false, error: 'عنوان الإشعار مطلوب.' });
    return;
  }

  const tab = rawBody?.tab === 'daily' || rawBody?.tab === 'notes' ? rawBody.tab : 'dean';
  const tag =
    typeof rawBody?.tag === 'string' && rawBody.tag.trim()
      ? rawBody.tag.trim().slice(0, 100)
      : `agenda-${Date.now()}`;
  const eventId =
    typeof rawBody?.eventId === 'string' && rawBody.eventId.trim()
      ? rawBody.eventId.trim().slice(0, 100)
      : `evt-${Date.now()}`;
  const urgent = Boolean(rawBody?.urgent);
  const senderClientId =
    typeof rawBody?.senderClientId === 'string' ? rawBody.senderClientId.trim() : '';
  const includeSelf = Boolean(rawBody?.includeSelf);

  const listRes = await fetch(
    `${cfg.origin}/rest/v1/push_subscriptions?select=id,endpoint,p256dh,auth,member_id,client_id`,
    {
      method: 'GET',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${auth.token}`,
      },
    }
  );

  if (!listRes.ok) {
    sendJson(res, 200, { ok: false, sent: 0, reason: 'subscription_query_failed' });
    return;
  }

  const allSubs = (await listRes.json()) as PushSubRow[];
  const targets = allSubs.filter((sub) => {
    if (includeSelf) return true;
    if (senderClientId && sub.client_id && sub.client_id === senderClientId) {
      return false;
    }
    return true;
  });

  if (targets.length === 0) {
    sendJson(res, 200, { ok: true, sent: 0, totalDevices: allSubs.length });
    return;
  }

  const payloadStr = JSON.stringify({
    eventId,
    title,
    body,
    tab,
    tag,
    urgent,
  });

  let sent = 0;
  const staleIds: string[] = [];

  await Promise.all(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payloadStr,
          {
            TTL: 60 * 60 * 12,
            urgency: urgent ? 'high' : 'normal',
          }
        );
        sent += 1;
      } catch (err) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          staleIds.push(sub.id);
        }
      }
    })
  );

  // Clean up expired/revoked device endpoints
  if (staleIds.length > 0) {
    await Promise.all(
      staleIds.map((id) =>
        fetch(`${cfg.origin}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: {
            apikey: cfg.anonKey,
            Authorization: `Bearer ${auth.token}`,
          },
        }).catch(() => {})
      )
    );
  }

  sendJson(res, 200, {
    ok: true,
    sent,
    cleaned: staleIds.length,
    totalDevices: allSubs.length,
  });
}
