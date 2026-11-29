import type { IncomingMessage } from 'http';
import { sendJson, type VercelResponse } from '../_pushUtils.js';

/**
 * Expires any legacy `agenda_session` cookie left over from the removed shared team login.
 * Supabase Auth is now the sole source of identity.
 */
export default function handler(req: IncomingMessage, res: VercelResponse): void {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  res.setHeader('Set-Cookie', [
    'agenda_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned',
    'agenda_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
  ]);

  sendJson(res, 200, { ok: true });
}
