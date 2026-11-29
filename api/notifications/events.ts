import type { IncomingMessage } from 'http';
import {
  deliverPushForNotification,
  getSupabaseConfig,
  readJsonBody,
  sendJson,
  verifySupabaseBearer,
  type ServerNotificationType,
  type VercelResponse,
} from '../_pushUtils.js';

interface MemberRow {
  id: number;
  name: string;
  auth_user_id: string | null;
}

interface ProfileRow {
  user_id: string;
  display_name: string | null;
  email: string | null;
}

interface NotificationEventBody {
  entityType?: 'task' | 'note';
  entityId?: string;
  action?: 'created' | 'updated' | 'completed' | 'admin_reopened';
  title?: string;
  body?: string;
  list?: 'dean' | 'daily';
  ownerId?: number | null;
  previousOwnerId?: number | null;
  previousCompletedBy?: string | null;
}

function extractMentionedUserIds(
  text: string,
  members: MemberRow[],
  excludeUserId: string
): Array<{ userId: string; memberName: string }> {
  if (!text) return [];
  const results = new Map<string, string>();
  for (const member of members) {
    if (!member.auth_user_id || member.auth_user_id === excludeUserId) continue;
    const escaped = member.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`@${escaped}(?=$|[\\s،,.:؛!؟()\\-])`, 'u');
    if (regex.test(text)) {
      results.set(member.auth_user_id, member.name);
    }
  }
  return Array.from(results.entries()).map(([userId, memberName]) => ({
    userId,
    memberName,
  }));
}

/**
 * Server-side targeted trigger for Mentions, Assignments, Completion Ownership, and Master Reopens.
 * Resolves recipients STRICTLY by user_id (auth.users.id via members.auth_user_id / completed_by),
 * never broadcasts to all users, never notifies the actor of their own action,
 * persists rows into `notifications`, and invokes the server-only push sender.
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

  const cfg = getSupabaseConfig();
  if (!cfg) {
    sendJson(res, 503, { ok: false, error: 'Supabase is not configured.' });
    return;
  }
  if (!cfg.serviceRoleKey) {
    sendJson(res, 200, {
      ok: false,
      created: 0,
      reason: 'missing_service_role_key',
    });
    return;
  }

  const auth = await verifySupabaseBearer(req);
  if (!auth) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    return;
  }

  const payload = (await readJsonBody(req)) as NotificationEventBody | null;
  if (!payload || !payload.entityType || !payload.entityId) {
    sendJson(res, 400, { ok: false, error: 'Invalid event payload.' });
    return;
  }

  const srHeaders = {
    apikey: cfg.serviceRoleKey,
    Authorization: `Bearer ${cfg.serviceRoleKey}`,
    'Content-Type': 'application/json',
  };

  // Load members and actor profile in parallel
  const [membersRes, profileRes] = await Promise.all([
    fetch(`${cfg.origin}/rest/v1/members?select=id,name,auth_user_id&order=id.asc`, {
      headers: srHeaders,
    }),
    fetch(
      `${cfg.origin}/rest/v1/profiles?select=user_id,display_name,email&user_id=eq.${encodeURIComponent(auth.userId)}&limit=1`,
      { headers: srHeaders }
    ).catch(() => null),
  ]);

  if (!membersRes.ok) {
    sendJson(res, 500, { ok: false, error: 'Failed to load team members.' });
    return;
  }
  const members = (await membersRes.json()) as MemberRow[];
  const actorMember = members.find((m) => m.auth_user_id === auth.userId);

  let profileDisplayName: string | null = null;
  if (profileRes && profileRes.ok) {
    const profileRows = (await profileRes.json().catch(() => [])) as ProfileRow[];
    profileDisplayName = profileRows[0]?.display_name?.trim() || null;
  }
  const emailPrefix = auth.email && auth.email.includes('@') ? auth.email.split('@')[0] : null;
  const actorLabel = actorMember?.name || profileDisplayName || emailPrefix || 'أحد أعضاء الفريق';

  const notificationsToInsert: Array<{
    user_id: string;
    type: ServerNotificationType;
    title: string;
    body: string;
    url: string;
    entity_type: string;
    entity_id: string;
    created_by: string;
  }> = [];

  const notifiedRecipients = new Set<string>();

  if (payload.entityType === 'task') {
    const taskTitle = (payload.title || '').trim().slice(0, 200);
    const listTab = payload.list === 'dean' ? 'dean' : 'daily';
    const sectionLabel = listTab === 'dean' ? 'استقبال العميد' : 'المهام اليومية';
    const deepUrl = `/?tab=${listTab}&task=${encodeURIComponent(payload.entityId)}`;

    if (payload.action === 'completed') {
      // Targeted completion notification -> ONLY the originally assigned user (if different from completer)
      if (typeof payload.ownerId === 'number') {
        const assignee = members.find((m) => m.id === payload.ownerId);
        if (assignee?.auth_user_id && assignee.auth_user_id !== auth.userId) {
          notifiedRecipients.add(assignee.auth_user_id);
          notificationsToInsert.push({
            user_id: assignee.auth_user_id,
            type: 'general',
            title: `أنجز ${actorLabel} مهمتك`,
            body: `${actorLabel} أنجز مهمتك: ${taskTitle}`,
            url: deepUrl,
            entity_type: 'task',
            entity_id: payload.entityId,
            created_by: auth.userId,
          });
        }
      }
    } else if (payload.action === 'admin_reopened') {
      // Verify server-side that caller actually holds master role before sending admin-reopen notice
      const prevCompleter =
        typeof payload.previousCompletedBy === 'string'
          ? payload.previousCompletedBy.trim()
          : '';
      if (prevCompleter && prevCompleter !== auth.userId) {
        const roleRes = await fetch(
          `${cfg.origin}/rest/v1/user_roles?select=role&user_id=eq.${encodeURIComponent(auth.userId)}&role=eq.master&limit=1`,
          { headers: srHeaders }
        ).catch(() => null);
        const roleRows = roleRes && roleRes.ok ? ((await roleRes.json().catch(() => [])) as Array<{ role: string }>) : [];
        if (roleRows.length > 0) {
          notifiedRecipients.add(prevCompleter);
          notificationsToInsert.push({
            user_id: prevCompleter,
            type: 'general',
            title: 'أعاد المسؤول فتح مهمة أنجزتها',
            body: `أعاد ${actorLabel} (المسؤول) فتح المهمة: ${taskTitle}`,
            url: deepUrl,
            entity_type: 'task',
            entity_id: payload.entityId,
            created_by: auth.userId,
          });
        }
      }
    } else {
      // 1. Targeted Assignment notification -> ONLY the assigned user (by user_id), never the actor
      const ownerChanged =
        payload.action === 'created' ||
        (payload.ownerId && payload.ownerId !== payload.previousOwnerId);

      if (ownerChanged && typeof payload.ownerId === 'number') {
        const assignee = members.find((m) => m.id === payload.ownerId);
        if (assignee?.auth_user_id && assignee.auth_user_id !== auth.userId) {
          notifiedRecipients.add(assignee.auth_user_id);
          notificationsToInsert.push({
            user_id: assignee.auth_user_id,
            type: 'assignment',
            title: `مهمة مسندة إليك في ${sectionLabel}`,
            body: `${taskTitle} — أضافها ${actorLabel}`,
            url: deepUrl,
            entity_type: 'task',
            entity_id: payload.entityId,
            created_by: auth.userId,
          });
        }
      }

      // 2. Targeted Mention notifications -> ONLY mentioned user_id(s), never self, no duplicate with assignment
      const mentioned = extractMentionedUserIds(taskTitle, members, auth.userId);
      for (const m of mentioned) {
        if (notifiedRecipients.has(m.userId)) continue;
        notifiedRecipients.add(m.userId);
        const assigneeName =
          typeof payload.ownerId === 'number'
            ? members.find((x) => x.id === payload.ownerId)?.name
            : null;
        const ownerSuffix = assigneeName ? ` (المسؤول: ${assigneeName})` : '';
        notificationsToInsert.push({
          user_id: m.userId,
          type: 'mention',
          title: `ذكرك ${actorLabel} في مهمة (${sectionLabel})`,
          body: `${taskTitle}${ownerSuffix}`,
          url: deepUrl,
          entity_type: 'task',
          entity_id: payload.entityId,
          created_by: auth.userId,
        });
      }
    }
  } else if (payload.entityType === 'note') {
    const noteBody = (payload.body || '').trim().slice(0, 220);
    const deepUrl = `/?tab=notes&note=${encodeURIComponent(payload.entityId)}`;

    // Targeted Mention notifications -> ONLY mentioned user_id(s), never self
    const mentioned = extractMentionedUserIds(noteBody, members, auth.userId);
    for (const m of mentioned) {
      if (notifiedRecipients.has(m.userId)) continue;
      notifiedRecipients.add(m.userId);
      notificationsToInsert.push({
        user_id: m.userId,
        type: 'mention',
        title: `ذكرك ${actorLabel} في ملاحظة`,
        body: noteBody,
        url: deepUrl,
        entity_type: 'note',
        entity_id: payload.entityId,
        created_by: auth.userId,
      });
    }
  }

  if (notificationsToInsert.length === 0) {
    sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
    return;
  }

  const insertRes = await fetch(`${cfg.origin}/rest/v1/notifications`, {
    method: 'POST',
    headers: {
      ...srHeaders,
      Prefer: 'return=representation',
    },
    body: JSON.stringify(notificationsToInsert),
  });

  if (!insertRes.ok) {
    const errText = await insertRes.text().catch(() => '');
    console.error('[notifications/events] insert failed:', insertRes.status, errText);
    sendJson(res, 500, { ok: false, error: 'Failed to create notifications.' });
    return;
  }

  const createdRows = (await insertRes.json()) as Array<{ id: string }>;

  // Invoke the single server-side push sender for each targeted notification
  let pushedCount = 0;
  await Promise.all(
    createdRows.map(async (row) => {
      const result = await deliverPushForNotification({ notificationId: row.id });
      if (result.sent > 0) pushedCount += result.sent;
    })
  );

  sendJson(res, 200, {
    ok: true,
    created: createdRows.length,
    pushed: pushedCount,
  });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[notifications/events] unhandled error:', err);
    sendJson(res, 500, { ok: false, error: message });
  }
}
