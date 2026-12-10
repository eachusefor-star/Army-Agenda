import type { IncomingMessage } from 'http';
import {
  deliverPushForNotification,
  getSupabaseConfig,
  sendJson,
  verifyInternalServerAuth,
  type VercelResponse,
} from '../_pushUtils.js';

interface ClaimedLateTaskRow {
  task_id: string;
  log_date: string;
  list: 'dean' | 'daily';
  title_snapshot: string;
  owner_id: number | null;
  owner_user_id: string | null;
  is_general: boolean;
  due_at: string;
  stage: 'assignee' | 'general_team' | 'team_escalation';
}

interface MemberRow {
  id: number;
  name: string;
  auth_user_id: string | null;
}

interface ProfileRow {
  user_id: string;
}

/**
 * Scheduled 5-minute server-side Late-Task Notification Dispatcher.
 * Invoked by Supabase pg_cron (`*\/5 * * * *`) or manually for testing.
 * Protected by CRON_SECRET / PUSH_INTERNAL_SECRET / SUPABASE_SERVICE_ROLE_KEY.
 *
 * Uses existing Web Push & VAPID infrastructure (deliverPushForNotification):
 *  - Stage 1 (at due_at): notify assignee (or whole team directly if task is general)
 *  - Stage 2 (+1 hour after due_at, still not Done/Cancelled): escalate to whole team
 *  - Stops immediately once task is Done or Cancelled (enforced inside Postgres RPC)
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

    const claimRes = await fetch(
      `${cfg.origin}/rest/v1/rpc/claim_late_task_notifications`,
      {
        method: 'POST',
        headers: srHeaders,
        body: JSON.stringify({}),
      }
    );

    if (!claimRes.ok) {
      const errText = await claimRes.text().catch(() => '');
      console.error(
        '[cron/late-tasks] claim_late_task_notifications failed:',
        claimRes.status,
        errText
      );
      sendJson(res, 500, {
        ok: false,
        error: 'Failed to claim late task notifications.',
      });
      return;
    }

    const claimed = (await claimRes.json()) as ClaimedLateTaskRow[];
    if (claimed.length === 0) {
      sendJson(res, 200, {
        ok: true,
        claimed: 0,
        notificationsCreated: 0,
        pushed: 0,
      });
      return;
    }

    // Load team members & profiles so team-wide escalations reach every active account
    const [membersRes, profilesRes] = await Promise.all([
      fetch(`${cfg.origin}/rest/v1/members?select=id,name,auth_user_id`, {
        headers: srHeaders,
      }).catch(() => null),
      fetch(`${cfg.origin}/rest/v1/profiles?select=user_id`, {
        headers: srHeaders,
      }).catch(() => null),
    ]);

    const members: MemberRow[] =
      membersRes && membersRes.ok ? ((await membersRes.json()) as MemberRow[]) : [];
    const profiles: ProfileRow[] =
      profilesRes && profilesRes.ok ? ((await profilesRes.json()) as ProfileRow[]) : [];

    const allTeamUserIds = new Set<string>();
    for (const m of members) {
      if (m.auth_user_id) allTeamUserIds.add(m.auth_user_id);
    }
    for (const p of profiles) {
      if (p.user_id) allTeamUserIds.add(p.user_id);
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

    for (const row of claimed) {
      // Dean Reception is optional and must never trigger alarms or push notifications
      if (row.list === 'dean') continue;
      const tab = 'daily';
      const sectionLabel = 'المهام اليومية';
      const deepUrl = `/?tab=${tab}&day=${encodeURIComponent(row.log_date)}&task=${encodeURIComponent(row.task_id)}`;
      const ownerName =
        row.owner_id != null
          ? (members.find((m) => m.id === row.owner_id)?.name ?? null)
          : null;

      if (row.stage === 'assignee') {
        const recipients = new Set<string>();
        if (row.owner_user_id) {
          recipients.add(row.owner_user_id);
        } else {
          // If Dean task has no assigned member yet, notify team so nothing slips
          for (const uid of allTeamUserIds) recipients.add(uid);
        }

        for (const uid of recipients) {
          toInsert.push({
            user_id: uid,
            type: 'reminder',
            title: `حان موعد مهمة — ${sectionLabel}`,
            body: row.title_snapshot.slice(0, 180),
            url: deepUrl,
            entity_type: 'task',
            entity_id: row.task_id,
            created_by: null,
          });
        }
      } else if (row.stage === 'general_team') {
        for (const uid of allTeamUserIds) {
          toInsert.push({
            user_id: uid,
            type: 'reminder',
            title: 'حان موعد مهمة عامة',
            body: row.title_snapshot.slice(0, 180),
            url: deepUrl,
            entity_type: 'task',
            entity_id: row.task_id,
            created_by: null,
          });
        }
      } else if (row.stage === 'team_escalation') {
        const bodyText = ownerName
          ? `${row.title_snapshot.slice(0, 140)} • المسؤول: ${ownerName}`
          : row.title_snapshot.slice(0, 180);

        for (const uid of allTeamUserIds) {
          toInsert.push({
            user_id: uid,
            type: 'reminder',
            title: `مهمة متأخرة منذ ساعة — ${sectionLabel}`,
            body: bodyText,
            url: deepUrl,
            entity_type: 'task',
            entity_id: row.task_id,
            created_by: null,
          });
        }
      }
    }

    let notificationsCreated = 0;
    let pushed = 0;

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
        console.error('[cron/late-tasks] insert notifications failed:', insertRes.status, errText);
        sendJson(res, 500, {
          ok: false,
          error: 'Failed to insert late task notifications.',
        });
        return;
      }

      const created = (await insertRes.json()) as Array<{ id: string }>;
      notificationsCreated = created.length;

      await Promise.all(
        created.map(async (item) => {
          const result = await deliverPushForNotification({ notificationId: item.id });
          pushed += result.sent;
        })
      );
    }

    sendJson(res, 200, {
      ok: true,
      claimed: claimed.length,
      notificationsCreated,
      pushed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[cron/late-tasks] unhandled error:', err);
    sendJson(res, 500, { ok: false, error: message });
  }
}
