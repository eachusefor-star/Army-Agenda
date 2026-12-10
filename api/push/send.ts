import type { IncomingMessage } from 'http';
import {
  deliverPushForNotification,
  readJsonBody,
  sendJson,
  verifyInternalServerAuth,
  type ServerNotificationType,
  type VercelResponse,
} from '../_pushUtils.js';

interface InternalSendBody {
  notificationId?: string;
  userId?: string;
  type?: ServerNotificationType;
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
}

/**
 * Protected server-only Web Push sender endpoint.
 * NEVER callable directly from the browser — requires PUSH_INTERNAL_SECRET
 * or SUPABASE_SERVICE_ROLE_KEY in headers.
 */
export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: VercelResponse
): Promise<void> {
  try {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

  if (!verifyInternalServerAuth(req, { allowCronSecret: true })) {
    sendJson(res, 403, {
      ok: false,
      error: 'Forbidden: server-only endpoint.',
    });
    return;
  }

  const rawBody = (await readJsonBody(req)) as InternalSendBody | null;
  if (!rawBody || typeof rawBody !== 'object') {
    sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
    return;
  }

  const notificationId =
    typeof rawBody.notificationId === 'string' && rawBody.notificationId.trim()
      ? rawBody.notificationId.trim()
      : undefined;

  if (notificationId) {
    const result = await deliverPushForNotification({ notificationId });
    sendJson(res, result.ok ? 200 : 200, result);
    return;
  }

  const userId = typeof rawBody.userId === 'string' ? rawBody.userId.trim() : '';
  const title = typeof rawBody.title === 'string' ? rawBody.title.trim().slice(0, 140) : '';
  const body = typeof rawBody.body === 'string' ? rawBody.body.trim().slice(0, 260) : '';
  const type: ServerNotificationType =
    rawBody.type === 'reminder' ||
    rawBody.type === 'mention' ||
    rawBody.type === 'assignment' ||
    rawBody.type === 'note' ||
    rawBody.type === 'general'
      ? rawBody.type
      : 'general';
  const url = typeof rawBody.url === 'string' && rawBody.url.startsWith('/') ? rawBody.url : '/';
  const tag =
    typeof rawBody.tag === 'string' && rawBody.tag.trim()
      ? rawBody.tag.trim().slice(0, 100)
      : `${type}-${Date.now()}`;

  if (!userId || !title) {
    sendJson(res, 400, { ok: false, error: 'notificationId or (userId + title) is required.' });
    return;
  }

  const result = await deliverPushForNotification({
    directPayload: { userId, type, title, body, url, tag },
  });

  sendJson(res, 200, result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[push/send] unhandled error:', err);
    sendJson(res, 500, { ok: false, error: message });
  }
}
