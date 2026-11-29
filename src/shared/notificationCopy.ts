import {
  getMemberName,
  type PushNotificationPayload,
  type RealtimeEvent,
  type TaskListType,
  type TaskStatus,
} from './types';

function sectionArabicLabel(list: TaskListType | undefined): string {
  return list === 'dean' ? 'استقبال العميد' : 'المهام اليومية';
}

function statusArabicLabel(status: TaskStatus | undefined): string {
  if (status === 'done') return 'خلص';
  if (status === 'doing') return 'شغال';
  return 'لسه';
}

export function createNotificationEventId(prefix = 'evt'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Builds consistent Arabic notification titles and bodies for BOTH
 * live in-app/Realtime alerts AND background Web Push notifications.
 * Always explicitly includes who a task is assigned to ("مسندة لـ ...").
 */
export function buildNotificationFromEvent(
  event: RealtimeEvent,
  opts?: { myMemberId?: number | null }
): Omit<PushNotificationPayload, 'senderClientId'> | null {
  const eventId = event.eventId || createNotificationEventId(event.type);
  const myName = opts?.myMemberId ? getMemberName(opts.myMemberId) : null;
  const mentions = event.mentions ?? [];
  const relevantMention = mentions.length > 0 && (!myName || mentions.includes(myName));

  const ownerName =
    event.ownerName || (event.ownerId ? getMemberName(event.ownerId) : null);
  const ownerLabel = ownerName && ownerName !== '—' ? ownerName : null;
  const section = sectionArabicLabel(event.list);
  const targetTab: 'dean' | 'daily' | 'notes' =
    event.type === 'notes:changed'
      ? 'notes'
      : event.list === 'dean'
        ? 'dean'
        : 'daily';

  // 1. New Note
  if (event.type === 'notes:changed' && event.action === 'created' && event.note) {
    const authorName = event.note.created_by ? getMemberName(event.note.created_by) : null;
    const authorPrefix = authorName && authorName !== '—' ? `${authorName}: ` : '';
    const snippet = `${authorPrefix}${event.note.body}`.slice(0, 150);

    if (relevantMention) {
      const who = myName && mentions.includes(myName) ? 'ذكرك' : `إشارة لـ ${mentions.join('، ')}`;
      return {
        eventId,
        title: `ملاحظة جديدة (${who})`,
        body: snippet,
        tab: 'notes',
        tag: `note-mention-${event.note.id}`,
        urgent: true,
        mentions,
      };
    }

    const title =
      event.note.type === 'important' ? 'ملاحظة هامة جديدة' : 'ملاحظة جديدة للفريق';
    return {
      eventId,
      title,
      body: snippet,
      tab: 'notes',
      tag: `note-${event.note.id}`,
      urgent: event.note.type === 'important',
      mentions,
    };
  }

  // 2. Edited Note with @mention
  if (event.type === 'notes:changed' && event.action === 'updated' && event.note && relevantMention) {
    return {
      eventId,
      title: `إشارة في ملاحظة (${mentions.join('، ')})`,
      body: event.note.body.slice(0, 150),
      tab: 'notes',
      tag: `note-edit-${event.note.id}`,
      urgent: true,
      mentions,
    };
  }

  // 3. New Task (always includes assignee: مسندة لـ ...)
  if (event.type === 'tasks:changed' && event.action === 'created' && event.taskTitle) {
    const assigneeSuffix = ownerLabel ? ` — مسندة لـ ${ownerLabel}` : '';
    const title = relevantMention
      ? `مهمة جديدة (${mentions.join('، ')})${assigneeSuffix}`
      : `مهمة جديدة في ${section}${assigneeSuffix}`;
    const body = ownerLabel
      ? `${event.taskTitle.slice(0, 120)} (المسؤول: ${ownerLabel})`
      : event.taskTitle.slice(0, 140);

    return {
      eventId,
      title,
      body,
      tab: targetTab,
      tag: `task-new-${eventId}`,
      urgent: relevantMention,
      mentions,
      ownerId: event.ownerId,
    };
  }

  // 4. Edited Task (reassigned, edited title, or @mention)
  if (event.type === 'tasks:changed' && event.action === 'updated' && event.taskTitle) {
    const assigneeSuffix = ownerLabel ? ` — مسندة لـ ${ownerLabel}` : '';
    const title = relevantMention
      ? `إشارة في مهمة (${mentions.join('، ')})${assigneeSuffix}`
      : `تحديث مهمة في ${section}${assigneeSuffix}`;
    const body = ownerLabel
      ? `${event.taskTitle.slice(0, 120)} (المسؤول: ${ownerLabel})`
      : event.taskTitle.slice(0, 140);

    return {
      eventId,
      title,
      body,
      tab: targetTab,
      tag: `task-upd-${eventId}`,
      urgent: relevantMention,
      mentions,
      ownerId: event.ownerId,
    };
  }

  // 5. Task Status Updated (done / doing)
  if (event.type === 'logs:changed' && event.taskTitle) {
    if (event.taskStatus === 'done') {
      const byText = event.actorName && event.actorName !== '—' ? ` بواسطة ${event.actorName}` : '';
      const ownerPart = ownerLabel ? ` (المسؤول: ${ownerLabel})` : '';
      return {
        eventId,
        title: `تم إنجاز مهمة${byText}`,
        body: `${event.taskTitle.slice(0, 120)}${ownerPart}`,
        tab: targetTab,
        tag: `task-done-${eventId}`,
        urgent: false,
        ownerId: event.ownerId,
      };
    }

    if (event.taskStatus === 'doing') {
      const ownerPart = ownerLabel ? ` — المسؤول: ${ownerLabel}` : '';
      return {
        eventId,
        title: `تحديث مهمة (${statusArabicLabel('doing')})${ownerPart}`,
        body: event.taskTitle.slice(0, 140),
        tab: targetTab,
        tag: `task-doing-${eventId}`,
        urgent: false,
        ownerId: event.ownerId,
      };
    }
  }

  return null;
}
