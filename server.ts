import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import { createRequire } from 'module';
import path from 'path';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof import('web-push');
import {
  claimTeamCredentials,
  clearSessionCookie,
  createSessionToken,
  extractRequestToken,
  getEnvTeamCredentials,
  getStoredTeamAuth,
  hasConfiguredTeamPassword,
  requireAuth,
  setSessionCookie,
  verifySessionToken,
  verifyTeamCredentials,
  type AuthedRequest,
} from './server/auth.ts';
import {
  archiveNote,
  createNote,
  createTask,
  deletePushSubscriptionByEndpoint,
  deletePushSubscriptionById,
  ensureDayLogs,
  getActiveNotes,
  getAllPushSubscriptions,
  getAvailableHistoryDates,
  getDayLogs,
  getExportData,
  getMembers,
  pingDatabase,
  reorderTasks,
  restoreNote,
  restoreTask,
  softDeleteTask,
  updateNote,
  updateTask,
  updateTaskLog,
  upsertPushSubscription,
} from './server/db.ts';
import { cairoToday, isValidIsoDate } from './src/shared/cairoTime.ts';
import {
  buildNotificationFromEvent,
  createNotificationEventId,
} from './src/shared/notificationCopy.ts';
import { extractMentions, getMemberName, type RealtimeEvent } from './src/shared/types.ts';

dotenv.config();

// Web Push VAPID config (reads from env; ephemeral in-memory fallback in local dev)
const localVapidKeys = (() => {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:team@agenda.app').trim();
  if (envPublic && envPrivate) {
    return { publicKey: envPublic, privateKey: envPrivate, subject };
  }
  const generated = webpush.generateVAPIDKeys();
  return { publicKey: generated.publicKey, privateKey: generated.privateKey, subject };
})();

webpush.setVapidDetails(
  localVapidKeys.subject,
  localVapidKeys.publicKey,
  localVapidKeys.privateKey
);

function isValidPushEndpoint(endpoint: string): boolean {
  if (!endpoint || endpoint.length > 2048) return false;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function sendLocalWebPush(payload: {
  eventId: string;
  title: string;
  body: string;
  tab: 'dean' | 'daily' | 'notes';
  tag: string;
  urgent?: boolean;
  senderClientId?: string;
  includeSelf?: boolean;
}): Promise<{ sent: number; totalDevices: number }> {
  const allSubs = getAllPushSubscriptions();
  const targets = allSubs.filter((sub) => {
    if (payload.includeSelf) return true;
    if (payload.senderClientId && sub.client_id && sub.client_id === payload.senderClientId) {
      return false;
    }
    return true;
  });

  if (targets.length === 0) return { sent: 0, totalDevices: allSubs.length };

  const bodyStr = JSON.stringify({
    eventId: payload.eventId,
    title: payload.title,
    body: payload.body,
    tab: payload.tab,
    tag: payload.tag,
    urgent: Boolean(payload.urgent),
  });

  let sent = 0;
  await Promise.all(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          bodyStr,
          { TTL: 60 * 60 * 12, urgency: payload.urgent ? 'high' : 'normal' }
        );
        sent += 1;
      } catch (err) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          deletePushSubscriptionById(sub.id);
        }
      }
    })
  );
  return { sent, totalDevices: allSubs.length };
}

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const clients = new Set<WebSocket>();

function broadcastEvent(event: RealtimeEvent): void {
  const enriched: RealtimeEvent = {
    ...event,
    eventId: event.eventId || createNotificationEventId(event.type),
  };
  const payload = JSON.stringify(enriched);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }

  const pushCopy = buildNotificationFromEvent(enriched);
  if (pushCopy) {
    void sendLocalWebPush({
      ...pushCopy,
      senderClientId: enriched.clientId,
    });
  }
}

server.on('upgrade', (request, socket, head) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    // Verify auth via query token or session cookie on WS upgrade
    let token = url.searchParams.get('token');
    if (!token && request.headers.cookie) {
      const cookies = Object.fromEntries(
        request.headers.cookie.split(';').map((pair) => {
          const idx = pair.indexOf('=');
          if (idx === -1) return ['', ''];
          return [pair.slice(0, idx).trim(), decodeURIComponent(pair.slice(idx + 1).trim())];
        })
      );
      token = cookies['agenda_session'] || null;
    }

    if (!verifySessionToken(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } catch {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  clients.add(ws);
  ws.on('close', () => {
    clients.delete(ws);
  });
  ws.on('error', () => {
    clients.delete(ws);
  });
});

// -----------------------------------------------------------------------------
// Zod Validation Schemas
// -----------------------------------------------------------------------------

const loginSchema = z.object({
  email: z.string().email('يرجى إدخال بريد إلكتروني صحيح'),
  password: z.string().min(4, 'كلمة المرور يجب أن تكون ٤ أحرف على الأقل'),
});

const createTaskSchema = z.object({
  list: z.enum(['dean', 'daily']),
  title: z.string().trim().min(1, 'عنوان المهمة مطلوب').max(220),
  owner_id: z.number().int().min(1).max(4),
  clientId: z.string().max(80).optional(),
});

const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(220).optional(),
  owner_id: z.number().int().min(1).max(4).optional(),
  clientId: z.string().max(80).optional(),
});

const reorderSchema = z.object({
  list: z.enum(['dean', 'daily']),
  orderedIds: z.array(z.string().min(1)).min(1).max(200),
  clientId: z.string().max(80).optional(),
});

const updateLogSchema = z.object({
  log_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(['todo', 'doing', 'done']).optional(),
  done_by: z.number().int().min(1).max(4).nullable().optional(),
  clientId: z.string().max(80).optional(),
});

const createNoteSchema = z.object({
  body: z.string().trim().min(1, 'نص الملاحظة مطلوب').max(1500),
  type: z.enum(['general', 'important']).nullable().optional(),
  note_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .or(z.literal('')),
  created_by: z.number().int().min(1).max(4).nullable().optional(),
  clientId: z.string().max(80).optional(),
});

const updateNoteSchema = z.object({
  body: z.string().trim().min(1).max(1500).optional(),
  type: z.enum(['general', 'important']).nullable().optional(),
  note_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .or(z.literal('')),
  is_done: z.boolean().optional(),
  clientId: z.string().max(80).optional(),
});

// -----------------------------------------------------------------------------
// Free-Tier Keepalive Endpoint (Registered in vercel.json)
// -----------------------------------------------------------------------------
app.get('/api/keepalive', async (_req, res) => {
  try {
    const localOk = pingDatabase();
    const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
    const supabaseAnon = (process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();

    let supabaseOk: boolean | null = null;
    if (
      supabaseUrl &&
      supabaseAnon &&
      !supabaseUrl.includes('YOUR_PROJECT_REF') &&
      supabaseUrl.startsWith('https://')
    ) {
      try {
        const parsed = new URL(supabaseUrl);
        if (parsed.hostname.endsWith('.supabase.co')) {
          const response = await fetch(`${parsed.origin}/auth/v1/health`, {
            headers: { apikey: supabaseAnon },
          });
          supabaseOk = response.ok;
        }
      } catch {
        supabaseOk = false;
      }
    }

    res.json({
      ok: localOk,
      supabaseOk,
      cairoToday: cairoToday(),
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({ ok: false });
  }
});

// -----------------------------------------------------------------------------
// Authentication Routes
// -----------------------------------------------------------------------------
app.get('/api/auth/status', (req, res) => {
  const { token } = extractRequestToken(req);
  const session = verifySessionToken(token);
  const envConfigured = Boolean(getEnvTeamCredentials());
  const stored = getStoredTeamAuth();

  res.json({
    authenticated: Boolean(session),
    email: session?.email ?? null,
    mode: session?.mode ?? null,
    configured: hasConfiguredTeamPassword(),
    previewAllowed: !envConfigured,
    hintEmail: !envConfigured && stored ? stored.email : null,
  });
});

app.post('/api/auth/setup', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات غير صالحة' });
    return;
  }

  const result = claimTeamCredentials(parsed.data.email, parsed.data.password);
  if (!result.ok) {
    res.status(409).json({ error: result.error });
    return;
  }

  const token = createSessionToken(parsed.data.email.trim().toLowerCase(), 'team');
  setSessionCookie(res, token);
  res.json({ ok: true, email: parsed.data.email.trim().toLowerCase(), mode: 'team', token });
});

app.post('/api/auth/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات غير صالحة' });
    return;
  }

  if (!verifyTeamCredentials(parsed.data.email, parsed.data.password)) {
    res.status(401).json({ error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const token = createSessionToken(email, 'team');
  setSessionCookie(res, token);
  res.json({ ok: true, email, mode: 'team', token });
});

app.post('/api/auth/preview', (_req, res) => {
  if (getEnvTeamCredentials()) {
    res.status(403).json({ error: 'الدخول السريع غير متاح عند تفعيل بيانات الدخول من الخادم.' });
    return;
  }

  const stored = getStoredTeamAuth();
  const email = stored?.email || 'team@agenda.local';
  const token = createSessionToken(email, 'preview');
  setSessionCookie(res, token);
  res.json({ ok: true, email, mode: 'preview', token });
});

app.post('/api/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

// -----------------------------------------------------------------------------
// Web Push Notification Routes (Background OS Notifications)
// -----------------------------------------------------------------------------

const pushSubscribeSchema = z.object({
  endpoint: z.string().min(10).max(2048),
  keys: z.object({
    p256dh: z.string().min(10).max(512),
    auth: z.string().min(8).max(512),
  }),
  memberId: z.number().int().min(1).max(4).nullable().optional(),
  clientId: z.string().max(80).nullable().optional(),
});

const pushSendSchema = z.object({
  eventId: z.string().max(100).optional(),
  title: z.string().trim().min(1).max(140),
  body: z.string().trim().max(260).optional().default(''),
  tab: z.enum(['dean', 'daily', 'notes']).optional().default('dean'),
  tag: z.string().max(100).optional(),
  urgent: z.boolean().optional(),
  senderClientId: z.string().max(80).optional(),
  includeSelf: z.boolean().optional(),
});

app.get('/api/push/vapid-public-key', (_req, res) => {
  res.json({
    configured: true,
    publicKey: localVapidKeys.publicKey,
  });
});

app.post('/api/push/subscribe', requireAuth, (req: AuthedRequest, res) => {
  const parsed = pushSubscribeSchema.safeParse(req.body);
  if (!parsed.success || !isValidPushEndpoint(parsed.data.endpoint)) {
    res.status(400).json({ ok: false, error: 'بيانات اشتراك الإشعارات غير صالحة.' });
    return;
  }

  upsertPushSubscription({
    endpoint: parsed.data.endpoint,
    p256dh: parsed.data.keys.p256dh,
    auth: parsed.data.keys.auth,
    memberId: parsed.data.memberId ?? null,
    clientId: parsed.data.clientId ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 240) : null,
  });

  res.json({ ok: true });
});

app.delete('/api/push/subscribe', requireAuth, (req: AuthedRequest, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
  if (!isValidPushEndpoint(endpoint)) {
    res.status(400).json({ ok: false, error: 'رابط الإشعارات غير صالح.' });
    return;
  }
  deletePushSubscriptionByEndpoint(endpoint);
  res.json({ ok: true });
});

app.post('/api/push/send', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = pushSendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'بيانات الإشعار غير صالحة.' });
    return;
  }

  const result = await sendLocalWebPush({
    eventId: parsed.data.eventId || createNotificationEventId('push'),
    title: parsed.data.title,
    body: parsed.data.body,
    tab: parsed.data.tab,
    tag: parsed.data.tag || `agenda-${Date.now()}`,
    urgent: parsed.data.urgent,
    senderClientId: parsed.data.senderClientId,
    includeSelf: parsed.data.includeSelf,
  });

  res.json({ ok: true, ...result });
});

// -----------------------------------------------------------------------------
// Protected Data Routes
// -----------------------------------------------------------------------------

app.post('/api/days/ensure', requireAuth, (req: AuthedRequest, res) => {
  const requestedDate = typeof req.body?.date === 'string' && isValidIsoDate(req.body.date)
    ? req.body.date
    : cairoToday();
  const inserted = ensureDayLogs(requestedDate);
  res.json({ date: requestedDate, inserted });
});

app.get('/api/days/:date', requireAuth, (req: AuthedRequest, res) => {
  const dateParam = req.params.date === 'today' ? cairoToday() : req.params.date;
  if (!isValidIsoDate(dateParam)) {
    res.status(400).json({ error: 'تاريخ غير صالح.' });
    return;
  }

  const today = cairoToday();
  const isToday = dateParam === today;
  if (isToday) {
    ensureDayLogs(today);
  }

  const logs = getDayLogs(dateParam, isToday);
  res.json({
    date: dateParam,
    isToday,
    members: getMembers(),
    dean: logs.filter((l) => l.list === 'dean'),
    daily: logs.filter((l) => l.list === 'daily'),
  });
});

app.post('/api/tasks', requireAuth, (req: AuthedRequest, res) => {
  const parsed = createTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات المهمة غير صالحة' });
    return;
  }

  const created = createTask(parsed.data);
  const mentions = extractMentions(created.title_snapshot);
  broadcastEvent({
    type: 'tasks:changed',
    action: 'created',
    list: created.list,
    date: created.log_date,
    taskTitle: created.title_snapshot,
    ownerId: created.owner_id,
    ownerName: getMemberName(created.owner_id),
    mentions,
    clientId: parsed.data.clientId,
  });

  res.status(201).json(created);
});

app.patch('/api/tasks/reorder', requireAuth, (req: AuthedRequest, res) => {
  const parsed = reorderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الترتيب غير صالحة.' });
    return;
  }

  reorderTasks(parsed.data.list, parsed.data.orderedIds);
  broadcastEvent({
    type: 'tasks:changed',
    action: 'reordered',
    list: parsed.data.list,
    date: cairoToday(),
    clientId: parsed.data.clientId,
  });
  res.json({ ok: true });
});

app.patch('/api/tasks/:id', requireAuth, (req: AuthedRequest, res) => {
  const parsed = updateTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات غير صالحة' });
    return;
  }

  const result = updateTask(req.params.id, parsed.data);
  if (!result.updated) {
    res.status(404).json({ error: 'المهمة غير موجودة.' });
    return;
  }

  const mentions = result.title ? extractMentions(result.title) : [];
  broadcastEvent({
    type: 'tasks:changed',
    action: 'updated',
    list: result.list,
    date: cairoToday(),
    taskTitle: result.title,
    ownerId: result.ownerId,
    ownerName: result.ownerId ? getMemberName(result.ownerId) : undefined,
    mentions,
    clientId: parsed.data.clientId,
  });
  res.json({ ok: true });
});

app.delete('/api/tasks/:id', requireAuth, (req: AuthedRequest, res) => {
  const clientId = typeof req.headers['x-client-id'] === 'string' ? req.headers['x-client-id'] : undefined;
  const result = softDeleteTask(req.params.id);
  if (!result.deleted) {
    res.status(404).json({ error: 'المهمة غير موجودة.' });
    return;
  }

  broadcastEvent({
    type: 'tasks:changed',
    action: 'deleted',
    list: result.list,
    date: cairoToday(),
    clientId,
  });
  res.json({ ok: true });
});

app.post('/api/tasks/:id/restore', requireAuth, (req: AuthedRequest, res) => {
  const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
  const result = restoreTask(req.params.id);
  if (!result.restored) {
    res.status(404).json({ error: 'المهمة غير موجودة.' });
    return;
  }

  broadcastEvent({
    type: 'tasks:changed',
    action: 'restored',
    list: result.list,
    date: cairoToday(),
    clientId,
  });
  res.json({ ok: true });
});

app.patch('/api/logs/:taskId', requireAuth, (req: AuthedRequest, res) => {
  const parsed = updateLogSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الحالة غير صالحة.' });
    return;
  }

  const targetDate = parsed.data.log_date || cairoToday();
  if (targetDate !== cairoToday()) {
    res.status(400).json({ error: 'الأيام السابقة للعرض فقط ولا يمكن تعديلها.' });
    return;
  }

  const updated = updateTaskLog(req.params.taskId, targetDate, {
    status: parsed.data.status,
    done_by: parsed.data.done_by,
  });

  if (!updated) {
    res.status(404).json({ error: 'سجل المهمة غير موجود.' });
    return;
  }

  broadcastEvent({
    type: 'logs:changed',
    action: 'updated',
    list: updated.list,
    date: targetDate,
    taskTitle: updated.title_snapshot,
    taskStatus: updated.status,
    ownerId: updated.owner_id,
    ownerName: getMemberName(updated.owner_id),
    actorName: updated.done_by ? getMemberName(updated.done_by) : undefined,
    clientId: parsed.data.clientId,
  });

  res.json(updated);
});

// -----------------------------------------------------------------------------
// Notes Routes
// -----------------------------------------------------------------------------

app.get('/api/notes', requireAuth, (_req: AuthedRequest, res) => {
  res.json({ notes: getActiveNotes() });
});

app.post('/api/notes', requireAuth, (req: AuthedRequest, res) => {
  const parsed = createNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات الملاحظة غير صالحة' });
    return;
  }

  const created = createNote({
    body: parsed.data.body,
    type: parsed.data.type ?? null,
    note_date: parsed.data.note_date || null,
    created_by: parsed.data.created_by ?? null,
  });

  const mentions = extractMentions(created.body);
  broadcastEvent({
    type: 'notes:changed',
    action: 'created',
    note: created,
    mentions,
    clientId: parsed.data.clientId,
  });

  res.status(201).json(created);
});

app.patch('/api/notes/:id', requireAuth, (req: AuthedRequest, res) => {
  const parsed = updateNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات غير صالحة' });
    return;
  }

  const updated = updateNote(req.params.id, {
    body: parsed.data.body,
    type: parsed.data.type,
    note_date: parsed.data.note_date === '' ? null : parsed.data.note_date,
    is_done: parsed.data.is_done,
  });

  if (!updated) {
    res.status(404).json({ error: 'الملاحظة غير موجودة.' });
    return;
  }

  const mentions = parsed.data.body ? extractMentions(updated.body) : [];
  broadcastEvent({
    type: 'notes:changed',
    action: 'updated',
    note: updated,
    mentions,
    clientId: parsed.data.clientId,
  });

  res.json(updated);
});

app.delete('/api/notes/:id', requireAuth, (req: AuthedRequest, res) => {
  const clientId = typeof req.headers['x-client-id'] === 'string' ? req.headers['x-client-id'] : undefined;
  const archived = archiveNote(req.params.id);
  if (!archived) {
    res.status(404).json({ error: 'الملاحظة غير موجودة.' });
    return;
  }

  broadcastEvent({
    type: 'notes:changed',
    action: 'deleted',
    clientId,
  });
  res.json({ ok: true });
});

app.post('/api/notes/:id/restore', requireAuth, (req: AuthedRequest, res) => {
  const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
  const restored = restoreNote(req.params.id);
  if (!restored) {
    res.status(404).json({ error: 'الملاحظة غير موجودة.' });
    return;
  }

  broadcastEvent({
    type: 'notes:changed',
    action: 'restored',
    clientId,
  });
  res.json({ ok: true });
});

// -----------------------------------------------------------------------------
// History & Export Routes
// -----------------------------------------------------------------------------

app.get('/api/history', requireAuth, (req: AuthedRequest, res) => {
  const dateParam =
    typeof req.query.date === 'string' && isValidIsoDate(req.query.date)
      ? req.query.date
      : cairoToday();

  const today = cairoToday();
  if (dateParam === today) {
    ensureDayLogs(today);
  }

  const logs = getDayLogs(dateParam, dateParam === today);
  res.json({
    date: dateParam,
    availableDates: getAvailableHistoryDates(),
    dean: logs.filter((l) => l.list === 'dean'),
    daily: logs.filter((l) => l.list === 'daily'),
  });
});

app.get('/api/export', requireAuth, (req: AuthedRequest, res) => {
  const today = cairoToday();
  const from =
    typeof req.query.from === 'string' && isValidIsoDate(req.query.from)
      ? req.query.from
      : today;
  const to =
    typeof req.query.to === 'string' && isValidIsoDate(req.query.to)
      ? req.query.to
      : today;

  if (from > to) {
    res.status(400).json({ error: 'تاريخ البداية يجب أن يسبق تاريخ النهاية.' });
    return;
  }

  if (today >= from && today <= to) {
    ensureDayLogs(today);
  }

  const data = getExportData(from, to);
  res.json({
    from,
    to,
    members: getMembers(),
    logs: data.logs,
    notes: data.notes,
  });
});

// -----------------------------------------------------------------------------
// Vite Middleware (Dev) & Static Assets (Prod)
// -----------------------------------------------------------------------------

async function startServer(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`أجندة اليوم running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
