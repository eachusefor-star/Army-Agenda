import type {
  AdminActionRecord,
  DayDataResponse,
  ExportDataResponse,
  HistoryResponse,
  Member,
  NoteItem,
  NoteType,
  NotificationPreferences,
  NotificationRecord,
  TaskListType,
  TaskLogItem,
  TaskStatus,
  TaskStatusLogRecord,
  UserProfile,
  UserRole,
} from '../shared/types';
import { isSupabaseEnabled } from './supabase';
import { supabaseApi } from './supabaseApi';

export const CLIENT_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab-${Math.random().toString(36).slice(2, 11)}`;

const SELECTED_MEMBER_KEY = 'agenda-selected-member-id-v1';

export function getSelectedMemberId(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SELECTED_MEMBER_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 1 && n <= 4 ? n : null;
  } catch {
    return null;
  }
}

export function setSelectedMemberId(memberId: number | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (memberId === null) {
      localStorage.removeItem(SELECTED_MEMBER_KEY);
    } else {
      localStorage.setItem(SELECTED_MEMBER_KEY, String(memberId));
    }
  } catch {
    // ignore
  }
}

// Keep Bearer token strictly in JS memory (never localStorage/sessionStorage)
let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  userId?: string | null;
  email: string | null;
  displayName?: string | null;
  role?: UserRole;
  isMaster?: boolean;
  mode: 'team' | 'preview' | null;
  configured: boolean;
  previewAllowed: boolean;
  hintEmail: string | null;
  missingSupabaseConfig?: boolean;
  supportsIndividualSignUp?: boolean;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  headers.set('X-Client-Id', CLIENT_ID);
  const memberId = getSelectedMemberId();
  if (memberId) {
    headers.set('X-Member-Id', String(memberId));
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    let message = 'حدث خطأ غير متوقع، حاول مرة تانية.';
    try {
      const errBody = (await response.json()) as { error?: string };
      if (errBody?.error) message = errBody.error;
    } catch {
      // ignore json parse error
    }
    const error = new Error(message) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }

  return (await response.json()) as T;
}

const expressApi = {
  // Auth
  getAuthStatus: async (): Promise<AuthStatusResponse> => {
    try {
      const response = await fetch('/api/auth/status', {
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const contentType = response.headers.get('content-type') || '';
      if (!response.ok || !contentType.includes('application/json')) {
        return {
          authenticated: false,
          userId: null,
          email: null,
          mode: null,
          configured: false,
          previewAllowed: false,
          hintEmail: null,
          missingSupabaseConfig: true,
        };
      }
      const data = (await response.json()) as AuthStatusResponse;
      const memberId = getSelectedMemberId() ?? 1;
      const fallbackRole: UserRole = data.role ?? (memberId === 1 ? 'master' : 'member');
      return {
        ...data,
        userId: data.authenticated ? `member-${memberId}` : null,
        role: fallbackRole,
        isMaster: fallbackRole === 'master',
        supportsIndividualSignUp: false,
      };
    } catch {
      return {
        authenticated: false,
        userId: null,
        email: null,
        displayName: null,
        role: 'member',
        isMaster: false,
        mode: null,
        configured: false,
        previewAllowed: false,
        hintEmail: null,
        missingSupabaseConfig: true,
        supportsIndividualSignUp: false,
      };
    }
  },
  setupTeam: (email: string, password: string) =>
    apiFetch<{ ok: boolean; email: string; mode: 'team'; token: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  signUp: async (payload: {
    email: string;
    password: string;
    memberId?: number | null;
    displayName?: string;
  }) => {
    const res = await apiFetch<{ ok: boolean; email: string; mode: 'team'; token: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email: payload.email, password: payload.password }),
      }
    );
    return { ...res, needsEmailConfirmation: false };
  },
  login: (email: string, password: string) =>
    apiFetch<{ ok: boolean; email: string; mode: 'team'; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  previewLogin: () =>
    apiFetch<{ ok: boolean; email: string; mode: 'preview'; token: string }>('/api/auth/preview', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  logout: () =>
    apiFetch<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  // Days & Tasks
  ensureDayLogs: (date: string) =>
    apiFetch<{ date: string; inserted: number }>('/api/days/ensure', {
      method: 'POST',
      body: JSON.stringify({ date }),
    }),
  getDay: (date: string) => apiFetch<DayDataResponse>(`/api/days/${encodeURIComponent(date)}`),
  createTask: (payload: {
    list: TaskListType;
    title: string;
    owner_id: number;
    remind_at?: string | null;
  }) =>
    apiFetch<TaskLogItem>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ ...payload, clientId: CLIENT_ID }),
    }),
  updateTask: (
    taskId: string,
    payload: { title?: string; owner_id?: number; remind_at?: string | null }
  ) =>
    apiFetch<{ ok: boolean }>(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...payload, clientId: CLIENT_ID }),
    }),
  reorderTasks: (list: TaskListType, orderedIds: string[]) =>
    apiFetch<{ ok: boolean }>('/api/tasks/reorder', {
      method: 'PATCH',
      body: JSON.stringify({ list, orderedIds, clientId: CLIENT_ID }),
    }),
  deleteTask: (taskId: string) =>
    apiFetch<{ ok: boolean }>(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: 'DELETE',
    }),
  restoreTask: (taskId: string) =>
    apiFetch<{ ok: boolean }>(`/api/tasks/${encodeURIComponent(taskId)}/restore`, {
      method: 'POST',
      body: JSON.stringify({ clientId: CLIENT_ID }),
    }),
  updateLog: (
    taskId: string,
    payload: { log_date: string; status?: TaskStatus; done_by?: number | null }
  ) =>
    apiFetch<TaskLogItem>(`/api/logs/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...payload, clientId: CLIENT_ID }),
    }),

  // Notes
  getNotes: () => apiFetch<{ notes: NoteItem[] }>('/api/notes'),
  createNote: (payload: {
    body: string;
    type?: NoteType | null;
    note_date?: string | null;
    created_by?: number | null;
    remind_at?: string | null;
  }) =>
    apiFetch<NoteItem>('/api/notes', {
      method: 'POST',
      body: JSON.stringify({ ...payload, clientId: CLIENT_ID }),
    }),
  updateNote: (
    noteId: string,
    payload: {
      body?: string;
      type?: NoteType | null;
      note_date?: string | null;
      is_done?: boolean;
      remind_at?: string | null;
    }
  ) =>
    apiFetch<NoteItem>(`/api/notes/${encodeURIComponent(noteId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...payload, clientId: CLIENT_ID }),
    }),
  archiveNote: (noteId: string) =>
    apiFetch<{ ok: boolean }>(`/api/notes/${encodeURIComponent(noteId)}`, {
      method: 'DELETE',
    }),
  restoreNote: (noteId: string) =>
    apiFetch<{ ok: boolean }>(`/api/notes/${encodeURIComponent(noteId)}/restore`, {
      method: 'POST',
      body: JSON.stringify({ clientId: CLIENT_ID }),
    }),

  // History & Export
  getHistory: (date: string) =>
    apiFetch<HistoryResponse>(`/api/history?date=${encodeURIComponent(date)}`),
  getExportData: (from: string, to: string) =>
    apiFetch<ExportDataResponse>(
      `/api/export?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    ),

  // Notifications Center & Preferences
  getNotifications: () => apiFetch<{ notifications: NotificationRecord[] }>('/api/notifications'),
  markNotificationRead: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    }),
  markAllNotificationsRead: () =>
    apiFetch<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),
  getNotificationPreferences: () =>
    apiFetch<{ preferences: NotificationPreferences }>('/api/notifications/preferences'),
  updateNotificationPreferences: (patch: Partial<NotificationPreferences>) =>
    apiFetch<{ preferences: NotificationPreferences }>('/api/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  bindMemberIdentity: async (memberId: number | null) => {
    setSelectedMemberId(memberId);
    return { ok: true };
  },
  getMyBoundMemberId: async (): Promise<number | null> => getSelectedMemberId(),
  getAdminAuditLogs: () =>
    apiFetch<{
      actions: AdminActionRecord[];
      statusLogs: TaskStatusLogRecord[];
      profiles: UserProfile[];
      members: Member[];
    }>('/api/audit-logs'),
};

// Automatically uses Supabase when VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY are configured,
// and falls back seamlessly to the local Express backend otherwise.
export const api = isSupabaseEnabled ? supabaseApi : expressApi;
