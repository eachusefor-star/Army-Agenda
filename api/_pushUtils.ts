import crypto from 'crypto';
import type { IncomingMessage, ServerResponse } from 'http';
import * as webpush from 'web-push';

export type ServerNotificationType = 'reminder' | 'mention' | 'assignment' | 'note' | 'general';

export interface VercelResponse extends ServerResponse {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
}

export interface ServerPushDeliveryResult {
  endpointHost: string;
  success: boolean;
  statusCode: number | null;
  error?: string;
  pruned?: boolean;
}

export function sendJson(res: VercelResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readJsonBody(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return null;
      }
    }
    return req.body;
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes <= 65_536) {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (totalBytes > 65_536) {
        resolve(null);
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

export function getSupabaseConfig(): {
  origin: string;
  anonKey: string;
  serviceRoleKey: string | null;
} | null {
  const rawUrl = (
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ''
  ).trim();

  const anonKey = (
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();

  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim() || null;

  if (!rawUrl || !anonKey || rawUrl.includes('YOUR_PROJECT_REF')) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname.endsWith('.supabase.co') && !parsed.hostname.endsWith('.supabase.in')) {
      return null;
    }
    return { origin: parsed.origin, anonKey, serviceRoleKey };
  } catch {
    return null;
  }
}

export function getVapidConfig(): {
  publicKey: string;
  privateKey: string;
  subject: string;
} | null {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:team@agenda.app').trim();

  if (!publicKey || !privateKey) {
    return null;
  }

  return { publicKey, privateKey, subject };
}

export function configureWebPush(): boolean {
  const vapid = getVapidConfig();
  if (!vapid) return false;
  try {
    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
    return true;
  } catch (err) {
    console.error('[push] Invalid VAPID configuration:', err instanceof Error ? err.message : err);
    return false;
  }
}

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies that a request originates from a trusted server/cron caller
 * using PUSH_INTERNAL_SECRET, CRON_SECRET, or SUPABASE_SERVICE_ROLE_KEY.
 * Browser JWTs are NEVER accepted here.
 */
export function verifyInternalServerAuth(
  req: IncomingMessage,
  opts?: { allowCronSecret?: boolean }
): boolean {
  const internalSecret = (process.env.PUSH_INTERNAL_SECRET || '').trim();
  const serviceRole = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const cronSecret = (process.env.CRON_SECRET || '').trim();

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

  if (internalSecret && timingSafeMatch(candidate, internalSecret)) return true;
  if (serviceRole && timingSafeMatch(candidate, serviceRole)) return true;
  if (opts?.allowCronSecret && cronSecret && timingSafeMatch(candidate, cronSecret)) return true;

  return false;
}

/**
 * Validates that a PushSubscription endpoint is a public HTTPS URL
 * (blocks HTTP, loopback, private RFC1918, link-local, and raw IP literals).
 */
export function isValidPushEndpoint(endpoint: string): boolean {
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

/**
 * Extracts and verifies the caller's Supabase JWT live against Supabase Auth (/auth/v1/user).
 * Never caches tokens or trusts client-supplied user IDs.
 */
export async function verifySupabaseBearer(
  req: IncomingMessage
): Promise<{ token: string; userId: string; email: string | null } | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 4096) return null;

  try {
    const res = await fetch(`${cfg.origin}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-store',
      },
    });
    if (!res.ok) return null;
    const user = (await res.json()) as { id?: string; email?: string };
    if (!user?.id) return null;
    return { token, userId: user.id, email: user.email ?? null };
  } catch {
    return null;
  }
}

function getCairoMinutesOfDay(date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

function parseTimeToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Quiet hours evaluation strictly in Africa/Cairo timezone.
 * Defaults to OFF (returns false) whenever quiet_hours_start or quiet_hours_end is null/empty.
 */
export function isWithinQuietHoursCairo(
  quietStart: string | null | undefined,
  quietEnd: string | null | undefined
): boolean {
  const start = parseTimeToMinutes(quietStart);
  const end = parseTimeToMinutes(quietEnd);
  if (start === null || end === null || start === end) return false;
  const now = getCairoMinutesOfDay();
  if (start < end) {
    return now >= start && now < end;
  }
  // Overnight quiet hours (e.g., 23:00 -> 07:00 Cairo time)
  return now >= start || now < end;
}

interface StoredNotificationRow {
  id: string;
  user_id: string;
  type: ServerNotificationType;
  title: string;
  body: string;
  url: string;
  entity_type: string | null;
  entity_id: string | null;
  created_by?: string | null;
  push_sent_at: string | null;
  push_tag?: string | null;
}

interface StoredPrefRow {
  reminders_enabled: boolean;
  mentions_enabled: boolean;
  assignments_enabled: boolean;
  notes_enabled?: boolean | null;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
}

interface StoredPushSubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

function makeSupabaseHeaders(apiKey: string, bearer: string): Record<string, string> {
  return {
    apikey: apiKey,
    Authorization: `Bearer ${bearer}`,
    'Content-Type': 'application/json',
  };
}

function isNotificationAllowedByPrefs(
  type: ServerNotificationType,
  prefs: StoredPrefRow | null
): { allowed: boolean; skipReason?: 'disabled_preference' | 'quiet_hours'; detail?: string } {
  if (!prefs) return { allowed: true };
  if (type === 'reminder' && !prefs.reminders_enabled) {
    return { allowed: false, skipReason: 'disabled_preference', detail: 'disabled_preference:reminders' };
  }
  if (type === 'mention' && !prefs.mentions_enabled) {
    return { allowed: false, skipReason: 'disabled_preference', detail: 'disabled_preference:mentions' };
  }
  if (type === 'assignment' && !prefs.assignments_enabled) {
    return { allowed: false, skipReason: 'disabled_preference', detail: 'disabled_preference:assignments' };
  }
  if (type === 'note' && prefs.notes_enabled === false) {
    return { allowed: false, skipReason: 'disabled_preference', detail: 'disabled_preference:notes' };
  }
  if (isWithinQuietHoursCairo(prefs.quiet_hours_start, prefs.quiet_hours_end)) {
    return { allowed: false, skipReason: 'quiet_hours', detail: 'quiet_hours' };
  }
  return { allowed: true };
}

/**
 * Persists a delivery or skip attempt into `public.push_delivery_logs`.
 * Always awaited so serverless runtimes never drop the insert.
 * Gracefully falls back if migration 0007's `skip_reason` column has not been applied yet.
 */
async function recordPushDeliveryLog(opts: {
  origin: string;
  headers: Record<string, string>;
  notificationId: string | null;
  userId: string;
  type: ServerNotificationType;
  endpointHost: string | null;
  success: boolean;
  statusCode: number | null;
  errorMessage?: string | null;
  skipReason?: string | null;
  skipDuplicateSkipLog?: boolean;
}): Promise<void> {
  try {
    if (opts.skipDuplicateSkipLog && opts.notificationId && opts.skipReason) {
      const checkRes = await fetch(
        `${opts.origin}/rest/v1/push_delivery_logs?notification_id=eq.${encodeURIComponent(opts.notificationId)}&error_message=eq.${encodeURIComponent(opts.errorMessage || opts.skipReason)}&select=id&limit=1`,
        { headers: opts.headers }
      ).catch(() => null);
      if (checkRes && checkRes.ok) {
        const existing = (await checkRes.json().catch(() => [])) as Array<{ id: string }>;
        if (existing.length > 0) return;
      }
    }

    const basePayload = {
      notification_id: opts.notificationId,
      user_id: opts.userId,
      type: opts.type,
      endpoint_host: opts.endpointHost,
      success: opts.success,
      status_code: opts.statusCode,
      error_message: opts.errorMessage ? opts.errorMessage.slice(0, 300) : null,
    };

    const res = await fetch(`${opts.origin}/rest/v1/push_delivery_logs`, {
      method: 'POST',
      headers: opts.headers,
      body: JSON.stringify(
        opts.skipReason ? { ...basePayload, skip_reason: opts.skipReason } : basePayload
      ),
    });

    if (!res.ok && opts.skipReason) {
      // Fallback if 0007 migration hasn't added skip_reason column yet
      await fetch(`${opts.origin}/rest/v1/push_delivery_logs`, {
        method: 'POST',
        headers: opts.headers,
        body: JSON.stringify(basePayload),
      }).catch(() => {});
    }
  } catch {
    // non-fatal observability log failure
  }
}

/**
 * Single server-side Web Push sender for a persisted notification row.
 * Uses SUPABASE_SERVICE_ROLE_KEY and VAPID_PRIVATE_KEY exclusively on the server.
 * Writes `push_delivery_logs` for EVERY attempt, including skipped ones
 * (`no_devices`, `quiet_hours`, `disabled_preference`, `vapid_not_configured`).
 */
export async function deliverPushForNotification(opts: {
  notificationId?: string;
  directPayload?: {
    userId: string;
    type: ServerNotificationType;
    title: string;
    body: string;
    url: string;
    tag: string;
    notificationId?: string;
  };
  userBearerOverride?: string;
  bypassPreferences?: boolean;
  skipDuplicateSkipLog?: boolean;
  /** When true, allows updating an already-pushed notification in place using its push tag */
  allowResend?: boolean;
  /** Controls OS re-alerting when replacing a notification with the same tag (defaults to true) */
  renotify?: boolean;
}): Promise<{
  ok: boolean;
  sent: number;
  skippedReason?: string;
  results: ServerPushDeliveryResult[];
}> {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    return { ok: false, sent: 0, skippedReason: 'supabase_not_configured', results: [] };
  }

  const authKey = cfg.serviceRoleKey || opts.userBearerOverride;
  const apiKey = cfg.serviceRoleKey || cfg.anonKey;
  if (!authKey) {
    return { ok: false, sent: 0, skippedReason: 'missing_service_role_key', results: [] };
  }
  const headers = makeSupabaseHeaders(apiKey, authKey);

  // 1. Resolve notification details
  let recipientId = opts.directPayload?.userId || '';
  let type: ServerNotificationType = opts.directPayload?.type || 'general';
  let title = opts.directPayload?.title || '';
  let body = opts.directPayload?.body || '';
  let url = opts.directPayload?.url || '/';
  let tag = opts.directPayload?.tag || '';
  const notificationId = opts.notificationId || opts.directPayload?.notificationId || null;

  if (opts.notificationId && !opts.directPayload) {
    let notifRes = await fetch(
      `${cfg.origin}/rest/v1/notifications?id=eq.${encodeURIComponent(opts.notificationId)}&select=id,user_id,type,title,body,url,entity_type,entity_id,created_by,push_sent_at,push_tag&limit=1`,
      { headers }
    );
    if (!notifRes.ok) {
      // Fallback if migration 0009's push_tag column is not applied yet
      notifRes = await fetch(
        `${cfg.origin}/rest/v1/notifications?id=eq.${encodeURIComponent(opts.notificationId)}&select=id,user_id,type,title,body,url,entity_type,entity_id,created_by,push_sent_at&limit=1`,
        { headers }
      );
    }
    if (!notifRes.ok) {
      return { ok: false, sent: 0, skippedReason: 'notification_lookup_failed', results: [] };
    }
    const rows = (await notifRes.json()) as StoredNotificationRow[];
    const row = rows[0];
    if (!row) {
      return { ok: false, sent: 0, skippedReason: 'notification_not_found', results: [] };
    }
    if (row.push_sent_at && !opts.allowResend) {
      return { ok: true, sent: 0, skippedReason: 'already_sent', results: [] };
    }
    recipientId = row.user_id;
    type = row.type;
    title = row.title;
    body = row.body;
    url = row.url || '/';
    tag =
      row.push_tag ||
      (row.type === 'note' && row.created_by
        ? `note-author-${row.created_by}`
        : row.entity_type && row.entity_id
          ? `${row.type}-${row.entity_type}-${row.entity_id}`
          : `notif-${row.id}`);
  }

  if (!recipientId || !title) {
    return { ok: false, sent: 0, skippedReason: 'invalid_payload', results: [] };
  }

  if (!configureWebPush()) {
    if (cfg.serviceRoleKey) {
      await recordPushDeliveryLog({
        origin: cfg.origin,
        headers,
        notificationId,
        userId: recipientId,
        type,
        endpointHost: null,
        success: false,
        statusCode: null,
        skipReason: 'vapid_not_configured',
        errorMessage: 'vapid_not_configured',
        skipDuplicateSkipLog: opts.skipDuplicateSkipLog,
      });
    }
    return { ok: false, sent: 0, skippedReason: 'vapid_not_configured', results: [] };
  }

  // 2. Check recipient's notification_preferences (unless explicitly bypassed for test push)
  if (!opts.bypassPreferences) {
    try {
      let prefRes = await fetch(
        `${cfg.origin}/rest/v1/notification_preferences?user_id=eq.${encodeURIComponent(recipientId)}&select=reminders_enabled,mentions_enabled,assignments_enabled,notes_enabled,quiet_hours_start,quiet_hours_end&limit=1`,
        { headers }
      );
      if (!prefRes.ok) {
        // Fallback if migration 0009's notes_enabled column is not applied yet
        prefRes = await fetch(
          `${cfg.origin}/rest/v1/notification_preferences?user_id=eq.${encodeURIComponent(recipientId)}&select=reminders_enabled,mentions_enabled,assignments_enabled,quiet_hours_start,quiet_hours_end&limit=1`,
          { headers }
        );
      }
      if (prefRes.ok) {
        const prefRows = (await prefRes.json()) as StoredPrefRow[];
        const prefCheck = isNotificationAllowedByPrefs(type, prefRows[0] ?? null);
        if (!prefCheck.allowed && prefCheck.skipReason) {
          console.log(
            JSON.stringify({
              event: 'push_skipped',
              recipient: recipientId,
              type,
              reason: prefCheck.skipReason,
              detail: prefCheck.detail,
              notificationId,
            })
          );
          if (cfg.serviceRoleKey) {
            await recordPushDeliveryLog({
              origin: cfg.origin,
              headers,
              notificationId,
              userId: recipientId,
              type,
              endpointHost: null,
              success: false,
              statusCode: null,
              skipReason: prefCheck.skipReason,
              errorMessage: prefCheck.detail || prefCheck.skipReason,
              skipDuplicateSkipLog: opts.skipDuplicateSkipLog,
            });
          }
          return { ok: true, sent: 0, skippedReason: prefCheck.skipReason, results: [] };
        }
      }
    } catch {
      // default allow if preferences lookup fails transiently
    }
  }

  // 3. Load all push subscriptions for ONLY this recipient user_id
  const subRes = await fetch(
    `${cfg.origin}/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(recipientId)}&select=id,user_id,endpoint,p256dh,auth`,
    { headers }
  );
  if (!subRes.ok) {
    return { ok: false, sent: 0, skippedReason: 'subscriptions_lookup_failed', results: [] };
  }

  const subscriptions = (await subRes.json()) as StoredPushSubRow[];
  if (subscriptions.length === 0) {
    console.log(
      JSON.stringify({
        event: 'push_skipped',
        recipient: recipientId,
        type,
        reason: 'no_devices',
        notificationId,
      })
    );
    if (cfg.serviceRoleKey) {
      await recordPushDeliveryLog({
        origin: cfg.origin,
        headers,
        notificationId,
        userId: recipientId,
        type,
        endpointHost: null,
        success: false,
        statusCode: null,
        skipReason: 'no_devices',
        errorMessage: 'no_devices',
        skipDuplicateSkipLog: opts.skipDuplicateSkipLog,
      });
    }
    return { ok: true, sent: 0, skippedReason: 'no_devices', results: [] };
  }

  // 4. Send Web Push to each device with TTL=24h and urgency='high' for reminders/mentions
  const payloadJson = JSON.stringify({
    notificationId: notificationId ?? '',
    type,
    title,
    body,
    url: url.startsWith('/') ? url : '/',
    tag: tag || `${type}-${Date.now()}`,
    renotify: opts.renotify !== false,
  });

  const urgency = type === 'reminder' || type === 'mention' ? 'high' : 'normal';
  const results: ServerPushDeliveryResult[] = [];
  let sentCount = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      let endpointHost = 'unknown';
      try {
        endpointHost = new URL(sub.endpoint).hostname;
      } catch {
        // ignore
      }

      try {
        const response = await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payloadJson,
          {
            TTL: 86_400, // 24 hours
            urgency,
          }
        );

        const statusCode = response.statusCode ?? 201;
        sentCount += 1;
        results.push({ endpointHost, success: true, statusCode });

        console.log(
          JSON.stringify({
            event: 'push_sent',
            recipient: recipientId,
            type,
            success: true,
            statusCode,
            endpointHost,
            notificationId,
          })
        );

        // Await last_used_at update + delivery log insert so serverless never drops them
        await Promise.all([
          fetch(
            `${cfg.origin}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`,
            {
              method: 'PATCH',
              headers,
              body: JSON.stringify({ last_used_at: new Date().toISOString() }),
            }
          ).catch(() => {}),
          cfg.serviceRoleKey
            ? recordPushDeliveryLog({
                origin: cfg.origin,
                headers,
                notificationId,
                userId: recipientId,
                type,
                endpointHost,
                success: true,
                statusCode,
                errorMessage: null,
                skipReason: null,
              })
            : Promise.resolve(),
        ]);
      } catch (err) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : null;
        const message = err instanceof Error ? err.message : 'Push delivery failed';
        // Delete expired/unregistered subscriptions ONLY on 404 or 410
        const shouldPrune = statusCode === 404 || statusCode === 410;

        results.push({
          endpointHost,
          success: false,
          statusCode,
          error: message,
          pruned: shouldPrune,
        });

        console.error(
          JSON.stringify({
            event: 'push_failed',
            recipient: recipientId,
            type,
            success: false,
            statusCode,
            endpointHost,
            pruned: shouldPrune,
            error: message,
            notificationId,
          })
        );

        await Promise.all([
          shouldPrune
            ? fetch(
                `${cfg.origin}/rest/v1/push_subscriptions?id=eq.${encodeURIComponent(sub.id)}`,
                { method: 'DELETE', headers }
              ).catch(() => {})
            : Promise.resolve(),
          cfg.serviceRoleKey
            ? recordPushDeliveryLog({
                origin: cfg.origin,
                headers,
                notificationId,
                userId: recipientId,
                type,
                endpointHost,
                success: false,
                statusCode,
                errorMessage: message,
                skipReason: shouldPrune ? 'subscription_expired' : 'delivery_error',
              })
            : Promise.resolve(),
        ]);
      }
    })
  );

  // 5. Mark push_sent_at on the notification row when at least one device succeeded
  if (sentCount > 0 && notificationId && cfg.serviceRoleKey) {
    await fetch(
      `${cfg.origin}/rest/v1/notifications?id=eq.${encodeURIComponent(notificationId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ push_sent_at: new Date().toISOString() }),
      }
    ).catch(() => {});
  }

  return { ok: sentCount > 0, sent: sentCount, results };
}

export { webpush };
