import { cairoToday, shiftIsoDate } from '../shared/cairoTime';
import {
  findNextMatchingDate,
  matchesRepeatDay,
  normalizeRepeatDays,
} from '../shared/repeatDays';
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
  type TaskType,
  type UserProfile,
  type UserRole,
  type WeeklyCommitment,
  type YesterdayReportResponse,
} from '../shared/types';
import type { AuthStatusResponse } from './api';
import { triggerServerNotificationEvent } from './pushClient';
import { isSupabaseEnabled, supabase } from './supabase';

// Strictly non-identity UI preferences preserved across logouts
const PRESERVED_UI_STORAGE_KEYS = new Set([
  'agenda-theme',
  'agenda-theme-preference',
  'agenda-status-locale',
  'agenda-status-label-locale',
  'agenda-daily-sort-v1',
  'agenda-weekly-pdf-template',
  'agenda-weekly-pdf-options',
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

  // 5. Ask active Service Worker to prune any legacy caches while preserving
  //    the active static shell cache (sw.js strictly never caches API/Supabase data,
  //    and keeping static JS/CSS chunks avoids post-logout blank screens on mobile).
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
  if (msg.includes('NOTE_ALREADY_CONVERTED')) {
    return new Error('تم تحويل هذه الملاحظة إلى مهمة بالفعل.');
  }
  if (msg.includes('PAST_DAY_READ_ONLY')) {
    return new Error('الأيام السابقة للعرض فقط ولا يمكن تعديلها إلا بصلاحية الـ Master.');
  }
  if (msg.includes('REASON_NOT_ALLOWED')) {
    return new Error('يمكن للمسؤول عن المهمة المتأخرة أو المرحّلة أو الـ Master فقط إضافة سبب.');
  }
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
  task_type?: TaskType;
  is_general?: boolean;
  work_date?: string | null;
  repeat_days?: number[] | null;
}

interface JoinedTaskLogRow {
  task_id: string;
  log_date: string;
  list: TaskListType;
  title_snapshot: string;
  owner_id: number | null;
  status: TaskStatus;
  task_type?: TaskType;
  is_general?: boolean;
  carried_from?: string | null;
  due_at?: string | null;
  notified_assignee_at?: string | null;
  notified_team_at?: string | null;
  reason_note?: string | null;
  reason_by?: string | null;
  reason_at?: string | null;
  done_by: number | null;
  done_at: string | null;
  completed_by?: string | null;
  completed_at?: string | null;
  tasks: JoinedTaskMeta | JoinedTaskMeta[] | null;
}

const FULL_TASK_LOG_SELECT =
  'task_id, log_date, list, title_snapshot, owner_id, status, task_type, is_general, carried_from, due_at, notified_assignee_at, notified_team_at, reason_note, reason_by, reason_at, done_by, done_at, completed_by, completed_at, tasks(position, is_active, remind_at, reminder_sent_at, reopened_by_admin_at, reopened_by_admin_user_id, task_type, is_general, work_date, repeat_days)';

const V13_TASK_LOG_SELECT =
  'task_id, log_date, list, title_snapshot, owner_id, status, task_type, is_general, carried_from, due_at, notified_assignee_at, notified_team_at, reason_note, reason_by, reason_at, done_by, done_at, completed_by, completed_at, tasks(position, is_active, remind_at, reminder_sent_at, reopened_by_admin_at, reopened_by_admin_user_id, task_type, is_general, work_date)';

const LEGACY_TASK_LOG_SELECT =
  'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, completed_by, tasks(position, is_active, remind_at, reminder_sent_at, completed_by, completed_at, reopened_by_admin_at, reopened_by_admin_user_id)';

function mapJoinedLog(row: JoinedTaskLogRow): TaskLogItem {
  const taskMeta = Array.isArray(row.tasks) ? row.tasks[0] : row.tasks;
  // Same-day lock: completion belongs strictly to this day's task_log row
  const completedBy = row.status === 'done' ? (row.completed_by ?? null) : null;
  const completedAt = row.status === 'done' ? (row.completed_at ?? row.done_at ?? null) : null;
  return {
    task_id: row.task_id,
    log_date: row.log_date,
    list: row.list,
    title_snapshot: row.title_snapshot,
    owner_id: row.is_general ? null : row.owner_id,
    status: row.status,
    task_type: row.task_type ?? taskMeta?.task_type ?? 'routine',
    is_general: Boolean(row.is_general ?? taskMeta?.is_general ?? false),
    work_date: taskMeta?.work_date ?? null,
    repeat_days: normalizeRepeatDays(taskMeta?.repeat_days),
    carried_from: row.carried_from ?? null,
    due_at: row.due_at ?? taskMeta?.remind_at ?? null,
    notified_assignee_at: row.notified_assignee_at ?? null,
    notified_team_at: row.notified_team_at ?? null,
    reason_note: row.reason_note ?? null,
    reason_by: row.reason_by ?? null,
    reason_at: row.reason_at ?? null,
    done_by: row.done_by,
    done_at: row.done_at,
    completed_by: completedBy,
    completed_at: completedAt,
    reopened_by_admin_at: taskMeta?.reopened_by_admin_at ?? null,
    reopened_by_admin_user_id: taskMeta?.reopened_by_admin_user_id ?? null,
    position: taskMeta?.position ?? 9999,
    is_active: taskMeta?.is_active ?? false,
    remind_at: row.due_at ?? taskMeta?.remind_at ?? null,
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

let membersCache: { userId: string; data: Member[]; expiresAt: number } | null = null;
let profilesCache: { userId: string; data: UserProfile[]; expiresAt: number } | null = null;

// Cached DB schema capability so missing-column fallbacks never pay an extra failed round-trip on every query/write
type TasksSchemaLevel = 'v14' | 'v13' | 'legacy';
let tasksSchemaLevel: TasksSchemaLevel = 'v14';
let convertNoteRpcSupportsRepeatDays = true;

function getCurrentTaskLogSelect(): string {
  if (tasksSchemaLevel === 'v14') return FULL_TASK_LOG_SELECT;
  if (tasksSchemaLevel === 'v13') return V13_TASK_LOG_SELECT;
  return LEGACY_TASK_LOG_SELECT;
}

function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

function fireNotificationEventAsync(
  payload: Parameters<typeof triggerServerNotificationEvent>[0]
): void {
  void triggerServerNotificationEvent(payload).catch(() => {
    // Non-blocking background push notification dispatch
  });
}

export function invalidateMetadataCache(): void {
  membersCache = null;
  profilesCache = null;
}

export function clearSessionRuntimeCaches(): void {
  verifiedUserCache = null;
  verifiedUserInFlight = null;
  membersCache = null;
  profilesCache = null;
  tasksSchemaLevel = 'v14';
  convertNoteRpcSupportsRepeatDays = true;
}

/**
 * Primes the short-lived per-token verified user cache immediately after a live
 * Supabase Auth sign-in/sign-up response so the post-login `getAuthStatus()`
 * call doesn't wait on or race with a redundant `getUser()` roundtrip.
 */
export function primeVerifiedSession(
  accessToken: string | null | undefined,
  user: { id: string; email?: string | null } | null | undefined
): void {
  if (!accessToken || !user?.id) return;
  verifiedUserInFlight = null;
  verifiedUserCache = {
    accessToken,
    user: { id: user.id, email: user.email ?? null },
    expiresAt: Date.now() + 15_000,
  };
}

function isRetryableAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; status?: number; message?: string };
  if (err.name === 'AuthRetryableFetchError') return true;
  if (typeof err.status === 'number' && (err.status === 0 || err.status >= 500)) return true;
  const msg = (err.message ?? '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('timeout')
  );
}

/**
 * Always resolves the current user by verifying the JWT with Supabase Auth (`getUser()`),
 * NEVER trusting unverified cached sessions. Deduplicates concurrent calls and caches the
 * live verification result strictly keyed by the exact `access_token` for 15 seconds.
 * Throws on transient network/server errors instead of silently logging the user out.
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

  const AUTH_VERIFY_TIMEOUT_MS = 12_000;
  const promise = new Promise<Awaited<ReturnType<typeof client.auth.getUser>>>(
    (resolve, reject) => {
      const timer = window.setTimeout(() => {
        const timeoutErr = new Error('انتهت مهلة التحقق من الجلسة، يرجى التحقق من الاتصال.');
        timeoutErr.name = 'AuthRetryableFetchError';
        reject(timeoutErr);
      }, AUTH_VERIFY_TIMEOUT_MS);

      client.auth
        .getUser()
        .then((res) => {
          window.clearTimeout(timer);
          resolve(res);
        })
        .catch((err) => {
          window.clearTimeout(timer);
          reject(err);
        });
    }
  )
    .then(({ data, error }) => {
      if (error) {
        if (isRetryableAuthError(error)) {
          throw translateSupabaseError(error);
        }
        verifiedUserCache = null;
        return null;
      }
      if (!data.user) {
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

/**
 * Fast local session user id lookup for scoping in-memory metadata caches
 * on read-only queries (Postgres RLS still verifies the JWT server-side,
 * and `getAuthStatus()` runs live `getUser()` verification in parallel).
 */
async function getLocalSessionUserId(): Promise<string | null> {
  const client = getClient();
  const { data } = await client.auth.getSession();
  return data.session?.user?.id ?? null;
}

async function fetchMembers(
  userId?: string | null,
  options?: { throwOnError?: boolean }
): Promise<Member[]> {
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

  if (options?.throwOnError && error) {
    throw translateSupabaseError(error);
  }

  const fallback = await client.from('members').select('id, name').order('id', { ascending: true });
  if (fallback.error || !fallback.data || fallback.data.length === 0) {
    if (options?.throwOnError && fallback.error) {
      throw translateSupabaseError(fallback.error);
    }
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
        profileName: null,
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
        profileName: null,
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
      fetchMembers(uid, { throwOnError: true }),
    ]);

    const linkedMember = members.find((m) => m.auth_user_id === uid) ?? null;
    const boundMemberId = linkedMember ? Number(linkedMember.id) : null;
    const emailPrefix = email && email.includes('@') ? email.split('@')[0] : null;
    const profileName = linkedMember?.name?.trim() || profileRes?.display_name?.trim() || null;
    const displayName = profileName || emailPrefix;

    return {
      authenticated: true,
      userId: uid,
      email,
      displayName,
      profileName,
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

    // Only clear a prior local session if one actually exists (avoids spurious SIGNED_OUT events)
    const { data: existingSession } = await client.auth.getSession();
    if (existingSession.session) {
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
    }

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

    if (data.session && data.user) {
      primeVerifiedSession(data.session.access_token, data.user);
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

    // Only sign out if a previous local session is actually present (prevents spurious SIGNED_OUT event on fresh login)
    const { data: existingSession } = await client.auth.getSession();
    if (existingSession.session) {
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
    }

    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.session || !data.user) {
      throw translateSupabaseError(error);
    }

    primeVerifiedSession(data.session.access_token, data.user);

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
  // Days & Tasks (Read-only fetch — server pg_cron owns daily rollover)
  // ---------------------------------------------------------------------------
  async getDay(date: string): Promise<DayDataResponse> {
    const client = getClient();
    const today = cairoToday();
    const targetDate = date === 'today' ? today : date;
    const isToday = targetDate === today;
    const isTodayOrFuture = targetDate >= today;
    const uid = await getLocalSessionUserId();

    const [members, profiles, logsRes, deanAssignRes, prevDeanAssignRes] = await Promise.all([
      fetchMembers(uid),
      fetchProfiles(uid),
      client
        .from('task_logs')
        .select(getCurrentTaskLogSelect())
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
      if (tasksSchemaLevel === 'v14' && isMissingColumnError(logsRes.error)) {
        const v13Res = await client
          .from('task_logs')
          .select(V13_TASK_LOG_SELECT)
          .eq('log_date', targetDate);
        if (!v13Res.error) {
          tasksSchemaLevel = 'v13';
          finalLogs = v13Res.data;
        } else {
          const fallbackRes = await client
            .from('task_logs')
            .select(LEGACY_TASK_LOG_SELECT)
            .eq('log_date', targetDate);
          if (!fallbackRes.error) {
            tasksSchemaLevel = 'legacy';
            finalLogs = fallbackRes.data;
          } else {
            const legacyRes = await client
              .from('task_logs')
              .select(
                'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
              )
              .eq('log_date', targetDate);
            if (legacyRes.error) throw translateSupabaseError(legacyRes.error);
            tasksSchemaLevel = 'legacy';
            finalLogs = legacyRes.data;
          }
        }
      } else {
        const fallbackRes = await client
          .from('task_logs')
          .select(LEGACY_TASK_LOG_SELECT)
          .eq('log_date', targetDate);
        if (!fallbackRes.error) {
          tasksSchemaLevel = 'legacy';
          finalLogs = fallbackRes.data;
        } else {
          const legacyRes = await client
            .from('task_logs')
            .select(
              'task_id, log_date, list, title_snapshot, owner_id, status, done_by, done_at, tasks(position, is_active)'
            )
            .eq('log_date', targetDate);
          if (legacyRes.error) throw translateSupabaseError(legacyRes.error);
          tasksSchemaLevel = 'legacy';
          finalLogs = legacyRes.data;
        }
      }
    }

    let mapped = ((finalLogs ?? []) as JoinedTaskLogRow[]).map(mapJoinedLog);
    if (isTodayOrFuture) {
      mapped = mapped.filter(
        (item) => item.is_active && (!item.work_date || item.work_date <= targetDate)
      );
    }
    mapped.sort((a, b) => a.position - b.position || a.title_snapshot.localeCompare(b.title_snapshot, 'ar'));

    const deanItems = mapped.filter((l) => l.list === 'dean');
    const dailyItems = mapped.filter((l) => l.list === 'daily');

    // If today's work day has started but one or both lists have 0 rows yet, check (read-only)
    // whether active routine tasks or yesterday's open carry-over tasks are waiting for server rollover.
    // NEVER generate routine tasks from the client as a fallback.
    let pendingDean = false;
    let pendingDaily = false;
    if (isToday && (deanItems.length === 0 || dailyItems.length === 0)) {
      const yesterday = shiftIsoDate(targetDate, -1);
      const [routineCheck, carryCheck] = await Promise.all([
        (tasksSchemaLevel === 'v14'
          ? client
              .from('tasks')
              .select('list, repeat_days')
              .eq('is_active', true)
              .eq('task_type', 'routine')
              .lte('work_date', targetDate)
          : client
              .from('tasks')
              .select('list')
              .eq('is_active', true)
              .eq('task_type', 'routine')
              .lte('work_date', targetDate)
        ).then(async (r) => {
          if (!r.error) {
            return ((r.data ?? []) as Array<{ list: string; repeat_days?: number[] | null }>).filter(
              (row) => matchesRepeatDay(row.repeat_days, targetDate)
            );
          }
          if (tasksSchemaLevel === 'v14' && isMissingColumnError(r.error)) {
            tasksSchemaLevel = 'v13';
            const v13Routine = await client
              .from('tasks')
              .select('list')
              .eq('is_active', true)
              .eq('task_type', 'routine')
              .lte('work_date', targetDate);
            if (!v13Routine.error) return (v13Routine.data ?? []) as Array<{ list: string }>;
          }
          const fallback = await client.from('tasks').select('list').eq('is_active', true);
          return fallback.error ? [] : ((fallback.data ?? []) as Array<{ list: string }>);
        }),
        client
          .from('task_logs')
          .select('list')
          .eq('log_date', yesterday)
          .in('status', ['todo', 'doing'])
          .or('task_type.eq.sudden,is_general.eq.true')
          .then(
            (r) => (r.error ? [] : ((r.data ?? []) as Array<{ list: string }>)),
            () => []
          ),
      ]);

      const expectedLists = new Set<string>([
        ...routineCheck.map((r) => r.list),
        ...carryCheck.map((r) => r.list),
      ]);
      pendingDean = deanItems.length === 0 && expectedLists.has('dean');
      pendingDaily = dailyItems.length === 0 && expectedLists.has('daily');
    }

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
      dean: deanItems,
      daily: dailyItems,
      rolloverPending: {
        dean: pendingDean,
        daily: pendingDaily,
      },
    };
  },

  async setDeanDayAssignment(
    day: string,
    memberId: number | null
  ): Promise<{ ok: boolean; day: string; member_id: number | null }> {
    const client = getClient();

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
    task_type?: TaskType;
    is_general?: boolean;
    work_date?: string;
    repeat_days?: number[] | null;
  }): Promise<TaskLogItem> {
    const client = getClient();
    const today = cairoToday();
    const targetLogDate = payload.work_date || payload.log_date || today;
    const trimmed = payload.title.trim();
    const remindAt = payload.remind_at && payload.remind_at.trim() ? payload.remind_at.trim() : null;
    const taskType: TaskType = payload.task_type === 'sudden' ? 'sudden' : 'routine';
    const isGeneral = payload.list === 'dean' ? false : Boolean(payload.is_general);
    const repeatDays = normalizeRepeatDays(payload.repeat_days);
    // If custom weekdays are selected and targetLogDate doesn't match, place the first instance on the nearest matching day
    const firstLogDate =
      repeatDays && !matchesRepeatDay(repeatDays, targetLogDate)
        ? findNextMatchingDate(targetLogDate, repeatDays)
        : targetLogDate;

    // Dean tasks and general tasks have NULL owner_id on public.tasks
    const taskOwnerId =
      payload.list === 'dean' || isGeneral ? null : (payload.owner_id ?? 1);

    const { data: posRows } = await client
      .from('tasks')
      .select('position')
      .eq('list', payload.list)
      .eq('is_active', true)
      .order('position', { ascending: false })
      .limit(1);

    const nextPos = posRows && posRows.length > 0 ? Number(posRows[0].position) + 1 : 0;

    let taskRow: { id: string } | null = null;
    const baseInsert = {
      list: payload.list,
      title: trimmed,
      owner_id: taskOwnerId,
      position: nextPos,
      is_active: true,
      remind_at: remindAt,
      reminder_sent_at: null,
    };

    if (tasksSchemaLevel === 'v14') {
      const fullInsert = await client
        .from('tasks')
        .insert({
          ...baseInsert,
          task_type: taskType,
          is_general: isGeneral,
          work_date: targetLogDate,
          repeat_days: repeatDays,
        })
        .select('id')
        .single();

      if (!fullInsert.error && fullInsert.data) {
        taskRow = fullInsert.data as { id: string };
      } else if (isMissingColumnError(fullInsert.error)) {
        tasksSchemaLevel = 'v13';
      } else {
        throw translateSupabaseError(fullInsert.error);
      }
    }

    if (!taskRow && tasksSchemaLevel === 'v13') {
      const v13Insert = await client
        .from('tasks')
        .insert({
          ...baseInsert,
          task_type: taskType,
          is_general: isGeneral,
          work_date: targetLogDate,
        })
        .select('id')
        .single();

      if (!v13Insert.error && v13Insert.data) {
        taskRow = v13Insert.data as { id: string };
      } else if (isMissingColumnError(v13Insert.error)) {
        tasksSchemaLevel = 'legacy';
      } else {
        throw translateSupabaseError(v13Insert.error);
      }
    }

    if (!taskRow) {
      const fallbackInsert = await client
        .from('tasks')
        .insert({
          ...baseInsert,
          owner_id: taskOwnerId ?? (payload.list === 'daily' ? 1 : null),
        })
        .select('id')
        .single();
      if (fallbackInsert.error || !fallbackInsert.data) {
        throw translateSupabaseError(fallbackInsert.error);
      }
      taskRow = fallbackInsert.data as { id: string };
    }

    // Create task_log strictly for firstLogDate (NEVER insert into today if scheduled for a future/other weekday!)
    let createdLogRes =
      tasksSchemaLevel !== 'legacy'
        ? await client
            .from('task_logs')
            .upsert(
              {
                task_id: taskRow.id,
                log_date: firstLogDate,
                list: payload.list,
                title_snapshot: trimmed,
                owner_id: taskOwnerId,
                status: 'todo',
                task_type: taskType,
                is_general: isGeneral,
                due_at: remindAt,
              },
              { onConflict: 'task_id,log_date', ignoreDuplicates: true }
            )
            .select('owner_id')
            .maybeSingle()
        : await client
            .from('task_logs')
            .upsert(
              {
                task_id: taskRow.id,
                log_date: firstLogDate,
                list: payload.list,
                title_snapshot: trimmed,
                owner_id: taskOwnerId ?? (payload.list === 'daily' ? 1 : null),
                status: 'todo',
              },
              { onConflict: 'task_id,log_date', ignoreDuplicates: true }
            )
            .select('owner_id')
            .maybeSingle();

    if (createdLogRes.error && isMissingColumnError(createdLogRes.error)) {
      tasksSchemaLevel = 'legacy';
      createdLogRes = await client
        .from('task_logs')
        .upsert(
          {
            task_id: taskRow.id,
            log_date: firstLogDate,
            list: payload.list,
            title_snapshot: trimmed,
            owner_id: taskOwnerId ?? (payload.list === 'daily' ? 1 : null),
            status: 'todo',
          },
          { onConflict: 'task_id,log_date', ignoreDuplicates: true }
        )
        .select('owner_id')
        .maybeSingle();
    }

    if (createdLogRes.error) throw translateSupabaseError(createdLogRes.error);

    if (payload.list !== 'dean') {
      fireNotificationEventAsync({
        entityType: 'task',
        entityId: taskRow.id,
        action: 'created',
      });
    }

    const resolvedOwnerId =
      createdLogRes.data && createdLogRes.data.owner_id != null
        ? Number(createdLogRes.data.owner_id)
        : taskOwnerId;

    return {
      task_id: taskRow.id,
      log_date: firstLogDate,
      list: payload.list,
      title_snapshot: trimmed,
      owner_id: isGeneral ? null : resolvedOwnerId,
      status: 'todo',
      task_type: taskType,
      is_general: isGeneral,
      work_date: targetLogDate,
      repeat_days: repeatDays,
      carried_from: null,
      due_at: remindAt,
      reason_note: null,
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
    payload: {
      title?: string;
      owner_id?: number | null;
      remind_at?: string | null;
      task_type?: TaskType;
      is_general?: boolean;
      work_date?: string;
      repeat_days?: number[] | null;
    }
  ): Promise<{ ok: boolean }> {
    const client = getClient();
    const { data: existing } = await client
      .from('tasks')
      .select('id, list, title, owner_id, work_date')
      .eq('id', taskId)
      .single();

    const isDeanTask = existing?.list === 'dean';
    const updateBody: Record<string, unknown> = {};
    if (payload.title !== undefined) updateBody.title = payload.title.trim();
    if (payload.task_type !== undefined) updateBody.task_type = payload.task_type;
    if (!isDeanTask && payload.is_general !== undefined) {
      updateBody.is_general = payload.is_general;
      if (payload.is_general) {
        updateBody.owner_id = null;
      }
    }
    if (!isDeanTask && payload.owner_id !== undefined && !payload.is_general) {
      updateBody.owner_id = payload.owner_id;
    }
    if (payload.work_date !== undefined) {
      updateBody.work_date = payload.work_date;
    }
    if (payload.repeat_days !== undefined && tasksSchemaLevel === 'v14') {
      updateBody.repeat_days = normalizeRepeatDays(payload.repeat_days);
    }
    if (tasksSchemaLevel === 'legacy') {
      delete updateBody.task_type;
      delete updateBody.is_general;
      delete updateBody.work_date;
      delete updateBody.repeat_days;
    }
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

    if (error && isMissingColumnError(error) && 'repeat_days' in updateBody) {
      tasksSchemaLevel = 'v13';
      delete updateBody.repeat_days;
      const retryV13 = await client
        .from('tasks')
        .update(updateBody)
        .eq('id', taskId)
        .select('id, list, title, owner_id')
        .single();
      updatedRow = retryV13.data;
      error = retryV13.error;
    }

    if (error && isMissingColumnError(error)) {
      tasksSchemaLevel = 'legacy';
      delete updateBody.task_type;
      delete updateBody.is_general;
      delete updateBody.work_date;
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

    if (updatedRow && updatedRow.list !== 'dean') {
      fireNotificationEventAsync({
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
    return { ok: true };
  },

  async updateLog(
    taskId: string,
    payload: {
      log_date: string;
      status?: TaskStatus;
      done_by?: number | null;
      reason_note?: string | null;
      owner_id?: number | null;
      is_general?: boolean;
      task_type?: TaskType;
      title_snapshot?: string;
    }
  ): Promise<TaskLogItem> {
    const client = getClient();
    const actorUserId = await getLocalSessionUserId();

    const initialExistingRes = await client
      .from('task_logs')
      .select(getCurrentTaskLogSelect())
      .eq('task_id', taskId)
      .eq('log_date', payload.log_date)
      .single();

    let existingData: unknown = initialExistingRes.data;
    let existingError: { message?: string; code?: string } | null = initialExistingRes.error;

    if (existingError && isMissingColumnError(existingError)) {
      const v13Existing =
        tasksSchemaLevel === 'v14'
          ? await client
              .from('task_logs')
              .select(V13_TASK_LOG_SELECT)
              .eq('task_id', taskId)
              .eq('log_date', payload.log_date)
              .single()
          : null;
      if (v13Existing && !v13Existing.error) {
        tasksSchemaLevel = 'v13';
        existingData = v13Existing.data;
        existingError = null;
      } else {
        tasksSchemaLevel = 'legacy';
        const legacyExisting = await client
          .from('task_logs')
          .select(LEGACY_TASK_LOG_SELECT)
          .eq('task_id', taskId)
          .eq('log_date', payload.log_date)
          .single();
        existingData = legacyExisting.data;
        existingError = legacyExisting.error;
      }
    }

    if (existingError || !existingData) {
      throw translateSupabaseError(existingError);
    }
    const current = mapJoinedLog(existingData as JoinedTaskLogRow);
    const nextStatus: TaskStatus = payload.status ?? current.status;

    const patchBody: Record<string, unknown> = {};
    if (payload.status !== undefined) patchBody.status = nextStatus;
    if (payload.reason_note !== undefined) {
      patchBody.reason_note = payload.reason_note ? payload.reason_note.trim() : null;
    }
    if (payload.title_snapshot !== undefined) {
      patchBody.title_snapshot = payload.title_snapshot.trim();
    }
    if (payload.task_type !== undefined) {
      patchBody.task_type = payload.task_type;
    }
    if (payload.is_general !== undefined) {
      patchBody.is_general = payload.is_general;
      if (payload.is_general) patchBody.owner_id = null;
    }
    if (payload.owner_id !== undefined && !payload.is_general) {
      patchBody.owner_id = payload.owner_id;
    }

    // IMPORTANT: Never send completed_by, completed_at, done_at, reason_by, or reason_at.
    // PostgreSQL triggers enforce ownership, Master permissions, and server timestamps.
    const initialUpdatedRes = await client
      .from('task_logs')
      .update(patchBody)
      .eq('task_id', taskId)
      .eq('log_date', payload.log_date)
      .select(getCurrentTaskLogSelect())
      .single();

    let updatedData: unknown = initialUpdatedRes.data;
    let updatedError: { message?: string; code?: string } | null = initialUpdatedRes.error;

    if (updatedError && isMissingColumnError(updatedError)) {
      const v13Updated =
        tasksSchemaLevel === 'v14'
          ? await client
              .from('task_logs')
              .update(patchBody)
              .eq('task_id', taskId)
              .eq('log_date', payload.log_date)
              .select(V13_TASK_LOG_SELECT)
              .single()
          : null;
      if (v13Updated && !v13Updated.error) {
        tasksSchemaLevel = 'v13';
        updatedData = v13Updated.data;
        updatedError = null;
      } else {
        tasksSchemaLevel = 'legacy';
        const legacyUpdated = await client
          .from('task_logs')
          .update({ status: nextStatus })
          .eq('task_id', taskId)
          .eq('log_date', payload.log_date)
          .select(LEGACY_TASK_LOG_SELECT)
          .single();
        updatedData = legacyUpdated.data;
        updatedError = legacyUpdated.error;
      }
    }

    if (updatedError) {
      throw translateSupabaseError(updatedError);
    }

    const mappedUpdated = updatedData
      ? mapJoinedLog(updatedData as JoinedTaskLogRow)
      : {
          ...current,
          status: nextStatus,
        };

    // Targeted notifications for Daily tasks ONLY (Dean Reception is always silent)
    if (current.list !== 'dean') {
      // Targeted notification #1: Someone other than the assignee completed the task -> notify assignee ONLY
      if (current.status !== 'done' && nextStatus === 'done') {
        fireNotificationEventAsync({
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
        fireNotificationEventAsync({
          entityType: 'task',
          entityId: taskId,
          action: 'admin_reopened',
        });
      }
    }

    return mappedUpdated;
  },

  async updateLogReason(
    taskId: string,
    logDate: string,
    reasonNote: string | null
  ): Promise<TaskLogItem> {
    return supabaseApi.updateLog(taskId, {
      log_date: logDate,
      reason_note: reasonNote,
    });
  },

  async moveTaskLogDate(
    taskId: string,
    fromDate: string,
    toDate: string
  ): Promise<{ ok: boolean }> {
    const client = getClient();
    const { error } = await client.rpc('move_task_log_date', {
      p_task_id: taskId,
      p_from_date: fromDate,
      p_to_date: toDate,
    });
    if (error) throw translateSupabaseError(error);
    return { ok: true };
  },

  async convertNoteToTask(payload: {
    noteId: string;
    list: TaskListType;
    title: string;
    task_type: TaskType;
    is_general: boolean;
    owner_id: number | null;
    work_date: string;
    remind_at: string | null;
    repeat_days?: number[] | null;
  }): Promise<{ task_id: string; log_date: string }> {
    const client = getClient();
    const rpcBaseArgs = {
      p_note_id: payload.noteId,
      p_list: payload.list,
      p_title: payload.title.trim(),
      p_task_type: payload.task_type,
      p_is_general: payload.list === 'dean' ? false : payload.is_general,
      p_owner_id:
        payload.list === 'dean' || payload.is_general ? null : (payload.owner_id ?? 1),
      p_work_date: payload.work_date,
      p_due_at: payload.remind_at || null,
    };
    const normalizedRepeat = normalizeRepeatDays(payload.repeat_days);

    let { data, error } = convertNoteRpcSupportsRepeatDays
      ? await client.rpc('convert_note_to_task', {
          ...rpcBaseArgs,
          p_repeat_days: normalizedRepeat,
        })
      : await client.rpc('convert_note_to_task', rpcBaseArgs);

    if (
      convertNoteRpcSupportsRepeatDays &&
      error &&
      (error.code === 'PGRST202' || error.code === '42883')
    ) {
      convertNoteRpcSupportsRepeatDays = false;
      const retry = await client.rpc('convert_note_to_task', rpcBaseArgs);
      data = retry.data;
      error = retry.error;
    }
    if (error) throw translateSupabaseError(error);

    const row = Array.isArray(data) ? data[0] : data;
    const taskId = String(row?.task_id ?? '');
    const logDate = String(row?.log_date ?? payload.work_date);

    if (taskId) {
      fireNotificationEventAsync({
        entityType: 'task',
        entityId: taskId,
        action: 'created',
      });
    }

    return { task_id: taskId, log_date: logDate };
  },

  async getYesterdayReport(date: string): Promise<YesterdayReportResponse> {
    const client = getClient();
    const uid = await getLocalSessionUserId();
    const nextDate = shiftIsoDate(date, 1);

    const [members, profiles, logsRes, nextDayCarriedRes] = await Promise.all([
      fetchMembers(uid),
      fetchProfiles(uid),
      client
        .from('task_logs')
        .select(getCurrentTaskLogSelect())
        .eq('log_date', date),
      client
        .from('task_logs')
        .select('task_id')
        .eq('log_date', nextDate)
        .not('carried_from', 'is', null)
        .then(
          (r) => (r.error ? [] : ((r.data ?? []) as Array<{ task_id: string }>)),
          () => []
        ),
    ]);

    let rows: unknown[] = logsRes.data ?? [];
    if (logsRes.error) {
      if (tasksSchemaLevel === 'v14' && isMissingColumnError(logsRes.error)) {
        const v13 = await client
          .from('task_logs')
          .select(V13_TASK_LOG_SELECT)
          .eq('log_date', date);
        if (!v13.error) {
          tasksSchemaLevel = 'v13';
          rows = v13.data ?? [];
        } else {
          tasksSchemaLevel = 'legacy';
          const fallback = await client
            .from('task_logs')
            .select(LEGACY_TASK_LOG_SELECT)
            .eq('log_date', date);
          if (fallback.error) throw translateSupabaseError(fallback.error);
          rows = fallback.data ?? [];
        }
      } else {
        tasksSchemaLevel = 'legacy';
        const fallback = await client
          .from('task_logs')
          .select(LEGACY_TASK_LOG_SELECT)
          .eq('log_date', date);
        if (fallback.error) throw translateSupabaseError(fallback.error);
        rows = fallback.data ?? [];
      }
    }

    const items = (rows as JoinedTaskLogRow[])
      .map(mapJoinedLog)
      .sort(
        (a, b) =>
          a.list.localeCompare(b.list) ||
          a.position - b.position ||
          a.title_snapshot.localeCompare(b.title_snapshot, 'ar')
      );

    return {
      date,
      members,
      profiles,
      items,
      carriedOverTaskIds: nextDayCarriedRes.map((r) => r.task_id),
    };
  },

  // ---------------------------------------------------------------------------
  // Team Notes Chat Feed (No assignee, newest at bottom, author/master RLS)
  // ---------------------------------------------------------------------------
  async getNotes(): Promise<{ notes: NoteItem[] }> {
    const client = getClient();
    const res = await client
      .from('notes')
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_by_user_id, created_at, edited_at, archived_at, converted_task_id'
      )
      .is('archived_at', null)
      .order('created_at', { ascending: true });

    if (!res.error) {
      return { notes: (res.data ?? []) as NoteItem[] };
    }

    // Graceful fallback if migration 0011 (converted_task_id) has not been applied yet
    const fallback = await client
      .from('notes')
      .select(
        'id, body, type, note_date, is_done, done_at, created_by, created_by_user_id, created_at, edited_at, archived_at'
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

    // Trigger server-side note broadcast (when notifyEveryone is ON) and/or @mention notifications asynchronously
    fireNotificationEventAsync({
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

  // ---------------------------------------------------------------------------
  // Weekly Commitments Schedule (جدول الالتزامات الأسبوعية — real calendar dates)
  // ---------------------------------------------------------------------------
  async getWeeklyCommitments(fromDate: string, toDate: string): Promise<WeeklyCommitment[]> {
    const client = getClient();
    const { data, error } = await client
      .from('weekly_commitments')
      .select('id, commitment_date, commitment_time, title, created_by, created_at, updated_by, updated_at')
      .gte('commitment_date', fromDate)
      .lte('commitment_date', toDate)
      .order('commitment_date', { ascending: true })
      .order('commitment_time', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true });

    if (error) {
      throw translateSupabaseError(error);
    }
    return (data ?? []) as WeeklyCommitment[];
  },

  async createWeeklyCommitment(payload: {
    commitment_date: string;
    commitment_time: string | null;
    title: string;
  }): Promise<WeeklyCommitment> {
    const client = getClient();
    const userId = await getLocalSessionUserId();
    if (!userId) throw new Error('يرجى تسجيل الدخول أولاً.');

    const trimmedTitle = payload.title.replace(/\r\n/g, '\n').trim();
    if (!trimmedTitle) {
      throw new Error('يرجى كتابة نص الالتزام.');
    }

    const { data, error } = await client
      .from('weekly_commitments')
      .insert({
        commitment_date: payload.commitment_date,
        commitment_time: payload.commitment_time || null,
        title: trimmedTitle,
        created_by: userId,
        updated_by: userId,
      })
      .select('id, commitment_date, commitment_time, title, created_by, created_at, updated_by, updated_at')
      .single();

    if (error || !data) {
      throw translateSupabaseError(error);
    }
    return data as WeeklyCommitment;
  },

  async updateWeeklyCommitment(
    id: string,
    patch: {
      commitment_date: string;
      commitment_time: string | null;
      title: string;
    }
  ): Promise<WeeklyCommitment> {
    const client = getClient();
    const userId = await getLocalSessionUserId();
    if (!userId) throw new Error('يرجى تسجيل الدخول أولاً.');

    const trimmedTitle = patch.title.replace(/\r\n/g, '\n').trim();
    if (!trimmedTitle) {
      throw new Error('يرجى كتابة نص الالتزام.');
    }

    const { data, error } = await client
      .from('weekly_commitments')
      .update({
        commitment_date: patch.commitment_date,
        commitment_time: patch.commitment_time || null,
        title: trimmedTitle,
        updated_by: userId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('id, commitment_date, commitment_time, title, created_by, created_at, updated_by, updated_at')
      .single();

    if (error || !data) {
      throw translateSupabaseError(error);
    }
    return data as WeeklyCommitment;
  },

  async deleteWeeklyCommitment(id: string): Promise<{ ok: boolean }> {
    const client = getClient();
    const userId = await getLocalSessionUserId();
    if (!userId) throw new Error('يرجى تسجيل الدخول أولاً.');

    const { error } = await client.from('weekly_commitments').delete().eq('id', id);
    if (error) {
      throw translateSupabaseError(error);
    }
    return { ok: true };
  },
};
