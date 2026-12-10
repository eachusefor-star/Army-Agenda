import { cairoToday, isValidIsoDate } from '../shared/cairoTime';
import type { DisplayStatusKey } from '../shared/statusLabels';
import type { DayDataResponse, NoteItem, TaskType } from '../shared/types';
import type { AuthStatusResponse } from './api';

export type ActiveTab =
  | 'dean'
  | 'daily'
  | 'sudden'
  | 'notes'
  | 'report'
  | 'history'
  | 'commitments';

/**
 * Default main screen when opening the app fresh (when there is no active
 * sessionStorage navigation state or notification deep link).
 * Change this single constant to 'notes' or 'dean' to switch the default landing tab.
 */
export const DEFAULT_MAIN_TAB: ActiveTab = 'daily';

export type DailySortMode = 'time' | 'recent_done' | 'name';

export interface DailyFilterSessionState {
  statusFilter: 'all' | DisplayStatusKey;
  memberScope: 'all' | number | null;
  generalOnly: boolean;
  taskTypeFilter: 'all' | TaskType;
}

export interface DeanFilterSessionState {
  statusFilter: 'all' | DisplayStatusKey;
}

export interface NavSessionState {
  userId: string | null;
  activeTab: ActiveTab;
  dailySelectedDate: string;
  deanSelectedDate: string;
  dailyFilters?: DailyFilterSessionState;
  suddenFilters?: DailyFilterSessionState;
  deanFilters?: DeanFilterSessionState;
}

interface StartupCacheSnapshot {
  userId: string;
  savedAt: number;
  authStatus?: AuthStatusResponse;
  days?: Record<string, DayDataResponse>;
  notes?: { notes: NoteItem[] };
  noteReadState?: { last_read_at: string | null };
}

export const DAILY_SORT_STORAGE_KEY = 'agenda-daily-sort-v1';
const STARTUP_CACHE_KEY = 'agenda-startup-cache-v1';
const NAV_SESSION_KEY = 'agenda-nav-session-v1';
const STARTUP_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CACHED_DAYS = 2;

const VALID_TABS = new Set<ActiveTab>([
  'dean',
  'daily',
  'sudden',
  'notes',
  'report',
  'history',
  'commitments',
]);
const VALID_STATUS_FILTERS = new Set<string>(['all', 'todo', 'doing', 'done', 'cancelled', 'overdue']);
const VALID_TASK_TYPES = new Set<string>(['all', 'routine', 'sudden']);

// -----------------------------------------------------------------------------
// Device Sort Preference (persisted in localStorage, preserved across logouts)
// -----------------------------------------------------------------------------
export function readDailySortMode(): DailySortMode {
  if (typeof window === 'undefined') return 'time';
  try {
    const raw = window.localStorage.getItem(DAILY_SORT_STORAGE_KEY);
    if (raw === 'time' || raw === 'recent_done' || raw === 'name') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'time';
}

export function writeDailySortMode(mode: DailySortMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DAILY_SORT_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

// -----------------------------------------------------------------------------
// Synchronous Local Supabase Session User ID Guard (Read-Only Cache Key Guard)
// Never trusted for authorization — only ensures cached UI snapshots belong to
// the currently signed-in local Supabase session and never bleed across users.
// -----------------------------------------------------------------------------
export function getLocalSupabaseUserId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith('sb-') || !key.endsWith('-auth-token')) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as {
        user?: { id?: unknown };
        currentSession?: { user?: { id?: unknown } };
      };
      const uid = parsed?.user?.id ?? parsed?.currentSession?.user?.id;
      if (typeof uid === 'string' && uid.length > 0) {
        return uid;
      }
    }
  } catch {
    // ignore storage / parse errors
  }
  return null;
}

// -----------------------------------------------------------------------------
// User-Scoped Startup Data Cache (instant render + background refresh)
// Automatically wiped on logout because it is NOT in PRESERVED_UI_STORAGE_KEYS.
// -----------------------------------------------------------------------------
export function readStartupCache(expectedUserId?: string | null): StartupCacheSnapshot | null {
  if (typeof window === 'undefined') return null;
  const uid = expectedUserId ?? getLocalSupabaseUserId();
  if (!uid) return null;

  try {
    const raw = window.localStorage.getItem(STARTUP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StartupCacheSnapshot;
    if (!parsed || typeof parsed !== 'object' || parsed.userId !== uid) {
      return null;
    }
    if (typeof parsed.savedAt !== 'number' || Date.now() - parsed.savedAt > STARTUP_CACHE_MAX_AGE_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function updateStartupCache(
  userId: string,
  updater: (prev: StartupCacheSnapshot) => StartupCacheSnapshot
): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const existing = readStartupCache(userId) ?? {
      userId,
      savedAt: Date.now(),
    };
    const next = updater(existing);
    next.userId = userId;
    next.savedAt = Date.now();
    window.localStorage.setItem(STARTUP_CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota / storage errors
  }
}

export function writeStartupAuth(userId: string, authStatus: AuthStatusResponse): void {
  if (!authStatus.authenticated || authStatus.userId !== userId) return;
  updateStartupCache(userId, (prev) => ({
    ...prev,
    authStatus,
  }));
}

export function writeStartupDay(userId: string, date: string, dayData: DayDataResponse): void {
  updateStartupCache(userId, (prev) => {
    const prevDays = prev.days ?? {};
    const nextDays: Record<string, DayDataResponse> = { [date]: dayData };
    // Keep at most MAX_CACHED_DAYS entries to keep localStorage lightweight
    for (const [k, v] of Object.entries(prevDays)) {
      if (k === date) continue;
      if (Object.keys(nextDays).length >= MAX_CACHED_DAYS) break;
      nextDays[k] = v;
    }
    return {
      ...prev,
      days: nextDays,
    };
  });
}

export function writeStartupNotes(userId: string, notesData: { notes: NoteItem[] }): void {
  updateStartupCache(userId, (prev) => ({
    ...prev,
    // Keep latest 80 notes in startup cache so storage stays compact
    notes: { notes: notesData.notes.slice(-80) },
  }));
}

export function writeStartupNoteReadState(
  userId: string,
  noteReadState: { last_read_at: string | null }
): void {
  updateStartupCache(userId, (prev) => ({
    ...prev,
    noteReadState,
  }));
}

export function clearStartupCache(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STARTUP_CACHE_KEY);
  } catch {
    // ignore
  }
}

// -----------------------------------------------------------------------------
// Session Navigation & Filter Persistence (sessionStorage — survives refresh,
// cleared automatically on app/tab close and explicitly cleared on logout)
// -----------------------------------------------------------------------------
function sanitizeDateForSession(candidate: unknown, today: string): string {
  if (typeof candidate !== 'string' || !isValidIsoDate(candidate)) {
    return today;
  }
  // If stored date is older than current Cairo work day, reset to today
  return candidate < today ? today : candidate;
}

export function readNavSessionState(expectedUserId?: string | null): NavSessionState | null {
  if (typeof window === 'undefined') return null;
  const activeUid = expectedUserId !== undefined ? expectedUserId : getLocalSupabaseUserId();

  try {
    const raw = window.sessionStorage.getItem(NAV_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NavSessionState>;
    if (!parsed || typeof parsed !== 'object') return null;

    // Never restore state across different users
    if (parsed.userId && activeUid && parsed.userId !== activeUid) {
      window.sessionStorage.removeItem(NAV_SESSION_KEY);
      return null;
    }
    if (parsed.userId && !activeUid) {
      window.sessionStorage.removeItem(NAV_SESSION_KEY);
      return null;
    }

    const today = cairoToday();
    const activeTab: ActiveTab =
      typeof parsed.activeTab === 'string' && VALID_TABS.has(parsed.activeTab as ActiveTab)
        ? (parsed.activeTab as ActiveTab)
        : DEFAULT_MAIN_TAB;

    const sanitizeDailyFilters = (
      rawFilters?: Partial<DailyFilterSessionState>
    ): DailyFilterSessionState | undefined =>
      rawFilters
        ? {
            statusFilter: VALID_STATUS_FILTERS.has(String(rawFilters.statusFilter))
              ? (rawFilters.statusFilter as DailyFilterSessionState['statusFilter'])
              : 'all',
            memberScope:
              rawFilters.memberScope === 'all' || typeof rawFilters.memberScope === 'number'
                ? rawFilters.memberScope
                : null,
            generalOnly: Boolean(rawFilters.generalOnly),
            taskTypeFilter: VALID_TASK_TYPES.has(String(rawFilters.taskTypeFilter))
              ? (rawFilters.taskTypeFilter as DailyFilterSessionState['taskTypeFilter'])
              : 'all',
          }
        : undefined;

    const dailyFilters = sanitizeDailyFilters(parsed.dailyFilters);
    const suddenFilters = sanitizeDailyFilters(parsed.suddenFilters);

    const deanFilters: DeanFilterSessionState | undefined = parsed.deanFilters
      ? {
          statusFilter: VALID_STATUS_FILTERS.has(String(parsed.deanFilters.statusFilter))
            ? parsed.deanFilters.statusFilter
            : 'all',
        }
      : undefined;

    return {
      userId: typeof parsed.userId === 'string' ? parsed.userId : null,
      activeTab,
      dailySelectedDate: sanitizeDateForSession(parsed.dailySelectedDate, today),
      deanSelectedDate: sanitizeDateForSession(parsed.deanSelectedDate, today),
      dailyFilters,
      suddenFilters,
      deanFilters,
    };
  } catch {
    return null;
  }
}

export function writeNavSessionState(patch: Partial<NavSessionState>): void {
  if (typeof window === 'undefined') return;
  try {
    const today = cairoToday();
    const current = readNavSessionState(patch.userId ?? undefined) ?? {
      userId: getLocalSupabaseUserId(),
      activeTab: DEFAULT_MAIN_TAB,
      dailySelectedDate: today,
      deanSelectedDate: today,
    };
    const next: NavSessionState = {
      ...current,
      ...patch,
      userId: patch.userId !== undefined ? patch.userId : current.userId,
    };
    window.sessionStorage.setItem(NAV_SESSION_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function clearNavSessionState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(NAV_SESSION_KEY);
  } catch {
    // ignore
  }
}
