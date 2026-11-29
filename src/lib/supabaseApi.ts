import { broadcastSupabaseEvent } from '../hooks/useRealtimeSync';
import { cairoToday } from '../shared/cairoTime';
import {
  buildNotificationFromEvent,
  createNotificationEventId,
} from '../shared/notificationCopy';
import {
  extractMentions,
  getMemberName,
  TEAM_MEMBERS,
  type DayDataResponse,
  type ExportDataResponse,
  type HistoryResponse,
  type Member,
  type NoteItem,
  type NoteType,
  type RealtimeEvent,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
} from '../shared/types';
import type { AuthStatusResponse } from './api';
import { dispatchTeamPush, getDeviceId } from './pushClient';
import { supabase } from './supabase';

function notifyTeammatesFromSupabase(event: RealtimeEvent): void {
  const enriched: RealtimeEvent = {
    ...event,
    eventId: event.eventId || createNotificationEventId(event.type),
    clientId: getDeviceId(),
  };

  // 1. Instant delivery to teammates who have the app open
  broadcastSupabaseEvent(enriched);

  // 2. Background OS Web Push to teammates whose app/phone is closed
  const pushCopy = buildNotificationFromEvent(enriched);
  if (pushCopy) {
    void dispatchTeamPush(pushCopy);
  }
}

// Track recently mutated record IDs in this tab so Realtime notifications don't self-alert
const recentLocalIds = new Map<string, number>();

function markLocalMutation(id: string): void {
  const now = Date.now();
  recentLocalIds.set(id, now);
  for (const [k, ts] of recentLocalIds.entries()) {
    if (now - ts > 10_000) recentLocalIds.delete(k);
  }
}

export function isRecentLocalMutation(id: string | undefined): boolean {
  if (!id) return false;
  const ts = recentLocalIds.get(id);
  if (!ts) return false;
  if (Date.now() - ts > 10_000) {
    recentLocalIds.delete(id);
    return false;
  }
  return true;
}

function getClient() {
  if (!supabase) {
    throw new Error('لم يتم إعداد اتصال Supabase بعد.');
  }
  return supabase;
}

function translateSupabaseError(error: { message?: string; code?: string } | null): Error {
  const msg = error?.message || '';
  if (msg.toLowerCase().includes('invalid login credentials')) {
    return new Error('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
  }
  if (msg.toLowerCase().includes('jwt') || error?.code === 'PGRST301') {
    return new Error('انتهت الجلسة، يرجى تسجيل الدخول مرة أخرى.');
  }
  return new Error(msg || 'حدث خطأ أثناء الاتصال بقاعدة البيانات.');
}

interface JoinedTaskLogRow {
  task_id: string;
  log_date: string;
  list: TaskListType;
  title_snapshot: string;
  owner_id: number;
  status: TaskStatus;
  done_by: number | null;
  done_at: string | null;
  tasks: { position: number; is_active: boolean } | Array<{ position: number; is_active: boolean }> | null;
}

function mapJoinedLog(row: JoinedTaskLogRow): TaskLogItem {
  const taskMeta = Array.isArray(row.tasks) ? row.tasks[0] : row.tasks;
  return {
    task_id: row.task_id,
    log_date: row.log_date,
    list: row.list,
    title_snapshot: row.title_snapshot,
    owner_id: row.owner_id,
    status: row.status,
    done_by: row.done_by,
    done_at: row.done_at,
    position: taskMeta?.position ?? 9999,
    is_active: taskMeta?.is_active ?? false,
  };
}

async function fetchMembers(): Promise<Member[]> {
  const client = getClient();
  const { data, error } = await client
    .from('members')
    .select('id, name')
    .order('id', { ascending: true });
  if (error || !data || data.length === 0) {
    return [...TEAM_MEMBERS];
  }
  return data as Member[];
}

export const supabaseApi = {
  // ---------------------------------------------------------------------------
  // Auth (Supabase shared team email + password)
  // ---------------------------------------------------------------------------
  async getAuthStatus(): Promise<AuthStatusResponse> {
    const client = getClient();
    const { data, error } = await client.auth.getSession();
    if (error) {
      return {
        authenticated: false,
        email: null,
        mode: null,
        configured: true,
        previewAllowed: false,
        hintEmail: null,
      };
    }
    const session = data.session;
    return {
      authenticated: Boolean(session),
      email: session?.user?.email ?? null,
      mode: session ? 'team' : null,
      configured: true,
      previewAllowed: false,
      hintEmail: null,
    };
  },

  async setupTeam(email: string, password: string) {
    return supabaseApi.login(email, password);
  },

  async login(email: string, password: string) {
    const client = getClient();
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.session) {
      throw translateSupabaseError(error);
    }
    return {
      ok: true,
      email: data.user?.email || email.trim(),
      mode: 'team' as const,
      token: data.session.access_token,
    };
  },

  async previewLogin() {
    throw new Error('يرجى تسجيل الدخول بحساب الفريق الموحّد على Supabase.');
  },

  async logout() {
    const client = getClient();
    await client.auth.signOut();
    return { ok: true };
  },

  // ---------------------------------------------------------------------------
  // Days & Tasks (with ensure_day_logs RPC)
  // ---------------------------------------------------------------------------
  async ensureDayLogs(date: string): Promise<{ date: string; inserted: number }> {
    const client = getClient();
    const { data, error } = await client.rpc('ensure_day_logs', { p_date: date });
    if (error) throw translateSupabaseError(error);
    return { date, inserted: typeof data === 'number' ? data : 0 };
  },

  async getDay(date: string): Promise<DayDataResponse> {
    const client = getClient();
    const today = cairoToday();
    const targetDate = date === 'today' ? today : date;
    const isToday = targetDate === today;

    if (isToday) {
      await supabaseApi.ensureDayLogs(today);
    }

    const [members, logsRes] = await Promise.all([
      fetchMembers(),
      client
        .from('task_logs')
        .select(
          'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
        )
        .eq('log_date', targetDate),
    ]);

    if (logsRes.error) throw translateSupabaseError(logsRes.error);

    let mapped = ((logsRes.data ?? []) as unknown as JoinedTaskLogRow[]).map(mapJoinedLog);
    if (isToday) {
      mapped = mapped.filter((item) => item.is_active);
    }
    mapped.sort((a, b) => a.position - b.position || a.title_snapshot.localeCompare(b.title_snapshot, 'ar'));

    return {
      date: targetDate,
      isToday,
      members,
      dean: mapped.filter((l) => l.list === 'dean'),
      daily: mapped.filter((l) => l.list === 'daily'),
    };
  },

  async createTask(payload: {
    list: TaskListType;
    title: string;
    owner_id: number;
  }): Promise<TaskLogItem> {
    const client = getClient();
    const today = cairoToday();
    const trimmed = payload.title.trim();

    const { data: posRows } = await client
      .from('tasks')
      .select('position')
      .eq('list', payload.list)
      .eq('is_active', true)
      .order('position', { ascending: false })
      .limit(1);

    const nextPos = posRows && posRows.length > 0 ? Number(posRows[0].position) + 1 : 0;

    const { data: taskRow, error: taskErr } = await client
      .from('tasks')
      .insert({
        list: payload.list,
        title: trimmed,
        owner_id: payload.owner_id,
        position: nextPos,
        is_active: true,
      })
      .select('id, list, title, owner_id, position, is_active')
      .single();

    if (taskErr || !taskRow) throw translateSupabaseError(taskErr);

    markLocalMutation(taskRow.id as string);

    const { error: logErr } = await client.from('task_logs').upsert(
      {
        task_id: taskRow.id,
        log_date: today,
        list: payload.list,
        title_snapshot: trimmed,
        owner_id: payload.owner_id,
        status: 'todo',
      },
      { onConflict: 'task_id,log_date', ignoreDuplicates: true }
    );

    if (logErr) throw translateSupabaseError(logErr);

    const createdItem: TaskLogItem = {
      task_id: taskRow.id as string,
      log_date: today,
      list: payload.list,
      title_snapshot: trimmed,
      owner_id: payload.owner_id,
      status: 'todo',
      done_by: null,
      done_at: null,
      position: nextPos,
      is_active: true,
    };

    notifyTeammatesFromSupabase({
      eventId: `task-new-${createdItem.task_id}`,
      type: 'tasks:changed',
      action: 'created',
      list: payload.list,
      date: today,
      taskTitle: trimmed,
      ownerId: payload.owner_id,
      ownerName: getMemberName(payload.owner_id),
      mentions: extractMentions(trimmed),
    });

    return createdItem;
  },

  async updateTask(
    taskId: string,
    payload: { title?: string; owner_id?: number }
  ): Promise<{ ok: boolean }> {
    const client = getClient();
    markLocalMutation(taskId);
    const updateBody: Record<string, unknown> = {};
    if (payload.title !== undefined) updateBody.title = payload.title.trim();
    if (payload.owner_id !== undefined) updateBody.owner_id = payload.owner_id;

    // The Postgres trigger trg_sync_today_task_log_snapshot keeps today's log snapshot in sync automatically
    const { data: updatedRow, error } = await client
      .from('tasks')
      .update(updateBody)
      .eq('id', taskId)
      .select('id, list, title, owner_id')
      .single();
    if (error) throw translateSupabaseError(error);

    if (updatedRow) {
      notifyTeammatesFromSupabase({
        eventId: `task-upd-${taskId}-${Date.now()}`,
        type: 'tasks:changed',
        action: 'updated',
        list: updatedRow.list as TaskListType,
        date: cairoToday(),
        taskTitle: updatedRow.title as string,
        ownerId: updatedRow.owner_id as number,
        ownerName: getMemberName(updatedRow.owner_id as number),
        mentions: extractMentions(updatedRow.title as string),
      });
    }
    return { ok: true };
  },

  async reorderTasks(list: TaskListType, orderedIds: string[]): Promise<{ ok: boolean }> {
    const client = getClient();
    const results = await Promise.all(
      orderedIds.map((id, idx) => {
        markLocalMutation(id);
        return client.from('tasks').update({ position: idx }).eq('id', id).eq('list', list);
      })
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) throw translateSupabaseError(failed.error);
    return { ok: true };
  },

  async deleteTask(taskId: string): Promise<{ ok: boolean }> {
    const client = getClient();
    markLocalMutation(taskId);
    const { error } = await client.from('tasks').update({ is_active: false }).eq('id', taskId);
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async restoreTask(taskId: string): Promise<{ ok: boolean }> {
    const client = getClient();
    markLocalMutation(taskId);
    const { error } = await client.from('tasks').update({ is_active: true }).eq('id', taskId);
    if (error) throw translateSupabaseError(error);
    await supabaseApi.ensureDayLogs(cairoToday());
    return { ok: true };
  },

  async updateLog(
    taskId: string,
    payload: { log_date: string; status?: TaskStatus; done_by?: number | null }
  ): Promise<TaskLogItem> {
    const client = getClient();
    const today = cairoToday();
    if (payload.log_date !== today) {
      throw new Error('الأيام السابقة للعرض فقط ولا يمكن تعديلها.');
    }

    markLocalMutation(taskId);

    const { data: existing, error: fetchErr } = await client
      .from('task_logs')
      .select(
        'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
      )
      .eq('task_id', taskId)
      .eq('log_date', payload.log_date)
      .single();

    if (fetchErr || !existing) throw translateSupabaseError(fetchErr);
    const current = mapJoinedLog(existing as unknown as JoinedTaskLogRow);

    const nextStatus: TaskStatus = payload.status ?? current.status;
    let nextDoneBy: number | null = current.done_by;
    let nextDoneAt: string | null = current.done_at;

    if (nextStatus === 'done') {
      if (payload.done_by !== undefined && payload.done_by !== null) {
        nextDoneBy = payload.done_by;
      } else if (current.status !== 'done' || nextDoneBy === null) {
        nextDoneBy = current.owner_id;
      }
      if (current.status !== 'done' || !nextDoneAt) {
        nextDoneAt = new Date().toISOString();
      }
    } else {
      nextDoneBy = null;
      nextDoneAt = null;
    }

    const { error: updErr } = await client
      .from('task_logs')
      .update({
        status: nextStatus,
        done_by: nextDoneBy,
        done_at: nextDoneAt,
      })
      .eq('task_id', taskId)
      .eq('log_date', payload.log_date);

    if (updErr) throw translateSupabaseError(updErr);

    const updatedItem: TaskLogItem = {
      ...current,
      status: nextStatus,
      done_by: nextDoneBy,
      done_at: nextDoneAt,
    };

    if (nextStatus === 'done' || nextStatus === 'doing') {
      notifyTeammatesFromSupabase({
        eventId: `log-${taskId}-${nextStatus}-${Date.now()}`,
        type: 'logs:changed',
        action: 'updated',
        list: updatedItem.list,
        date: payload.log_date,
        taskTitle: updatedItem.title_snapshot,
        taskStatus: nextStatus,
        ownerId: updatedItem.owner_id,
        ownerName: getMemberName(updatedItem.owner_id),
        actorName: nextDoneBy ? getMemberName(nextDoneBy) : undefined,
      });
    }

    return updatedItem;
  },

  // ---------------------------------------------------------------------------
  // Notes
  // ---------------------------------------------------------------------------
  async getNotes(): Promise<{ notes: NoteItem[] }> {
    const client = getClient();
    const { data, error } = await client
      .from('notes')
      .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
      .is('archived_at', null)
      .order('created_at', { ascending: false });

    if (error) throw translateSupabaseError(error);
    return { notes: (data ?? []) as NoteItem[] };
  },

  async createNote(payload: {
    body: string;
    type?: NoteType | null;
    note_date?: string | null;
    created_by?: number | null;
  }): Promise<NoteItem> {
    const client = getClient();
    const { data, error } = await client
      .from('notes')
      .insert({
        body: payload.body.trim(),
        type: payload.type ?? null,
        note_date: payload.note_date && payload.note_date.trim() ? payload.note_date.trim() : null,
        created_by: payload.created_by ?? null,
        is_done: false,
      })
      .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
      .single();

    if (error || !data) throw translateSupabaseError(error);
    markLocalMutation(data.id as string);
    const createdNote = data as NoteItem;

    notifyTeammatesFromSupabase({
      eventId: `note-new-${createdNote.id}`,
      type: 'notes:changed',
      action: 'created',
      note: createdNote,
      mentions: extractMentions(createdNote.body),
    });

    return createdNote;
  },

  async updateNote(
    noteId: string,
    payload: {
      body?: string;
      type?: NoteType | null;
      note_date?: string | null;
      is_done?: boolean;
    }
  ): Promise<NoteItem> {
    const client = getClient();
    markLocalMutation(noteId);

    const updateBody: Record<string, unknown> = {};
    if (payload.body !== undefined) updateBody.body = payload.body.trim();
    if (payload.type !== undefined) updateBody.type = payload.type;
    if (payload.note_date !== undefined) {
      updateBody.note_date =
        payload.note_date && payload.note_date.trim() ? payload.note_date.trim() : null;
    }
    if (payload.is_done !== undefined) {
      updateBody.is_done = payload.is_done;
      updateBody.done_at = payload.is_done ? new Date().toISOString() : null;
    }

    const { data, error } = await client
      .from('notes')
      .update(updateBody)
      .eq('id', noteId)
      .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
      .single();

    if (error || !data) throw translateSupabaseError(error);
    const updatedNote = data as NoteItem;
    const mentions = payload.body !== undefined ? extractMentions(updatedNote.body) : [];
    if (mentions.length > 0) {
      notifyTeammatesFromSupabase({
        eventId: `note-upd-${updatedNote.id}-${Date.now()}`,
        type: 'notes:changed',
        action: 'updated',
        note: updatedNote,
        mentions,
      });
    }
    return updatedNote;
  },

  async archiveNote(noteId: string): Promise<{ ok: boolean }> {
    const client = getClient();
    markLocalMutation(noteId);
    const { error } = await client
      .from('notes')
      .update({ archived_at: new Date().toISOString() })
      .eq('id', noteId);
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async restoreNote(noteId: string): Promise<{ ok: boolean }> {
    const client = getClient();
    markLocalMutation(noteId);
    const { error } = await client
      .from('notes')
      .update({ archived_at: null })
      .eq('id', noteId);
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  // ---------------------------------------------------------------------------
  // History & Export
  // ---------------------------------------------------------------------------
  async getHistory(date: string): Promise<HistoryResponse> {
    const client = getClient();
    const today = cairoToday();
    if (date === today) {
      await supabaseApi.ensureDayLogs(today);
    }

    const [logsRes, datesRes] = await Promise.all([
      client
        .from('task_logs')
        .select(
          'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
        )
        .eq('log_date', date),
      client
        .from('task_logs')
        .select('log_date')
        .order('log_date', { ascending: false })
        .limit(500),
    ]);

    if (logsRes.error) throw translateSupabaseError(logsRes.error);

    let mapped = ((logsRes.data ?? []) as unknown as JoinedTaskLogRow[]).map(mapJoinedLog);
    if (date === today) {
      mapped = mapped.filter((i) => i.is_active);
    }
    mapped.sort((a, b) => a.position - b.position || a.title_snapshot.localeCompare(b.title_snapshot, 'ar'));

    const uniqueDates = Array.from(
      new Set(((datesRes.data ?? []) as Array<{ log_date: string }>).map((r) => r.log_date))
    ).sort((a, b) => (a < b ? 1 : -1));

    return {
      date,
      availableDates: uniqueDates,
      dean: mapped.filter((l) => l.list === 'dean'),
      daily: mapped.filter((l) => l.list === 'daily'),
    };
  },

  async getExportData(from: string, to: string): Promise<ExportDataResponse> {
    const client = getClient();
    const today = cairoToday();
    if (today >= from && today <= to) {
      await supabaseApi.ensureDayLogs(today);
    }

    const [members, logsRes, notesRes] = await Promise.all([
      fetchMembers(),
      client
        .from('task_logs')
        .select(
          'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
        )
        .gte('log_date', from)
        .lte('log_date', to)
        .order('log_date', { ascending: false }),
      client
        .from('notes')
        .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
        .is('archived_at', null)
        .order('created_at', { ascending: false }),
    ]);

    if (logsRes.error) throw translateSupabaseError(logsRes.error);
    if (notesRes.error) throw translateSupabaseError(notesRes.error);

    const logs = ((logsRes.data ?? []) as unknown as JoinedTaskLogRow[])
      .map(mapJoinedLog)
      .sort(
        (a, b) =>
          b.log_date.localeCompare(a.log_date) ||
          a.list.localeCompare(b.list) ||
          a.position - b.position
      );

    return {
      from,
      to,
      members,
      logs,
      notes: (notesRes.data ?? []) as NoteItem[],
    };
  },
};
