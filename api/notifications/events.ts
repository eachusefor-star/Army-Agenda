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

interface TaskDbRow {
  id: string;
  list: 'dean' | 'daily';
  title: string;
  owner_id: number | null;
  completed_by: string | null;
}

interface NoteDbRow {
  id: string;
  body: string;
  created_by_user_id: string | null;
  created_at: string;
}

interface RecentNoteNotificationRow {
  id: string;
  user_id: string;
  created_at: string;
}

interface AdminActionDbRow {
  id: string;
  old_values: { completed_by?: string | null; day?: string; member_id?: number | null } | null;
  new_values?: { day?: string; member_id?: number | null } | null;
  created_at: string;
}

interface DeanDayAssignmentDbRow {
  day: string;
  member_id: number | null;
  set_by: string | null;
  updated_at: string;
}

interface NotificationEventBody {
  entityType?: 'task' | 'note' | 'dean_day_assignment';
  entityId?: string;
  day?: string;
  logDate?: string;
  action?: 'created' | 'updated' | 'completed' | 'admin_reopened';
  previousOwnerId?: number | null;
  notifyEveryone?: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatArabicDayServer(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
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
 * - Verifies caller live via Supabase Auth (/auth/v1/user)
 * - Reads authoritative task/note/admin_actions data directly from Postgres (NEVER trusts client title/body/owner/completer)
 * - Resolves recipients STRICTLY by member -> linked auth.users(id) UUID
 * - Never broadcasts to all users and never notifies the actor of their own action
 * - Inserts into `notifications`, awaits Web Push delivery, and logs every attempt in `push_delivery_logs`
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
    const isTaskOrNote =
      (payload?.entityType === 'task' || payload?.entityType === 'note') &&
      typeof payload.entityId === 'string' &&
      UUID_RE.test(payload.entityId);
    const isDeanDayEvent =
      payload?.entityType === 'dean_day_assignment' &&
      typeof payload.day === 'string' &&
      ISO_DATE_RE.test(payload.day);

    if (!payload || (!isTaskOrNote && !isDeanDayEvent)) {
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
      push_tag?: string | null;
    }> = [];

    const collapsedNotificationIds: string[] = [];
    const notifiedRecipients = new Set<string>();

    if (payload.entityType === 'task' && payload.entityId) {
      // Load authoritative task row from Postgres (never trust client-supplied title/owner/completer)
      const taskRes = await fetch(
        `${cfg.origin}/rest/v1/tasks?id=eq.${encodeURIComponent(payload.entityId)}&select=id,list,title,owner_id,completed_by&limit=1`,
        { headers: srHeaders }
      );
      if (!taskRes.ok) {
        sendJson(res, 500, { ok: false, error: 'Failed to verify task.' });
        return;
      }
      const taskRows = (await taskRes.json()) as TaskDbRow[];
      const taskRow = taskRows[0];
      if (!taskRow) {
        sendJson(res, 404, { ok: false, error: 'Task not found.' });
        return;
      }

      const taskTitle = (taskRow.title || '').trim().slice(0, 200);
      const listTab = taskRow.list === 'dean' ? 'dean' : 'daily';
      const sectionLabel = listTab === 'dean' ? 'استقبال العميد' : 'المهام اليومية';
      const deepUrl = `/?tab=${listTab}&task=${encodeURIComponent(taskRow.id)}`;

      if (payload.action === 'completed') {
        // Verify server-side that caller is actually the recorded completer
        if (taskRow.completed_by !== auth.userId) {
          sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
          return;
        }
        // Resolve authoritative assignee (for Dean tasks, read the day's assignment from Postgres)
        let effectiveOwnerId: number | null = taskRow.owner_id;
        if (taskRow.list === 'dean') {
          const targetDay =
            typeof payload.logDate === 'string' && ISO_DATE_RE.test(payload.logDate)
              ? payload.logDate
              : new Intl.DateTimeFormat('en-CA', {
                  timeZone: 'Africa/Cairo',
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                }).format(new Date());
          const dayRes = await fetch(
            `${cfg.origin}/rest/v1/dean_day_assignments?day=eq.${encodeURIComponent(targetDay)}&select=member_id&limit=1`,
            { headers: srHeaders }
          ).catch(() => null);
          if (dayRes && dayRes.ok) {
            const dayRows = (await dayRes.json().catch(() => [])) as Array<{ member_id: number | null }>;
            if (dayRows[0]) {
              effectiveOwnerId = dayRows[0].member_id;
            }
          }
        }
        // Notify ONLY the originally assigned user (if different from completer)
        const assignee = effectiveOwnerId ? members.find((m) => m.id === effectiveOwnerId) : null;
        if (assignee?.auth_user_id && assignee.auth_user_id !== auth.userId) {
          notifiedRecipients.add(assignee.auth_user_id);
          notificationsToInsert.push({
            user_id: assignee.auth_user_id,
            type: 'general',
            title: `أنجز ${actorLabel} مهمتك`,
            body: `${actorLabel} أنجز مهمتك: ${taskTitle}`,
            url: deepUrl,
            entity_type: 'task',
            entity_id: taskRow.id,
            created_by: auth.userId,
          });
        }
      } else if (payload.action === 'admin_reopened') {
        // Verify server-side that caller holds master role AND has a fresh reopen_done_task audit row
        const [roleRes, auditRes] = await Promise.all([
          fetch(
            `${cfg.origin}/rest/v1/user_roles?select=role&user_id=eq.${encodeURIComponent(auth.userId)}&role=eq.master&limit=1`,
            { headers: srHeaders }
          ).catch(() => null),
          fetch(
            `${cfg.origin}/rest/v1/admin_actions?task_ref_id=eq.${encodeURIComponent(taskRow.id)}&master_user_id=eq.${encodeURIComponent(auth.userId)}&action=eq.reopen_done_task&order=created_at.desc&limit=1&select=id,old_values,created_at`,
            { headers: srHeaders }
          ).catch(() => null),
        ]);

        const roleRows =
          roleRes && roleRes.ok
            ? ((await roleRes.json().catch(() => [])) as Array<{ role: string }>)
            : [];
        const auditRows =
          auditRes && auditRes.ok
            ? ((await auditRes.json().catch(() => [])) as AdminActionDbRow[])
            : [];

        const latestAudit = auditRows[0];
        const prevCompleter = latestAudit?.old_values?.completed_by || '';
        const auditFresh =
          latestAudit?.created_at &&
          Date.now() - Date.parse(latestAudit.created_at) <= 5 * 60 * 1000;

        if (roleRows.length > 0 && auditFresh && prevCompleter && prevCompleter !== auth.userId) {
          notifiedRecipients.add(prevCompleter);
          notificationsToInsert.push({
            user_id: prevCompleter,
            type: 'general',
            title: 'أعاد المسؤول فتح مهمة أنجزتها',
            body: `أعاد ${actorLabel} (المسؤول) فتح المهمة: ${taskTitle}`,
            url: deepUrl,
            entity_type: 'task',
            entity_id: taskRow.id,
            created_by: auth.userId,
          });
        }
      } else {
        // 1. Targeted Assignment notification -> Daily tasks ONLY (Dean list sends ONE day-level
        //    notification when dean_day_assignments changes, never one per task)
        const ownerChanged =
          taskRow.list === 'daily' &&
          (payload.action === 'created' ||
            (typeof payload.previousOwnerId === 'number' &&
              taskRow.owner_id !== payload.previousOwnerId));

        if (ownerChanged && taskRow.owner_id !== null) {
          const assignee = members.find((m) => m.id === taskRow.owner_id);
          if (assignee?.auth_user_id && assignee.auth_user_id !== auth.userId) {
            notifiedRecipients.add(assignee.auth_user_id);
            notificationsToInsert.push({
              user_id: assignee.auth_user_id,
              type: 'assignment',
              title: `مهمة مسندة إليك في ${sectionLabel}`,
              body: `${taskTitle} — أضافها ${actorLabel}`,
              url: deepUrl,
              entity_type: 'task',
              entity_id: taskRow.id,
              created_by: auth.userId,
            });
          }
        }

        // 2. Targeted Mention notifications -> ONLY mentioned user_id(s), never self, no duplicate with assignment
        const mentioned = extractMentionedUserIds(taskTitle, members, auth.userId);
        for (const m of mentioned) {
          if (notifiedRecipients.has(m.userId)) continue;
          notifiedRecipients.add(m.userId);
          const assigneeName = taskRow.owner_id
            ? members.find((x) => x.id === taskRow.owner_id)?.name ?? null
            : null;
          const ownerSuffix = assigneeName ? ` (المسؤول: ${assigneeName})` : '';
          notificationsToInsert.push({
            user_id: m.userId,
            type: 'mention',
            title: `ذكرك ${actorLabel} في مهمة (${sectionLabel})`,
            body: `${taskTitle}${ownerSuffix}`,
            url: deepUrl,
            entity_type: 'task',
            entity_id: taskRow.id,
            created_by: auth.userId,
          });
        }
      }
    } else if (payload.entityType === 'note' && payload.entityId) {
      // Load authoritative note row from Postgres (including author & created_at)
      const noteRes = await fetch(
        `${cfg.origin}/rest/v1/notes?id=eq.${encodeURIComponent(payload.entityId)}&select=id,body,created_by_user_id,created_at&limit=1`,
        { headers: srHeaders }
      );
      if (!noteRes.ok) {
        sendJson(res, 500, { ok: false, error: 'Failed to verify note.' });
        return;
      }
      const noteRows = (await noteRes.json()) as NoteDbRow[];
      const noteRow = noteRows[0];
      if (!noteRow) {
        sendJson(res, 404, { ok: false, error: 'Note not found.' });
        return;
      }

      // Security check: only the verified author of a newly created note can trigger note notifications
      if (noteRow.created_by_user_id && noteRow.created_by_user_id !== auth.userId) {
        sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
        return;
      }
      if (payload.action !== 'created') {
        sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
        return;
      }
      const noteAgeMs = Date.now() - Date.parse(noteRow.created_at);
      if (!Number.isNaN(noteAgeMs) && noteAgeMs > 5 * 60 * 1000) {
        sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
        return;
      }

      const noteBody = (noteRow.body || '').trim().slice(0, 220);
      const deepUrl = `/?tab=notes&note=${encodeURIComponent(noteRow.id)}`;
      const notifyEveryone = payload.notifyEveryone !== false;

      // 1. Targeted @mention notifications -> ONLY mentioned user_id(s), never self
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
          entity_id: noteRow.id,
          created_by: auth.userId,
        });
      }

      // 2. When "Notify everyone" is ON: notify every other team member with type='note',
      //    collapsing bursts from the same author within 2 minutes into ONE notification (same push tag)
      if (notifyEveryone) {
        const pushTag = `note-author-${auth.userId}`;
        const twoMinAgoIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();

        // Check for recent 'note' notifications from this same author within the last 2 minutes
        const recentRes = await fetch(
          `${cfg.origin}/rest/v1/notifications?type=eq.note&created_by=eq.${encodeURIComponent(auth.userId)}&created_at=gte.${encodeURIComponent(twoMinAgoIso)}&order=created_at.desc&select=id,user_id,created_at`,
          { headers: srHeaders }
        ).catch(() => null);

        const recentByRecipient = new Map<string, RecentNoteNotificationRow>();
        if (recentRes && recentRes.ok) {
          const recentRows = (await recentRes.json().catch(() => [])) as RecentNoteNotificationRow[];
          for (const row of recentRows) {
            if (!recentByRecipient.has(row.user_id)) {
              recentByRecipient.set(row.user_id, row);
            }
          }
        }

        const otherMembers = members.filter(
          (m): m is MemberRow & { auth_user_id: string } =>
            Boolean(m.auth_user_id) &&
            m.auth_user_id !== auth.userId &&
            !notifiedRecipients.has(m.auth_user_id!)
        );

        await Promise.all(
          otherMembers.map(async (member) => {
            notifiedRecipients.add(member.auth_user_id);
            const existing = recentByRecipient.get(member.auth_user_id);

            if (existing) {
              // Collapse rapid notes within 2 minutes into the existing notification row
              const patchBody = {
                title: `ملاحظات جديدة من ${actorLabel}`,
                body: `آخرها: ${noteBody}`,
                url: deepUrl,
                entity_id: noteRow.id,
                read_at: null,
                push_tag: pushTag,
              };
              let patchRes = await fetch(
                `${cfg.origin}/rest/v1/notifications?id=eq.${encodeURIComponent(existing.id)}`,
                {
                  method: 'PATCH',
                  headers: srHeaders,
                  body: JSON.stringify(patchBody),
                }
              );
              if (!patchRes.ok) {
                const { push_tag: _drop, ...fallbackPatch } = patchBody;
                patchRes = await fetch(
                  `${cfg.origin}/rest/v1/notifications?id=eq.${encodeURIComponent(existing.id)}`,
                  {
                    method: 'PATCH',
                    headers: srHeaders,
                    body: JSON.stringify(fallbackPatch),
                  }
                );
              }
              if (patchRes.ok) {
                collapsedNotificationIds.push(existing.id);
              }
            } else {
              notificationsToInsert.push({
                user_id: member.auth_user_id,
                type: 'note',
                title: `ملاحظة جديدة من ${actorLabel}`,
                body: noteBody,
                url: deepUrl,
                entity_type: 'note',
                entity_id: noteRow.id,
                created_by: auth.userId,
                push_tag: pushTag,
              });
            }
          })
        );
      }
    } else if (payload.entityType === 'dean_day_assignment' && payload.day) {
      const targetDay = payload.day;
      // Read authoritative dean_day_assignments row + latest audit record directly from Postgres
      const [assignRes, auditRes] = await Promise.all([
        fetch(
          `${cfg.origin}/rest/v1/dean_day_assignments?day=eq.${encodeURIComponent(targetDay)}&select=day,member_id,set_by,updated_at&limit=1`,
          { headers: srHeaders }
        ),
        fetch(
          `${cfg.origin}/rest/v1/admin_actions?action=eq.set_dean_day_assignment&master_user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=5&select=id,old_values,new_values,created_at`,
          { headers: srHeaders }
        ).catch(() => null),
      ]);

      if (!assignRes.ok) {
        sendJson(res, 500, { ok: false, error: 'Failed to verify day assignment.' });
        return;
      }

      const assignRows = (await assignRes.json()) as DeanDayAssignmentDbRow[];
      const assignRow = assignRows[0];
      if (!assignRow || assignRow.set_by !== auth.userId) {
        sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
        return;
      }

      const auditRows =
        auditRes && auditRes.ok
          ? ((await auditRes.json().catch(() => [])) as AdminActionDbRow[])
          : [];
      const matchingAudit = auditRows.find(
        (a) =>
          a.new_values?.day === targetDay &&
          Date.now() - Date.parse(a.created_at) <= 2 * 60 * 1000
      );

      if (!matchingAudit) {
        sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
        return;
      }

      const newMemberId = assignRow.member_id;
      const oldMemberId =
        typeof matchingAudit.old_values?.member_id === 'number'
          ? matchingAudit.old_values.member_id
          : null;

      if (newMemberId === oldMemberId) {
        sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
        return;
      }

      const arabicDay = formatArabicDayServer(targetDay);
      const deepUrl = `/?tab=dean&day=${encodeURIComponent(targetDay)}`;
      const newMember = newMemberId ? members.find((m) => m.id === newMemberId) : null;
      const oldMember = oldMemberId ? members.find((m) => m.id === oldMemberId) : null;

      // 1. ONE notification to the newly assigned person (never notify self)
      if (newMember?.auth_user_id && newMember.auth_user_id !== auth.userId) {
        notifiedRecipients.add(newMember.auth_user_id);
        notificationsToInsert.push({
          user_id: newMember.auth_user_id,
          type: 'assignment',
          title: 'استقبال العميد',
          body: `أنت المسؤول عن استقبال العميد يوم ${arabicDay} — حدّده ${actorLabel}`,
          url: deepUrl,
          entity_type: 'dean_day_assignment',
          entity_id: targetDay,
          created_by: auth.userId,
        });
      }

      // 2. ONE notification to the replaced previous person (never notify self)
      if (
        oldMember?.auth_user_id &&
        oldMember.auth_user_id !== auth.userId &&
        !notifiedRecipients.has(oldMember.auth_user_id)
      ) {
        notifiedRecipients.add(oldMember.auth_user_id);
        notificationsToInsert.push({
          user_id: oldMember.auth_user_id,
          type: 'assignment',
          title: 'تغيير مسؤول استقبال العميد',
          body: newMember
            ? `تم تغيير مسؤول استقبال العميد يوم ${arabicDay} إلى ${newMember.name} (بواسطة ${actorLabel})`
            : `تم إلغاء تعيين مسؤول استقبال العميد يوم ${arabicDay} (بواسطة ${actorLabel})`,
          url: deepUrl,
          entity_type: 'dean_day_assignment',
          entity_id: targetDay,
          created_by: auth.userId,
        });
      }
    }

    if (notificationsToInsert.length === 0 && collapsedNotificationIds.length === 0) {
      sendJson(res, 200, { ok: true, created: 0, pushed: 0 });
      return;
    }

    let createdRows: Array<{ id: string }> = [];
    if (notificationsToInsert.length > 0) {
      let insertRes = await fetch(`${cfg.origin}/rest/v1/notifications`, {
        method: 'POST',
        headers: {
          ...srHeaders,
          Prefer: 'return=representation',
        },
        body: JSON.stringify(notificationsToInsert),
      });

      if (!insertRes.ok && notificationsToInsert.some((n) => 'push_tag' in n)) {
        // Fallback if migration 0009's push_tag column has not been applied yet
        const stripped = notificationsToInsert.map(({ push_tag: _drop, ...rest }) => rest);
        insertRes = await fetch(`${cfg.origin}/rest/v1/notifications`, {
          method: 'POST',
          headers: {
            ...srHeaders,
            Prefer: 'return=representation',
          },
          body: JSON.stringify(stripped),
        });
      }

      if (!insertRes.ok) {
        const errText = await insertRes.text().catch(() => '');
        console.error('[notifications/events] insert failed:', insertRes.status, errText);
        sendJson(res, 500, { ok: false, error: 'Failed to create notifications.' });
        return;
      }

      createdRows = (await insertRes.json()) as Array<{ id: string }>;
    }

    // Await Web Push delivery for newly created notifications + silently replace collapsed ones via push tag
    let pushedCount = 0;
    await Promise.all([
      ...createdRows.map(async (row) => {
        const result = await deliverPushForNotification({ notificationId: row.id });
        if (result.sent > 0) pushedCount += result.sent;
      }),
      ...collapsedNotificationIds.map(async (id) => {
        const result = await deliverPushForNotification({
          notificationId: id,
          allowResend: true,
          renotify: false,
        });
        if (result.sent > 0) pushedCount += result.sent;
      }),
    ]);

    sendJson(res, 200, {
      ok: true,
      created: createdRows.length,
      collapsed: collapsedNotificationIds.length,
      pushed: pushedCount,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[notifications/events] unhandled error:', err);
    sendJson(res, 500, { ok: false, error: message });
  }
}
