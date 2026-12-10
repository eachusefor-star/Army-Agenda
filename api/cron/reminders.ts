import type { IncomingMessage } from 'http';
import {
  deliverPushForNotification,
  getSupabaseConfig,
  sendJson,
  verifyInternalServerAuth,
  type VercelResponse,
} from '../_pushUtils.js';

interface ClaimedReminderRow {
  entity_type: 'task' | 'note';
  entity_id: string;
  title: string;
  list: string;
  owner_member_id: number | null;
  owner_user_id: string | null;
  created_by_user_id: string | null;
  remind_at: string;
}

interface MemberRow {
  id: number;
  name: string;
  auth_user_id: string | null;
}

/**
 * Scheduled server-side Reminder Dispatcher (invoked by pg_cron every minute or Vercel Cron).
 * Protected by CRON_SECRET / PUSH_INTERNAL_SECRET / SUPABASE_SERVICE_ROLE_KEY.
 *
 * Step 1: Atomically claim due reminders via `claim_due_reminders()` RPC (sets reminder_sent_at = now()
 *         inside UPDATE ... RETURNING so overlapping/retried jobs NEVER send duplicates).
 * Step 2: Safety-net sweep — finds any notification with `push_sent_at IS NULL` created within the
 *         last 24 hours and attempts delivery (respecting quiet hours, preferences, and devices).
 */
export default async function handler(
  req: IncomingMessage,
  res: VercelResponse
): Promise<void> {
  try {
    if (req.method !== 'GET' && req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

    if (!verifyInternalServerAuth(req, { allowCronSecret: true })) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized cron caller.' });
      return;
    }

    const cfg = getSupabaseConfig();
    if (!cfg || !cfg.serviceRoleKey) {
      sendJson(res, 503, {
        ok: false,
        error: 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.',
      });
      return;
    }

    const srHeaders = {
      apikey: cfg.serviceRoleKey,
      Authorization: `Bearer ${cfg.serviceRoleKey}`,
      'Content-Type': 'application/json',
    };

    // -------------------------------------------------------------------------
    // STEP 1: Atomically claim due reminders (idempotent in Postgres)
    // -------------------------------------------------------------------------
    const claimRes = await fetch(`${cfg.origin}/rest/v1/rpc/claim_due_reminders`, {
      method: 'POST',
      headers: srHeaders,
      body: JSON.stringify({}),
    });

    if (!claimRes.ok) {
      const errText = await claimRes.text().catch(() => '');
      console.error('[cron/reminders] claim_due_reminders failed:', claimRes.status, errText);
      sendJson(res, 500, { ok: false, error: 'Failed to claim due reminders.' });
      return;
    }

    const claimed = (await claimRes.json()) as ClaimedReminderRow[];
    const alreadyHandledIds = new Set<string>();
    let notificationsCreated = 0;
    let pushed = 0;

    if (claimed.length > 0) {
      // Load members to resolve any @mentions inside note reminders by user_id
      let members: MemberRow[] = [];
      try {
        const membersRes = await fetch(
          `${cfg.origin}/rest/v1/members?select=id,name,auth_user_id`,
          { headers: srHeaders }
        );
        if (membersRes.ok) {
          members = (await membersRes.json()) as MemberRow[];
        }
      } catch {
        // non-fatal
      }

      const toInsert: Array<{
        user_id: string;
        type: 'reminder';
        title: string;
        body: string;
        url: string;
        entity_type: string;
        entity_id: string;
        created_by: string | null;
      }> = [];

      for (const item of claimed) {
        // Dean Reception never triggers reminders; Notes and Daily remain active
        if (item.list === 'dean') continue;
        const recipients = new Set<string>();

        if (item.entity_type === 'task') {
          // Task reminder -> strictly notify ONLY the assigned owner
          if (item.owner_user_id) {
            recipients.add(item.owner_user_id);
          } else if (item.created_by_user_id) {
            recipients.add(item.created_by_user_id);
          }
        } else {
          // Note reminder -> notify the owner/creator + any explicitly @mentioned users
          if (item.owner_user_id) recipients.add(item.owner_user_id);
          if (item.created_by_user_id) recipients.add(item.created_by_user_id);
          for (const m of members) {
            if (!m.auth_user_id) continue;
            const escaped = m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`@${escaped}(?=$|[\\s،,.:؛!؟()\\-])`, 'u');
            if (regex.test(item.title)) {
              recipients.add(m.auth_user_id);
            }
          }
        }

        const tab = item.list === 'notes' ? 'notes' : 'daily';
        const sectionLabel = tab === 'notes' ? 'الملاحظات' : 'المهام اليومية';
        const deepUrl = `/?tab=${tab}&${item.entity_type}=${encodeURIComponent(item.entity_id)}`;

        for (const userId of recipients) {
          toInsert.push({
            user_id: userId,
            type: 'reminder',
            title: `تذكير: ${sectionLabel}`,
            body: item.title.slice(0, 180),
            url: deepUrl,
            entity_type: item.entity_type,
            entity_id: item.entity_id,
            created_by: item.created_by_user_id,
          });
        }
      }

      if (toInsert.length > 0) {
        const insertRes = await fetch(`${cfg.origin}/rest/v1/notifications`, {
          method: 'POST',
          headers: {
            ...srHeaders,
            Prefer: 'return=representation',
          },
          body: JSON.stringify(toInsert),
        });

        if (!insertRes.ok) {
          const errText = await insertRes.text().catch(() => '');
          console.error('[cron/reminders] insert notifications failed:', insertRes.status, errText);
          sendJson(res, 500, { ok: false, error: 'Failed to insert reminder notifications.' });
          return;
        }

        const created = (await insertRes.json()) as Array<{ id: string }>;
        notificationsCreated = created.length;

        await Promise.all(
          created.map(async (row) => {
            alreadyHandledIds.add(row.id);
            const result = await deliverPushForNotification({ notificationId: row.id });
            pushed += result.sent;
          })
        );
      }
    }

    // -------------------------------------------------------------------------
    // STEP 2: 24-Hour Safety-Net Sweep for Unsent Notifications (push_sent_at IS NULL)
    // Retries notifications created in the last 24h whose initial push was missed
    // or postponed (e.g. transient push error, quiet hours ended, or device newly bound).
    // -------------------------------------------------------------------------
    let safetyNetChecked = 0;
    let safetyNetPushed = 0;

    try {
      const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const unsentRes = await fetch(
        `${cfg.origin}/rest/v1/notifications?push_sent_at=is.null&created_at=gte.${encodeURIComponent(cutoffIso)}&order=created_at.asc&limit=40&select=id,entity_type`,
        { headers: srHeaders }
      );

      if (unsentRes.ok) {
        const unsentRows = (await unsentRes.json()) as Array<{
          id: string;
          entity_type?: string | null;
        }>;
        const pendingRows = unsentRows.filter(
          (r) => !alreadyHandledIds.has(r.id) && r.entity_type !== 'dean_day_assignment'
        );
        safetyNetChecked = pendingRows.length;

        await Promise.all(
          pendingRows.map(async (row) => {
            const result = await deliverPushForNotification({
              notificationId: row.id,
              skipDuplicateSkipLog: true,
            });
            safetyNetPushed += result.sent;
          })
        );
      }
    } catch (err) {
      console.error('[cron/reminders] safety-net sweep failed:', err);
    }

    sendJson(res, 200, {
      ok: true,
      claimed: claimed.length,
      notificationsCreated,
      pushed,
      safetyNetChecked,
      safetyNetPushed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[cron/reminders] unhandled error:', err);
    sendJson(res, 500, { ok: false, error: message });
  }
}
