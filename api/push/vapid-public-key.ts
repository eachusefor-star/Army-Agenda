import type { IncomingMessage } from 'http';
import { getVapidConfig, sendJson, type VercelResponse } from '../_pushUtils.js';

export default function handler(req: IncomingMessage, res: VercelResponse): void {
  if (req.method && req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  const vapid = getVapidConfig();
  sendJson(res, 200, {
    configured: Boolean(vapid),
    publicKey: vapid?.publicKey ?? null,
  });
}
