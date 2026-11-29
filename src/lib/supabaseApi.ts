import { cairoToday, shiftIsoDate } from '../shared/cairoTime';
import {
  TEAM_MEMBERS,
  type AdminActionRecord,
  type DayDataResponse,
  type DeanDayAssignment,
  type DeanDayMeta,
  type ExportDataResponse,
  type HistoryResponse,
  type Member,
  type NoteItem,
  type NotificationPreferences,
  type NotificationRecord,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
  type TaskStatusLogRecord,
  type UserProfile,
  type UserRole,
} from '../shared/types';
import type { AuthStatusResponse } from './api';
import { triggerServerNotificationEvent } from './pushClient';
import { isSupabaseEnabled, supabase } from './supabase';

// Strictly non-identity UI preferences preserved across logouts
const PRESERVED_UI_STORAGE_KEYS = new Set([
  'agenda-theme-preference',
  'agenda-status-label-locale',
]);

const LEGACY_SELECTED_MEMBER_KEY = 'agenda-selected-member-id-v1';

function getClient() {
  if (!isSupabaseEnabled || !supabase) {
    throw new Error('لم يتم إعداد اتصال Supabase بعد.');
  }
  return supabase;
}

function purgeLegacyLocalIdentityKey(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LEGACY_SELECTED_MEMBER_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Fully clears every client-side artifact belonging to the outgoing user:
 * - Supabase Auth storage keys (`sb-*`) and any non-preference localStorage keys
 * - sessionStorage
 * - Non-HttpOnly cookies + legacy HttpOnly `agenda_session` cookie (via server endpoint)
 * - Cache Storage & Service Worker caches
 * Preserves only strictly non-identity UI display preferences (theme & status label language).
 */
export async function clearAllUserClientState(): Promise<void> {
  if (typeof window === 'undefined') return;

  // 1. Clear localStorage except strictly non-identity UI display preferences
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && !PRESERVED_UI_STORAGE_KEYS.has(key)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }

  // 2. Clear sessionStorage completely
  try {
    sessionStorage.clear();
  } catch {
    // ignore
  }

  // 3. Expire any non-HttpOnly cookies on current path/origin
  try {
    const cookies = document.cookie ? document.cookie.split(';') : [];
    for (const cookie of cookies) {
      const eqIdx = cookie.indexOf('=');
      const name = (eqIdx >= 0 ? cookie.slice(0, eqIdx) : cookie).trim();
      if (!name) continue;
      document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
    }
  } catch {
    // ignore
  }

  // 4. Expire legacy HttpOnly `agenda_session` cookie on the server (best-effort)
  try {
    await fetch('/api/auth/clear-legacy-cookie', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => {});
  } catch {
    // ignore
  }

  // 5. Purge Cache Storage & notify active Service Worker
  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // ignore
  }

  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_USER_CACHES' });
    }
  } catch {
    // ignore
  }
}

function translateSupabaseError(error: { message?: string; code?: string } | null): Error {
  const msg = error?.message || '';
  const lower = msg.toLowerCase();
  if (msg.includes('MEMBER_ALREADY_LINKED') || error?.code === '23505') {
    return new Error('هذا الاسم مرتبط بالفعل بحساب آخر. يرجى اختيار اسمك أو التواصل مع المسؤول.');
  }
  if (msg.includes('COMPLETION_LOCKED')) {
    return new Error('لا يمكن تعديل أو إعادة فتح أو حذف هذه المهمة لأنها أُنجزت بواسطة عضو آخر.');
  }
  if (msg.includes('FORBIDDEN_FIELD')) {
    return new Error('هذا الحقل يُدار تلقائياً من الخادم ولا يمكن تعديله يدوياً.');
  }
  if (msg.includes('FORBIDDEN_ROLE_CHANGE')) {
    return new Error('لا يمكن تعديل صلاحيات الحساب من التطبيق.');
  }
  if (error?.code === '42501' || lower.includes('permission denied') || lower.includes('row-level security')) {
    return new Error('ليس لديك صلاحية لتنفيذ هذا الإجراء.');
  }
  if (lower.includes('invalid login credentials')) {
    return new Error('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
  }
  if (lower.includes('already registered') || lower.includes('already exists')) {
    return new Error('هذا البريد الإلكتروني مسجّل بالفعل، يمكنك تسجيل الدخول مباشرة.');
  }
  if (lower.includes('email not confirmed')) {
    return new Error('يرجى تأكيد البريد الإلكتروني أولاً من الرابط المرسل إليك.');
  }
  if (lower.includes('password should be at least')) {
    return new Error('كلمة المرور يجب أن تتكون من ٦ أحرف على الأقل.');
  }
  if (lower.includes('jwt') || error?.code === 'PGRST301') {
    return new Error('انتهت الجلسة، يرجى تسجيل الدخول مرة أخرى.');
  }
  return new Error(msg || 'حدث خطأ أثناء الاتصال بقاعدة البيانات.');
}

interface JoinedTaskMeta {
  position: number;
  is_active: boolean;
  remind_at?: string | null;
  reminder_sent_at?: string | null;
  completed_by?: string | null;
  completed_at?: string | null;
  reopened_by_admin_at?: string | null;
  reopened_by_admin_user_id?: string | null;
}

interface JoinedTaskLogRow {
  task_id: string;
  log_date: string;
  list: TaskListType;
  title_snapshot: string;
  owner_id: number | null;
  status: TaskStatus;
  done_by: number | null;
  done_at: string | null;
  completed_by?: string | null;
  tasks: JoinedTaskMeta | JoinedTaskMeta[] | null;
}

function mapJoinedLog(row: JoinedTaskLogRow): TaskLogItem {
  const taskMeta = Array.isArray(row.tasks) ? row.tasks[0] : row.tasks;
  const completedBy = row.completed_by ?? taskMeta?.completed_by ?? null;
  const completedAt = row.done_at ?? taskMeta?.completed_at ?? null;
  return {
    task_id: row.task_id,
    log_date: row.log_date,
    list: row.list,
    title_snapshot: row.title_snapshot,
    owner_id: row.owner_id,
    status: row.status,
    done_by: row.done_by,
    done_at: row.done_at,
    completed_by: completedBy,
    completed_at: completedAt,
    reopened_by_admin_at: taskMeta?.reopened_by_admin_at ?? null,
    reopened_by_admin_user_id: taskMeta?.reopened_by_admin_user_id ?? null,
    position: taskMeta?.position ?? 9999,
    is_active: taskMeta?.is_active ?? false,
    remind_at: taskMeta?.remind_at ?? null,
    reminder_sent_at: taskMeta?.reminder_sent_at ?? null,
  };
}

// ---------------------------------------------------------------------------
// Per-Token / Per-User Short-Lived Runtime Caches (Strictly cleared on logout
// or any token/account change — zero cross-user bleed)
// ---------------------------------------------------------------------------
interface VerifiedUserRecord {
  id: string;
  email: string | null;
}

let verifiedUserCache: {
  accessToken: string;
  user: VerifiedUserRecord | null;
  expiresAt: number;
} | null = null;

let verifiedUserInFlight: {
  accessToken: string;
  promise: Promise<VerifiedUserRecord | null>;
} | null = null;

const ensuredDatesCache = new Set<string>();

let membersCache: { userId: string; data: Member[]; expiresAt: number } | null = null;
let profilesCache: { userId: string; data: UserProfile[]; expiresAt: number } | null = null;

export function invalidateMetadataCache(): void {
  membersCache = null;
  profilesCache = null;
}

export function clearSessionRuntimeCaches(): void {
  verifiedUserCache = null;
  verifiedUserInFlight = null;
  ensuredDatesCache.clear();
  membersCache = null;
  profilesCache = null;
}

/**
 * Always resolves the current user by verifying the JWT with Supabase Auth (`getUser()`),
 * NEVER trusting unverified cached sessions. Deduplicates concurrent calls and caches the
 * live verification result strictly keyed by the exact `access_token` for 15 seconds.
 */
async function getVerifiedAuthUser(forceFresh = false): Promise<VerifiedUserRecord | null> {
  const client = getClient();
  const { data: sessionData } = await client.auth.getSession();
  const accessToken = sessionData.session?.access_token ?? null;
  if (!accessToken) {
    verifiedUserCache = null;
    verifiedUserInFlight = null;
    return null;
  }

  const now = Date.now();
  if (
    !forceFresh &&
    verifiedUserCache &&
    verifiedUserCache.accessToken === accessToken &&
    verifiedUserCache.expiresAt > now
  ) {
    return verifiedUserCache.user;
  }

  if (!forceFresh && verifiedUserInFlight && verifiedUserInFlight.accessToken === accessToken) {
    return verifiedUserInFlight.promise;
  }

  const promise = client.auth
    .getUser()
    .then(({ data, error }) => {
      if (error || !data.user) {
        verifiedUserCache = null;
        return null;
      }
      const verified: VerifiedUserRecord = {
        id: data.user.id,
        email: data.user.email ?? null,
      };
      verifiedUserCache = {
        accessToken,
        user: verified,
        expiresAt: Date.now() + 15_000,
      };
      return verified;
    })
    .finally(() => {
      if (verifiedUserInFlight?.accessToken === accessToken) {
        verifiedUserInFlight = null;
      }
    });

  verifiedUserInFlight = { accessToken, promise };
  return promise;
}

async function getVerifiedAuthUserId(): Promise<string | null> {
  const user = await getVerifiedAuthUser();
  return user?.id ?? null;
}

async function fetchMembers(userId?: string | null): Promise<Member[]> {
  const uid = userId ?? (await getVerifiedAuthUserId()) ?? 'anon';
  const now = Date.now();
  if (membersCache && membersCache.userId === uid && membersCache.expiresAt > now) {
    return membersCache.data;
  }

  const client = getClient();
  const { data, error } = await client
    .from('members')
    .select('id, name, auth_user_id')
    .order('id', { ascending: true });
  if (!error && data && data.length > 0) {
    const result = data as Member[];
    membersCache = { userId: uid, data: result, expiresAt: Date.now() + 60_000 };
    return result;
  }
  const fallback = await client.from('members').select('id, name').order('id', { ascending: true });
  if (fallback.error || !fallback.data || fallback.data.length === 0) {
    return [...TEAM_MEMBERS];
  }
  const result = fallback.data as Member[];
  membersCache = { userId: uid, data: result, expiresAt: Date.now() + 60_000 };
  return result;
}

async function fetchProfiles(userId?: string | null): Promise<UserProfile[]> {
  const uid = userId ?? (await getVerifiedAuthUserId()) ?? 'anon';
  const now = Date.now();
  if (profilesCache && profilesCache.userId === uid && profilesCache.expiresAt > now) {
    return profilesCache.data;
  }

  const client = getClient();
  const { data, error } = await client
    .from('profiles')
    .select('user_id, display_name, email, avatar_initial, member_id');
  if (error || !data) {
    return [];
  }
  const result = data as UserProfile[];
  profilesCache = { userId: uid, data: result, expiresAt: Date.now() + 60_000 };
  return result;
}

async function fetchMyRole(userId: string): Promise<UserRole> {
  const client = getClient();
  const { data, error } = await client
    .from('user_roles')
    .select('role')
    .eq('user_id', userId)
    .maybeSingle();
  if (!error && data?.role === 'master') {
    return 'master';
  }
  return 'member';
}

const DEFAULT_PREFS: NotificationPreferences = {
  reminders_enabled: true,
  mentions_enabled: true,
  assignments_enabled: true,
  notes_enabled: true,
  quiet_hours_start: null,
  quiet_hours_end: null,
};

export const supabaseApi = {
  // ---------------------------------------------------------------------------
  // Auth (Verified Individual Supabase Auth Accounts ONLY)
  // ---------------------------------------------------------------------------
  async getAuthStatus(): Promise<AuthStatusResponse> {
    purgeLegacyLocalIdentityKey();

    if (!isSupabaseEnabled || !supabase) {
      return {
        authenticated: false,
        userId: null,
        email: null,
        displayName: null,
        boundMemberId: null,
        members: [],
        role: 'member',
        isMaster: false,
        missingSupabaseConfig: true,
        supportsIndividualSignUp: true,
      };
    }

    // Verify the active session live with Supabase Auth (deduplicated per access_token)
    const verifiedUser = await getVerifiedAuthUser();
    if (!verifiedUser) {
      // Clear any stale/revoked local session token so no ghost user remains
      const { data: stale } = await supabase.auth.getSession();
      if (stale.session) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      }
      clearSessionRuntimeCaches();
      return {
        authenticated: false,
        userId: null,
        email: null,
        displayName: null,
        boundMemberId: null,
        members: [],
        role: 'member',
        isMaster: false,
        missingSupabaseConfig: false,
        supportsIndividualSignUp: true,
      };
    }

    const uid = verifiedUser.id;
    const email = verifiedUser.email;
    const [role, profileRes, members] = await Promise.all([
      fetchMyRole(uid),
      supabase
        .from('profiles')
        .select('display_name, member_id')
        .eq('user_id', uid)
        .maybeSingle()
        .then(
          (r) => r.data as { display_name?: string | null; member_id?: number | null } | null,
          () => null
        ),
      fetchMembers(uid),
    ]);

    const linkedMember = members.find((m) => m.auth_user_id === uid) ?? null;
    const boundMemberId = linkedMember ? Number(linkedMember.id) : null;
    const emailPrefix = email && email.includes('@') ? email.split('@')[0] : null;
    const displayName = linkedMember?.name || profileRes?.display_name || emailPrefix;

    return {
      authenticated: true,
      userId: uid,
      email,
      displayName,
      boundMemberId,
      members,
      role,
      isMaster: role === 'master',
      missingSupabaseConfig: false,
      supportsIndividualSignUp: true,
    };
  },

  async signUp(payload: {
    email: string;
    password: string;
    memberId?: number | null;
    displayName?: string;
  }) {
    const client = getClient();
    purgeLegacyLocalIdentityKey();
    clearSessionRuntimeCaches();
    await client.auth.signOut({ scope: 'local' }).catch(() => {});

    const cleanedEmail = payload.email.trim();
    const fallbackName =
      payload.displayName?.trim() ||
      (payload.memberId ? TEAM_MEMBERS.find((m) => m.id === payload.memberId)?.name : null) ||
      (cleanedEmail.includes('@') ? cleanedEmail.split('@')[0] : 'عضو');

    const { data, error } = await client.auth.signUp({
      email: cleanedEmail,
      password: payload.password,
      options: {
        data: {
          display_name: fallbackName,
          member_id: payload.memberId ?? null,
        },
      },
    });
    if (error) {
      throw translateSupabaseError(error);
    }

    if (data.session && payload.memberId) {
      await client
        .rpc('bind_member_to_current_user', { p_member_id: payload.memberId })
        .then(
          () => {},
          () => {}
        );
      invalidateMetadataCache();
    }

    return {
      ok: true,
      userId: data.user?.id ?? null,
      email: data.user?.email || cleanedEmail,
      needsEmailConfirmation: !data.session,
    };
  },

  async login(email: string, password: string) {
    const client = getClient();
    purgeLegacyLocalIdentityKey();
    clearSessionRuntimeCaches();
    // Always clear any prior local session before signing into a new account
    await client.auth.signOut({ scope: 'local' }).catch(() => {});

    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.session || !data.user) {
      throw translateSupabaseError(error);
    }
    return {
      ok: true,
      userId: data.user.id,
      email: data.user.email || email.trim(),
    };
  },

  async logout() {
    clearSessionRuntimeCaches();
    if (isSupabaseEnabled && supabase) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    }
    await clearAllUserClientState();
    return { ok: true };
  },

  async getMembers(): Promise<Member[]> {
    return fetchMembers();
  },

  // ---------------------------------------------------------------------------
  // Days & Tasks (with ensure_day_logs RPC + optional remind_at)
  // ---------------------------------------------------------------------------
  async ensureDayLogs(date: string, force = false): Promise<{ date: string; inserted: number }> {
    const uid = (await getVerifiedAuthUserId()) ?? 'anon';
    const cacheKey = `${uid}:${date}`;
    if (!force && ensuredDatesCache.has(cacheKey)) {
      return { date, inserted: 0 };
    }
    const client = getClient();
    const { data, error } = await client.rpc('ensure_day_logs', { p_date: date });
    if (error) throw translateSupabaseError(error);
    ensuredDatesCache.add(cacheKey);
    return { date, inserted: typeof data === 'number' ? data : 0 };
  },

  async getDay(date: string): Promise<DayDataResponse> {
    const client = getClient();
    const today = cairoToday();
    const targetDate = date === 'today' ? today : date;
    const isToday = targetDate === today;
    const isTodayOrFuture = targetDate >= today;
    const uid = await getVerifiedAuthUserId();

    // Run ensure_day_logs at most ONCE per date per session (avoids blocking write RPC on every refetch)
    if (isTodayOrFuture) {
      await supabaseApi.ensureDayLogs(targetDate);
    }

    const [members, profiles, logsRes, deanAssignRes, prevDeanAssignRes] = await Promise.all([
      fetchMembers(uid),
      fetchProfiles(uid),
      client
        .from('task_logs')
        .select(
          'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, completed_by, tasks(position, is_active, remind_at, reminder_sent_at, completed_by, completed_at, reopened_by_admin_at, reopened_by_admin_user_id)'
        )
        .eq('log_date', targetDate),
      client
        .from('dean_day_assignments')
        .select('day, member_id, set_by, updated_at')
        .eq('day', targetDate)
        .maybeSingle()
        .then(
          (r) => (r.error ? null : (r.data as DeanDayAssignment | null)),
          () => null
        ),
      client
        .from('dean_day_assignments')
        .select('day, member_id')
        .lt('day', targetDate)
        .not('member_id', 'is', null)
        .order('day', { ascending: false })
        .limit(1)
        .maybeSingle()
        .then(
          (r) =>
            r.error || !r.data || r.data.member_id == null
              ? null
              : { day: String(r.data.day), member_id: Number(r.data.member_id) },
          () => null
        ),
    ]);

    let finalLogs: unknown[] | null = logsRes.data;
    if (logsRes.error) {
      const fallbackRes = await client
        .from('task_logs')
        .select(
          'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active, remind_at, reminder_sent_at)'
        )
        .eq('log_date', targetDate);
      if (fallbackRes.error) {
        const legacyRes = await client
          .from('task_logs')
          .select(
            'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
          )
          .eq('log_date', targetDate);
        if (legacyRes.error) throw translateSupabaseError(legacyRes.error);
        finalLogs = legacyRes.data;
      } else {
        finalLogs = fallbackRes.data;
      }
    }

    let mapped = ((finalLogs ?? []) as JoinedTaskLogRow[]).map(mapJoinedLog);
    if (isTodayOrFuture) {
      mapped = mapped.filter((item) => item.is_active);
    }
    mapped.sort((a, b) => a.position - b.position || a.title_snapshot.localeCompare(b.title_snapshot, 'ar'));

    const deanAssignment: DeanDayMeta = {
      day: targetDate,
      member_id: deanAssignRes?.member_id != null ? Number(deanAssignRes.member_id) : null,
      set_by: deanAssignRes?.set_by ?? null,
      updated_at: deanAssignRes?.updated_at ?? null,
      isAutoCarried: Boolean(
        deanAssignRes && deanAssignRes.member_id != null && deanAssignRes.set_by === null
      ),
      previousAssignment: prevDeanAssignRes,
    };

    return {
      date: targetDate,
      isToday,
      members,
      profiles,
      deanAssignment,
      dean: mapped.filter((l) => l.list === 'dean'),
      daily: mapped.filter((l) => l.list === 'daily'),
    };
  },

  async setDeanDayAssignment(
    day: string,
    memberId: number | null
  ): Promise<{ ok: boolean; day: string; member_id: number | null }> {
    const client = getClient();

    // Ensure logs exist for today/future day before propagating assignment
    const today = cairoToday();
    if (day >= today) {
      await supabaseApi.ensureDayLogs(day).catch(() => {});
    }

    // set_by & updated_at are enforced server-side by DB trigger; open Dean task_logs
    // are propagated automatically and changes are logged in public.admin_actions
    const { error } = await client
      .from('dean_day_assignments')
      .upsert(
        {
          day,
          member_id: memberId,
        },
        { onConflict: 'day' }
      );

    if (error) throw translateSupabaseError(error);

    // Trigger ONE targeted notification for the day-level assignment change (never self)
    await triggerServerNotificationEvent({
      entityType: 'dean_day_assignment',
      day,
    });

    return { ok: true, day, member_id: memberId };
  },

  async setDeanConsecutiveDays(
    startDay: string,
    memberId: number
  ): Promise<{ ok: boolean; days: [string, string]; member_id: number }> {
    const nextDay = shiftIsoDate(startDay, 1);
    await Promise.all([
      supabaseApi.setDeanDayAssignment(startDay, memberId),
      supabaseApi.setDeanDayAssignment(nextDay, memberId),
    ]);
    return { ok: true, days: [startDay, nextDay], member_id: memberId };
  },

  async createTask(payload: {
    list: TaskListType;
    title: string;
    owner_id?: number | null;
    remind_at?: string | null;
    log_date?: string;
  }): Promise<TaskLogItem> {
    const client = getClient();
    const today = cairoToday();
    const targetLogDate = payload.log_date || today;
    const trimmed = payload.title.trim();
    const remindAt = payload.remind_at && payload.remind_at.trim() ? payload.remind_at.trim() : null;
    // Dean list tasks have day-level ownership enforced server-side on task_logs (never per-task)
    const taskOwnerId = payload.list === 'dean' ? null : (payload.owner_id ?? 1);

    const { data: posRows } = await client
      .from('tasks')
      .select('position')
      .eq('list', payload.list)
      .eq('is_active', true)
      .order('position', { ascending: false })
      .limit(1);

    const nextPos = posRows && posRows.length > 0 ? Number(posRows[0].position) + 1 : 0;

    // Note: created_by_user_id is enforced server-side to auth.uid() by DB trigger (migration 0007)
    let taskRow: { id: string } | null = null;
    const insertWithReminder = await client
      .from('tasks')
      .insert({
        list: payload.list,
        title: trimmed,
        owner_id: taskOwnerId,
        position: nextPos,
        is_active: true,
        remind_at: remindAt,
        reminder_sent_at: null,
      })
      .select('id')
      .single();

    if (insertWithReminder.error) {
      const basicInsert = await client
        .from('tasks')
        .insert({
          list: payload.list,
          title: trimmed,
          owner_id: taskOwnerId,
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

    // Create task_log for the active viewing date (DB trigger auto-assigns Dean day owner_id)
    const { data: createdLog, error: logErr } = await client
      .from('task_logs')
      .upsert(
        {
          task_id: taskRow.id,
          log_date: targetLogDate,
          list: payload.list,
          title_snapshot: trimmed,
          owner_id: taskOwnerId,
          status: 'todo',
        },
        { onConflict: 'task_id,log_date', ignoreDuplicates: true }
      )
      .select('owner_id')
      .maybeSingle();

    if (logErr) throw translateSupabaseError(logErr);

    // If created while viewing a future Dean date, also ensure today's log exists cleanly
    if (targetLogDate !== today) {
      await client
        .from('task_logs')
        .upsert(
          {
            task_id: taskRow.id,
            log_date: today,
            list: payload.list,
            title_snapshot: trimmed,
            owner_id: taskOwnerId,
            status: 'todo',
          },
          { onConflict: 'task_id,log_date', ignoreDuplicates: true }
        )
        .then(
          () => {},
          () => {}
        );
    }

    // Await server-side targeted assignment (Daily only) & mention notifications
    await triggerServerNotificationEvent({
      entityType: 'task',
      entityId: taskRow.id,
      action: 'created',
    });

    const resolvedOwnerId =
      createdLog && createdLog.owner_id != null ? Number(createdLog.owner_id) : taskOwnerId;

    return {
      task_id: taskRow.id,
      log_date: targetLogDate,
      list: payload.list,
      title_snapshot: trimmed,
      owner_id: resolvedOwnerId,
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
    payload: { title?: string; owner_id?: number | null; remind_at?: string | null }
  ): Promise<{ ok: boolean }> {
    const client = getClient();
    const { data: existing } = await client
      .from('tasks')
      .select('id, list, title, owner_id')
      .eq('id', taskId)
      .single();

    const isDeanTask = existing?.list === 'dean';
    const updateBody: Record<string, unknown> = {};
    if (payload.title !== undefined) updateBody.title = payload.title.trim();
    // Dean list tasks never take per-task owner edits
    if (!isDeanTask && payload.owner_id !== undefined) updateBody.owner_id = payload.owner_id;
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
      await triggerServerNotificationEvent({
        entityType: 'task',
        entityId: taskId,
        action: 'updated',
        previousOwnerId: existing ? (existing.owner_id as number | null) : null,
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
    await supabaseApi.ensureDayLogs(cairoToday(), true);
    return { ok: true };
  },

  async updateLog(
    taskId: string,
    payload: { log_date: string; status?: TaskStatus; done_by?: number | null }
  ): Promise<TaskLogItem> {
    const client = getClient();
    const today = cairoToday();
    if (payload.log_date < today) {
      throw new Error('الأيام السابقة للعرض فقط ولا يمكن تعديلها.');
    }

    const actorUserId = await getVerifiedAuthUserId();

    let existingRes = await client
      .from('task_logs')
      .select(
        'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, completed_by, tasks(position, is_active, remind_at, reminder_sent_at, completed_by, completed_at, reopened_by_admin_at, reopened_by_admin_user_id)'
      )
      .eq('task_id', taskId)
      .eq('log_date', payload.log_date)
      .single();

    if (existingRes.error) {
      existingRes = (await client
        .from('task_logs')
        .select(
          'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
        )
        .eq('task_id', taskId)
        .eq('log_date', payload.log_date)
        .single()) as typeof existingRes;
    }

    if (existingRes.error || !existingRes.data) {
      throw translateSupabaseError(existingRes.error);
    }
    const current = mapJoinedLog(existingRes.data as unknown as JoinedTaskLogRow);
    const nextStatus: TaskStatus = payload.status ?? current.status;

    // IMPORTANT: Never send completed_by or done_at from the client.
    // The PostgreSQL trigger sets completed_by = auth.uid() & done_at = now()
    // automatically and rejects any unauthorized or forged client mutation.
    let updatedRes = await client
      .from('task_logs')
      .update({ status: nextStatus })
      .eq('task_id', taskId)
      .eq('log_date', payload.log_date)
      .select(
        'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, completed_by, tasks(position, is_active, remind_at, reminder_sent_at, completed_by, completed_at, reopened_by_admin_at, reopened_by_admin_user_id)'
      )
      .single();

    if (
      updatedRes.error &&
      (updatedRes.error.code === '42703' ||
        (updatedRes.error.message || '').toLowerCase().includes('does not exist'))
    ) {
      updatedRes = (await client
        .from('task_logs')
        .update({ status: nextStatus })
        .eq('task_id', taskId)
        .eq('log_date', payload.log_date)
        .select('task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)')
        .single()) as typeof updatedRes;
    }

    if (updatedRes.error) {
      throw translateSupabaseError(updatedRes.error);
    }

    const mappedUpdated = updatedRes.data
      ? mapJoinedLog(updatedRes.data as unknown as JoinedTaskLogRow)
      : {
          ...current,
          status: nextStatus,
        };

    // Targeted notification #1: Someone other than the assignee completed the task -> notify assignee ONLY
    if (current.status !== 'done' && nextStatus === 'done') {
      await triggerServerNotificationEvent({
        entityType: 'task',
        entityId: taskId,
        action: 'completed',
        logDate: payload.log_date,
      });
    }

    // Targeted notification #2: Master Admin reopened another user's done task -> notify original completer ONLY
    if (
      current.status === 'done' &&
      nextStatus !== 'done' &&
      current.completed_by &&
      actorUserId &&
      current.completed_by !== actorUserId
    ) {
      await triggerServerNotificationEvent({
        entityType: 'task',
        entityId: taskId,
        action: 'admin_reopened',
      });
    }

    return mappedUpdated;
  },

  // ---------------------------------------------------------------------------
  // Team Notes Chat Feed (No assignee, newest at bottom, author/master RLS)
  // ---------------------------------------------------------------------------
  async getNotes(): Promise<{ notes: NoteItem[] }> {
    const client = getClient();
    const res = await client
      .from('notes')
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_by_user_id, created_at, edited_at, archived_at'
      )
      .is('archived_at', null)
      .order('created_at', { ascending: true });

    if (!res.error) {
      return { notes: (res.data ?? []) as NoteItem[] };
    }

    // Graceful fallback if migration 0009 (edited_at) has not been applied yet
    const fallback = await client
      .from('notes')
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_by_user_id, created_at, archived_at'
      )
      .is('archived_at', null)
      .order('created_at', { ascending: true });

    if (!fallback.error) {
      return { notes: (fallback.data ?? []) as NoteItem[] };
    }

    const legacy = await client
      .from('notes')
      .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
      .is('archived_at', null)
      .order('created_at', { ascending: true });
    if (legacy.error) throw translateSupabaseError(legacy.error);
    return { notes: (legacy.data ?? []) as NoteItem[] };
  },

  async createNote(payload: {
    body: string;
    notifyEveryone?: boolean;
  }): Promise<NoteItem> {
    const client = getClient();
    const trimmed = payload.body.trim();
    if (!trimmed) {
      throw new Error('يرجى كتابة نص الملاحظة.');
    }

    // Author identity (created_by_user_id & created_by) is enforced server-side by DB trigger
    // (migration 0009) — notes have no assignee/owner.
    let res = await client
      .from('notes')
      .insert({
        body: trimmed,
        is_done: false,
      })
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_by_user_id, created_at, edited_at, archived_at'
      )
      .single();

    if (
      res.error &&
      (res.error.code === '42703' ||
        (res.error.message || '').toLowerCase().includes('does not exist'))
    ) {
      res = (await client
        .from('notes')
        .insert({
          body: trimmed,
          is_done: false,
        })
        .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
        .single()) as typeof res;
    }

    if (res.error || !res.data) throw translateSupabaseError(res.error);
    const createdNote = res.data as NoteItem;

    // Trigger server-side note broadcast (when notifyEveryone is ON) and/or @mention notifications
    await triggerServerNotificationEvent({
      entityType: 'note',
      entityId: createdNote.id,
      action: 'created',
      notifyEveryone: payload.notifyEveryone !== false,
    });

    return createdNote;
  },

  async updateNote(noteId: string, payload: { body: string }): Promise<NoteItem> {
    const client = getClient();
    const trimmed = payload.body.trim();
    if (!trimmed) {
      throw new Error('لا يمكن حفظ ملاحظة فارغة.');
    }

    // Author-only RLS & automatic edited_at timestamp are enforced server-side
    let res = await client
      .from('notes')
      .update({ body: trimmed })
      .eq('id', noteId)
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_by_user_id, created_at, edited_at, archived_at'
      )
      .single();

    if (
      res.error &&
      (res.error.code === '42703' ||
        (res.error.message || '').toLowerCase().includes('does not exist'))
    ) {
      res = (await client
        .from('notes')
        .update({ body: trimmed })
        .eq('id', noteId)
        .select('id, body, type, note_date, is_done, done_at, created_by, created_at, archived_at')
        .single()) as typeof res;
    }

    if (res.error || !res.data) throw translateSupabaseError(res.error);
    return res.data as NoteItem;
  },

  async deleteNote(noteId: string): Promise<{ ok: boolean }> {
    const client = getClient();
    // Author-only OR Master delete enforced by PostgreSQL RLS
    const { error } = await client.from('notes').delete().eq('id', noteId);
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async getNoteReadState(): Promise<{ last_read_at: string | null }> {
    const client = getClient();
    const userId = await getVerifiedAuthUserId();
    if (!userId) return { last_read_at: null };

    const { data, error } = await client
      .from('note_read_state')
      .select('last_read_at')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) {
      return { last_read_at: null };
    }
    return { last_read_at: (data.last_read_at as string | null) ?? null };
  },

  async markNotesRead(timestampIso?: string): Promise<{ last_read_at: string }> {
    const ts = timestampIso || new Date().toISOString();
    const client = getClient();
    const userId = await getVerifiedAuthUserId();
    if (!userId) return { last_read_at: ts };

    const { error } = await client.from('note_read_state').upsert(
      {
        user_id: userId,
        last_read_at: ts,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );
    if (error) {
      // Graceful no-op if migration 0009 has not been applied yet
      return { last_read_at: ts };
    }
    return { last_read_at: ts };
  },

  async markNotificationsForNoteRead(noteId: string): Promise<{ ok: boolean }> {
    const client = getClient();
    const userId = await getVerifiedAuthUserId();
    if (!userId || !noteId) return { ok: false };

    await client
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('entity_type', 'note')
      .eq('entity_id', noteId)
      .is('read_at', null);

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
    const userId = await getVerifiedAuthUserId();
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
      return { notifications: [] };
    }
    return { notifications: (data ?? []) as NotificationRecord[] };
  },

  async markNotificationRead(id: string): Promise<{ ok: boolean }> {
    const client = getClient();
    const userId = await getVerifiedAuthUserId();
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
    const userId = await getVerifiedAuthUserId();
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
    const userId = await getVerifiedAuthUserId();
    if (!userId) return { preferences: { ...DEFAULT_PREFS } };

    let res = await client
      .from('notification_preferences')
      .select(
        'user_id, reminders_enabled, mentions_enabled, assignments_enabled, notes_enabled, quiet_hours_start, quiet_hours_end'
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (
      res.error &&
      (res.error.code === '42703' ||
        (res.error.message || '').toLowerCase().includes('notes_enabled'))
    ) {
      res = (await client
        .from('notification_preferences')
        .select(
          'user_id, reminders_enabled, mentions_enabled, assignments_enabled, quiet_hours_start, quiet_hours_end'
        )
        .eq('user_id', userId)
        .maybeSingle()) as typeof res;
    }

    if (res.error || !res.data) {
      return { preferences: { ...DEFAULT_PREFS, user_id: userId } };
    }

    const row = res.data as Record<string, unknown>;
    const trimTime = (t: string | null) => (t ? t.slice(0, 5) : null);
    return {
      preferences: {
        user_id: row.user_id as string,
        reminders_enabled: Boolean(row.reminders_enabled),
        mentions_enabled: Boolean(row.mentions_enabled),
        assignments_enabled: Boolean(row.assignments_enabled),
        notes_enabled: row.notes_enabled === undefined ? true : Boolean(row.notes_enabled),
        quiet_hours_start: trimTime((row.quiet_hours_start as string | null) ?? null),
        quiet_hours_end: trimTime((row.quiet_hours_end as string | null) ?? null),
      },
    };
  },

  async updateNotificationPreferences(
    patch: Partial<NotificationPreferences>
  ): Promise<{ preferences: NotificationPreferences }> {
    const client = getClient();
    const userId = await getVerifiedAuthUserId();
    if (!userId) throw new Error('يرجى تسجيل الدخول أولاً.');

    const current = (await supabaseApi.getNotificationPreferences()).preferences;
    const next: NotificationPreferences = {
      user_id: userId,
      reminders_enabled: patch.reminders_enabled ?? current.reminders_enabled,
      mentions_enabled: patch.mentions_enabled ?? current.mentions_enabled,
      assignments_enabled: patch.assignments_enabled ?? current.assignments_enabled,
      notes_enabled: patch.notes_enabled ?? current.notes_enabled,
      quiet_hours_start:
        patch.quiet_hours_start !== undefined
          ? patch.quiet_hours_start || null
          : current.quiet_hours_start,
      quiet_hours_end:
        patch.quiet_hours_end !== undefined
          ? patch.quiet_hours_end || null
          : current.quiet_hours_end,
    };

    let { error } = await client.from('notification_preferences').upsert(
      {
        user_id: userId,
        reminders_enabled: next.reminders_enabled,
        mentions_enabled: next.mentions_enabled,
        assignments_enabled: next.assignments_enabled,
        notes_enabled: next.notes_enabled,
        quiet_hours_start: next.quiet_hours_start,
        quiet_hours_end: next.quiet_hours_end,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );

    if (
      error &&
      (error.code === '42703' || (error.message || '').toLowerCase().includes('notes_enabled'))
    ) {
      const retry = await client.from('notification_preferences').upsert(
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
      error = retry.error;
    }

    if (error) throw translateSupabaseError(error);
    return { preferences: next };
  },

  async bindMemberIdentity(memberId: number | null): Promise<{ ok: boolean }> {
    const client = getClient();
    const { error } = await client.rpc('bind_member_to_current_user', {
      p_member_id: memberId,
    });
    if (error) throw translateSupabaseError(error);
    invalidateMetadataCache();
    return { ok: true };
  },

  async getMyBoundMemberId(): Promise<number | null> {
    const client = getClient();
    const userId = await getVerifiedAuthUserId();
    if (!userId) return null;

    const { data, error } = await client
      .from('members')
      .select('id')
      .eq('auth_user_id', userId)
      .maybeSingle();
    if (error || !data) return null;
    return Number(data.id);
  },

  // ---------------------------------------------------------------------------
  // Audit Logs (Read-Only for members, Master Admin Audit Drawer)
  // ---------------------------------------------------------------------------
  async getAdminAuditLogs(): Promise<{
    actions: AdminActionRecord[];
    statusLogs: TaskStatusLogRecord[];
    profiles: UserProfile[];
    members: Member[];
  }> {
    const client = getClient();
    const [actionsRes, statusRes, profiles, members] = await Promise.all([
      client
        .from('admin_actions')
        .select('id, master_user_id, task_id, task_ref_id, action, old_values, new_values, created_at')
        .order('created_at', { ascending: false })
        .limit(80),
      client
        .from('task_status_log')
        .select('id, task_id, log_date, user_id, old_status, new_status, is_admin_override, created_at')
        .order('created_at', { ascending: false })
        .limit(80),
      fetchProfiles(),
      fetchMembers(),
    ]);

    return {
      actions: actionsRes.error ? [] : ((actionsRes.data ?? []) as AdminActionRecord[]),
      statusLogs: statusRes.error ? [] : ((statusRes.data ?? []) as TaskStatusLogRecord[]),
      profiles,
      members,
    };
  },
};
