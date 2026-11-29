import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  Bell,
  BellRing,
  CalendarClock,
  CheckSquare,
  GraduationCap,
  Languages,
  LogOut,
  Moon,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  StickyNote,
  Sun,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { AuthGate } from './components/AuthGate';
import { BottomSheet } from './components/BottomSheet';
import { ChecklistView } from './components/ChecklistView';
import { DeanDayHeader } from './components/DeanDayHeader';
import { MemberLinkGate } from './components/MemberLinkGate';
import { NoteFormSheet } from './components/NoteFormSheet';
import { NotesView } from './components/NotesView';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { ProgressRing } from './components/ProgressRing';
import { AppShellSkeleton, SkeletonCards } from './components/SkeletonCards';
import { StatusLabelText } from './components/StatusBadge';
import { TaskFormSheet } from './components/TaskFormSheet';
import { useCairoMidnight } from './hooks/useCairoMidnight';
import { useNotifications } from './hooks/useNotifications';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { useTheme } from './hooks/useTheme';
import { api } from './lib/api';
import { isSupabaseEnabled, supabase } from './lib/supabase';
import {
  cairoToday,
  formatArabicDate,
  formatArabicShortDate,
  isValidIsoDate,
  toArabicNumber,
} from './shared/cairoTime';
import { StatusLabelProvider, useStatusLabels } from './shared/statusLabels';
import {
  MEMBER_STYLES,
  getMemberName,
  resolveUserDisplayName,
  type DayDataResponse,
  type NoteItem,
  type NoteType,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
} from './shared/types';

// Lazy-load secondary heavy views to keep initial mobile load fast
const HistoryExportView = lazy(() =>
  import('./components/HistoryExportView').then((m) => ({ default: m.HistoryExportView }))
);
const NotificationSheet = lazy(() =>
  import('./components/NotificationPopover').then((m) => ({ default: m.NotificationSheet }))
);
const AdminAuditSheet = lazy(() =>
  import('./components/AdminAuditSheet').then((m) => ({ default: m.AdminAuditSheet }))
);

type ActiveTab = 'dean' | 'daily' | 'notes' | 'history';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <StatusLabelProvider>
        <MotionConfig reducedMotion="user">
          <AgendaApp />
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

function getInitialTabFromUrl(): ActiveTab {
  if (typeof window === 'undefined') return 'dean';
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param === 'dean' || param === 'daily' || param === 'notes' || param === 'history') {
    return param;
  }
  return 'dean';
}

function getInitialDeanDateFromUrl(): string {
  const fallback = cairoToday();
  if (typeof window === 'undefined') return fallback;
  const param = new URLSearchParams(window.location.search).get('day');
  if (param && isValidIsoDate(param)) {
    return param;
  }
  return fallback;
}

function AgendaApp() {
  const qc = useQueryClient();
  const { theme, preference: themePreference, setThemePreference, toggleTheme } = useTheme();
  const { locale: statusLocale, toggleLocale: toggleStatusLocale } = useStatusLabels();
  const [activeTab, setActiveTab] = useState<ActiveTab>(getInitialTabFromUrl);
  const [deanSelectedDate, setDeanSelectedDate] = useState<string>(getInitialDeanDateFromUrl);

  // Sheets state
  const [taskSheetOpen, setTaskSheetOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskLogItem | null>(null);
  const [editingTaskIsOverride, setEditingTaskIsOverride] = useState(false);
  const [reopenTarget, setReopenTarget] = useState<{
    item: TaskLogItem;
    isAdminOverride: boolean;
  } | null>(null);
  const [deleteOverrideTarget, setDeleteOverrideTarget] = useState<TaskLogItem | null>(null);
  const [noteSheetOpen, setNoteSheetOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);
  const [notifSheetOpen, setNotifSheetOpen] = useState(false);
  const [auditSheetOpen, setAuditSheetOpen] = useState(false);

  // Auth status query — always verify live Supabase user, never serve stale identity across logins
  const authQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: () => api.getAuthStatus(),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });

  const isAuthenticated = Boolean(authQuery.data?.authenticated);
  const currentUserId = authQuery.data?.userId ?? null;
  const isMaster = Boolean(authQuery.data?.isMaster);
  const authMembers = authQuery.data?.members ?? [];

  const resetAllSheets = useCallback(() => {
    setTaskSheetOpen(false);
    setEditingTask(null);
    setEditingTaskIsOverride(false);
    setReopenTarget(null);
    setDeleteOverrideTarget(null);
    setNoteSheetOpen(false);
    setEditingNote(null);
    setNotifSheetOpen(false);
    setAuditSheetOpen(false);
  }, []);

  const prevUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isSupabaseEnabled || !supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUid = session?.user?.id ?? null;
      if (nextUid !== prevUserIdRef.current) {
        prevUserIdRef.current = nextUid;
        resetAllSheets();
        qc.clear();
      }
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }, [qc, resetAllSheets]);

  // Keep prevUserIdRef aligned once initial auth status loads
  useEffect(() => {
    if (currentUserId !== prevUserIdRef.current) {
      prevUserIdRef.current = currentUserId;
    }
  }, [currentUserId]);

  // Track previous Cairo today so midnight rollover advances deanSelectedDate only if user was on today
  const prevTodayRef = useRef<string>(cairoToday());

  // Africa/Cairo midnight rollover (no cron)
  const handleMidnightRollover = useCallback(
    (newDate: string) => {
      const previousToday = prevTodayRef.current;
      prevTodayRef.current = newDate;
      setDeanSelectedDate((curr) => (curr === previousToday ? newDate : curr));
      void qc.invalidateQueries({ queryKey: ['day'] });
      void qc.invalidateQueries({ queryKey: ['history'] });
      toast.info(`يوم جديد سعيد — ${formatArabicDate(newDate)}، تم تجديد المهام تلقائياً.`);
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
      if (param === 'dean' || param === 'daily' || param === 'notes' || param === 'history') {
        setActiveTab(param);
      }
      const dayParam = parsed.searchParams.get('day');
      if (dayParam && isValidIsoDate(dayParam)) {
        setDeanSelectedDate(dayParam);
      }
    } catch {
      // ignore invalid URLs
    }
  }, []);

  // Server-side Web Push subscription manager & in-app Notification Center
  const notifications = useNotifications({
    isAuthenticated,
    userId: currentUserId,
    onNavigateUrl: handleNavigateUrl,
  });

  const boundMemberId = authQuery.data?.boundMemberId ?? notifications.boundMemberId ?? null;
  const isReadyForData = isAuthenticated && Boolean(currentUserId) && boundMemberId !== null;

  const dayQueryPrefix = ['day', currentUserId ?? 'anon'] as const;
  const dayQueryKey = ['day', currentUserId ?? 'anon', todayDate] as const;
  const deanDayQueryKey = ['day', currentUserId ?? 'anon', deanSelectedDate] as const;
  const notesQueryKey = ['notes', currentUserId ?? 'anon'] as const;
  const adminAuditQueryKey = ['admin-audit-logs', currentUserId ?? 'anon'] as const;

  // Today's tasks & logs query (user-scoped key)
  const dayQuery = useQuery({
    queryKey: dayQueryKey,
    queryFn: () => api.getDay(todayDate),
    enabled: isReadyForData,
  });

  // Dean tab selected day query (automatically shares cache with dayQuery when viewing today)
  const deanDayQuery = useQuery({
    queryKey: deanDayQueryKey,
    queryFn: () => api.getDay(deanSelectedDate),
    enabled: isReadyForData,
  });

  // Persistent notes query (user-scoped key)
  const notesQuery = useQuery({
    queryKey: notesQueryKey,
    queryFn: () => api.getNotes(),
    enabled: isReadyForData,
  });

  const todayDeanTasks = dayQuery.data?.dean ?? [];
  const dailyTasks = dayQuery.data?.daily ?? [];
  const dayMembers = dayQuery.data?.members ?? [];
  const dayProfiles = dayQuery.data?.profiles ?? [];

  const deanTasks = deanDayQuery.data?.dean ?? [];
  const deanAssignment = deanDayQuery.data?.deanAssignment;
  const deanDayMembers = deanDayQuery.data?.members ?? dayMembers;
  const deanDayProfiles = deanDayQuery.data?.profiles ?? dayProfiles;
  const deanDayIsPast = deanSelectedDate < todayDate;

  const notes = notesQuery.data?.notes ?? [];

  const allTodayTasks = [...todayDeanTasks, ...dailyTasks];
  const totalTodayCount = allTodayTasks.length;
  const totalTodayDone = allTodayTasks.filter((t) => t.status === 'done').length;

  // Live Realtime cache sync (agenda tables + user's notifications table)
  useRealtimeSync({
    enabled: isAuthenticated && Boolean(currentUserId),
    userId: currentUserId,
  });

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
      if (vars.status !== 'done' && reopenTarget?.item.task_id === vars.taskId) {
        toast.success(
          reopenTarget.isAdminOverride
            ? 'تمت إعادة فتح المهمة (تجاوز الإدارة) وتسجيل الإجراء في السجل.'
            : 'تمت إعادة فتح المهمة.'
        );
        setReopenTarget(null);
      }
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

  const createTaskMutation = useMutation({
    mutationFn: (vars: {
      list: TaskListType;
      title: string;
      owner_id?: number | null;
      remind_at?: string | null;
      log_date?: string;
    }) => api.createTask(vars),
    onSuccess: () => {
      setTaskSheetOpen(false);
      setEditingTask(null);
      setEditingTaskIsOverride(false);
      toast.success('تمت إضافة المهمة بنجاح.');
      void qc.invalidateQueries({ queryKey: dayQueryPrefix });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر إضافة المهمة.');
    },
  });

  const updateTaskMutation = useMutation({
    mutationFn: (vars: {
      taskId: string;
      list: TaskListType;
      title: string;
      owner_id: number | null;
      remind_at?: string | null;
      logDate?: string;
    }) =>
      api.updateTask(vars.taskId, {
        title: vars.title,
        ...(vars.list === 'daily' && typeof vars.owner_id === 'number'
          ? { owner_id: vars.owner_id }
          : {}),
        remind_at: vars.remind_at,
      }),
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
                  owner_id:
                    vars.list === 'daily' && typeof vars.owner_id === 'number'
                      ? vars.owner_id
                      : t.owner_id,
                  remind_at: vars.remind_at !== undefined ? vars.remind_at : t.remind_at,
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
  // Optimistic Notes Mutations
  // ---------------------------------------------------------------------------

  const createNoteMutation = useMutation({
    mutationFn: (vars: {
      body: string;
      type: NoteType | null;
      note_date: string | null;
      created_by: number | null;
      remind_at?: string | null;
    }) => api.createNote(vars),
    onSuccess: () => {
      setNoteSheetOpen(false);
      setEditingNote(null);
      toast.success('تمت إضافة الملاحظة.');
      void qc.invalidateQueries({ queryKey: notesQueryKey });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر حفظ الملاحظة.');
    },
  });

  const updateNoteMutation = useMutation({
    mutationFn: (vars: {
      noteId: string;
      body?: string;
      type?: NoteType | null;
      note_date?: string | null;
      is_done?: boolean;
      remind_at?: string | null;
    }) =>
      api.updateNote(vars.noteId, {
        body: vars.body,
        type: vars.type,
        note_date: vars.note_date,
        is_done: vars.is_done,
        remind_at: vars.remind_at,
      }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: notesQueryKey });
      const previous = qc.getQueryData<{ notes: NoteItem[] }>(notesQueryKey);
      if (previous) {
        qc.setQueryData<{ notes: NoteItem[] }>(notesQueryKey, {
          notes: previous.notes.map((n) => {
            if (n.id !== vars.noteId) return n;
            const nextDone = vars.is_done !== undefined ? vars.is_done : n.is_done;
            return {
              ...n,
              body: vars.body !== undefined ? vars.body : n.body,
              type: vars.type !== undefined ? vars.type : n.type,
              note_date: vars.note_date !== undefined ? vars.note_date : n.note_date,
              remind_at: vars.remind_at !== undefined ? vars.remind_at : n.remind_at,
              is_done: nextDone,
              done_at:
                vars.is_done !== undefined
                  ? nextDone
                    ? new Date().toISOString()
                    : null
                  : n.done_at,
            };
          }),
        });
      }
      return { previous };
    },
    onSuccess: (_res, vars) => {
      if (vars.body !== undefined) {
        setNoteSheetOpen(false);
        setEditingNote(null);
        toast.success('تم تعديل الملاحظة.');
      }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(notesQueryKey, ctx.previous);
      toast.error('تعذر تحديث الملاحظة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: notesQueryKey });
    },
  });

  const archiveNoteMutation = useMutation({
    mutationFn: (note: NoteItem) => api.archiveNote(note.id),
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
    onSuccess: (_res, note) => {
      toast('تمت أرشفة الملاحظة', {
        description: note.body.slice(0, 70),
        action: {
          label: 'تراجع',
          onClick: () => {
            void api.restoreNote(note.id).then(() => {
              void qc.invalidateQueries({ queryKey: notesQueryKey });
              toast.success('تم استرجاع الملاحظة.');
            });
          },
        },
        duration: 6000,
      });
    },
    onError: (_err, _note, ctx) => {
      if (ctx?.previous) qc.setQueryData(notesQueryKey, ctx.previous);
      toast.error('تعذر أرشفة الملاحظة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: notesQueryKey });
    },
  });

  const handleLogout = async () => {
    resetAllSheets();
    try {
      await api.logout();
    } finally {
      prevUserIdRef.current = null;
      await qc.cancelQueries();
      qc.clear();
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
      toast.info('تم تسجيل الخروج ومسح بيانات الجلسة.');
    }
  };

  // Skeleton Loader instead of blank spinner
  if (authQuery.isLoading) {
    return <AppShellSkeleton />;
  }

  // Auth Gate (Supabase Email + Password only)
  if (!isAuthenticated && authQuery.data) {
    return (
      <AuthGate
        status={authQuery.data}
        onAuthenticated={() => {
          qc.clear();
          void qc.invalidateQueries({ queryKey: ['auth-status'] });
        }}
      />
    );
  }

  // Mandatory first-login member link gate: prevent unlinked users from entering ambiguous state
  if (isAuthenticated && authQuery.data && currentUserId && authQuery.data.boundMemberId === null) {
    return (
      <MemberLinkGate
        userId={currentUserId}
        email={authQuery.data.email ?? null}
        members={authMembers}
        onLinked={() => {
          void qc.invalidateQueries({ queryKey: ['auth-status'] });
          void qc.invalidateQueries({ queryKey: ['bound-member-id'] });
        }}
        onLogout={() => void handleLogout()}
      />
    );
  }

  const activeUserDisplayName =
    authQuery.data?.displayName || authQuery.data?.email || 'حسابك';
  const activeMemberStyle = boundMemberId ? MEMBER_STYLES[boundMemberId] : null;
  const activeUserInitial = activeUserDisplayName.trim().charAt(0) || '؟';

  const currentTaskList: TaskListType = activeTab === 'daily' ? 'daily' : 'dean';
  const openNotesCount = notes.filter((n) => !n.is_done).length;
  const arabicTodayLabel = formatArabicDate(todayDate);

  const openFabAction = () => {
    if (activeTab === 'notes') {
      setEditingNote(null);
      setNoteSheetOpen(true);
    } else {
      setEditingTask(null);
      setEditingTaskIsOverride(false);
      setTaskSheetOpen(true);
    }
  };

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    mobileLabel: string;
    icon: typeof GraduationCap;
    badge?: number;
  }> = [
    {
      id: 'dean',
      label: 'استقبال العميد',
      mobileLabel: 'استقبال العميد',
      icon: GraduationCap,
      badge: deanTasks.filter((t) => t.status !== 'done').length,
    },
    {
      id: 'daily',
      label: 'المهام اليومية',
      mobileLabel: 'المهام اليومية',
      icon: CheckSquare,
      badge: dailyTasks.filter((t) => t.status !== 'done').length,
    },
    {
      id: 'notes',
      label: 'ملاحظات',
      mobileLabel: 'ملاحظات',
      icon: StickyNote,
      badge: openNotesCount,
    },
  ];

  return (
    <div className="min-h-dvh w-full overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col lg:flex-row">
      {/* =====================================================================
          DESKTOP RIGHT-SIDE SIDEBAR (RTL)
         ===================================================================== */}
      <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:shrink-0 border-e border-[var(--border-default)] bg-[var(--bg-surface)] sticky top-0 h-dvh overflow-hidden no-print">
        <div className="shrink-0 p-5 pb-4 border-b border-[var(--border-default)]">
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
          </div>

          {/* Cairo Date + Overall Progress Summary Card */}
          <div className="mt-4 rounded-2xl bg-[var(--bg-subtle)]/80 dark:bg-slate-800/60 border border-[var(--border-default)] p-3 flex items-center gap-3">
            <ProgressRing
              completed={totalTodayDone}
              total={totalTodayCount}
              size={46}
              strokeWidth={4.5}
              label="إنجاز اليوم الكلي"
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

        {/* Navigation Links */}
        <nav className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-1" aria-label="التنقل الرئيسي">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-between gap-3 active:scale-[0.99] transition-all cursor-pointer ${
                  active
                    ? 'bg-blue-600/10 dark:bg-blue-500/18 text-blue-700 dark:text-blue-300'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="flex items-center gap-3 whitespace-nowrap">
                  <Icon className="w-[18px] h-[18px] shrink-0" />
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`min-w-[22px] h-5 px-1.5 rounded-full text-[11px] font-bold tabular-nums inline-flex items-center justify-center ${
                      active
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

          <div className="pt-3 mt-3 border-t border-[var(--border-default)]">
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 active:scale-[0.99] transition-all cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-blue-600/10 dark:bg-blue-500/18 text-blue-700 dark:text-blue-300'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <CalendarClock className="w-[18px] h-[18px] shrink-0" />
              <span className="whitespace-nowrap">السجل والتصدير</span>
            </button>
          </div>
        </nav>

        {/* Footer Controls (always pinned at bottom of sidebar) */}
        <div className="shrink-0 w-full p-3.5 border-t border-[var(--border-default)] space-y-1.5">
          <PWAInstallButton variant="sidebar" />

          <button
            type="button"
            onClick={() => setNotifSheetOpen(true)}
            className="w-full min-h-[44px] px-3.5 rounded-xl text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 transition-colors cursor-pointer"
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
              onClick={() => setAuditSheetOpen(true)}
              className="w-full min-h-[44px] px-3.5 rounded-xl text-sm font-medium text-amber-800 dark:text-amber-300 bg-amber-50 hover:bg-amber-100/80 dark:bg-amber-500/15 dark:hover:bg-amber-500/22 flex items-center justify-between gap-2 transition-colors cursor-pointer"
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
            className="w-full min-h-[42px] px-3.5 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 transition-colors cursor-pointer"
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

          {/* Logged-in User Identity Card (Desktop Sidebar) */}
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
              className="flex-1 min-w-0 min-h-[44px] px-2.5 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-95 transition-all cursor-pointer"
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
              onClick={handleLogout}
              aria-label="تسجيل الخروج أو تبديل الحساب"
              className="shrink-0 min-h-[44px] px-3 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12 inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-95 transition-all cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>تبديل الحساب</span>
            </button>
          </div>
        </div>
      </aside>

      {/* =====================================================================
          MOBILE & TABLET STICKY HEADER (<= 56px, safe-area inset)
         ===================================================================== */}
      <header className="lg:hidden sticky top-0 z-30 w-full max-w-full pt-safe px-3 sm:px-5 bg-[var(--bg-glass)] backdrop-blur-md border-b border-[var(--border-default)] no-print">
        <div className="h-14 w-full flex items-center justify-between gap-1.5 sm:gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <ProgressRing
              completed={totalTodayDone}
              total={totalTodayCount}
              size={34}
              strokeWidth={3.5}
            />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-[var(--text-primary)] leading-tight truncate">
                {arabicTodayLabel}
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
                  {activeUserDisplayName}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <PWAInstallButton variant="compact" />

            {isMaster && (
              <button
                type="button"
                onClick={() => setAuditSheetOpen(true)}
                aria-label="سجل تدقيق الإدارة"
                title="سجل تدقيق الإدارة (ماستر)"
                className="min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/15 active:scale-95 transition-all cursor-pointer"
              >
                <ShieldCheck className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'history' ? 'dean' : 'history')}
              aria-label="السجل والتصدير"
              title="السجل والتصدير"
              className={`min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl active:scale-95 transition-all cursor-pointer ${
                activeTab === 'history'
                  ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/15'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <CalendarClock className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setNotifSheetOpen(true)}
              aria-label="مركز الإشعارات والإعدادات"
              title="مركز الإشعارات والإعدادات"
              className="relative min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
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

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
              title={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
              className="min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="تسجيل الخروج"
              title="تسجيل الخروج"
              className="min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12 active:scale-95 transition-all cursor-pointer"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* =====================================================================
          MAIN CONTENT STREAM (max-w-4xl centered on desktop)
         ===================================================================== */}
      <main className="flex-1 w-full min-w-0 px-3.5 sm:px-6 lg:px-10 pt-4 sm:pt-7 pb-[calc(7.5rem+env(safe-area-inset-bottom))] lg:pb-12">
        <div className="w-full max-w-4xl mx-auto">
          <OfflineBanner />

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: 'easeOut' }}
            >
              {activeTab === 'dean' && (
                <ChecklistView
                  list="dean"
                  title="استقبال العميد"
                  subtitle="تجهيزات ومهام الاستقبال — يُختار مسؤول واحد لكل يوم، والمهام المنجزة تبقى مقفولة حتى إعادة فتحها يدوياً."
                  items={deanTasks}
                  members={deanDayMembers}
                  profiles={deanDayProfiles}
                  currentUserId={currentUserId}
                  isMaster={isMaster}
                  isLoading={deanDayQuery.isLoading}
                  readOnlyDay={deanDayIsPast}
                  topSlot={
                    <DeanDayHeader
                      selectedDate={deanSelectedDate}
                      todayDate={todayDate}
                      members={deanDayMembers}
                      profiles={deanDayProfiles}
                      assignment={deanAssignment}
                      isLoading={deanDayQuery.isLoading}
                      isSaving={deanAssignMutation.isPending}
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
                    />
                  }
                  onAddClick={() => {
                    setEditingTask(null);
                    setEditingTaskIsOverride(false);
                    setTaskSheetOpen(true);
                  }}
                  onEditClick={(item, isOverride) => {
                    setEditingTask(item);
                    setEditingTaskIsOverride(isOverride);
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
                  onReorder={(orderedIds) =>
                    reorderMutation.mutate({
                      list: 'dean',
                      orderedIds,
                      logDate: deanSelectedDate,
                    })
                  }
                />
              )}

              {activeTab === 'daily' && (
                <ChecklistView
                  list="daily"
                  title="المهام اليومية"
                  subtitle="الروتين اليومي للفريق — المهام المفتوحة تتجدد يومياً والمنجزة تبقى مقفولة."
                  items={dailyTasks}
                  members={dayMembers}
                  profiles={dayProfiles}
                  currentUserId={currentUserId}
                  isMaster={isMaster}
                  isLoading={dayQuery.isLoading}
                  onAddClick={() => {
                    setEditingTask(null);
                    setEditingTaskIsOverride(false);
                    setTaskSheetOpen(true);
                  }}
                  onEditClick={(item, isOverride) => {
                    setEditingTask(item);
                    setEditingTaskIsOverride(isOverride);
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
                    })
                  }
                  onRequestReopen={(item, isOverride) =>
                    setReopenTarget({ item, isAdminOverride: isOverride })
                  }
                  onReorder={(orderedIds) =>
                    reorderMutation.mutate({ list: 'daily', orderedIds })
                  }
                />
              )}

              {activeTab === 'notes' && (
                <NotesView
                  notes={notes}
                  isLoading={notesQuery.isLoading}
                  onAddClick={() => {
                    setEditingNote(null);
                    setNoteSheetOpen(true);
                  }}
                  onEditClick={(note) => {
                    setEditingNote(note);
                    setNoteSheetOpen(true);
                  }}
                  onToggleDone={(note) =>
                    updateNoteMutation.mutate({
                      noteId: note.id,
                      is_done: !note.is_done,
                    })
                  }
                  onArchive={(note) => archiveNoteMutation.mutate(note)}
                />
              )}

              {activeTab === 'history' && (
                <Suspense fallback={<SkeletonCards count={3} />}>
                  <HistoryExportView todayDate={todayDate} userId={currentUserId} />
                </Suspense>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* =====================================================================
          MOBILE FLOATING "+ إضافة" BUTTON (on tabs 1-3, hidden on read-only past Dean day)
         ===================================================================== */}
      {activeTab !== 'history' && !(activeTab === 'dean' && deanDayIsPast) && (
        <button
          type="button"
          onClick={openFabAction}
          aria-label={activeTab === 'notes' ? 'إضافة ملاحظة جديدة' : 'إضافة مهمة جديدة'}
          style={{ boxShadow: 'var(--shadow-fab)' }}
          className="sm:hidden fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] end-4 z-30 min-h-[48px] px-5 rounded-full bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm inline-flex items-center gap-2 active:scale-95 transition-transform cursor-pointer no-print"
        >
          <Plus className="w-5 h-5" />
          <span>إضافة</span>
        </button>
      )}

      {/* =====================================================================
          MOBILE FIXED BOTTOM TAB BAR (3 Tabs)
         ===================================================================== */}
      <nav
        aria-label="أقسام التطبيق"
        className="lg:hidden fixed bottom-0 inset-x-0 w-full z-30 bg-[var(--bg-glass)] backdrop-blur-md border-t border-[var(--border-default)] pb-safe no-print"
      >
        <div className="w-full grid grid-cols-3 h-16 items-center px-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative w-full h-full min-w-0 px-1 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <span
                  className={`relative px-3.5 py-1 rounded-full inline-flex items-center justify-center transition-colors ${
                    active ? 'bg-blue-50 dark:bg-blue-500/18' : ''
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" strokeWidth={active ? 2.4 : 1.9} />
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="absolute -top-0.5 -end-0.5 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 dark:bg-blue-500 text-white text-[9px] font-bold tabular-nums inline-flex items-center justify-center">
                      {item.badge > 9 ? '+٩' : toArabicNumber(item.badge)}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate text-[11px] font-bold leading-none whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* =====================================================================
          MODALS / BOTTOM SHEETS
         ===================================================================== */}
      <TaskFormSheet
        open={taskSheetOpen}
        list={editingTask ? editingTask.list : currentTaskList}
        editingTask={editingTask}
        deanDayOwnerId={deanAssignment?.member_id ?? null}
        deanDayLabel={formatArabicShortDate(deanSelectedDate)}
        members={deanDayMembers}
        isAdminOverride={editingTaskIsOverride}
        submitting={createTaskMutation.isPending || updateTaskMutation.isPending}
        onClose={() => {
          setTaskSheetOpen(false);
          setEditingTask(null);
          setEditingTaskIsOverride(false);
        }}
        onSubmit={(values) => {
          if (editingTask) {
            updateTaskMutation.mutate({
              taskId: editingTask.task_id,
              list: editingTask.list,
              title: values.title,
              owner_id: values.owner_id,
              remind_at: values.remind_at,
              logDate: editingTask.log_date,
            });
          } else {
            createTaskMutation.mutate({
              list: currentTaskList,
              title: values.title,
              owner_id: values.owner_id,
              remind_at: values.remind_at,
              log_date: currentTaskList === 'dean' ? deanSelectedDate : todayDate,
            });
          }
        }}
      />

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

      <NoteFormSheet
        open={noteSheetOpen}
        editingNote={editingNote}
        submitting={createNoteMutation.isPending || updateNoteMutation.isPending}
        onClose={() => {
          setNoteSheetOpen(false);
          setEditingNote(null);
        }}
        onSubmit={(values) => {
          if (editingNote) {
            updateNoteMutation.mutate({
              noteId: editingNote.id,
              body: values.body,
              type: values.type,
              note_date: values.note_date,
              remind_at: values.remind_at,
            });
          } else {
            createNoteMutation.mutate(values);
          }
        }}
      />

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
    </div>
  );
}
