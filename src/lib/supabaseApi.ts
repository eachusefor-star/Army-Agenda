import { cairoToday } from '../shared/cairoTime';
import {
  TEAM_MEMBERS,
  type DayDataResponse,
  type ExportDataResponse,
  type HistoryResponse,
  type Member,
  type NoteItem,
  type NoteType,
  type NotificationPreferences,
  type NotificationRecord,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
} from '../shared/types';
import { setSelectedMemberId, type AuthStatusResponse } from './api';
import { triggerServerNotificationEvent } from './pushClient';
import { supabase } from './supabase';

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
  tasks:
    | {
        position: number;
        is_active: boolean;
        remind_at?: string | null;
        reminder_sent_at?: string | null;
      }
    | Array<{
        position: number;
        is_active: boolean;
        remind_at?: string | null;
        reminder_sent_at?: string | null;
      }>
    | null;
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
    remind_at: taskMeta?.remind_at ?? null,
    reminder_sent_at: taskMeta?.reminder_sent_at ?? null,
  };
}

async function getCurrentAuthUserId(): Promise<string | null> {
  const client = getClient();
  const { data } = await client.auth.getSession();
  return data.session?.user?.id ?? null;
}

async function fetchMembers(): Promise<Member[]> {
  const client = getClient();
  const { data, error } = await client
    .from('members')
    .select('id, name, auth_user_id')
    .order('id', { ascending: true });
  if (!error && data && data.length > 0) {
    return data as Member[];
  }
  // Fallback if 0003 migration hasn't added auth_user_id yet
  const fallback = await client.from('members').select('id, name').order('id', { ascending: true });
  if (fallback.error || !fallback.data || fallback.data.length === 0) {
    return [...TEAM_MEMBERS];
  }
  return fallback.data as Member[];
}

const DEFAULT_PREFS: NotificationPreferences = {
  reminders_enabled: true,
  mentions_enabled: true,
  assignments_enabled: true,
  quiet_hours_start: null,
  quiet_hours_end: null,
};

export const supabaseApi = {
  // ---------------------------------------------------------------------------
  // Auth (Supabase Auth — untouched)
  // ---------------------------------------------------------------------------
  async getAuthStatus(): Promise<AuthStatusResponse> {
    const client = getClient();
    const { data, error } = await client.auth.getSession();
    if (error) {
      return {
        authenticated: false,
        userId: null,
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
      userId: session?.user?.id ?? null,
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
    throw new Error('يرجى تسجيل الدخول بحساب الفريق على Supabase.');
  },

  async logout() {
    const client = getClient();
    await client.auth.signOut();
    return { ok: true };
  },

  // ---------------------------------------------------------------------------
  // Days & Tasks (with ensure_day_logs RPC + optional remind_at)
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
          'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active, remind_at, reminder_sent_at)'
        )
        .eq('log_date', targetDate),
    ]);

    let finalLogs: unknown[] | null = logsRes.data;
    if (logsRes.error) {
      // Graceful fallback if 0003 migration columns aren't applied yet
      const fallbackRes = await client
        .from('task_logs')
        .select(
          'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
        )
        .eq('log_date', targetDate);
      if (fallbackRes.error) throw translateSupabaseError(fallbackRes.error);
      finalLogs = fallbackRes.data;
    }

    let mapped = ((finalLogs ?? []) as JoinedTaskLogRow[]).map(mapJoinedLog);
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
    remind_at?: string | null;
  }): Promise<TaskLogItem> {
    const client = getClient();
    const today = cairoToday();
    const trimmed = payload.title.trim();
    const remindAt = payload.remind_at && payload.remind_at.trim() ? payload.remind_at.trim() : null;
    const actorUserId = await getCurrentAuthUserId();

    const { data: posRows } = await client
      .from('tasks')
      .select('position')
      .eq('list', payload.list)
      .eq('is_active', true)
      .order('position', { ascending: false })
      .limit(1);

    const nextPos = posRows && posRows.length > 0 ? Number(posRows[0].position) + 1 : 0;

    let taskRow: { id: string } | null = null;
    const insertWithReminder = await client
      .from('tasks')
      .insert({
        list: payload.list,
        title: trimmed,
        owner_id: payload.owner_id,
        position: nextPos,
        is_active: true,
        remind_at: remindAt,
        reminder_sent_at: null,
        created_by_user_id: actorUserId,
      })
      .select('id')
      .single();

    if (insertWithReminder.error) {
      // Fallback if 0003 columns aren't created yet
      const basicInsert = await client
        .from('tasks')
        .insert({
          list: payload.list,
          title: trimmed,
          owner_id: payload.owner_id,
          position: nextPos,
          is_active: true,
        })
        .select('id')
        .single();
      if (basicInsert.error || !basicInsert.data) throw translateSupabaseError(basicInsert.error);
      taskRow = basicInsert.data as { id: string };
    } else {
      taskRow = insertWithReminder.data as { id: string };
    }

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

    // Server-side targeted assignment & mention notifications (never broadcasts)
    void triggerServerNotificationEvent({
      entityType: 'task',
      entityId: taskRow.id,
      action: 'created',
      title: trimmed,
      list: payload.list,
      ownerId: payload.owner_id,
    });

    return {
      task_id: taskRow.id,
      log_date: today,
      list: payload.list,
      title_snapshot: trimmed,
      owner_id: payload.owner_id,
      status: 'todo',
      done_by: null,
      done_at: null,
      position: nextPos,
      is_active: true,
      remind_at: remindAt,
      reminder_sent_at: null,
    };
  },

  async updateTask(
    taskId: string,
    payload: { title?: string; owner_id?: number; remind_at?: string | null }
  ): Promise<{ ok: boolean }> {
    const client = getClient();
    const { data: existing } = await client
      .from('tasks')
      .select('id, list, title, owner_id')
      .eq('id', taskId)
      .single();

    const updateBody: Record<string, unknown> = {};
    if (payload.title !== undefined) updateBody.title = payload.title.trim();
    if (payload.owner_id !== undefined) updateBody.owner_id = payload.owner_id;
    if (payload.remind_at !== undefined) {
      updateBody.remind_at =
        payload.remind_at && payload.remind_at.trim() ? payload.remind_at.trim() : null;
      updateBody.reminder_sent_at = null;
    }

    let { data: updatedRow, error } = await client
      .from('tasks')
      .update(updateBody)
      .eq('id', taskId)
      .select('id, list, title, owner_id')
      .single();

    if (error && payload.remind_at !== undefined) {
      delete updateBody.remind_at;
      delete updateBody.reminder_sent_at;
      const retry = await client
        .from('tasks')
        .update(updateBody)
        .eq('id', taskId)
        .select('id, list, title, owner_id')
        .single();
      updatedRow = retry.data;
      error = retry.error;
    }

    if (error) throw translateSupabaseError(error);

    if (updatedRow) {
      void triggerServerNotificationEvent({
        entityType: 'task',
        entityId: taskId,
        action: 'updated',
        title: updatedRow.title as string,
        list: updatedRow.list as TaskListType,
        ownerId: updatedRow.owner_id as number,
        previousOwnerId: existing ? (existing.owner_id as number) : null,
      });
    }
    return { ok: true };
  },

  async reorderTasks(list: TaskListType, orderedIds: string[]): Promise<{ ok: boolean }> {
    const client = getClient();
    const results = await Promise.all(
      orderedIds.map((id, idx) =>
        client.from('tasks').update({ position: idx }).eq('id', id).eq('list', list)
      )
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) throw translateSupabaseError(failed.error);
    return { ok: true };
  },

  async deleteTask(taskId: string): Promise<{ ok: boolean }> {
    const client = getClient();
    const { error } = await client.from('tasks').update({ is_active: false }).eq('id', taskId);
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async restoreTask(taskId: string): Promise<{ ok: boolean }> {
    const client = getClient();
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

    return {
      ...current,
      status: nextStatus,
      done_by: nextDoneBy,
      done_at: nextDoneAt,
    };
  },

  // ---------------------------------------------------------------------------
  // Notes (with optional remind_at)
  // ---------------------------------------------------------------------------
  async getNotes(): Promise<{ notes: NoteItem[] }> {
    const client = getClient();
    const res = await client
      .from('notes')
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at, remind_at, reminder_sent_at'
      )
      .is('archived_at', null)
      .order('created_at', { ascending: false });

    if (!res.error) {
      return { notes: (res.data ?? []) as NoteItem[] };
    }

    const fallback = await client
      .from('notes')
      .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
      .is('archived_at', null)
      .order('created_at', { ascending: false });
    if (fallback.error) throw translateSupabaseError(fallback.error);
    return { notes: (fallback.data ?? []) as NoteItem[] };
  },

  async createNote(payload: {
    body: string;
    type?: NoteType | null;
    note_date?: string | null;
    created_by?: number | null;
    remind_at?: string | null;
  }): Promise<NoteItem> {
    const client = getClient();
    const actorUserId = await getCurrentAuthUserId();
    const remindAt = payload.remind_at && payload.remind_at.trim() ? payload.remind_at.trim() : null;

    let res = await client
      .from('notes')
      .insert({
        body: payload.body.trim(),
        type: payload.type ?? null,
        note_date: payload.note_date && payload.note_date.trim() ? payload.note_date.trim() : null,
        created_by: payload.created_by ?? null,
        is_done: false,
        remind_at: remindAt,
        reminder_sent_at: null,
        created_by_user_id: actorUserId,
      })
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at, remind_at, reminder_sent_at'
      )
      .single();

    if (res.error) {
      res = await client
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
    }

    if (res.error || !res.data) throw translateSupabaseError(res.error);
    const createdNote = res.data as NoteItem;

    // Server-side targeted mention notification ONLY (never broadcasts)
    void triggerServerNotificationEvent({
      entityType: 'note',
      entityId: createdNote.id,
      action: 'created',
      body: createdNote.body,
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
      remind_at?: string | null;
    }
  ): Promise<NoteItem> {
    const client = getClient();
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
    if (payload.remind_at !== undefined) {
      updateBody.remind_at =
        payload.remind_at && payload.remind_at.trim() ? payload.remind_at.trim() : null;
      updateBody.reminder_sent_at = null;
    }

    let res = await client
      .from('notes')
      .update(updateBody)
      .eq('id', noteId)
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at, remind_at, reminder_sent_at'
      )
      .single();

    if (res.error && payload.remind_at !== undefined) {
      delete updateBody.remind_at;
      delete updateBody.reminder_sent_at;
      res = await client
        .from('notes')
        .update(updateBody)
        .eq('id', noteId)
        .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
        .single();
    }

    if (res.error || !res.data) throw translateSupabaseError(res.error);
    const updatedNote = res.data as NoteItem;

    if (payload.body !== undefined) {
      void triggerServerNotificationEvent({
        entityType: 'note',
        entityId: updatedNote.id,
        action: 'updated',
        body: updatedNote.body,
      });
    }
    return updatedNote;
  },

  async archiveNote(noteId: string): Promise<{ ok: boolean }> {
    const client = getClient();
    const { error } = await client
      .from('notes')
      .update({ archived_at: new Date().toISOString() })
      .eq('id', noteId);
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async restoreNote(noteId: string): Promise<{ ok: boolean }> {
    const client = getClient();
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

  // ---------------------------------------------------------------------------
  // In-App Notification Center & User Preferences (Strict Per-User RLS)
  // ---------------------------------------------------------------------------
  async getNotifications(): Promise<{ notifications: NotificationRecord[] }> {
    const client = getClient();
    const userId = await getCurrentAuthUserId();
    if (!userId) return { notifications: [] };

    const { data, error } = await client
      .from('notifications')
      .select(
        'id, user_id, type, title, body, url, entity_type, entity_id, created_by, read_at, push_sent_at, created_at'
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      // Gracefully return empty list if 0003 migration hasn't been applied yet
      return { notifications: [] };
    }
    return { notifications: (data ?? []) as NotificationRecord[] };
  },

  async markNotificationRead(id: string): Promise<{ ok: boolean }> {
    const client = getClient();
    const userId = await getCurrentAuthUserId();
    if (!userId) return { ok: false };

    const { error } = await client
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', userId);
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async markAllNotificationsRead(): Promise<{ ok: boolean }> {
    const client = getClient();
    const userId = await getCurrentAuthUserId();
    if (!userId) return { ok: false };

    const { error } = await client
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .is('read_at', null);
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async getNotificationPreferences(): Promise<{ preferences: NotificationPreferences }> {
    const client = getClient();
    const userId = await getCurrentAuthUserId();
    if (!userId) return { preferences: { ...DEFAULT_PREFS } };

    const { data, error } = await client
      .from('notification_preferences')
      .select(
        'user_id, reminders_enabled, mentions_enabled, assignments_enabled, quiet_hours_start, quiet_hours_end'
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) {
      return { preferences: { ...DEFAULT_PREFS, user_id: userId } };
    }

    const trimTime = (t: string | null) => (t ? t.slice(0, 5) : null);
    return {
      preferences: {
        user_id: data.user_id as string,
        reminders_enabled: Boolean(data.reminders_enabled),
        mentions_enabled: Boolean(data.mentions_enabled),
        assignments_enabled: Boolean(data.assignments_enabled),
        quiet_hours_start: trimTime(data.quiet_hours_start as string | null),
        quiet_hours_end: trimTime(data.quiet_hours_end as string | null),
      },
    };
  },

  async updateNotificationPreferences(
    patch: Partial<NotificationPreferences>
  ): Promise<{ preferences: NotificationPreferences }> {
    const client = getClient();
    const userId = await getCurrentAuthUserId();
    if (!userId) throw new Error('يرجى تسجيل الدخول أولاً.');

    const current = (await supabaseApi.getNotificationPreferences()).preferences;
    const next: NotificationPreferences = {
      user_id: userId,
      reminders_enabled: patch.reminders_enabled ?? current.reminders_enabled,
      mentions_enabled: patch.mentions_enabled ?? current.mentions_enabled,
      assignments_enabled: patch.assignments_enabled ?? current.assignments_enabled,
      quiet_hours_start:
        patch.quiet_hours_start !== undefined
          ? patch.quiet_hours_start || null
          : current.quiet_hours_start,
      quiet_hours_end:
        patch.quiet_hours_end !== undefined
          ? patch.quiet_hours_end || null
          : current.quiet_hours_end,
    };

    const { error } = await client.from('notification_preferences').upsert(
      {
        user_id: userId,
        reminders_enabled: next.reminders_enabled,
        mentions_enabled: next.mentions_enabled,
        assignments_enabled: next.assignments_enabled,
        quiet_hours_start: next.quiet_hours_start,
        quiet_hours_end: next.quiet_hours_end,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );
    if (error) throw translateSupabaseError(error);
    return { preferences: next };
  },

  async bindMemberIdentity(memberId: number | null): Promise<{ ok: boolean }> {
    const client = getClient();
    setSelectedMemberId(memberId);
    const { error } = await client.rpc('bind_member_to_current_user', {
      p_member_id: memberId,
    });
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async getMyBoundMemberId(): Promise<number | null> {
    const client = getClient();
    const userId = await getCurrentAuthUserId();
    if (!userId) return null;

    const { data, error } = await client
      .from('members')
      .select('id')
      .eq('auth_user_id', userId)
      .maybeSingle();
    if (error || !data) return null;
    return Number(data.id);
  },
};
