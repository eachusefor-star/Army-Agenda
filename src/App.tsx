import {
  QueryClient,
  QueryClientProvider,
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  AlertCircle,
  Bell,
  BellRing,
  CalendarClock,
  CalendarRange,
  CheckSquare,
  ClipboardCheck,
  GraduationCap,
  Languages,
  LogOut,
  Menu,
  Mic,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  StickyNote,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { Toaster, toast } from 'sonner';
import { AuthGate } from './components/AuthGate';
import { BottomSheet } from './components/BottomSheet';
import { ChecklistView } from './components/ChecklistView';
import { MemberLinkGate } from './components/MemberLinkGate';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { ProgressRing } from './components/ProgressRing';
import { AppShellSkeleton, SkeletonCards } from './components/SkeletonCards';
import { StatusLabelText } from './components/StatusBadge';
import type { WelcomeIdentity } from './components/WelcomeOverlay';
import { useCairoMidnight } from './hooks/useCairoMidnight';
import { useNotifications } from './hooks/useNotifications';
import {
  findNextMatchingDate,
  matchesRepeatDay,
  normalizeRepeatDays,
} from './shared/repeatDays';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { useTheme } from './hooks/useTheme';
import { api, type AuthStatusResponse } from './lib/api';
import {
  DEFAULT_MAIN_TAB,
  clearNavSessionState,
  clearStartupCache,
  getLocalSupabaseUserId,
  readNavSessionState,
  readStartupCache,
  writeNavSessionState,
  writeStartupAuth,
  writeStartupDay,
  writeStartupNoteReadState,
  writeStartupNotes,
  type ActiveTab,
} from './lib/startupCache';
import { isSupabaseEnabled, supabase } from './lib/supabase';
import { clearSessionRuntimeCaches, primeVerifiedSession } from './lib/supabaseApi';
import {
  applyPendingAppUpdate,
  isChunkLoadError,
  onAppUpdateAvailable,
  recoverFromChunkErrorOnce,
} from './lib/swUpdate';
import {
  cairoToday,
  formatArabicDate,
  formatArabicShortDate,
  isValidIsoDate,
  shiftIsoDate,
  toArabicNumber,
} from './shared/cairoTime';
import { StatusLabelProvider, useStatusLabels } from './shared/statusLabels';
import {
  MEMBER_STYLES,
  getMemberName,
  resolveUserDisplayName,
  type DayDataResponse,
  type NoteItem,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
  type TaskType,
} from './shared/types';

import type { VoiceSourceContext } from './shared/voiceSchema';

/**
 * Wraps React.lazy so stale hashed JS chunks after a new deploy automatically
 * trigger a single clean reload instead of crashing with a blank screen.
 */
function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(() =>
    factory().catch((err) => {
      if (isChunkLoadError(err) && recoverFromChunkErrorOnce()) {
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    })
  );
}

// Lazy-load secondary views & modal sheets (AuthGate & MemberLinkGate are static so logout never needs a network chunk)
const DeanDayHeader = lazyWithRetry(() =>
  import('./components/DeanDayHeader').then((m) => ({ default: m.DeanDayHeader }))
);
const NotesView = lazyWithRetry(() =>
  import('./components/NotesView').then((m) => ({ default: m.NotesView }))
);
const TaskFormSheet = lazyWithRetry(() =>
  import('./components/TaskFormSheet').then((m) => ({ default: m.TaskFormSheet }))
);
const WelcomeOverlay = lazyWithRetry(() =>
  import('./components/WelcomeOverlay').then((m) => ({ default: m.WelcomeOverlay }))
);
const HistoryExportView = lazyWithRetry(() =>
  import('./components/HistoryExportView').then((m) => ({ default: m.HistoryExportView }))
);
const YesterdayReportView = lazyWithRetry(() =>
  import('./components/YesterdayReportView').then((m) => ({ default: m.YesterdayReportView }))
);
const WeeklyCommitmentsView = lazyWithRetry(() =>
  import('./components/WeeklyCommitmentsView').then((m) => ({ default: m.WeeklyCommitmentsView }))
);
const NotificationSheet = lazyWithRetry(() =>
  import('./components/NotificationPopover').then((m) => ({ default: m.NotificationSheet }))
);
const AdminAuditSheet = lazyWithRetry(() =>
  import('./components/AdminAuditSheet').then((m) => ({ default: m.AdminAuditSheet }))
);
const VoiceInputSheet = lazyWithRetry(() =>
  import('./components/VoiceInputSheet').then((m) => ({ default: m.VoiceInputSheet }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <StatusLabelProvider>
        <MotionConfig reducedMotion="user">
          <div className="app-wallpaper-layer no-print" aria-hidden="true" />
          <div className="relative z-10 min-h-dvh">
            <AgendaApp />
          </div>
          <Toaster
            dir="rtl"
            position="bottom-center"
            richColors
            closeButton
            toastOptions={{
              className: 'font-sans rounded-2xl',
            }}
          />
        </MotionConfig>
      </StatusLabelProvider>
    </QueryClientProvider>
  );
}

function getInitialTabFromUrlOrSession(sessionTab?: ActiveTab): ActiveTab {
  if (typeof window === 'undefined') return DEFAULT_MAIN_TAB;
  const params = new URLSearchParams(window.location.search);
  const noteParam = params.get('note');
  if (noteParam && UUID_REGEX.test(noteParam)) {
    return 'notes';
  }
  const param = params.get('tab');
  if (
    param === 'dean' ||
    param === 'daily' ||
    param === 'sudden' ||
    param === 'notes' ||
    param === 'report' ||
    param === 'history' ||
    param === 'commitments'
  ) {
    return param;
  }
  return sessionTab ?? DEFAULT_MAIN_TAB;
}

function getInitialDateFromUrlOrSession(
  expectedTab: 'dean' | 'daily',
  sessionDate?: string
): string {
  const fallback = sessionDate && isValidIsoDate(sessionDate) ? sessionDate : cairoToday();
  if (typeof window === 'undefined') return fallback;
  const params = new URLSearchParams(window.location.search);
  const tabParam = params.get('tab');
  if (tabParam && tabParam !== expectedTab) {
    return fallback;
  }
  const param = params.get('day');
  if (param && isValidIsoDate(param)) {
    return param;
  }
  return fallback;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getInitialNoteIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('note');
  return param && UUID_REGEX.test(param) ? param : null;
}

function getInitialNotifIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('notif');
  return param && UUID_REGEX.test(param) ? param : null;
}

const UNAUTHENTICATED_STATUS: AuthStatusResponse = {
  authenticated: false,
  userId: null,
  email: null,
  displayName: null,
  profileName: null,
  boundMemberId: null,
  members: [],
  role: 'member',
  isMaster: false,
  missingSupabaseConfig: !isSupabaseEnabled,
  supportsIndividualSignUp: true,
};

function AgendaApp() {
  const qc = useQueryClient();
  const { theme, preference: themePreference, setThemePreference, toggleTheme } = useTheme();
  const { locale: statusLocale, toggleLocale: toggleStatusLocale } = useStatusLabels();

  // Synchronously read user-scoped cached startup snapshot & sessionStorage nav state once
  const bootContextRef = useRef<{
    localUid: string | null;
    startup: ReturnType<typeof readStartupCache>;
    session: ReturnType<typeof readNavSessionState>;
  } | null>(null);
  if (bootContextRef.current === null) {
    const localUid = getLocalSupabaseUserId();
    bootContextRef.current = {
      localUid,
      startup: readStartupCache(localUid),
      session: readNavSessionState(localUid),
    };
  }
  const bootContext = bootContextRef.current;

  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    getInitialTabFromUrlOrSession(bootContext.session?.activeTab)
  );
  const [deanSelectedDate, setDeanSelectedDate] = useState<string>(() =>
    getInitialDateFromUrlOrSession('dean', bootContext.session?.deanSelectedDate)
  );
  const [dailySelectedDate, setDailySelectedDate] = useState<string>(() =>
    getInitialDateFromUrlOrSession('daily', bootContext.session?.dailySelectedDate)
  );
  const [highlightedNoteId, setHighlightedNoteId] = useState<string | null>(getInitialNoteIdFromUrl);
  const [pendingReadNotifId, setPendingReadNotifId] = useState<string | null>(
    getInitialNotifIdFromUrl
  );
  const [notesUnreadCutoff, setNotesUnreadCutoff] = useState<string | null>(null);
  const hasCapturedNotesCutoffRef = useRef(false);

  // Sheets state
  const [taskSheetOpen, setTaskSheetOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskLogItem | null>(null);
  const [editingTaskIsOverride, setEditingTaskIsOverride] = useState(false);
  const [convertingNote, setConvertingNote] = useState<NoteItem | null>(null);
  const [reopenTarget, setReopenTarget] = useState<{
    item: TaskLogItem;
    isAdminOverride: boolean;
  } | null>(null);
  const [deleteOverrideTarget, setDeleteOverrideTarget] = useState<TaskLogItem | null>(null);
  const [notifSheetOpen, setNotifSheetOpen] = useState(false);
  const [auditSheetOpen, setAuditSheetOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [voiceSheetContext, setVoiceSheetContext] = useState<VoiceSourceContext | null>(null);

  // Purely cosmetic post-login welcome overlay state (never delays or blocks entering the app)
  const pendingWelcomeRef = useRef(false);
  const [welcomeIdentity, setWelcomeIdentity] = useState<WelcomeIdentity | null>(null);
  const dismissWelcome = useCallback(() => setWelcomeIdentity(null), []);

  // Listen for Service Worker / app-shell update notifications so users never stay stuck on an old version
  useEffect(() => {
    return onAppUpdateAvailable(() => {
      toast.info('يتوفر تحديث جديد للتطبيق', {
        id: 'pwa-app-update',
        duration: Infinity,
        action: {
          label: 'تحديث الآن',
          onClick: () => applyPendingAppUpdate(),
        },
      });
    });
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  // Auth status query — hydrated instantly from user-scoped startup cache (if local Supabase session matches),
  // and ALWAYS immediately re-verified live via getUser() in the background (initialDataUpdatedAt: 0).
  // Function form for initialData ensures clearing bootContextRef.current.startup never resurrects stale auth data.
  const authQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: () => api.getAuthStatus(),
    initialData: () => bootContextRef.current?.startup?.authStatus,
    initialDataUpdatedAt: () => (bootContextRef.current?.startup?.authStatus ? 0 : undefined),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    retry: 1,
  });

  const isAuthenticated = Boolean(authQuery.data?.authenticated);
  const currentUserId = authQuery.data?.userId ?? null;
  const isMaster = Boolean(authQuery.data?.isMaster);
  const authMembers = authQuery.data?.members ?? [];

  // Show the cosmetic welcome greeting as soon as a fresh login/link enters the main screen
  useEffect(() => {
    if (
      pendingWelcomeRef.current &&
      isAuthenticated &&
      authQuery.data &&
      currentUserId &&
      (authQuery.data.boundMemberId !== null || authQuery.data.isMaster)
    ) {
      pendingWelcomeRef.current = false;
      setWelcomeIdentity({
        profileName: authQuery.data.profileName ?? null,
        displayName: authQuery.data.displayName ?? null,
        email: authQuery.data.email ?? null,
      });
    }
  }, [isAuthenticated, authQuery.data, currentUserId]);

  // Persist verified auth profile to user-scoped startup cache (or purge on unauthenticated)
  useEffect(() => {
    if (!authQuery.data) return;
    if (authQuery.data.authenticated && authQuery.data.userId) {
      writeStartupAuth(authQuery.data.userId, authQuery.data);
    } else if (authQuery.isFetchedAfterMount) {
      clearStartupCache();
      clearNavSessionState();
    }
  }, [authQuery.data, authQuery.isFetchedAfterMount]);

  // Persist current screen & selected dates in sessionStorage (survives refresh, clears on app close & logout)
  useEffect(() => {
    if (!isAuthenticated || !currentUserId) return;
    writeNavSessionState({
      userId: currentUserId,
      activeTab,
      dailySelectedDate,
      deanSelectedDate,
    });
  }, [isAuthenticated, currentUserId, activeTab, dailySelectedDate, deanSelectedDate]);

  const resetAllSheets = useCallback(() => {
    setTaskSheetOpen(false);
    setEditingTask(null);
    setEditingTaskIsOverride(false);
    setConvertingNote(null);
    setReopenTarget(null);
    setDeleteOverrideTarget(null);
    setNotifSheetOpen(false);
    setAuditSheetOpen(false);
    setMobileMenuOpen(false);
    setVoiceSheetContext(null);
    setHighlightedNoteId(null);
    setNotesUnreadCutoff(null);
    hasCapturedNotesCutoffRef.current = false;
  }, []);

  const resetSessionNavigation = useCallback(() => {
    clearNavSessionState();
    clearStartupCache();
    const today = cairoToday();
    setActiveTab(DEFAULT_MAIN_TAB);
    setDailySelectedDate(today);
    setDeanSelectedDate(today);
  }, []);

  const prevUserIdRef = useRef<string | null>(bootContext.localUid);
  const hasInitializedAuthRef = useRef(false);
  const authTransitionInFlightRef = useRef<Promise<void> | null>(null);
  const logoutInFlightRef = useRef(false);

  // Deterministic transition to logged-out state without destroying the active ['auth-status'] observer
  const transitionToLoggedOut = useCallback(async () => {
    authTransitionInFlightRef.current = null;
    pendingWelcomeRef.current = false;
    setWelcomeIdentity(null);
    prevUserIdRef.current = null;
    clearSessionRuntimeCaches();
    if (bootContextRef.current) {
      bootContextRef.current.startup = null;
      bootContextRef.current.localUid = null;
    }
    resetAllSheets();
    resetSessionNavigation();
    await qc.cancelQueries();
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth-status' });
    qc.setQueryData(['auth-status'], UNAUTHENTICATED_STATUS);
  }, [qc, resetAllSheets, resetSessionNavigation]);

  // Deterministic, deduplicated transition into an authenticated session.
  // Never calls qc.clear() (which destroys the ['auth-status'] query before invalidateQueries can find it).
  const transitionToAuthenticatedSession = useCallback(
    async (options?: { showWelcome?: boolean; resetNav?: boolean; showSkeleton?: boolean }) => {
      if (options?.showWelcome) {
        pendingWelcomeRef.current = true;
      }

      // If a transition is already running (e.g. triggered by onAuthStateChange SIGNED_IN), join it
      if (authTransitionInFlightRef.current) {
        return authTransitionInFlightRef.current;
      }

      const run = (async () => {
        if (bootContextRef.current) {
          bootContextRef.current.startup = null;
          bootContextRef.current.localUid = null;
        }
        resetAllSheets();
        if (options?.resetNav) {
          resetSessionNavigation();
        }
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth-status' });

        if (options?.showSkeleton !== false) {
          // Resets ['auth-status'] to loading (data=undefined, since startup cache is cleared)
          // and immediately runs a live fetch on the active observer.
          await qc.resetQueries({ queryKey: ['auth-status'], exact: true });
        } else {
          await qc.refetchQueries({ queryKey: ['auth-status'], exact: true });
        }

        const latest = qc.getQueryData<AuthStatusResponse>(['auth-status']);
        if (latest) {
          prevUserIdRef.current = latest.userId;
        }
      })().finally(() => {
        authTransitionInFlightRef.current = null;
      });

      authTransitionInFlightRef.current = run;
      return run;
    },
    [qc, resetAllSheets, resetSessionNavigation]
  );

  useEffect(() => {
    if (!isSupabaseEnabled || !supabase) return;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUid = session?.user?.id ?? null;

      // Ignore INITIAL_SESSION hydration on page load so we don't wipe in-flight queries
      if (event === 'INITIAL_SESSION' && !hasInitializedAuthRef.current) {
        hasInitializedAuthRef.current = true;
        prevUserIdRef.current = nextUid;
        return;
      }

      hasInitializedAuthRef.current = true;

      if (event === 'SIGNED_OUT') {
        if (!logoutInFlightRef.current) {
          void transitionToLoggedOut();
        }
        return;
      }

      if (event === 'SIGNED_IN' || (nextUid && nextUid !== prevUserIdRef.current)) {
        const isDifferentUser = nextUid !== prevUserIdRef.current;
        prevUserIdRef.current = nextUid;
        if (session?.access_token && session.user) {
          primeVerifiedSession(session.access_token, session.user);
        }
        // Only trigger a full auth transition when signing in from logged-out or switching accounts
        const cachedAuth = qc.getQueryData<AuthStatusResponse>(['auth-status']);
        if (isDifferentUser || !cachedAuth?.authenticated) {
          void transitionToAuthenticatedSession({ resetNav: true, showSkeleton: true });
        }
      }
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }, [qc, transitionToAuthenticatedSession, transitionToLoggedOut]);

  // Keep prevUserIdRef aligned once initial auth status loads
  useEffect(() => {
    if (currentUserId !== prevUserIdRef.current) {
      prevUserIdRef.current = currentUserId;
    }
  }, [currentUserId]);

  // Track previous Cairo today so midnight rollover advances deanSelectedDate only if user was on today
  const prevTodayRef = useRef<string>(cairoToday());

  // Africa/Cairo 2:00 AM work-day rollover
  const handleMidnightRollover = useCallback(
    (newDate: string) => {
      const previousToday = prevTodayRef.current;
      prevTodayRef.current = newDate;
      clearSessionRuntimeCaches();
      setDeanSelectedDate((curr) => (curr === previousToday ? newDate : curr));
      setDailySelectedDate((curr) => (curr === previousToday ? newDate : curr));
      void qc.invalidateQueries({ queryKey: ['day'] });
      void qc.invalidateQueries({ queryKey: ['yesterday-report'] });
      void qc.invalidateQueries({ queryKey: ['history'] });
      toast.info(`يوم عمل جديد — ${formatArabicDate(newDate)}، تم تجديد المهام الروتينية وترحيل غير المنجزة.`);
    },
    [qc]
  );

  const todayDate = useCairoMidnight(isAuthenticated, handleMidnightRollover);

  useEffect(() => {
    prevTodayRef.current = todayDate;
  }, [todayDate]);

  // Deep-link URL handler for push notifications & Notification Center clicks
  const handleNavigateUrl = useCallback((rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      const param = parsed.searchParams.get('tab');
      if (
        param === 'dean' ||
        param === 'daily' ||
        param === 'sudden' ||
        param === 'notes' ||
        param === 'report' ||
        param === 'history' ||
        param === 'commitments'
      ) {
        setActiveTab(param);
      }
      const dayParam = parsed.searchParams.get('day');
      if (dayParam && isValidIsoDate(dayParam)) {
        if (param === 'daily' || param === 'sudden') {
          setDailySelectedDate(dayParam);
        } else if (param === 'dean') {
          setDeanSelectedDate(dayParam);
        }
      }
      const noteParam = parsed.searchParams.get('note');
      if (noteParam && UUID_REGEX.test(noteParam)) {
        setActiveTab('notes');
        setHighlightedNoteId(noteParam);
      }
      const notifParam = parsed.searchParams.get('notif');
      if (notifParam && UUID_REGEX.test(notifParam)) {
        setPendingReadNotifId(notifParam);
      }
    } catch {
      // ignore invalid URLs
    }
  }, []);

  // Server-side Web Push subscription manager & in-app Notification Center
  const notifications = useNotifications({
    isAuthenticated,
    userId: currentUserId,
    boundMemberId: authQuery.data?.boundMemberId ?? null,
    onNavigateUrl: handleNavigateUrl,
  });

  const boundMemberId = authQuery.data?.boundMemberId ?? null;
  const isReadyForData =
    isAuthenticated && Boolean(currentUserId) && (boundMemberId !== null || isMaster);

  const dayQueryPrefix = ['day', currentUserId ?? 'anon'] as const;
  const dayQueryKey = ['day', currentUserId ?? 'anon', todayDate] as const;
  const deanDayQueryKey = ['day', currentUserId ?? 'anon', deanSelectedDate] as const;
  const dailyDayQueryKey = ['day', currentUserId ?? 'anon', dailySelectedDate] as const;
  const notesQueryKey = ['notes', currentUserId ?? 'anon'] as const;
  const noteReadStateQueryKey = ['note-read-state', currentUserId ?? 'anon'] as const;
  const adminAuditQueryKey = ['admin-audit-logs', currentUserId ?? 'anon'] as const;

  const getRolloverRefetchInterval = (query: { state: { data?: DayDataResponse } }) => {
    const d = query.state.data;
    if (!d?.isToday) return false;
    return d.rolloverPending?.dean || d.rolloverPending?.daily ? 8_000 : false;
  };

  const cachedTodayData =
    currentUserId && bootContext.startup?.userId === currentUserId
      ? bootContext.startup.days?.[todayDate]
      : undefined;
  const cachedDeanData =
    currentUserId && bootContext.startup?.userId === currentUserId
      ? bootContext.startup.days?.[deanSelectedDate]
      : undefined;
  const cachedDailyData =
    currentUserId && bootContext.startup?.userId === currentUserId
      ? bootContext.startup.days?.[dailySelectedDate]
      : undefined;
  const cachedNotesData =
    currentUserId && bootContext.startup?.userId === currentUserId
      ? bootContext.startup.notes
      : undefined;
  const cachedNoteReadData =
    currentUserId && bootContext.startup?.userId === currentUserId
      ? bootContext.startup.noteReadState
      : undefined;

  // Today's tasks & logs query — renders cached snapshot instantly and refreshes in parallel
  const dayQuery = useQuery({
    queryKey: dayQueryKey,
    queryFn: () => api.getDay(todayDate),
    enabled: isReadyForData,
    initialData: cachedTodayData,
    initialDataUpdatedAt: cachedTodayData ? 0 : undefined,
    staleTime: 60_000,
    refetchInterval: getRolloverRefetchInterval,
  });

  // Dean tab selected day query (automatically shares cache with dayQuery when viewing today)
  const deanDayQuery = useQuery({
    queryKey: deanDayQueryKey,
    queryFn: () => api.getDay(deanSelectedDate),
    enabled: isReadyForData,
    initialData: cachedDeanData,
    initialDataUpdatedAt: cachedDeanData ? 0 : undefined,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    refetchInterval: getRolloverRefetchInterval,
  });

  // Daily tab selected day query (automatically shares cache with dayQuery when viewing today)
  const dailyDayQuery = useQuery({
    queryKey: dailyDayQueryKey,
    queryFn: () => api.getDay(dailySelectedDate),
    enabled: isReadyForData,
    initialData: cachedDailyData,
    initialDataUpdatedAt: cachedDailyData ? 0 : undefined,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    refetchInterval: getRolloverRefetchInterval,
  });

  const isRolloverPending = Boolean(
    dayQuery.data?.rolloverPending?.dean || dayQuery.data?.rolloverPending?.daily
  );

  // While today's server rollover is still pending, re-check once on focus/visibility return
  useEffect(() => {
    if (!isReadyForData || !isRolloverPending) return;
    const handleRecheck = () => {
      if (document.visibilityState === 'hidden') return;
      void qc.invalidateQueries({ queryKey: ['day', currentUserId ?? 'anon', todayDate] });
    };
    window.addEventListener('focus', handleRecheck);
    document.addEventListener('visibilitychange', handleRecheck);
    return () => {
      window.removeEventListener('focus', handleRecheck);
      document.removeEventListener('visibilitychange', handleRecheck);
    };
  }, [isReadyForData, isRolloverPending, qc, currentUserId, todayDate]);

  // Persistent team chat notes query (user-scoped key, parallel background refresh)
  const notesQuery = useQuery({
    queryKey: notesQueryKey,
    queryFn: () => api.getNotes(),
    enabled: isReadyForData,
    initialData: cachedNotesData,
    initialDataUpdatedAt: cachedNotesData ? 0 : undefined,
  });

  // Per-user Notes read cursor (powers unread badge & "new notes" divider)
  const noteReadStateQuery = useQuery({
    queryKey: noteReadStateQueryKey,
    queryFn: () => api.getNoteReadState(),
    enabled: isReadyForData,
    initialData: cachedNoteReadData,
    initialDataUpdatedAt: cachedNoteReadData ? 0 : undefined,
  });

  // Keep user-scoped startup cache fresh after live server fetches succeed
  useEffect(() => {
    if (!currentUserId || !dayQuery.data || !dayQuery.isFetchedAfterMount) return;
    writeStartupDay(currentUserId, todayDate, dayQuery.data);
  }, [currentUserId, todayDate, dayQuery.data, dayQuery.isFetchedAfterMount]);

  useEffect(() => {
    if (!currentUserId || !dailyDayQuery.data || !dailyDayQuery.isFetchedAfterMount) return;
    if (dailySelectedDate !== todayDate) {
      writeStartupDay(currentUserId, dailySelectedDate, dailyDayQuery.data);
    }
  }, [currentUserId, dailySelectedDate, todayDate, dailyDayQuery.data, dailyDayQuery.isFetchedAfterMount]);

  useEffect(() => {
    if (!currentUserId || !deanDayQuery.data || !deanDayQuery.isFetchedAfterMount) return;
    if (deanSelectedDate !== todayDate) {
      writeStartupDay(currentUserId, deanSelectedDate, deanDayQuery.data);
    }
  }, [currentUserId, deanSelectedDate, todayDate, deanDayQuery.data, deanDayQuery.isFetchedAfterMount]);

  useEffect(() => {
    if (!currentUserId || !notesQuery.data || !notesQuery.isFetchedAfterMount) return;
    writeStartupNotes(currentUserId, notesQuery.data);
  }, [currentUserId, notesQuery.data, notesQuery.isFetchedAfterMount]);

  useEffect(() => {
    if (!currentUserId || !noteReadStateQuery.data || !noteReadStateQuery.isFetchedAfterMount) return;
    writeStartupNoteReadState(currentUserId, noteReadStateQuery.data);
  }, [currentUserId, noteReadStateQuery.data, noteReadStateQuery.isFetchedAfterMount]);

  const todayDailyTasks = dayQuery.data?.daily ?? [];
  const dayMembers = dayQuery.data?.members ?? [];
  const dayProfiles = dayQuery.data?.profiles ?? [];

  const deanTasks = deanDayQuery.data?.dean ?? [];
  const deanAssignment = deanDayQuery.data?.deanAssignment;
  const deanDayMembers = deanDayQuery.data?.members ?? dayMembers;
  const deanDayProfiles = deanDayQuery.data?.profiles ?? dayProfiles;
  const deanDayIsPast = deanSelectedDate < todayDate;

  const viewingDailyTasks = dailyDayQuery.data?.daily ?? [];
  const dailyDayMembers = dailyDayQuery.data?.members ?? dayMembers;
  const dailyDayProfiles = dailyDayQuery.data?.profiles ?? dayProfiles;
  const dailyDayIsPast = dailySelectedDate < todayDate;

  const notes = notesQuery.data?.notes ?? [];
  const notesLastReadAt = noteReadStateQuery.data?.last_read_at ?? null;

  // Overall progress ring counts ONLY today's Daily Tasks (Dean Reception is optional and silent)
  const allTodayActiveTasks = todayDailyTasks.filter((t) => t.status !== 'cancelled');
  const totalTodayCount = allTodayActiveTasks.length;
  const totalTodayDone = allTodayActiveTasks.filter((t) => t.status === 'done').length;

  // Live Realtime cache sync (agenda tables + user's notifications & note_read_state)
  useRealtimeSync({
    enabled: isAuthenticated && Boolean(currentUserId),
    userId: currentUserId,
  });

  // Mark deep-linked notification read on cold launch or warm navigation
  useEffect(() => {
    if (!isReadyForData || !currentUserId) return;
    if (pendingReadNotifId) {
      const targetId = pendingReadNotifId;
      setPendingReadNotifId(null);
      void api.markNotificationRead(targetId).then(() => {
        void qc.invalidateQueries({ queryKey: ['notifications', currentUserId] });
      });
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('notif');
        window.history.replaceState({}, '', url.toString());
      } catch {
        // ignore history error
      }
    }
  }, [isReadyForData, currentUserId, pendingReadNotifId, qc]);

  useEffect(() => {
    if (!isReadyForData || !currentUserId || !highlightedNoteId) return;
    void api.markNotificationsForNoteRead(highlightedNoteId).then(() => {
      void qc.invalidateQueries({ queryKey: ['notifications', currentUserId] });
    });
  }, [isReadyForData, currentUserId, highlightedNoteId, qc]);

  // Mark Notes read mutation (persists last_read_at per user in Postgres)
  const markNotesReadMutation = useMutation({
    mutationFn: (timestampIso?: string) => api.markNotesRead(timestampIso),
    onSuccess: (res) => {
      qc.setQueryData(noteReadStateQueryKey, res);
    },
  });

  // Capture unread divider cutoff once when entering Notes tab, then advance read cursor
  useEffect(() => {
    if (activeTab !== 'notes') {
      hasCapturedNotesCutoffRef.current = false;
      setNotesUnreadCutoff(null);
      return;
    }
    if (!isReadyForData || !notesQuery.isSuccess || !noteReadStateQuery.isSuccess) return;
    if (hasCapturedNotesCutoffRef.current) return;

    hasCapturedNotesCutoffRef.current = true;
    const effectiveCutoff =
      notesLastReadAt ??
      (() => {
        const unreadNoteNotifs = notifications.notifications
          .filter((n) => !n.read_at && n.type === 'note')
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
        if (unreadNoteNotifs.length > 0) {
          const earliestMs = Date.parse(unreadNoteNotifs[0].created_at);
          if (!Number.isNaN(earliestMs)) {
            return new Date(earliestMs - 5000).toISOString();
          }
        }
        return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      })();
    setNotesUnreadCutoff(effectiveCutoff);

    const latestRealNote = [...notes].reverse().find((n) => !n._optimistic);
    const readCursor = latestRealNote?.created_at || new Date().toISOString();
    if (!notesLastReadAt || readCursor > notesLastReadAt) {
      markNotesReadMutation.mutate(readCursor);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeTab,
    isReadyForData,
    notesQuery.isSuccess,
    noteReadStateQuery.isSuccess,
    notesLastReadAt,
    notes,
  ]);

  // ---------------------------------------------------------------------------
  // Optimistic Task & Dean Day Assignment Mutations
  // ---------------------------------------------------------------------------

  const deanAssignMutation = useMutation({
    mutationFn: (vars: { day: string; memberId: number | null }) =>
      api.setDeanDayAssignment(vars.day, vars.memberId),
    onMutate: async (vars) => {
      const targetKey = ['day', currentUserId ?? 'anon', vars.day] as const;
      await qc.cancelQueries({ queryKey: targetKey });
      const previous = qc.getQueryData<DayDataResponse>(targetKey);
      if (previous) {
        const nowIso = new Date().toISOString();
        qc.setQueryData<DayDataResponse>(targetKey, {
          ...previous,
          dean: previous.dean.map((item) =>
            item.status === 'done' ? item : { ...item, owner_id: vars.memberId }
          ),
          deanAssignment: {
            day: vars.day,
            member_id: vars.memberId,
            set_by: currentUserId,
            updated_at: nowIso,
            isAutoCarried: false,
            previousAssignment: previous.deanAssignment?.previousAssignment ?? null,
          },
        });
      }
      return { previous, targetKey };
    },
    onSuccess: (_data, vars) => {
      if (vars.memberId !== null) {
        const name = getMemberName(vars.memberId, deanDayMembers);
        toast.success(
          `تم تعيين ${name} مسؤولاً عن استقبال العميد يوم ${formatArabicShortDate(vars.day)}.`
        );
      } else {
        toast.info(
          `تم مسح اختيار مسؤول استقبال العميد ليوم ${formatArabicShortDate(vars.day)}.`
        );
      }
      void qc.invalidateQueries({ queryKey: adminAuditQueryKey });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(ctx.targetKey, ctx.previous);
      toast.error(
        err instanceof Error
          ? err.message
          : 'تعذر تحديث مسؤول استقبال العميد، تم التراجع عن التغيير.'
      );
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
    },
  });

  const deanConsecutiveDaysMutation = useMutation({
    mutationFn: (vars: { startDay: string; memberId: number }) =>
      api.setDeanConsecutiveDays(vars.startDay, vars.memberId),
    onSuccess: (_data, vars) => {
      const name = getMemberName(vars.memberId, deanDayMembers);
      const nextDay = shiftIsoDate(vars.startDay, 1);
      toast.success(
        `تم تعيين ${name} لاستقبال العميد يومين متتاليين (${formatArabicShortDate(vars.startDay)} و${formatArabicShortDate(nextDay)}).`
      );
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
      void qc.invalidateQueries({ queryKey: adminAuditQueryKey });
    },
    onError: (err) => {
      toast.error(
        err instanceof Error
          ? err.message
          : 'تعذر تعيين مسؤول استقبال العميد ليومين متتاليين.'
      );
    },
  });

  const statusMutation = useMutation({
    mutationFn: (vars: { taskId: string; status: TaskStatus; logDate?: string }) =>
      api.updateLog(vars.taskId, {
        log_date: vars.logDate ?? todayDate,
        status: vars.status,
      }),
    onMutate: async (vars) => {
      const targetDate = vars.logDate ?? todayDate;
      const targetKey = ['day', currentUserId ?? 'anon', targetDate] as const;
      await qc.cancelQueries({ queryKey: targetKey });
      const previous = qc.getQueryData<DayDataResponse>(targetKey);
      if (previous) {
        const nowIso = new Date().toISOString();
        const updateList = (arr: TaskLogItem[]) =>
          arr.map((item) => {
            if (item.task_id !== vars.taskId) return item;
            const becomingDone = vars.status === 'done';
            const reopeningByAdmin =
              item.status === 'done' &&
              !becomingDone &&
              isMaster &&
              Boolean(item.completed_by) &&
              item.completed_by !== currentUserId;
            return {
              ...item,
              status: vars.status,
              completed_by: becomingDone ? currentUserId : null,
              completed_at: becomingDone ? nowIso : null,
              done_at: becomingDone ? nowIso : null,
              reopened_by_admin_at: becomingDone
                ? null
                : reopeningByAdmin
                  ? nowIso
                  : item.reopened_by_admin_at,
            };
          });

        qc.setQueryData<DayDataResponse>(targetKey, {
          ...previous,
          dean: updateList(previous.dean),
          daily: updateList(previous.daily),
        });
      }
      return { previous, targetKey };
    },
    onSuccess: (_data, vars) => {
      if (vars.status === 'cancelled') {
        toast.info('تم إلغاء المهمة ولن تُرحَّل مجدداً.');
      } else if (vars.status !== 'done' && reopenTarget?.item.task_id === vars.taskId) {
        toast.success(
          reopenTarget.isAdminOverride
            ? 'تمت إعادة فتح المهمة (تجاوز الإدارة) وتسجيل الإجراء في السجل.'
            : 'تمت إعادة فتح المهمة.'
        );
        setReopenTarget(null);
      }
      void qc.invalidateQueries({ queryKey: ['yesterday-report'] });
      void qc.invalidateQueries({ queryKey: adminAuditQueryKey });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(ctx.targetKey, ctx.previous);
      toast.error(
        err instanceof Error
          ? err.message
          : 'تعذر تحديث حالة المهمة، تم التراجع عن التغيير.'
      );
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
    },
  });

  const saveReasonMutation = useMutation({
    mutationFn: (vars: { taskId: string; logDate: string; reasonNote: string | null }) =>
      api.updateLogReason(vars.taskId, vars.logDate, vars.reasonNote),
    onSuccess: (_data, vars) => {
      toast.success(vars.reasonNote ? 'تم حفظ سبب عدم الإنجاز.' : 'تم مسح السبب.');
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
      void qc.invalidateQueries({ queryKey: ['yesterday-report'] });
      void qc.invalidateQueries({ queryKey: adminAuditQueryKey });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر حفظ سبب عدم الإنجاز.');
    },
  });

  const createTaskMutation = useMutation({
    mutationFn: (vars: {
      list: TaskListType;
      title: string;
      owner_id?: number | null;
      task_type?: TaskType;
      is_general?: boolean;
      work_date?: string;
      repeat_days?: number[] | null;
      remind_at?: string | null;
      log_date?: string;
    }) => api.createTask(vars),
    onMutate: async (vars) => {
      const targetLogDate = vars.work_date || vars.log_date || todayDate;
      const repeatDays = normalizeRepeatDays(vars.repeat_days);
      const firstLogDate =
        repeatDays && !matchesRepeatDay(repeatDays, targetLogDate)
          ? findNextMatchingDate(targetLogDate, repeatDays)
          : targetLogDate;

      const targetKey = ['day', currentUserId ?? 'anon', firstLogDate] as const;
      await qc.cancelQueries({ queryKey: targetKey });
      const previous = qc.getQueryData<DayDataResponse>(targetKey);
      const optimisticId = `temp-task-${Date.now()}`;

      // Close the form immediately for zero-lag feel
      setTaskSheetOpen(false);
      setEditingTask(null);
      setEditingTaskIsOverride(false);
      setConvertingNote(null);

      if (previous) {
        const listArr = vars.list === 'dean' ? previous.dean : previous.daily;
        const maxPos = listArr.reduce((max, t) => Math.max(max, t.position ?? 0), -1);
        const isGeneral = vars.list === 'dean' ? false : Boolean(vars.is_general);
        const optimisticItem: TaskLogItem = {
          task_id: optimisticId,
          log_date: firstLogDate,
          list: vars.list,
          title_snapshot: vars.title.trim(),
          owner_id:
            vars.list === 'dean'
              ? (previous.deanAssignment?.member_id ?? null)
              : isGeneral
                ? null
                : (vars.owner_id ?? 1),
          status: 'todo',
          task_type: vars.task_type === 'sudden' ? 'sudden' : 'routine',
          is_general: isGeneral,
          work_date: targetLogDate,
          repeat_days: repeatDays,
          carried_from: null,
          due_at: vars.remind_at?.trim() || null,
          reason_note: null,
          done_by: null,
          done_at: null,
          position: maxPos + 1,
          is_active: true,
          remind_at: vars.remind_at?.trim() || null,
          reminder_sent_at: null,
        };

        qc.setQueryData<DayDataResponse>(targetKey, {
          ...previous,
          dean: vars.list === 'dean' ? [...previous.dean, optimisticItem] : previous.dean,
          daily: vars.list === 'daily' ? [...previous.daily, optimisticItem] : previous.daily,
        });
      }

      return { previous, targetKey, optimisticId, firstLogDate };
    },
    onSuccess: (created, vars, ctx) => {
      const scheduledDate = created?.log_date || vars.work_date || vars.log_date || todayDate;
      if (ctx?.targetKey && created) {
        qc.setQueryData<DayDataResponse>(ctx.targetKey, (curr) => {
          if (!curr) return curr;
          const replaceOrAppend = (arr: TaskLogItem[]) => {
            const exists = arr.some((t) => t.task_id === ctx.optimisticId || t.task_id === created.task_id);
            if (exists) {
              return arr.map((t) =>
                t.task_id === ctx.optimisticId || t.task_id === created.task_id ? created : t
              );
            }
            return [...arr, created];
          };
          return {
            ...curr,
            dean: created.list === 'dean' ? replaceOrAppend(curr.dean) : curr.dean,
            daily: created.list === 'daily' ? replaceOrAppend(curr.daily) : curr.daily,
          };
        });
      }
      if (scheduledDate > todayDate) {
        toast.success(`تمت جدولة المهمة — أقرب موعد لها ${formatArabicShortDate(scheduledDate)}.`);
      } else {
        toast.success('تمت إضافة المهمة بنجاح.');
      }
      void qc.invalidateQueries({ queryKey: ['day', currentUserId ?? 'anon', scheduledDate] });
      void qc.invalidateQueries({ queryKey: ['yesterday-report'] });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) {
        qc.setQueryData(ctx.targetKey, ctx.previous);
      }
      toast.error(err instanceof Error ? err.message : 'تعذر إضافة المهمة.');
    },
  });

  const convertNoteMutation = useMutation({
    mutationFn: (vars: {
      noteId: string;
      list: TaskListType;
      title: string;
      task_type: TaskType;
      is_general: boolean;
      owner_id: number | null;
      work_date: string;
      repeat_days?: number[] | null;
      remind_at: string | null;
    }) => api.convertNoteToTask(vars),
    onSuccess: (res, vars) => {
      setTaskSheetOpen(false);
      setEditingTask(null);
      setEditingTaskIsOverride(false);
      setConvertingNote(null);
      const scheduledDate = res?.log_date || vars.work_date;
      if (scheduledDate > todayDate) {
        toast.success(
          `تم تحويل الملاحظة إلى مهمة مجدولة ليوم ${formatArabicShortDate(scheduledDate)}.`
        );
      } else {
        toast.success('تم تحويل الملاحظة إلى مهمة بنجاح.');
      }
      void qc.invalidateQueries({ queryKey: notesQueryKey });
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
      void qc.invalidateQueries({ queryKey: ['yesterday-report'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر تحويل الملاحظة إلى مهمة.');
    },
  });

  const updateTaskMutation = useMutation({
    mutationFn: async (vars: {
      taskId: string;
      list: TaskListType;
      title: string;
      owner_id: number | null;
      task_type: TaskType;
      is_general: boolean;
      work_date: string;
      repeat_days?: number[] | null;
      remind_at?: string | null;
      logDate?: string;
    }) => {
      await api.updateTask(vars.taskId, {
        title: vars.title,
        task_type: vars.task_type,
        is_general: vars.list === 'dean' ? false : vars.is_general,
        owner_id: vars.list === 'dean' || vars.is_general ? null : vars.owner_id,
        work_date: vars.work_date,
        repeat_days: vars.repeat_days,
        remind_at: vars.remind_at,
      });

      if (isMaster && vars.logDate && vars.work_date && vars.work_date !== vars.logDate) {
        await api.moveTaskLogDate(vars.taskId, vars.logDate, vars.work_date);
      }
      return { ok: true };
    },
    onMutate: async (vars) => {
      const targetKey = ['day', currentUserId ?? 'anon', vars.logDate ?? todayDate] as const;
      await qc.cancelQueries({ queryKey: targetKey });
      const previous = qc.getQueryData<DayDataResponse>(targetKey);
      if (previous) {
        const patch = (arr: TaskLogItem[]) =>
          arr.map((t) =>
            t.task_id === vars.taskId
              ? {
                  ...t,
                  title_snapshot: vars.title,
                  task_type: vars.task_type,
                  is_general: vars.list === 'dean' ? false : vars.is_general,
                  owner_id:
                    vars.list === 'daily'
                      ? vars.is_general
                        ? null
                        : vars.owner_id
                      : t.owner_id,
                  work_date: vars.work_date,
                  repeat_days: vars.repeat_days !== undefined ? vars.repeat_days : t.repeat_days,
                  remind_at: vars.remind_at !== undefined ? vars.remind_at : t.remind_at,
                  due_at: vars.remind_at !== undefined ? vars.remind_at : t.due_at,
                }
              : t
          );
        qc.setQueryData<DayDataResponse>(targetKey, {
          ...previous,
          dean: patch(previous.dean),
          daily: patch(previous.daily),
        });
      }
      return { previous, targetKey };
    },
    onSuccess: () => {
      setTaskSheetOpen(false);
      setEditingTask(null);
      setEditingTaskIsOverride(false);
      toast.success('تم حفظ التعديل.');
      void qc.invalidateQueries({ queryKey: ['yesterday-report'] });
      void qc.invalidateQueries({ queryKey: adminAuditQueryKey });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(ctx.targetKey, ctx.previous);
      toast.error(err instanceof Error ? err.message : 'تعذر تعديل المهمة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
    },
  });

  const deleteTaskMutation = useMutation({
    mutationFn: (task: TaskLogItem) => api.deleteTask(task.task_id),
    onMutate: async (task) => {
      const targetKey = ['day', currentUserId ?? 'anon', task.log_date] as const;
      await qc.cancelQueries({ queryKey: targetKey });
      const previous = qc.getQueryData<DayDataResponse>(targetKey);
      if (previous) {
        qc.setQueryData<DayDataResponse>(targetKey, {
          ...previous,
          dean: previous.dean.filter((t) => t.task_id !== task.task_id),
          daily: previous.daily.filter((t) => t.task_id !== task.task_id),
        });
      }
      return { previous, targetKey };
    },
    onSuccess: (_res, task) => {
      setDeleteOverrideTarget(null);
      void qc.invalidateQueries({ queryKey: adminAuditQueryKey });
      toast('تم حذف المهمة من الجدول اليومي', {
        description: task.title_snapshot,
        action: {
          label: 'تراجع',
          onClick: () => {
            void api.restoreTask(task.task_id).then(() => {
              void qc.invalidateQueries({ queryKey: dayQueryPrefix });
              toast.success('تم استرجاع المهمة.');
            });
          },
        },
        duration: 6000,
      });
    },
    onError: (err, _task, ctx) => {
      if (ctx?.previous) qc.setQueryData(ctx.targetKey, ctx.previous);
      toast.error(err instanceof Error ? err.message : 'تعذر حذف المهمة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (vars: { list: TaskListType; orderedIds: string[]; logDate?: string }) =>
      api.reorderTasks(vars.list, vars.orderedIds),
    onMutate: async (vars) => {
      const targetKey = ['day', currentUserId ?? 'anon', vars.logDate ?? todayDate] as const;
      await qc.cancelQueries({ queryKey: targetKey });
      const previous = qc.getQueryData<DayDataResponse>(targetKey);
      if (previous) {
        const currentList = previous[vars.list];
        const map = new Map(currentList.map((i) => [i.task_id, i]));
        const reordered = vars.orderedIds
          .map((id, idx) => {
            const item = map.get(id);
            return item ? { ...item, position: idx } : null;
          })
          .filter((i): i is TaskLogItem => Boolean(i));

        qc.setQueryData<DayDataResponse>(targetKey, {
          ...previous,
          [vars.list]: reordered,
        });
      }
      return { previous, targetKey };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(ctx.targetKey, ctx.previous);
      toast.error('تعذر حفظ الترتيب الجديد.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
    },
  });

  // ---------------------------------------------------------------------------
  // Optimistic Chat Notes Mutations (Author-only edit, Author/Master delete)
  // ---------------------------------------------------------------------------

  const sendNoteMutation = useMutation({
    mutationFn: (vars: { body: string; notifyEveryone: boolean }) => api.createNote(vars),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: notesQueryKey });
      const previous = qc.getQueryData<{ notes: NoteItem[] }>(notesQueryKey);
      const tempId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const optimisticNote: NoteItem = {
        id: tempId,
        body: vars.body.trim(),
        type: null,
        note_date: null,
        is_done: false,
        done_at: null,
        created_by: boundMemberId,
        created_by_user_id: currentUserId,
        created_at: new Date().toISOString(),
        edited_at: null,
        archived_at: null,
        _optimistic: true,
      };
      qc.setQueryData<{ notes: NoteItem[] }>(notesQueryKey, {
        notes: [...(previous?.notes ?? []), optimisticNote],
      });
      return { previous, tempId };
    },
    onSuccess: (createdNote, _vars, ctx) => {
      qc.setQueryData<{ notes: NoteItem[] }>(notesQueryKey, (curr) => {
        const list = curr?.notes ?? [];
        const withoutTemp = list.filter((n) => n.id !== ctx?.tempId);
        if (withoutTemp.some((n) => n.id === createdNote.id)) {
          return { notes: withoutTemp };
        }
        return { notes: [...withoutTemp, createdNote] };
      });
      markNotesReadMutation.mutate(createdNote.created_at);
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(notesQueryKey, ctx.previous);
      toast.error(err instanceof Error ? err.message : 'تعذر إرسال الملاحظة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: notesQueryKey });
    },
  });

  const editNoteMutation = useMutation({
    mutationFn: (vars: { noteId: string; body: string }) =>
      api.updateNote(vars.noteId, { body: vars.body }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: notesQueryKey });
      const previous = qc.getQueryData<{ notes: NoteItem[] }>(notesQueryKey);
      if (previous) {
        const nowIso = new Date().toISOString();
        qc.setQueryData<{ notes: NoteItem[] }>(notesQueryKey, {
          notes: previous.notes.map((n) =>
            n.id === vars.noteId ? { ...n, body: vars.body.trim(), edited_at: nowIso } : n
          ),
        });
      }
      return { previous };
    },
    onSuccess: () => {
      toast.success('تم تعديل الملاحظة.');
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(notesQueryKey, ctx.previous);
      toast.error(err instanceof Error ? err.message : 'تعذر تعديل الملاحظة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: notesQueryKey });
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: (note: NoteItem) => api.deleteNote(note.id),
    onMutate: async (note) => {
      await qc.cancelQueries({ queryKey: notesQueryKey });
      const previous = qc.getQueryData<{ notes: NoteItem[] }>(notesQueryKey);
      if (previous) {
        qc.setQueryData<{ notes: NoteItem[] }>(notesQueryKey, {
          notes: previous.notes.filter((n) => n.id !== note.id),
        });
      }
      return { previous };
    },
    onSuccess: () => {
      toast.success('تم حذف الملاحظة.');
    },
    onError: (err, _note, ctx) => {
      if (ctx?.previous) qc.setQueryData(notesQueryKey, ctx.previous);
      toast.error(err instanceof Error ? err.message : 'تعذر حذف الملاحظة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: notesQueryKey });
    },
  });

  const handleLogout = async () => {
    if (logoutInFlightRef.current) return;
    logoutInFlightRef.current = true;
    try {
      await api.logout();
    } catch {
      // Even if remote signOut fails offline, still complete local logout cleanly
    } finally {
      try {
        await transitionToLoggedOut();
        toast.info('تم تسجيل الخروج ومسح بيانات الجلسة.');
      } finally {
        logoutInFlightRef.current = false;
      }
    }
  };

  // Skeleton Loader while initial auth or post-login profile is loading
  if (authQuery.isLoading || (authQuery.isFetching && !authQuery.data)) {
    return <AppShellSkeleton />;
  }

  // Clear error state with Retry & Logout if profile/auth loading fails (never hang or render empty shell)
  if (authQuery.isError && !authQuery.data) {
    const errorMessage =
      authQuery.error instanceof Error
        ? authQuery.error.message
        : 'تعذر الاتصال بالخادم لتحميل بيانات حسابك.';
    return (
      <div className="min-h-dvh bg-transparent flex flex-col items-center justify-center p-5">
        <div className="w-full max-w-sm rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-6 text-center space-y-4">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-red-500/15 text-red-400 border border-red-500/25">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-[var(--text-primary)]">
              تعذر تحميل بيانات حسابك
            </h1>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">{errorMessage}</p>
          </div>
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={() => void authQuery.refetch()}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>إعادة المحاولة</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[var(--border-default)] text-xs font-semibold text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>تسجيل الخروج</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Defensive guard: never fall through into the main shell without resolved auth status
  if (!authQuery.data) {
    return <AppShellSkeleton />;
  }

  // Auth Gate (Supabase Email + Password only — eager import, never blank on logout)
  if (!isAuthenticated) {
    return (
      <AuthGate
        status={authQuery.data}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={async () => {
          pendingWelcomeRef.current = true;
          const cached = qc.getQueryData<AuthStatusResponse>(['auth-status']);
          // If onAuthStateChange(SIGNED_IN) already completed and populated authenticated status,
          // don't reset again — simply trigger the welcome overlay if ready.
          if (cached?.authenticated && cached.userId) {
            if (cached.boundMemberId !== null || cached.isMaster) {
              pendingWelcomeRef.current = false;
              setWelcomeIdentity({
                profileName: cached.profileName ?? null,
                displayName: cached.displayName ?? null,
                email: cached.email ?? null,
              });
            }
            return;
          }
          await transitionToAuthenticatedSession({
            showWelcome: true,
            resetNav: true,
            showSkeleton: true,
          });
        }}
      />
    );
  }

  // Mandatory first-login member link gate for regular team members.
  // Dedicated Master admin accounts bypass this gate so they can manage all 4 members without taking a seat.
  if (currentUserId && !isMaster && authQuery.data.boundMemberId === null) {
    return (
      <MemberLinkGate
        userId={currentUserId}
        email={authQuery.data.email ?? null}
        members={authMembers}
        onLinked={() => {
          void qc.invalidateQueries({ queryKey: ['bound-member-id'] });
          void transitionToAuthenticatedSession({
            showWelcome: true,
            resetNav: false,
            showSkeleton: false,
          });
        }}
        onLogout={() => void handleLogout()}
      />
    );
  }

  const activeUserDisplayName =
    authQuery.data?.displayName || authQuery.data?.email || 'حسابك';
  const activeMemberStyle = boundMemberId ? MEMBER_STYLES[boundMemberId] : null;
  const activeUserInitial = activeUserDisplayName.trim().charAt(0) || '؟';

  const currentTaskList: TaskListType = activeTab === 'dean' ? 'dean' : 'daily';

  const myDailyOpenCount = viewingDailyTasks.filter((t) => {
    if (t.status !== 'todo' && t.status !== 'doing') return false;
    if (boundMemberId == null) return true;
    return Boolean(t.is_general) || t.owner_id === boundMemberId;
  }).length;

  const suddenOpenCount = viewingDailyTasks.filter(
    (t) =>
      (t.status === 'todo' || t.status === 'doing') &&
      t.task_type === 'sudden'
  ).length;

  const deanOpenCount = deanTasks.filter(
    (t) => t.status === 'todo' || t.status === 'doing'
  ).length;

  const unreadNotesCount = (() => {
    if (activeTab === 'notes') return 0;
    const otherNotes = notes.filter((n) => {
      if (n._optimistic) return false;
      const isOwn =
        (currentUserId && n.created_by_user_id && n.created_by_user_id === currentUserId) ||
        (!n.created_by_user_id && boundMemberId != null && n.created_by === boundMemberId);
      return !isOwn;
    });
    if (notesLastReadAt) {
      return otherNotes.filter((n) => n.created_at > notesLastReadAt).length;
    }
    // Before first visit to Notes, count unread 'note' notifications or notes from last 24h
    const unreadNoteNotifs = notifications.notifications.filter(
      (n) => !n.read_at && n.type === 'note'
    ).length;
    if (unreadNoteNotifs > 0) return unreadNoteNotifs;
    const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    return otherNotes.filter((n) => n.created_at > dayAgoIso).length;
  })();
  const arabicTodayLabel = formatArabicDate(todayDate);

  const openFabAction = () => {
    setEditingTask(null);
    setEditingTaskIsOverride(false);
    setConvertingNote(null);
    setTaskSheetOpen(true);
  };

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const bottomNavItems: Array<{
    id: 'daily' | 'sudden';
    label: string;
    icon: typeof CheckSquare;
    badge?: number;
    urgentBadge?: boolean;
  }> = [
    {
      id: 'daily',
      label: 'المهام',
      icon: CheckSquare,
      badge: myDailyOpenCount,
    },
    {
      id: 'sudden',
      label: 'المفاجئة',
      icon: Zap,
      badge: suddenOpenCount,
      urgentBadge: true,
    },
  ];

  const activeScreenTitle: string | null =
    activeTab === 'sudden'
      ? 'المهام المفاجئة'
      : activeTab === 'notes'
        ? 'الملاحظات'
        : activeTab === 'dean'
          ? 'استقبال العميد'
          : activeTab === 'commitments'
            ? 'الالتزامات الأسبوعية'
            : activeTab === 'report'
              ? 'التقرير'
              : activeTab === 'history'
                ? 'التصدير والسجل'
                : null;

  const renderSidebarBody = (isDrawer: boolean) => (
    <>
      <div className="shrink-0 p-4 sm:p-5 pb-3.5 border-b border-[var(--border-default)]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 dark:bg-blue-500 text-white shadow-sm shadow-blue-600/25 flex items-center justify-center shrink-0">
              <svg width="20" height="20" viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <rect x="4" y="5" width="20" height="19" rx="4" stroke="currentColor" strokeWidth="2.2" />
                <path d="M9 3V7M19 3V7M4 11H24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <path
                  d="M10 17L13 20L18.5 14.5"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <span className="text-xl font-bold tracking-tight whitespace-nowrap text-[var(--text-primary)]">
              أجندة اليوم
            </span>
          </div>
          {isDrawer && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="إغلاق القائمة"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Cairo Date + Daily Progress Summary Card */}
        <div className="mt-3.5 rounded-2xl bg-[var(--bg-subtle)]/80 dark:bg-slate-800/60 border border-[var(--border-default)] p-3 flex items-center gap-3">
          <ProgressRing
            completed={totalTodayDone}
            total={totalTodayCount}
            size={44}
            strokeWidth={4.5}
            label="إنجاز مهام اليوم"
          />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-[var(--text-primary)] truncate">
              {arabicTodayLabel}
            </div>
            <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5 truncate">
              أُنجز {toArabicNumber(totalTodayDone)} من {toArabicNumber(totalTodayCount)} مهمة
            </div>
          </div>
        </div>
      </div>

      {/* Primary Navigation Links */}
      <nav className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-1" aria-label="التنقل الرئيسي">
        {bottomNavItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => handleSelectTab(item.id)}
              className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-between gap-3 active:scale-[0.99] transition-all cursor-pointer ${
                active
                  ? item.urgentBadge
                    ? 'bg-red-500/12 dark:bg-red-500/18 text-red-700 dark:text-red-300'
                    : 'bg-blue-600/10 dark:bg-blue-500/18 text-blue-700 dark:text-blue-300'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex items-center gap-3 whitespace-nowrap">
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span>{item.id === 'daily' ? 'المهام اليومية' : 'المهام المفاجئة'}</span>
              </span>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span
                  className={`min-w-[22px] h-5 px-1.5 rounded-full text-[11px] font-bold tabular-nums inline-flex items-center justify-center ${
                    item.urgentBadge
                      ? 'bg-red-600 text-white'
                      : active
                        ? 'bg-blue-600 dark:bg-blue-500 text-white'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  {toArabicNumber(item.badge)}
                </span>
              )}
            </button>
          );
        })}

        <div className="pt-3 mt-3 border-t border-[var(--border-default)] space-y-1">
          <button
            type="button"
            aria-current={activeTab === 'commitments' ? 'page' : undefined}
            onClick={() => handleSelectTab('commitments')}
            className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 active:scale-[0.99] transition-all cursor-pointer ${
              activeTab === 'commitments'
                ? 'bg-blue-600/10 dark:bg-blue-500/18 text-blue-700 dark:text-blue-300'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
            }`}
          >
            <CalendarRange className="w-[18px] h-[18px] shrink-0" />
            <span className="whitespace-nowrap">الالتزامات الأسبوعية</span>
          </button>

          <button
            type="button"
            aria-current={activeTab === 'report' || activeTab === 'history' ? 'page' : undefined}
            onClick={() =>
              handleSelectTab(activeTab === 'report' || activeTab === 'history' ? activeTab : 'report')
            }
            className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 active:scale-[0.99] transition-all cursor-pointer ${
              activeTab === 'report' || activeTab === 'history'
                ? 'bg-blue-600/10 dark:bg-blue-500/18 text-blue-700 dark:text-blue-300'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ClipboardCheck className="w-[18px] h-[18px] shrink-0" />
            <span className="whitespace-nowrap">التقرير والتصدير</span>
          </button>
        </div>
      </nav>

      {/* Bottom Secondary Quick Icons (Dean Reception & Notes) + Footer Controls */}
      <div className="shrink-0 w-full p-3.5 border-t border-[var(--border-default)] space-y-2">
        {/* Compact 2-Icon Quick Access Row: Notes (with unread badge) & Dean Reception (quiet optional indicator) */}
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="أقسام إضافية">
          <button
            type="button"
            aria-current={activeTab === 'notes' ? 'page' : undefined}
            onClick={() => handleSelectTab('notes')}
            title="الملاحظات"
            aria-label={
              unreadNotesCount > 0
                ? `الملاحظات (${toArabicNumber(unreadNotesCount)} جديدة)`
                : 'الملاحظات'
            }
            className={`relative min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer ${
              activeTab === 'notes'
                ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-400/60 text-blue-700 dark:text-blue-300'
                : 'bg-[var(--bg-subtle)]/75 border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <StickyNote className="w-4 h-4 shrink-0" />
            <span className="truncate">الملاحظات</span>
            {unreadNotesCount > 0 && (
              <span className="absolute -top-1.5 -end-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-600 text-white text-[10px] font-extrabold tabular-nums inline-flex items-center justify-center ring-2 ring-[var(--bg-surface)]">
                {unreadNotesCount > 9 ? '+٩' : toArabicNumber(unreadNotesCount)}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-current={activeTab === 'dean' ? 'page' : undefined}
            onClick={() => handleSelectTab('dean')}
            title="استقبال العميد"
            aria-label={
              deanOpenCount > 0
                ? `استقبال العميد (${toArabicNumber(deanOpenCount)} عناصر)`
                : 'استقبال العميد'
            }
            className={`relative min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer ${
              activeTab === 'dean'
                ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-400/60 text-blue-700 dark:text-blue-300'
                : 'bg-[var(--bg-subtle)]/75 border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <GraduationCap className="w-4 h-4 shrink-0" />
            <span className="truncate">العميد</span>
            {deanOpenCount > 0 && activeTab !== 'dean' && (
              <span
                className="w-2 h-2 rounded-full bg-blue-500/80 shrink-0"
                aria-hidden="true"
              />
            )}
          </button>
        </div>

        <div className="space-y-1 pt-1 border-t border-[var(--border-subtle)]">
          <PWAInstallButton variant="sidebar" />

          <button
            type="button"
            aria-label="مركز الإشعارات والإعدادات"
            onClick={() => {
              setMobileMenuOpen(false);
              setNotifSheetOpen(true);
            }}
            className="w-full min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              {notifications.deviceSubscribed ? (
                <BellRing className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" />
              ) : (
                <Bell className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
              )}
              <span className="truncate">الإشعارات والإعدادات</span>
            </span>
            {notifications.unreadCount > 0 ? (
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-orange-600 text-white text-[11px] font-bold tabular-nums inline-flex items-center justify-center shrink-0">
                {toArabicNumber(notifications.unreadCount)}
              </span>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                {notifications.deviceSubscribed ? 'مفعّلة' : 'إعداد'}
              </span>
            )}
          </button>

          {isMaster && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setAuditSheetOpen(true);
              }}
              className="w-full min-h-[42px] px-3 rounded-xl text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 hover:bg-amber-100/80 dark:bg-amber-500/15 dark:hover:bg-amber-500/22 flex items-center justify-between gap-2 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span className="truncate">سجل تدقيق الإدارة</span>
              </span>
              <span className="text-[10px] font-bold shrink-0">ماستر</span>
            </button>
          )}

          {/* Quick Status Label Language Toggle (EN default / AR) */}
          <button
            type="button"
            onClick={toggleStatusLocale}
            aria-label="تبديل لغة شارات حالة المهام بين الإنجليزية والعربية"
            className="w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Languages className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" />
              <span className="truncate">لغة الحالات</span>
            </span>
            <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-bold text-[11px] shrink-0">
              <bdi dir={statusLocale === 'en' ? 'ltr' : 'rtl'}>
                {statusLocale === 'en' ? 'EN' : 'عربي'}
              </bdi>
            </span>
          </button>

          {/* Logged-in User Identity Card */}
          <div className="w-full mt-1 p-2.5 rounded-xl bg-[var(--bg-subtle)]/75 dark:bg-slate-800/60 border border-[var(--border-default)] flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ring-1 shrink-0 ${
                activeMemberStyle
                  ? `${activeMemberStyle.bg} ${activeMemberStyle.text} ${activeMemberStyle.ring}`
                  : 'bg-blue-600/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 ring-blue-500/30'
              }`}
              aria-hidden="true"
            >
              {activeMemberStyle?.initial ?? activeUserInitial}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                  {activeUserDisplayName}
                </span>
                {isMaster && (
                  <span className="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-bold shrink-0">
                    <bdi dir="ltr">Master</bdi>
                  </span>
                )}
              </div>
              {authQuery.data?.email && (
                <div
                  dir="ltr"
                  title={authQuery.data.email}
                  className="text-[10px] text-[var(--text-muted)] truncate text-right"
                >
                  {authQuery.data.email}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 w-full pt-0.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
              className="flex-1 min-w-0 min-h-[42px] px-2.5 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-95 transition-all cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 shrink-0" />
              ) : (
                <Moon className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">{theme === 'dark' ? 'فاتح' : 'داكن'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                void handleLogout();
              }}
              aria-label="تسجيل الخروج أو تبديل الحساب"
              className="shrink-0 min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12 inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-95 transition-all cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>تبديل الحساب</span>
            </button>
          </div>
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-dvh w-full overflow-x-clip bg-transparent text-[var(--text-primary)] flex flex-col lg:flex-row">
      {/* =====================================================================
          DESKTOP RIGHT-SIDE SIDEBAR (RTL)
         ===================================================================== */}
      <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:shrink-0 border-e border-[var(--border-default)] bg-[var(--bg-glass)] backdrop-blur-xl sticky top-0 h-dvh overflow-hidden no-print">
        {renderSidebarBody(false)}
      </aside>

      {/* =====================================================================
          MOBILE SLIDE-OVER SIDE DRAWER (RTL)
         ===================================================================== */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex no-print" role="dialog" aria-modal="true" aria-label="القائمة الجانبية">
            <motion.button
              type="button"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              aria-label="إغلاق القائمة"
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px] cursor-pointer"
            />
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 36 }}
              className="relative z-10 w-[82vw] max-w-[300px] h-dvh bg-[var(--bg-elevated)] backdrop-blur-xl border-e border-[var(--border-default)] shadow-2xl flex flex-col overflow-hidden pt-safe pb-safe"
            >
              {renderSidebarBody(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* =====================================================================
          MOBILE & TABLET STICKY HEADER (Ultra-clean: Menu · Date/Progress · Bell)
         ===================================================================== */}
      <header className="lg:hidden sticky top-0 z-30 w-full max-w-full pt-safe px-2.5 sm:px-5 bg-[var(--bg-glass)] backdrop-blur-md border-b border-[var(--border-default)] no-print">
        <div className="h-14 w-full flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="فتح القائمة الجانبية"
              className="relative min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
              {unreadNotesCount > 0 && (
                <span
                  className="absolute top-2.5 end-2.5 w-2 h-2 rounded-full bg-orange-600 ring-2 ring-[var(--bg-surface)]"
                  aria-hidden="true"
                />
              )}
            </button>

            <ProgressRing
              completed={totalTodayDone}
              total={totalTodayCount}
              size={34}
              strokeWidth={3.5}
            />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-[var(--text-primary)] leading-tight truncate">
                {activeScreenTitle ?? arabicTodayLabel}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                <span
                  className={`w-4 h-4 rounded-full text-[9px] font-bold inline-flex items-center justify-center shrink-0 ring-1 ${
                    activeMemberStyle
                      ? `${activeMemberStyle.bg} ${activeMemberStyle.text} ${activeMemberStyle.ring}`
                      : 'bg-blue-600/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 ring-blue-500/30'
                  }`}
                  aria-hidden="true"
                >
                  {activeMemberStyle?.initial ?? activeUserInitial}
                </span>
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] leading-tight truncate">
                  {activeScreenTitle ? `${arabicTodayLabel} · ${activeUserDisplayName}` : activeUserDisplayName}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setNotifSheetOpen(true)}
              aria-label="مركز الإشعارات والإعدادات"
              title="مركز الإشعارات والإعدادات"
              className="relative min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
            >
              {notifications.deviceSubscribed ? (
                <BellRing className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              ) : (
                <Bell className="w-5 h-5" />
              )}
              {notifications.unreadCount > 0 && (
                <span className="absolute top-1.5 end-1 min-w-[17px] h-[17px] px-1 rounded-full bg-orange-600 text-white text-[10px] font-bold tabular-nums inline-flex items-center justify-center">
                  {notifications.unreadCount > 9
                    ? '+٩'
                    : toArabicNumber(notifications.unreadCount)}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* =====================================================================
          MAIN CONTENT STREAM (max-w-4xl centered on desktop)
         ===================================================================== */}
      <main
        className={
          activeTab === 'notes'
            ? 'flex-1 w-full min-w-0 p-0 pb-[calc(4rem+env(safe-area-inset-bottom))] lg:px-10 lg:py-6 flex flex-col'
            : activeTab === 'dean' || activeTab === 'daily' || activeTab === 'sudden'
              ? 'flex-1 w-full min-w-0 px-2.5 sm:px-6 lg:px-10 pt-1 sm:pt-3 pb-[calc(7.5rem+env(safe-area-inset-bottom))] lg:pb-12'
              : 'flex-1 w-full min-w-0 px-3.5 sm:px-6 lg:px-10 pt-4 sm:pt-7 pb-[calc(7.5rem+env(safe-area-inset-bottom))] lg:pb-12'
        }
      >
        <div className={activeTab === 'notes' ? 'w-full max-w-4xl mx-auto flex-1 flex flex-col min-h-0' : 'w-full max-w-4xl mx-auto'}>
          <OfflineBanner />

          <div className={activeTab === 'notes' ? 'flex-1 flex flex-col min-h-0' : undefined}>
            {activeTab === 'dean' && (
              <ChecklistView
                key="dean"
                list="dean"
                title="استقبال العميد"
                subtitle="تجهيزات ومهام الاستقبال الاختيارية."
                items={deanTasks}
                members={deanDayMembers}
                profiles={deanDayProfiles}
                currentUserId={currentUserId}
                boundMemberId={boundMemberId}
                isMaster={isMaster}
                isLoading={deanDayQuery.isLoading}
                isPreparingDay={
                  deanSelectedDate === todayDate && Boolean(deanDayQuery.data?.rolloverPending?.dean)
                }
                onRefreshDay={() => void deanDayQuery.refetch()}
                readOnlyDay={deanDayIsPast}
                viewingDate={deanSelectedDate}
                todayDate={todayDate}
                onSelectDate={(nextDate) => {
                  if (isValidIsoDate(nextDate)) {
                    setDeanSelectedDate(nextDate);
                  }
                }}
                deanDayMemberId={deanAssignment?.member_id ?? null}
                topSlot={
                  <Suspense fallback={null}>
                    <DeanDayHeader
                      compactTriggerOnly
                      selectedDate={deanSelectedDate}
                      todayDate={todayDate}
                      members={deanDayMembers}
                      profiles={deanDayProfiles}
                      assignment={deanAssignment}
                      isLoading={deanDayQuery.isLoading}
                      isSaving={
                        deanAssignMutation.isPending || deanConsecutiveDaysMutation.isPending
                      }
                      onSelectDate={(nextDate) => {
                        if (isValidIsoDate(nextDate)) {
                          setDeanSelectedDate(nextDate);
                        }
                      }}
                      onSelectMember={(memberId) =>
                        deanAssignMutation.mutate({
                          day: deanSelectedDate,
                          memberId,
                        })
                      }
                      onAssignConsecutiveDays={(memberId) =>
                        deanConsecutiveDaysMutation.mutate({
                          startDay: deanSelectedDate,
                          memberId,
                        })
                      }
                    />
                  </Suspense>
                }
                onAddClick={() => {
                  setEditingTask(null);
                  setEditingTaskIsOverride(false);
                  setConvertingNote(null);
                  setTaskSheetOpen(true);
                }}
                onVoiceClick={() => setVoiceSheetContext('dean')}
                onEditClick={(item, isOverride) => {
                  setEditingTask(item);
                  setEditingTaskIsOverride(isOverride);
                  setConvertingNote(null);
                  setTaskSheetOpen(true);
                }}
                onDelete={(item, isOverride) => {
                  if (isOverride) {
                    setDeleteOverrideTarget(item);
                  } else {
                    deleteTaskMutation.mutate(item);
                  }
                }}
                onStatusChange={(item, nextStatus) =>
                  statusMutation.mutate({
                    taskId: item.task_id,
                    status: nextStatus,
                    logDate: deanSelectedDate,
                  })
                }
                onRequestReopen={(item, isOverride) =>
                  setReopenTarget({ item, isAdminOverride: isOverride })
                }
                onCancelTask={(item) =>
                  statusMutation.mutate({
                    taskId: item.task_id,
                    status: 'cancelled',
                    logDate: item.log_date,
                  })
                }
                onSaveReason={(item, reasonNote) =>
                  saveReasonMutation.mutate({
                    taskId: item.task_id,
                    logDate: item.log_date,
                    reasonNote,
                  })
                }
                onReorder={(orderedIds) =>
                  reorderMutation.mutate({
                    list: 'dean',
                    orderedIds,
                    logDate: deanSelectedDate,
                  })
                }
              />
            )}

            {(activeTab === 'daily' || activeTab === 'sudden') && (
              <ChecklistView
                key={activeTab}
                list="daily"
                mode={activeTab === 'sudden' ? 'sudden' : 'daily'}
                title={activeTab === 'sudden' ? 'المهام المفاجئة' : 'المهام اليومية'}
                subtitle={
                  activeTab === 'sudden'
                    ? 'المهام المفاجئة الطارئة ليوم واحد فقط — مخصّصة للمهام المفاجئة فقط.'
                    : 'المهام اليومية الروتينية والمفاجئة للفريق — يبدأ يوم العمل الساعة ٢:٠٠ صباحاً بتوقيت القاهرة.'
                }
                items={viewingDailyTasks}
                members={dailyDayMembers}
                profiles={dailyDayProfiles}
                currentUserId={currentUserId}
                boundMemberId={boundMemberId}
                isMaster={isMaster}
                isLoading={dailyDayQuery.isLoading}
                isPreparingDay={
                  dailySelectedDate === todayDate &&
                  Boolean(dailyDayQuery.data?.rolloverPending?.daily)
                }
                onRefreshDay={() => void dailyDayQuery.refetch()}
                readOnlyDay={dailyDayIsPast}
                viewingDate={dailySelectedDate}
                todayDate={todayDate}
                onSelectDate={(nextDate) => {
                  if (isValidIsoDate(nextDate)) {
                    setDailySelectedDate(nextDate);
                  }
                }}
                onAddClick={() => {
                  setEditingTask(null);
                  setEditingTaskIsOverride(false);
                  setConvertingNote(null);
                  setTaskSheetOpen(true);
                }}
                onVoiceClick={() => setVoiceSheetContext('daily')}
                onEditClick={(item, isOverride) => {
                  setEditingTask(item);
                  setEditingTaskIsOverride(isOverride);
                  setConvertingNote(null);
                  setTaskSheetOpen(true);
                }}
                onDelete={(item, isOverride) => {
                  if (isOverride) {
                    setDeleteOverrideTarget(item);
                  } else {
                    deleteTaskMutation.mutate(item);
                  }
                }}
                onStatusChange={(item, nextStatus) =>
                  statusMutation.mutate({
                    taskId: item.task_id,
                    status: nextStatus,
                    logDate: dailySelectedDate,
                  })
                }
                onRequestReopen={(item, isOverride) =>
                  setReopenTarget({ item, isAdminOverride: isOverride })
                }
                onCancelTask={(item) =>
                  statusMutation.mutate({
                    taskId: item.task_id,
                    status: 'cancelled',
                    logDate: item.log_date,
                  })
                }
                onSaveReason={(item, reasonNote) =>
                  saveReasonMutation.mutate({
                    taskId: item.task_id,
                    logDate: item.log_date,
                    reasonNote,
                  })
                }
                onReorder={(orderedIds) =>
                  reorderMutation.mutate({
                    list: 'daily',
                    orderedIds,
                    logDate: dailySelectedDate,
                  })
                }
              />
            )}

            {activeTab === 'notes' && (
              <Suspense fallback={<SkeletonCards count={4} />}>
                <NotesView
                  notes={notes}
                  members={dayMembers.length > 0 ? dayMembers : authMembers}
                  profiles={dayProfiles}
                  currentUserId={currentUserId}
                  boundMemberId={boundMemberId}
                  isMaster={isMaster}
                  isLoading={notesQuery.isLoading}
                  sending={sendNoteMutation.isPending}
                  unreadCutoffAt={notesUnreadCutoff}
                  highlightedNoteId={highlightedNoteId}
                  onClearHighlight={() => setHighlightedNoteId(null)}
                  onSend={(payload) => sendNoteMutation.mutate(payload)}
                  onEdit={(noteId, body) => editNoteMutation.mutate({ noteId, body })}
                  onDelete={(note) => deleteNoteMutation.mutate(note)}
                  onConvertToTask={(note) => {
                    setEditingTask(null);
                    setEditingTaskIsOverride(false);
                    setConvertingNote(note);
                    setTaskSheetOpen(true);
                  }}
                  onSeenLatest={(latestCreatedAt) => {
                    if (!notesLastReadAt || latestCreatedAt > notesLastReadAt) {
                      markNotesReadMutation.mutate(latestCreatedAt);
                    }
                  }}
                  onOpenVoice={() => setVoiceSheetContext('notes')}
                />
              </Suspense>
            )}

            {(activeTab === 'report' || activeTab === 'history') && (
              <div className="mb-3.5 flex items-center justify-center sm:justify-start no-print">
                <div
                  className="inline-flex items-center rounded-full bg-[var(--bg-subtle)] border border-[var(--border-default)] p-0.5 w-full sm:w-auto"
                  role="tablist"
                  aria-label="التبديل بين التقرير والتصدير"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'report'}
                    onClick={() => setActiveTab('report')}
                    className={`flex-1 sm:flex-initial min-h-[40px] px-4 sm:px-5 rounded-full text-xs font-bold whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.97] ${
                      activeTab === 'report'
                        ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <ClipboardCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>التقرير</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'history'}
                    onClick={() => setActiveTab('history')}
                    className={`flex-1 sm:flex-initial min-h-[40px] px-4 sm:px-5 rounded-full text-xs font-bold whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.97] ${
                      activeTab === 'history'
                        ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>التصدير</span>
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'report' && (
              <Suspense fallback={<SkeletonCards count={4} />}>
                <YesterdayReportView
                  todayDate={todayDate}
                  userId={currentUserId}
                  isMaster={isMaster}
                />
              </Suspense>
            )}

            {activeTab === 'history' && (
              <Suspense fallback={<SkeletonCards count={3} />}>
                <HistoryExportView todayDate={todayDate} userId={currentUserId} />
              </Suspense>
            )}

            {activeTab === 'commitments' && (
              <Suspense fallback={<SkeletonCards count={4} />}>
                <WeeklyCommitmentsView userId={currentUserId} />
              </Suspense>
            )}
          </div>
        </div>
      </main>

      {/* =====================================================================
          MOBILE FLOATING "+ إضافة" BUTTON (hidden on Notes, Report, History, Commitments, and non-Master past days)
         ===================================================================== */}
      {activeTab !== 'history' &&
        activeTab !== 'report' &&
        activeTab !== 'notes' &&
        activeTab !== 'commitments' &&
        !(activeTab === 'dean' && deanDayIsPast && !isMaster) &&
        !((activeTab === 'daily' || activeTab === 'sudden') && dailyDayIsPast && !isMaster) && (
          <div className="sm:hidden fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] end-4 z-30 flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => setVoiceSheetContext(currentTaskList)}
              aria-label="إضافة مهمة بالصوت"
              style={{ boxShadow: 'var(--shadow-fab)' }}
              className="min-h-[48px] min-w-[48px] rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] text-blue-600 dark:text-blue-400 inline-flex items-center justify-center active:scale-95 transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Mic className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={openFabAction}
              aria-label="إضافة مهمة جديدة"
              style={{ boxShadow: 'var(--shadow-fab)' }}
              className="min-h-[48px] px-5 rounded-full bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm inline-flex items-center gap-2 active:scale-95 transition-transform cursor-pointer"
            >
              <Plus className="w-5 h-5" />
              <span>إضافة</span>
            </button>
          </div>
        )}

      {/* =====================================================================
          MOBILE FIXED BOTTOM TAB BAR (2 Primary Tabs: المهام | المفاجئة)
         ===================================================================== */}
      <nav
        aria-label="أقسام التطبيق الرئيسية"
        className="lg:hidden fixed bottom-0 inset-x-0 w-full z-30 bg-[var(--bg-glass)] backdrop-blur-md border-t border-[var(--border-default)] pb-safe no-print"
      >
        <div className="w-full grid grid-cols-2 h-16 items-center px-3">
          {bottomNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`relative w-full h-full min-w-0 px-2 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active
                    ? item.urgentBadge
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-blue-600 dark:text-blue-400'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <span
                  className={`relative px-5 py-1 rounded-full inline-flex items-center justify-center transition-colors ${
                    active
                      ? item.urgentBadge
                        ? 'bg-red-500/12 dark:bg-red-500/18'
                        : 'bg-blue-50 dark:bg-blue-500/18'
                      : ''
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" strokeWidth={active ? 2.4 : 1.9} />
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      className={`absolute -top-0.5 end-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold tabular-nums inline-flex items-center justify-center shadow-xs ${
                        item.urgentBadge
                          ? 'bg-red-600 text-white'
                          : 'bg-blue-600 dark:bg-blue-500 text-white'
                      }`}
                    >
                      {item.badge > 99 ? '+٩٩' : toArabicNumber(item.badge)}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate text-xs font-bold leading-none whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* =====================================================================
          MODALS / BOTTOM SHEETS
         ===================================================================== */}
      {taskSheetOpen && (
        <Suspense fallback={null}>
          <TaskFormSheet
            open={taskSheetOpen}
            list={editingTask ? editingTask.list : convertingNote ? 'daily' : currentTaskList}
            editingTask={editingTask}
            initialTitle={convertingNote?.body}
            convertingNote={Boolean(convertingNote)}
            defaultTaskType={activeTab === 'sudden' ? 'sudden' : 'routine'}
            defaultWorkDate={
              convertingNote
                ? todayDate
                : currentTaskList === 'dean'
                  ? deanSelectedDate
                  : dailySelectedDate
            }
            deanDayOwnerId={deanAssignment?.member_id ?? null}
            deanDayLabel={formatArabicShortDate(deanSelectedDate)}
            defaultOwnerId={boundMemberId}
            members={deanDayMembers.length > 0 ? deanDayMembers : authMembers}
            isAdminOverride={editingTaskIsOverride}
            submitting={
              createTaskMutation.isPending ||
              updateTaskMutation.isPending ||
              convertNoteMutation.isPending
            }
            onClose={() => {
              setTaskSheetOpen(false);
              setEditingTask(null);
              setEditingTaskIsOverride(false);
              setConvertingNote(null);
            }}
            onOpenVoice={
              convertingNote
                ? undefined
                : () => {
                    setTaskSheetOpen(false);
                    setEditingTask(null);
                    setEditingTaskIsOverride(false);
                    setConvertingNote(null);
                    setVoiceSheetContext(currentTaskList);
                  }
            }
            onSubmit={(values) => {
              if (convertingNote) {
                convertNoteMutation.mutate({
                  noteId: convertingNote.id,
                  list: values.list,
                  title: values.title,
                  task_type: values.task_type,
                  is_general: values.is_general,
                  owner_id: values.owner_id,
                  work_date: values.work_date,
                  repeat_days: values.repeat_days,
                  remind_at: values.remind_at,
                });
              } else if (editingTask) {
                updateTaskMutation.mutate({
                  taskId: editingTask.task_id,
                  list: editingTask.list,
                  title: values.title,
                  owner_id: values.owner_id,
                  task_type: values.task_type,
                  is_general: values.is_general,
                  work_date: values.work_date,
                  repeat_days: values.repeat_days,
                  remind_at: values.remind_at,
                  logDate: editingTask.log_date,
                });
              } else {
                createTaskMutation.mutate({
                  list: values.list,
                  title: values.title,
                  owner_id: values.owner_id,
                  task_type: values.task_type,
                  is_general: values.is_general,
                  work_date: values.work_date,
                  repeat_days: values.repeat_days,
                  remind_at: values.remind_at,
                  log_date: values.work_date,
                });
              }
            }}
          />
        </Suspense>
      )}

      {/* Voice Input & Editable Review Sheet (Lazy-loaded, create-only) */}
      {voiceSheetContext && (
        <Suspense fallback={null}>
          <VoiceInputSheet
            open={Boolean(voiceSheetContext)}
            sourceContext={voiceSheetContext}
            members={dayMembers.length > 0 ? dayMembers : authMembers}
            currentUserId={currentUserId}
            boundMemberId={boundMemberId}
            activeDeanDate={deanSelectedDate}
            activeDeanOwnerId={deanAssignment?.member_id ?? null}
            onClose={() => setVoiceSheetContext(null)}
            onConfirmNote={async (payload) => {
              const created = await api.createNote(payload);
              void qc.invalidateQueries({ queryKey: notesQueryKey });
              markNotesReadMutation.mutate(created.created_at);
              toast.success('تم إرسال الملاحظة بنجاح.');
              return { id: created.id };
            }}
            onConfirmTask={async (payload) => {
              const created = await api.createTask(payload);
              void qc.invalidateQueries({ queryKey: dayQueryPrefix });
              toast.success('تمت إضافة المهمة بنجاح.');
              return { task_id: created.task_id };
            }}
          />
        </Suspense>
      )}

      {/* Reopen Confirmation Sheet (Normal Completer & Master Admin Override) */}
      <BottomSheet
        open={Boolean(reopenTarget)}
        onClose={() => setReopenTarget(null)}
        title={
          reopenTarget?.isAdminOverride
            ? 'تأكيد إعادة الفتح (تجاوز الإدارة)'
            : 'تأكيد إعادة فتح المهمة'
        }
        subtitle={reopenTarget?.item.title_snapshot}
      >
        {reopenTarget && (
          <div className="space-y-4">
            {reopenTarget.isAdminOverride ? (
              <div className="rounded-2xl border border-amber-300/80 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/15 p-3.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  أنت تستخدم صلاحية <strong>تجاوز الإدارة (<bdi dir="ltr">Master</bdi>)</strong> لإعادة فتح مهمة أنجزها{' '}
                  <strong>
                    {resolveUserDisplayName(
                      reopenTarget.item.completed_by,
                      dayProfiles,
                      dayMembers,
                      reopenTarget.item.done_by
                    )}
                  </strong>
                  . سيتم تسجيل هذا الإجراء تلقائياً في سجل تدقيق الإدارة وإشعار العضو المنجز.
                </span>
              </div>
            ) : (
              <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                ستعود المهمة إلى حالة{' '}
                <strong className="text-[var(--text-primary)]">
                  «<StatusLabelText status="todo" />»
                </strong>{' '}
                وسيُفتح قفل التعديل عليها لجميع أعضاء الفريق حتى يتم إنجازها مجدداً.
              </p>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={statusMutation.isPending}
                onClick={() => {
                  statusMutation.mutate({
                    taskId: reopenTarget.item.task_id,
                    status: 'todo',
                    logDate: reopenTarget.item.log_date,
                  });
                }}
                className={`flex-1 min-h-[46px] px-4 py-2.5 rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 ${
                  reopenTarget.isAdminOverride
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white'
                }`}
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>
                  {statusMutation.isPending
                    ? 'جاري إعادة الفتح...'
                    : reopenTarget.isAdminOverride
                      ? 'تأكيد إعادة الفتح (تجاوز الإدارة)'
                      : 'نعم، أعد فتح المهمة'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setReopenTarget(null)}
                className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[var(--border-default)] text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* Master Admin Override Delete Confirmation Sheet */}
      <BottomSheet
        open={Boolean(deleteOverrideTarget)}
        onClose={() => setDeleteOverrideTarget(null)}
        title="تأكيد حذف مهمة منجزة (تجاوز الإدارة)"
        subtitle={deleteOverrideTarget?.title_snapshot}
      >
        {deleteOverrideTarget && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-500/15 p-3.5 flex items-start gap-2.5 text-xs text-red-700 dark:text-red-300 leading-relaxed">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                هذه المهمة أنجزها{' '}
                <strong>
                  {resolveUserDisplayName(
                    deleteOverrideTarget.completed_by,
                    dayProfiles,
                    dayMembers,
                    deleteOverrideTarget.done_by
                  )}
                </strong>
                . حذفها بصلاحية <strong>تجاوز الإدارة</strong> سيتم تسجيله في سجل التدقيق.
              </span>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={deleteTaskMutation.isPending}
                onClick={() => deleteTaskMutation.mutate(deleteOverrideTarget)}
                className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                {deleteTaskMutation.isPending ? 'جاري الحذف...' : 'تأكيد الحذف (تجاوز الإدارة)'}
              </button>
              <button
                type="button"
                onClick={() => setDeleteOverrideTarget(null)}
                className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[var(--border-default)] text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* Master-Only Audit Log Sheet (Lazy-loaded) */}
      {auditSheetOpen && (
        <Suspense fallback={null}>
          <AdminAuditSheet
            open={auditSheetOpen}
            onClose={() => setAuditSheetOpen(false)}
            isMaster={isMaster}
            userId={currentUserId}
          />
        </Suspense>
      )}

      {/* Notification Center & Display Settings Sheet (Lazy-loaded) */}
      {notifSheetOpen && (
        <Suspense fallback={null}>
          <NotificationSheet
            open={notifSheetOpen}
            onClose={() => setNotifSheetOpen(false)}
            notifications={notifications.notifications}
            unreadCount={notifications.unreadCount}
            isLoadingNotifications={notifications.isLoadingNotifications}
            preferences={notifications.preferences}
            savingPreferences={notifications.savingPreferences}
            boundMemberId={notifications.boundMemberId}
            bindingMember={notifications.bindingMember}
            permission={notifications.permission}
            pushSupported={notifications.pushSupported}
            iosNeedsInstall={notifications.iosNeedsInstall}
            deviceSubscribed={notifications.deviceSubscribed}
            deviceCount={notifications.deviceCount}
            pushBusy={notifications.pushBusy}
            pushStatusNote={notifications.pushStatusNote}
            lastTestResult={notifications.lastTestResult}
            testSending={notifications.testSending}
            onEnableOnThisDevice={notifications.enableOnThisDevice}
            onDisableOnThisDevice={notifications.disableOnThisDevice}
            onSendTestPush={notifications.sendTestPush}
            onMarkRead={notifications.markRead}
            onMarkAllRead={notifications.markAllRead}
            onUpdatePreferences={notifications.updatePreferences}
            onBindMember={notifications.bindMember}
            onOpenUrl={handleNavigateUrl}
            userEmail={authQuery.data?.email ?? null}
            userDisplayName={authQuery.data?.displayName ?? null}
            currentUserId={currentUserId}
            members={dayMembers.length > 0 ? dayMembers : authMembers}
            onLogout={() => {
              setNotifSheetOpen(false);
              void handleLogout();
            }}
            themePreference={themePreference}
            onChangeThemePreference={setThemePreference}
          />
        </Suspense>
      )}

      {/* Purely cosmetic, non-blocking Cairo time-aware Welcome Overlay (1.2s or tap to skip) */}
      {welcomeIdentity && (
        <Suspense fallback={null}>
          <WelcomeOverlay
            open={Boolean(welcomeIdentity)}
            identity={welcomeIdentity}
            onDismiss={dismissWelcome}
          />
        </Suspense>
      )}
    </div>
  );
}
