import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import path from 'path';
import * as webpush from 'web-push';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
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
  claimDueLocalReminders,
  createNote,
  createNotificationRecord,
  createTask,
  deletePushSubscriptionByEndpoint,
  deletePushSubscriptionById,
  ensureDayLogs,
  getActiveNotes,
  getAvailableHistoryDates,
  getDayLogs,
  getExportData,
  getLocalAdminAuditLogs,
  getLocalProfiles,
  getMembers,
  getNotificationById,
  getNotificationPreferences,
  getNotificationsForUser,
  getPushSubscriptionsForUser,
  markAllNotificationsRead,
  markNotificationPushSent,
  markNotificationRead,
  OwnershipError,
  pingDatabase,
  reorderTasks,
  restoreNote,
  restoreTask,
  softDeleteTask,
  touchPushSubscription,
  updateNote,
  updateTask,
  updateTaskLog,
  upsertNotificationPreferences,
  upsertPushSubscription,
} from './server/db.ts';
import { cairoToday, isValidIsoDate } from './src/shared/cairoTime.ts';
import {
  extractMentionedMemberIds,
  getMemberName,
  type NotificationType,
  type PushDeliveryResult,
  type RealtimeEvent,
} from './src/shared/types.ts';

dotenv.config();

// Web Push VAPID configuration (server-only; ephemeral in-memory fallback in local dev)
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

const INTERNAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorizedServerCaller(req: express.Request): boolean {
  const pushSecret = (process.env.PUSH_INTERNAL_SECRET || INTERNAL_FALLBACK_SECRET).trim();
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const serviceRole = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  const headerSecret =
    typeof req.headers['x-push-secret'] === 'string'
      ? req.headers['x-push-secret'].trim()
      : typeof req.headers['x-cron-secret'] === 'string'
        ? req.headers['x-cron-secret'].trim()
        : '';
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const candidate = headerSecret || bearer;
  if (!candidate) return false;

  if (timingSafeMatch(candidate, pushSecret)) return true;
  if (cronSecret && timingSafeMatch(candidate, cronSecret)) return true;
  if (serviceRole && timingSafeMatch(candidate, serviceRole)) return true;
  return false;
}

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

function memberIdToLocalUserId(memberId: number): string {
  return `member-${memberId}`;
}

function resolveLocalUserId(req: AuthedRequest): string {
  const rawMember = req.headers['x-member-id'];
  if (typeof rawMember === 'string') {
    const num = Number(rawMember);
    if (Number.isInteger(num) && num >= 1 && num <= 4) {
      return memberIdToLocalUserId(num);
    }
  }
  return memberIdToLocalUserId(1);
}

function isWithinQuietHoursCairo(
  quietStart: string | null | undefined,
  quietEnd: string | null | undefined
): boolean {
  if (!quietStart || !quietEnd || quietStart === quietEnd) return false;
  const parse = (v: string) => {
    const m = v.match(/^(\d{1,2}):(\d{2})/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const start = parse(quietStart);
  const end = parse(quietEnd);
  if (start === null || end === null) return false;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const now =
    (Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24) * 60 +
    Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  return start < end ? now >= start && now < end : now >= start || now < end;
}

/**
 * Single local server-side Web Push sender (mirrors /api/_pushUtils.ts).
 * Delivers strictly to the recipient user_id's devices, enforces preferences & quiet hours,
 * prunes 404/410 subscriptions, logs every send, and sets push_sent_at.
 */
async function deliverLocalPush(opts: {
  notificationId: string;
  bypassPreferences?: boolean;
}): Promise<{
  ok: boolean;
  sent: number;
  skippedReason?: string;
  results: PushDeliveryResult[];
}> {
  const notif = getNotificationById(opts.notificationId);
  if (!notif) {
    return { ok: false, sent: 0, skippedReason: 'notification_not_found', results: [] };
  }
  if (notif.push_sent_at) {
    return { ok: true, sent: 0, skippedReason: 'already_sent', results: [] };
  }

  if (!opts.bypassPreferences) {
    const prefs = getNotificationPreferences(notif.user_id);
    if (notif.type === 'reminder' && !prefs.reminders_enabled) {
      return { ok: true, sent: 0, skippedReason: 'reminders_disabled', results: [] };
    }
    if (notif.type === 'mention' && !prefs.mentions_enabled) {
      return { ok: true, sent: 0, skippedReason: 'mentions_disabled', results: [] };
    }
    if (notif.type === 'assignment' && !prefs.assignments_enabled) {
      return { ok: true, sent: 0, skippedReason: 'assignments_disabled', results: [] };
    }
    if (isWithinQuietHoursCairo(prefs.quiet_hours_start, prefs.quiet_hours_end)) {
      return { ok: true, sent: 0, skippedReason: 'quiet_hours', results: [] };
    }
  }

  const subs = getPushSubscriptionsForUser(notif.user_id);
  if (subs.length === 0) {
    console.log(
      JSON.stringify({
        event: 'push_no_devices',
        recipient: notif.user_id,
        type: notif.type,
        notificationId: notif.id,
      })
    );
    return { ok: true, sent: 0, skippedReason: 'no_subscriptions', results: [] };
  }

  const tag =
    notif.entity_type && notif.entity_id
      ? `${notif.type}-${notif.entity_type}-${notif.entity_id}`
      : `notif-${notif.id}`;
  const payloadStr = JSON.stringify({
    notificationId: notif.id,
    type: notif.type,
    title: notif.title,
    body: notif.body,
    url: notif.url.startsWith('/') ? notif.url : '/',
    tag,
  });

  const urgency = notif.type === 'reminder' || notif.type === 'mention' ? 'high' : 'normal';
  const results: PushDeliveryResult[] = [];
  let sent = 0;

  await Promise.all(
    subs.map(async (sub) => {
      let endpointHost = 'unknown';
      try {
        endpointHost = new URL(sub.endpoint).hostname;
      } catch {
        // ignore
      }
      try {
        const res = await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payloadStr,
          { TTL: 86_400, urgency }
        );
        const statusCode = res.statusCode ?? 201;
        sent += 1;
        touchPushSubscription(sub.id);
        results.push({ endpointHost, success: true, statusCode });
        console.log(
          JSON.stringify({
            event: 'push_sent',
            recipient: notif.user_id,
            type: notif.type,
            success: true,
            statusCode,
            endpointHost,
          })
        );
      } catch (err) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : null;
        const message = err instanceof Error ? err.message : 'Push delivery failed';
        const pruned = statusCode === 404 || statusCode === 410;
        if (pruned) {
          deletePushSubscriptionById(sub.id);
        }
        results.push({ endpointHost, success: false, statusCode, error: message, pruned });
        console.error(
          JSON.stringify({
            event: 'push_failed',
            recipient: notif.user_id,
            type: notif.type,
            success: false,
            statusCode,
            endpointHost,
            pruned,
            error: message,
          })
        );
      }
    })
  );

  if (sent > 0) {
    markNotificationPushSent(notif.id);
  }
  return { ok: sent > 0, sent, results };
}

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const clients = new Set<WebSocket>();

// Data sync broadcast (cache invalidation ONLY — never sends push broadcasts)
function broadcastSyncEvent(event: RealtimeEvent): void {
  const payload = JSON.stringify(event);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

async function createAndDeliverTargetedNotification(input: {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  url: string;
  entityType?: string | null;
  entityId?: string | null;
  createdBy?: string | null;
  bypassPreferences?: boolean;
}) {
  const record = createNotificationRecord(input);
  broadcastSyncEvent({
    type: 'notifications:changed',
    action: 'created',
    userId: input.userId,
  });
  const delivery = await deliverLocalPush({
    notificationId: record.id,
    bypassPreferences: input.bypassPreferences,
  });
  return { record, delivery };
}

/**
 * Targeted server-side trigger for task assignments & mentions (local Express mode).
 * NEVER broadcasts to all users; NEVER notifies the author of their own mention/assignment.
 */
function triggerLocalTaskNotifications(opts: {
  taskId: string;
  list: 'dean' | 'daily';
  title: string;
  ownerId: number;
  previousOwnerId?: number;
  action: 'created' | 'updated';
  actorUserId: string;
}): void {
  const sectionLabel = opts.list === 'dean' ? 'استقبال العميد' : 'المهام اليومية';
  const deepUrl = `/?tab=${opts.list}&task=${encodeURIComponent(opts.taskId)}`;
  const notified = new Set<string>();

  const ownerChanged = opts.action === 'created' || opts.ownerId !== opts.previousOwnerId;
  const assigneeUserId = memberIdToLocalUserId(opts.ownerId);

  if (ownerChanged && assigneeUserId !== opts.actorUserId) {
    notified.add(assigneeUserId);
    void createAndDeliverTargetedNotification({
      userId: assigneeUserId,
      type: 'assignment',
      title: `مهمة مسندة إليك في ${sectionLabel}`,
      body: opts.title.slice(0, 180),
      url: deepUrl,
      entityType: 'task',
      entityId: opts.taskId,
      createdBy: opts.actorUserId,
    });
  }

  const mentionedIds = extractMentionedMemberIds(opts.title);
  for (const mId of mentionedIds) {
    const targetUserId = memberIdToLocalUserId(mId);
    if (targetUserId === opts.actorUserId || notified.has(targetUserId)) continue;
    notified.add(targetUserId);
    void createAndDeliverTargetedNotification({
      userId: targetUserId,
      type: 'mention',
      title: `تم ذكرك في مهمة (${sectionLabel})`,
      body: `${opts.title.slice(0, 150)} (المسؤول: ${getMemberName(opts.ownerId)})`,
      url: deepUrl,
      entityType: 'task',
      entityId: opts.taskId,
      createdBy: opts.actorUserId,
    });
  }
}

function triggerLocalNoteMentionNotifications(opts: {
  noteId: string;
  body: string;
  actorUserId: string;
}): void {
  const deepUrl = `/?tab=notes&note=${encodeURIComponent(opts.noteId)}`;
  const mentionedIds = extractMentionedMemberIds(opts.body);
  for (const mId of mentionedIds) {
    const targetUserId = memberIdToLocalUserId(mId);
    if (targetUserId === opts.actorUserId) continue;
    void createAndDeliverTargetedNotification({
      userId: targetUserId,
      type: 'mention',
      title: 'تم ذكرك في ملاحظة جديدة',
      body: opts.body.slice(0, 180),
      url: deepUrl,
      entityType: 'note',
      entityId: opts.noteId,
      createdBy: opts.actorUserId,
    });
  }
}

async function runLocalReminderCron(): Promise<{ claimed: number; pushed: number }> {
  const claimed = claimDueLocalReminders();
  let pushed = 0;
  for (const item of claimed) {
    const recipients = new Set<string>();
    if (item.entity_type === 'task') {
      if (item.owner_id) recipients.add(memberIdToLocalUserId(item.owner_id));
    } else {
      if (item.owner_id) recipients.add(memberIdToLocalUserId(item.owner_id));
      for (const mId of extractMentionedMemberIds(item.title)) {
        recipients.add(memberIdToLocalUserId(mId));
      }
      if (recipients.size === 0) recipients.add(memberIdToLocalUserId(1));
    }

    const tab = item.list === 'dean' ? 'dean' : item.list === 'notes' ? 'notes' : 'daily';
    const sectionLabel =
      tab === 'dean' ? 'استقبال العميد' : tab === 'notes' ? 'الملاحظات' : 'المهام اليومية';

    for (const userId of recipients) {
      const { delivery } = await createAndDeliverTargetedNotification({
        userId,
        type: 'reminder',
        title: `تذكير: ${sectionLabel}`,
        body: item.title.slice(0, 180),
        url: `/?tab=${tab}&${item.entity_type}=${encodeURIComponent(item.entity_id)}`,
        entityType: item.entity_type,
        entityId: item.entity_id,
      });
      pushed += delivery.sent;
    }
  }
  return { claimed: claimed.length, pushed };
}

server.on('upgrade', (request, socket, head) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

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
  ws.on('close', () => clients.delete(ws));
  ws.on('error', () => clients.delete(ws));
});

// -----------------------------------------------------------------------------
// Zod Validation Schemas
// -----------------------------------------------------------------------------

const loginSchema = z.object({
  email: z.string().email('يرجى إدخال بريد إلكتروني صحيح'),
  password: z.string().min(4, 'كلمة المرور يجب أن تكون ٤ أحرف على الأقل'),
});

const isoDateTimeOptional = z
  .string()
  .datetime({ offset: true })
  .nullable()
  .optional()
  .or(z.literal(''));

const createTaskSchema = z.object({
  list: z.enum(['dean', 'daily']),
  title: z.string().trim().min(1, 'عنوان المهمة مطلوب').max(220),
  owner_id: z.number().int().min(1).max(4),
  remind_at: isoDateTimeOptional,
  clientId: z.string().max(80).optional(),
});

const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(220).optional(),
  owner_id: z.number().int().min(1).max(4).optional(),
  remind_at: isoDateTimeOptional,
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
  remind_at: isoDateTimeOptional,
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
  remind_at: isoDateTimeOptional,
  clientId: z.string().max(80).optional(),
});

const pushSubscribeSchema = z.object({
  endpoint: z.string().min(10).max(2048),
  keys: z.object({
    p256dh: z.string().min(10).max(512),
    auth: z.string().min(8).max(512),
  }),
});

const preferencesSchema = z.object({
  reminders_enabled: z.boolean().optional(),
  mentions_enabled: z.boolean().optional(),
  assignments_enabled: z.boolean().optional(),
  quiet_hours_start: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional()
    .or(z.literal('')),
  quiet_hours_end: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional()
    .or(z.literal('')),
});

// -----------------------------------------------------------------------------
// Keepalive & Auth Routes
// -----------------------------------------------------------------------------

app.get('/api/keepalive', async (_req, res) => {
  try {
    res.json({
      ok: pingDatabase(),
      cairoToday: cairoToday(),
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({ ok: false });
  }
});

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
// Server-Side Web Push & Notification Center Routes
// -----------------------------------------------------------------------------

app.get('/api/push/vapid-public-key', (_req, res) => {
  res.json({ configured: true, publicKey: localVapidKeys.publicKey });
});

app.get('/api/push/subscribe', requireAuth, (req: AuthedRequest, res) => {
  const userId = resolveLocalUserId(req);
  const subs = getPushSubscriptionsForUser(userId);
  res.json({
    ok: true,
    deviceCount: subs.length,
    endpoints: subs.map((s) => s.endpoint),
  });
});

app.post('/api/push/subscribe', requireAuth, (req: AuthedRequest, res) => {
  const parsed = pushSubscribeSchema.safeParse(req.body);
  if (!parsed.success || !isValidPushEndpoint(parsed.data.endpoint)) {
    res.status(400).json({ ok: false, error: 'بيانات اشتراك الإشعارات غير صالحة.' });
    return;
  }
  const userId = resolveLocalUserId(req);
  upsertPushSubscription({
    userId,
    endpoint: parsed.data.endpoint,
    p256dh: parsed.data.keys.p256dh,
    auth: parsed.data.keys.auth,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 240) : null,
  });
  res.json({ ok: true, userId });
});

app.delete('/api/push/subscribe', requireAuth, (req: AuthedRequest, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
  if (!isValidPushEndpoint(endpoint)) {
    res.status(400).json({ ok: false, error: 'رابط الإشعارات غير صالح.' });
    return;
  }
  const userId = resolveLocalUserId(req);
  deletePushSubscriptionByEndpoint(userId, endpoint);
  res.json({ ok: true });
});

// Protected server-only sender (never callable directly from browser)
app.post('/api/push/send', async (req, res) => {
  if (!isAuthorizedServerCaller(req)) {
    res.status(403).json({ ok: false, error: 'Forbidden: server-only endpoint.' });
    return;
  }
  const notificationId =
    typeof req.body?.notificationId === 'string' ? req.body.notificationId.trim() : '';
  if (!notificationId) {
    res.status(400).json({ ok: false, error: 'notificationId is required.' });
    return;
  }
  const result = await deliverLocalPush({ notificationId });
  res.json(result);
});

// Authenticated self-test: sends a real Web Push strictly to the current user's devices
app.post('/api/push/test', requireAuth, async (req: AuthedRequest, res) => {
  const userId = resolveLocalUserId(req);
  const { delivery } = await createAndDeliverTargetedNotification({
    userId,
    type: 'general',
    title: 'أجندة اليوم — إشعار تجريبي من الخادم',
    body: 'تم استلام الإشعار مباشرة عبر Web Push بنجاح — هيوصلك حتى والتطبيق مقفول!',
    url: '/?tab=dean',
    entityType: 'test',
    entityId: `test-${Date.now()}`,
    createdBy: userId,
    bypassPreferences: true,
  });
  res.json(delivery);
});

app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
  const userId = resolveLocalUserId(req);
  res.json({ notifications: getNotificationsForUser(userId, 50) });
});

app.patch('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
  const userId = resolveLocalUserId(req);
  markNotificationRead(userId, req.params.id);
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  const userId = resolveLocalUserId(req);
  const updated = markAllNotificationsRead(userId);
  res.json({ ok: true, updated });
});

app.get('/api/notifications/preferences', requireAuth, (req: AuthedRequest, res) => {
  const userId = resolveLocalUserId(req);
  res.json({ preferences: getNotificationPreferences(userId) });
});

app.patch('/api/notifications/preferences', requireAuth, (req: AuthedRequest, res) => {
  const parsed = preferencesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات الإعدادات غير صالحة.' });
    return;
  }
  const userId = resolveLocalUserId(req);
  const updated = upsertNotificationPreferences(userId, {
    reminders_enabled: parsed.data.reminders_enabled,
    mentions_enabled: parsed.data.mentions_enabled,
    assignments_enabled: parsed.data.assignments_enabled,
    quiet_hours_start:
      parsed.data.quiet_hours_start === '' ? null : parsed.data.quiet_hours_start,
    quiet_hours_end:
      parsed.data.quiet_hours_end === '' ? null : parsed.data.quiet_hours_end,
  });
  res.json({ preferences: updated });
});

app.post('/api/cron/reminders', async (req, res) => {
  if (!isAuthorizedServerCaller(req)) {
    res.status(401).json({ ok: false, error: 'Unauthorized cron caller.' });
    return;
  }
  const result = await runLocalReminderCron();
  res.json({ ok: true, ...result });
});

// -----------------------------------------------------------------------------
// Protected Agenda Data Routes
// -----------------------------------------------------------------------------

app.post('/api/days/ensure', requireAuth, (req: AuthedRequest, res) => {
  const requestedDate =
    typeof req.body?.date === 'string' && isValidIsoDate(req.body.date)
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
  if (isToday) ensureDayLogs(today);

  const logs = getDayLogs(dateParam, isToday);
  res.json({
    date: dateParam,
    isToday,
    members: getMembers(),
    profiles: getLocalProfiles(),
    dean: logs.filter((l) => l.list === 'dean'),
    daily: logs.filter((l) => l.list === 'daily'),
  });
});

app.get('/api/audit-logs', requireAuth, (_req: AuthedRequest, res) => {
  res.json(getLocalAdminAuditLogs());
});

app.post('/api/tasks', requireAuth, (req: AuthedRequest, res) => {
  const parsed = createTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات المهمة غير صالحة' });
    return;
  }

  const created = createTask({
    list: parsed.data.list,
    title: parsed.data.title,
    owner_id: parsed.data.owner_id,
    remind_at: parsed.data.remind_at || null,
  });

  broadcastSyncEvent({
    type: 'tasks:changed',
    action: 'created',
    list: created.list,
    date: created.log_date,
    clientId: parsed.data.clientId,
  });

  triggerLocalTaskNotifications({
    taskId: created.task_id,
    list: created.list,
    title: created.title_snapshot,
    ownerId: created.owner_id,
    action: 'created',
    actorUserId: resolveLocalUserId(req),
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
  broadcastSyncEvent({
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

  const actorUserId = resolveLocalUserId(req);
  let result;
  try {
    result = updateTask(
      req.params.id,
      {
        title: parsed.data.title,
        owner_id: parsed.data.owner_id,
        remind_at: parsed.data.remind_at === '' ? null : parsed.data.remind_at,
      },
      actorUserId
    );
  } catch (err) {
    if (err instanceof OwnershipError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
  if (!result.updated) {
    res.status(404).json({ error: 'المهمة غير موجودة.' });
    return;
  }

  broadcastSyncEvent({
    type: 'tasks:changed',
    action: 'updated',
    list: result.list,
    date: cairoToday(),
    clientId: parsed.data.clientId,
  });

  if (result.list && result.title && result.ownerId) {
    triggerLocalTaskNotifications({
      taskId: req.params.id,
      list: result.list,
      title: result.title,
      ownerId: result.ownerId,
      previousOwnerId: result.previousOwnerId,
      action: 'updated',
      actorUserId,
    });
  }

  res.json({ ok: true });
});

app.delete('/api/tasks/:id', requireAuth, (req: AuthedRequest, res) => {
  const clientId = typeof req.headers['x-client-id'] === 'string' ? req.headers['x-client-id'] : undefined;
  const actorUserId = resolveLocalUserId(req);
  let result;
  try {
    result = softDeleteTask(req.params.id, actorUserId);
  } catch (err) {
    if (err instanceof OwnershipError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
  if (!result.deleted) {
    res.status(404).json({ error: 'المهمة غير موجودة.' });
    return;
  }
  broadcastSyncEvent({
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
  broadcastSyncEvent({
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
  const actorUserId = resolveLocalUserId(req);
  let outcome;
  try {
    outcome = updateTaskLog(
      req.params.taskId,
      targetDate,
      { status: parsed.data.status },
      actorUserId
    );
  } catch (err) {
    if (err instanceof OwnershipError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    throw err;
  }
  if (!outcome) {
    res.status(404).json({ error: 'سجل المهمة غير موجود.' });
    return;
  }

  const updated = outcome.item;
  const actorMemberId = Number(actorUserId.replace('member-', '')) || 1;
  const actorName = getMemberName(actorMemberId);
  const deepUrl = `/?tab=${updated.list}&task=${encodeURIComponent(updated.task_id)}`;

  if (outcome.transition === 'completed') {
    const assigneeUserId = memberIdToLocalUserId(updated.owner_id);
    if (assigneeUserId !== actorUserId) {
      void createAndDeliverTargetedNotification({
        userId: assigneeUserId,
        type: 'general',
        title: `أنجز ${actorName} مهمتك`,
        body: `${actorName} أنجز مهمتك: ${updated.title_snapshot}`,
        url: deepUrl,
        entityType: 'task',
        entityId: updated.task_id,
        createdBy: actorUserId,
      });
    }
  } else if (
    outcome.transition === 'admin_reopened' &&
    outcome.previousCompletedBy &&
    outcome.previousCompletedBy !== actorUserId
  ) {
    void createAndDeliverTargetedNotification({
      userId: outcome.previousCompletedBy,
      type: 'general',
      title: 'أعاد المسؤول فتح مهمة أنجزتها',
      body: `أعاد ${actorName} (المسؤول) فتح المهمة: ${updated.title_snapshot}`,
      url: deepUrl,
      entityType: 'task',
      entityId: updated.task_id,
      createdBy: actorUserId,
    });
  }

  broadcastSyncEvent({
    type: 'logs:changed',
    action: 'updated',
    list: updated.list,
    date: targetDate,
    clientId: parsed.data.clientId,
  });
  res.json(updated);
});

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
    remind_at: parsed.data.remind_at || null,
  });

  broadcastSyncEvent({
    type: 'notes:changed',
    action: 'created',
    clientId: parsed.data.clientId,
  });

  triggerLocalNoteMentionNotifications({
    noteId: created.id,
    body: created.body,
    actorUserId: resolveLocalUserId(req),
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
    remind_at: parsed.data.remind_at === '' ? null : parsed.data.remind_at,
  });
  if (!updated) {
    res.status(404).json({ error: 'الملاحظة غير موجودة.' });
    return;
  }

  broadcastSyncEvent({
    type: 'notes:changed',
    action: 'updated',
    clientId: parsed.data.clientId,
  });

  if (parsed.data.body) {
    triggerLocalNoteMentionNotifications({
      noteId: updated.id,
      body: updated.body,
      actorUserId: resolveLocalUserId(req),
    });
  }

  res.json(updated);
});

app.delete('/api/notes/:id', requireAuth, (req: AuthedRequest, res) => {
  const clientId = typeof req.headers['x-client-id'] === 'string' ? req.headers['x-client-id'] : undefined;
  if (!archiveNote(req.params.id)) {
    res.status(404).json({ error: 'الملاحظة غير موجودة.' });
    return;
  }
  broadcastSyncEvent({ type: 'notes:changed', action: 'deleted', clientId });
  res.json({ ok: true });
});

app.post('/api/notes/:id/restore', requireAuth, (req: AuthedRequest, res) => {
  const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
  if (!restoreNote(req.params.id)) {
    res.status(404).json({ error: 'الملاحظة غير موجودة.' });
    return;
  }
  broadcastSyncEvent({ type: 'notes:changed', action: 'restored', clientId });
  res.json({ ok: true });
});

app.get('/api/history', requireAuth, (req: AuthedRequest, res) => {
  const dateParam =
    typeof req.query.date === 'string' && isValidIsoDate(req.query.date)
      ? req.query.date
      : cairoToday();
  const today = cairoToday();
  if (dateParam === today) ensureDayLogs(today);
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
    typeof req.query.from === 'string' && isValidIsoDate(req.query.from) ? req.query.from : today;
  const to =
    typeof req.query.to === 'string' && isValidIsoDate(req.query.to) ? req.query.to : today;
  if (from > to) {
    res.status(400).json({ error: 'تاريخ البداية يجب أن يسبق تاريخ النهاية.' });
    return;
  }
  if (today >= from && today <= to) ensureDayLogs(today);
  const data = getExportData(from, to);
  res.json({ from, to, members: getMembers(), logs: data.logs, notes: data.notes });
});

// -----------------------------------------------------------------------------
// Server-Side 1-Minute Reminder Scheduler (Local Express Mode)
// Runs on the Node server even when zero browsers/tabs are open.
// -----------------------------------------------------------------------------
setInterval(() => {
  void runLocalReminderCron().catch((err) => {
    console.error('[local-reminder-cron] error:', err);
  });
}, 60_000);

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
