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
  LogOut,
  Moon,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  StickyNote,
  Sun,
} from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { AdminAuditSheet } from './components/AdminAuditSheet';
import { AuthGate } from './components/AuthGate';
import { BottomSheet } from './components/BottomSheet';
import { ChecklistView } from './components/ChecklistView';
import { HistoryExportView } from './components/HistoryExportView';
import { NoteFormSheet } from './components/NoteFormSheet';
import { NotesView } from './components/NotesView';
import { NotificationSheet } from './components/NotificationPopover';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import { ProgressRing } from './components/ProgressRing';
import { TaskFormSheet } from './components/TaskFormSheet';
import { useCairoMidnight } from './hooks/useCairoMidnight';
import { useNotifications } from './hooks/useNotifications';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { useTheme } from './hooks/useTheme';
import { api, setAuthToken } from './lib/api';
import { isSupabaseEnabled, supabase } from './lib/supabase';
import { formatArabicDate, toArabicNumber } from './shared/cairoTime';
import {
  resolveUserDisplayName,
  type DayDataResponse,
  type NoteItem,
  type NoteType,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
} from './shared/types';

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
      <MotionConfig reducedMotion="user">
        <AgendaApp />
        <Toaster
          dir="rtl"
          position="bottom-center"
          richColors
          closeButton
          toastOptions={{
            className: 'font-sans',
          }}
        />
      </MotionConfig>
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

function AgendaApp() {
  const qc = useQueryClient();
  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<ActiveTab>(getInitialTabFromUrl);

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

  // Auth status query
  const authQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: () => api.getAuthStatus(),
    staleTime: 60_000,
  });

  const isAuthenticated = Boolean(authQuery.data?.authenticated);

  useEffect(() => {
    if (!isSupabaseEnabled || !supabase) return;
    const { data } = supabase.auth.onAuthStateChange(() => {
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }, [qc]);

  // Africa/Cairo midnight rollover (no cron)
  const handleMidnightRollover = useCallback(
    (newDate: string) => {
      void qc.invalidateQueries({ queryKey: ['day'] });
      void qc.invalidateQueries({ queryKey: ['history'] });
      toast.info(`يوم جديد سعيد — ${formatArabicDate(newDate)}، تم تجديد المهام تلقائياً.`);
    },
    [qc]
  );

  const todayDate = useCairoMidnight(isAuthenticated, handleMidnightRollover);

  // Today's tasks & logs query
  const dayQuery = useQuery({
    queryKey: ['day', todayDate],
    queryFn: () => api.getDay(todayDate),
    enabled: isAuthenticated,
  });

  // Persistent notes query
  const notesQuery = useQuery({
    queryKey: ['notes'],
    queryFn: () => api.getNotes(),
    enabled: isAuthenticated,
  });

  const deanTasks = dayQuery.data?.dean ?? [];
  const dailyTasks = dayQuery.data?.daily ?? [];
  const dayMembers = dayQuery.data?.members ?? [];
  const dayProfiles = dayQuery.data?.profiles ?? [];
  const notes = notesQuery.data?.notes ?? [];

  const allTodayTasks = [...deanTasks, ...dailyTasks];
  const totalTodayCount = allTodayTasks.length;
  const totalTodayDone = allTodayTasks.filter((t) => t.status === 'done').length;

  // Deep-link URL handler for push notifications & Notification Center clicks
  const handleNavigateUrl = useCallback((rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      const param = parsed.searchParams.get('tab');
      if (param === 'dean' || param === 'daily' || param === 'notes' || param === 'history') {
        setActiveTab(param);
      }
    } catch {
      // ignore invalid URLs
    }
  }, []);

  const currentUserId = authQuery.data?.userId ?? null;
  const isMaster = Boolean(authQuery.data?.isMaster);

  // Server-side Web Push subscription manager & in-app Notification Center
  const notifications = useNotifications({
    isAuthenticated,
    userId: currentUserId,
    onNavigateUrl: handleNavigateUrl,
  });

  // Live Realtime cache sync (agenda tables + user's notifications table)
  useRealtimeSync({
    enabled: isAuthenticated,
    userId: currentUserId,
  });

  // ---------------------------------------------------------------------------
  // Optimistic Task Mutations (with rollback on error & Undo toast on delete)
  // ---------------------------------------------------------------------------

  const statusMutation = useMutation({
    mutationFn: (vars: { taskId: string; status: TaskStatus }) =>
      api.updateLog(vars.taskId, {
        log_date: todayDate,
        status: vars.status,
      }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ['day', todayDate] });
      const previous = qc.getQueryData<DayDataResponse>(['day', todayDate]);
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

        qc.setQueryData<DayDataResponse>(['day', todayDate], {
          ...previous,
          dean: updateList(previous.dean),
          daily: updateList(previous.daily),
        });
      }
      return { previous };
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
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(['day', todayDate], ctx.previous);
      toast.error(
        err instanceof Error
          ? err.message
          : 'تعذر تحديث حالة المهمة، تم التراجع عن التغيير.'
      );
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['day', todayDate] });
    },
  });

  const createTaskMutation = useMutation({
    mutationFn: (vars: {
      list: TaskListType;
      title: string;
      owner_id: number;
      remind_at?: string | null;
    }) => api.createTask(vars),
    onSuccess: () => {
      setTaskSheetOpen(false);
      setEditingTask(null);
      setEditingTaskIsOverride(false);
      toast.success('تمت إضافة المهمة بنجاح.');
      void qc.invalidateQueries({ queryKey: ['day', todayDate] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر إضافة المهمة.');
    },
  });

  const updateTaskMutation = useMutation({
    mutationFn: (vars: {
      taskId: string;
      title: string;
      owner_id: number;
      remind_at?: string | null;
    }) =>
      api.updateTask(vars.taskId, {
        title: vars.title,
        owner_id: vars.owner_id,
        remind_at: vars.remind_at,
      }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ['day', todayDate] });
      const previous = qc.getQueryData<DayDataResponse>(['day', todayDate]);
      if (previous) {
        const patch = (arr: TaskLogItem[]) =>
          arr.map((t) =>
            t.task_id === vars.taskId
              ? {
                  ...t,
                  title_snapshot: vars.title,
                  owner_id: vars.owner_id,
                  remind_at: vars.remind_at !== undefined ? vars.remind_at : t.remind_at,
                }
              : t
          );
        qc.setQueryData<DayDataResponse>(['day', todayDate], {
          ...previous,
          dean: patch(previous.dean),
          daily: patch(previous.daily),
        });
      }
      return { previous };
    },
    onSuccess: () => {
      setTaskSheetOpen(false);
      setEditingTask(null);
      setEditingTaskIsOverride(false);
      toast.success('تم حفظ التعديل.');
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(['day', todayDate], ctx.previous);
      toast.error(err instanceof Error ? err.message : 'تعذر تعديل المهمة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['day', todayDate] });
    },
  });

  const deleteTaskMutation = useMutation({
    mutationFn: (task: TaskLogItem) => api.deleteTask(task.task_id),
    onMutate: async (task) => {
      await qc.cancelQueries({ queryKey: ['day', todayDate] });
      const previous = qc.getQueryData<DayDataResponse>(['day', todayDate]);
      if (previous) {
        qc.setQueryData<DayDataResponse>(['day', todayDate], {
          ...previous,
          dean: previous.dean.filter((t) => t.task_id !== task.task_id),
          daily: previous.daily.filter((t) => t.task_id !== task.task_id),
        });
      }
      return { previous };
    },
    onSuccess: (_res, task) => {
      setDeleteOverrideTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
      toast('تم حذف المهمة من الجدول اليومي', {
        description: task.title_snapshot,
        action: {
          label: 'تراجع',
          onClick: () => {
            void api.restoreTask(task.task_id).then(() => {
              void qc.invalidateQueries({ queryKey: ['day', todayDate] });
              toast.success('تم استرجاع المهمة.');
            });
          },
        },
        duration: 6000,
      });
    },
    onError: (err, _task, ctx) => {
      if (ctx?.previous) qc.setQueryData(['day', todayDate], ctx.previous);
      toast.error(err instanceof Error ? err.message : 'تعذر حذف المهمة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['day', todayDate] });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (vars: { list: TaskListType; orderedIds: string[] }) =>
      api.reorderTasks(vars.list, vars.orderedIds),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ['day', todayDate] });
      const previous = qc.getQueryData<DayDataResponse>(['day', todayDate]);
      if (previous) {
        const currentList = previous[vars.list];
        const map = new Map(currentList.map((i) => [i.task_id, i]));
        const reordered = vars.orderedIds
          .map((id, idx) => {
            const item = map.get(id);
            return item ? { ...item, position: idx } : null;
          })
          .filter((i): i is TaskLogItem => Boolean(i));

        qc.setQueryData<DayDataResponse>(['day', todayDate], {
          ...previous,
          [vars.list]: reordered,
        });
      }
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(['day', todayDate], ctx.previous);
      toast.error('تعذر حفظ الترتيب الجديد.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['day', todayDate] });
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
      void qc.invalidateQueries({ queryKey: ['notes'] });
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
      await qc.cancelQueries({ queryKey: ['notes'] });
      const previous = qc.getQueryData<{ notes: NoteItem[] }>(['notes']);
      if (previous) {
        qc.setQueryData<{ notes: NoteItem[] }>(['notes'], {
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
      if (ctx?.previous) qc.setQueryData(['notes'], ctx.previous);
      toast.error('تعذر تحديث الملاحظة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['notes'] });
    },
  });

  const archiveNoteMutation = useMutation({
    mutationFn: (note: NoteItem) => api.archiveNote(note.id),
    onMutate: async (note) => {
      await qc.cancelQueries({ queryKey: ['notes'] });
      const previous = qc.getQueryData<{ notes: NoteItem[] }>(['notes']);
      if (previous) {
        qc.setQueryData<{ notes: NoteItem[] }>(['notes'], {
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
              void qc.invalidateQueries({ queryKey: ['notes'] });
              toast.success('تم استرجاع الملاحظة.');
            });
          },
        },
        duration: 6000,
      });
    },
    onError: (_err, _note, ctx) => {
      if (ctx?.previous) qc.setQueryData(['notes'], ctx.previous);
      toast.error('تعذر أرشفة الملاحظة.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['notes'] });
    },
  });

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      setAuthToken(null);
      qc.clear();
      void qc.invalidateQueries({ queryKey: ['auth-status'] });
      toast.info('تم تسجيل الخروج.');
    }
  };

  // Loading auth status
  if (authQuery.isLoading) {
    return (
      <div className="min-h-dvh bg-[#F7F4EE] dark:bg-[#101617] flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-[#0F6B63] dark:border-[#3CC1B1] border-t-transparent animate-spin" />
      </div>
    );
  }

  // Auth Gate
  if (!isAuthenticated && authQuery.data) {
    return (
      <AuthGate
        status={authQuery.data}
        onAuthenticated={() => {
          void qc.invalidateQueries({ queryKey: ['auth-status'] });
        }}
      />
    );
  }

  const currentTaskList: TaskListType = activeTab === 'daily' ? 'daily' : 'dean';
  const openNotesCount = notes.filter((n) => !n.is_done).length;
  const arabicTodayLabel = formatArabicDate(todayDate);

  const openFabAction = () => {
    if (activeTab === 'notes') {
      setEditingNote(null);
      setNoteSheetOpen(true);
    } else {
      setEditingTask(null);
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
    <div className="min-h-dvh w-full overflow-x-clip bg-[#F7F4EE] dark:bg-[#101617] text-[#1B2A2F] dark:text-[#E8EFEF] flex flex-col lg:flex-row">
      {/* =====================================================================
          DESKTOP RIGHT-SIDE SIDEBAR (RTL)
         ===================================================================== */}
      <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:shrink-0 border-e border-[#E6E0D4] dark:border-[#222F32] bg-[#FBF9F5] dark:bg-[#131B1D] sticky top-0 h-dvh overflow-hidden no-print">
        <div className="shrink-0 p-6 pb-5 border-b border-[#EFEAE0] dark:border-[#1E2A2D]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#0F6B63] dark:bg-[#3CC1B1] text-white dark:text-[#0E1818] flex items-center justify-center shrink-0">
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
              <span className="font-display text-xl font-extrabold tracking-tight whitespace-nowrap">
                أجندة اليوم
              </span>
            </div>
          </div>

          {/* Cairo Date + Overall Progress Ring */}
          <div className="mt-5 flex items-center gap-3.5">
            <ProgressRing
              completed={totalTodayDone}
              total={totalTodayCount}
              size={50}
              strokeWidth={4.5}
              label="إنجاز اليوم الكلي"
            />
            <div className="min-w-0 flex-1">
              <div className="font-display text-sm font-bold text-[#1B2A2F] dark:text-[#E8EFEF] truncate">
                {arabicTodayLabel}
              </div>
              <div className="text-xs text-[#6B7776] dark:text-[#96A8A7] tabular-nums mt-0.5 truncate">
                خلص {toArabicNumber(totalTodayDone)} من {toArabicNumber(totalTodayCount)} مهمة
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Links (scrolls gracefully on short laptop viewports so footer/logout stays pinned) */}
        <nav className="flex-1 min-h-0 overflow-y-auto p-4 space-y-1.5" aria-label="التنقل الرئيسي">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0F6B63]/12 dark:bg-[#3CC1B1]/15 text-[#0F6B63] dark:text-[#52D9C9]'
                    : 'text-[#1B2A2F] dark:text-[#D5E1E1] hover:bg-[#F2EEE6] dark:hover:bg-[#1B2629]'
                }`}
              >
                <span className="flex items-center gap-3 whitespace-nowrap">
                  <Icon className="w-[18px] h-[18px] shrink-0" />
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`text-xs font-display font-bold tabular-nums ${
                      active
                        ? 'text-[#0F6B63] dark:text-[#52D9C9]'
                        : 'text-[#6B7776] dark:text-[#8E9F9E]'
                    }`}
                  >
                    {toArabicNumber(item.badge)}
                  </span>
                )}
              </button>
            );
          })}

          <div className="pt-3 mt-3 border-t border-[#EFEAE0] dark:border-[#1E2A2D]">
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-[#0F6B63]/12 dark:bg-[#3CC1B1]/15 text-[#0F6B63] dark:text-[#52D9C9]'
                  : 'text-[#1B2A2F] dark:text-[#D5E1E1] hover:bg-[#F2EEE6] dark:hover:bg-[#1B2629]'
              }`}
            >
              <CalendarClock className="w-[18px] h-[18px] shrink-0" />
              <span className="whitespace-nowrap">السجل والتصدير</span>
            </button>
          </div>
        </nav>

        {/* Footer Controls (always pinned at bottom of sidebar) */}
        <div className="shrink-0 w-full p-4 border-t border-[#EFEAE0] dark:border-[#1E2A2D] space-y-1.5">
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={() => setNotifSheetOpen(true)}
            className="w-full min-h-[44px] px-3.5 rounded-xl text-sm font-medium text-[#1B2A2F] dark:text-[#D5E1E1] hover:bg-[#F2EEE6] dark:hover:bg-[#1B2629] flex items-center justify-between gap-2 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              {notifications.deviceSubscribed ? (
                <BellRing className="w-4 h-4 shrink-0 text-[#0F6B63] dark:text-[#3CC1B1]" />
              ) : (
                <Bell className="w-4 h-4 shrink-0 text-[#6B7776] dark:text-[#8E9F9E]" />
              )}
              <span className="truncate">الإشعارات</span>
            </span>
            {notifications.unreadCount > 0 ? (
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#C2410C] text-white text-[11px] font-bold tabular-nums inline-flex items-center justify-center shrink-0">
                {toArabicNumber(notifications.unreadCount)}
              </span>
            ) : (
              <span className="text-[11px] text-[#6B7776] dark:text-[#8E9F9E] shrink-0">
                {notifications.deviceSubscribed ? 'مفعّلة' : 'إعداد'}
              </span>
            )}
          </button>

          {isMaster && (
            <button
              type="button"
              onClick={() => setAuditSheetOpen(true)}
              className="w-full min-h-[44px] px-3.5 rounded-xl text-sm font-medium text-[#966114] dark:text-[#ECC06D] bg-[#B7791F]/10 hover:bg-[#B7791F]/16 dark:bg-[#D69E2E]/15 dark:hover:bg-[#D69E2E]/22 flex items-center justify-between gap-2 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span className="truncate">سجل تدقيق الإدارة</span>
              </span>
              <span className="text-[10px] font-display font-bold shrink-0">ماستر</span>
            </button>
          )}

          {(authQuery.data?.displayName || authQuery.data?.email) && (
            <div className="w-full px-3.5 pt-1 flex items-center justify-between gap-2">
              <span
                className="text-[11px] text-[#6B7776] dark:text-[#8E9F9E] truncate"
                title={authQuery.data.email || undefined}
              >
                {authQuery.data.displayName || authQuery.data.email}
              </span>
              {isMaster && (
                <span className="px-1.5 py-0.5 rounded-md bg-[#B7791F]/15 text-[#966114] dark:text-[#ECC06D] text-[10px] font-display font-bold shrink-0">
                  Master
                </span>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5 w-full">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
              className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl text-xs font-medium text-[#6B7776] dark:text-[#96A8A7] hover:text-[#1B2A2F] dark:hover:text-[#E8EFEF] hover:bg-[#F2EEE6] dark:hover:bg-[#1B2629] inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
              <span className="truncate">{theme === 'dark' ? 'وضع فاتح' : 'وضع داكن'}</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="تسجيل الخروج"
              className="shrink-0 min-h-[44px] min-w-[44px] px-3 rounded-xl text-xs font-medium text-[#6B7776] dark:text-[#96A8A7] hover:text-[#C2410C] dark:hover:text-[#F87171] hover:bg-[#C2410C]/8 inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </aside>

      {/* =====================================================================
          MOBILE & TABLET STICKY HEADER (<= 56px to respect 15% mobile sticky cap)
         ===================================================================== */}
      <header className="lg:hidden sticky top-0 z-30 w-full max-w-full pt-safe px-3 sm:px-5 bg-[#F7F4EE]/92 dark:bg-[#101617]/92 backdrop-blur-md border-b border-[#E6E0D4] dark:border-[#222F32] no-print">
        <div className="h-14 w-full flex items-center justify-between gap-1.5 sm:gap-2">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
            <ProgressRing
              completed={totalTodayDone}
              total={totalTodayCount}
              size={34}
              strokeWidth={3.5}
            />
            <div className="min-w-0">
              <div className="font-display text-xs sm:text-sm font-extrabold text-[#1B2A2F] dark:text-[#E8EFEF] leading-tight truncate">
                {arabicTodayLabel}
              </div>
              <div className="text-[11px] text-[#6B7776] dark:text-[#96A8A7] leading-tight truncate">
                أجندة اليوم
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
                className="min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#966114] dark:text-[#ECC06D] hover:bg-[#B7791F]/12 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-5 h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'history' ? 'dean' : 'history')}
              aria-label="السجل والتصدير"
              title="السجل والتصدير"
              className={`min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                activeTab === 'history'
                  ? 'text-[#0F6B63] dark:text-[#3CC1B1] bg-[#0F6B63]/10 dark:bg-[#3CC1B1]/15'
                  : 'text-[#6B7776] dark:text-[#96A8A7] hover:bg-[#EFEAE0]/60 dark:hover:bg-[#1B2629]'
              }`}
            >
              <CalendarClock className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setNotifSheetOpen(true)}
              aria-label="مركز الإشعارات والإعدادات"
              title="مركز الإشعارات والإعدادات"
              className="relative min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#6B7776] dark:text-[#96A8A7] hover:bg-[#EFEAE0]/60 dark:hover:bg-[#1B2629] transition-colors cursor-pointer"
            >
              {notifications.deviceSubscribed ? (
                <BellRing className="w-5 h-5 text-[#0F6B63] dark:text-[#3CC1B1]" />
              ) : (
                <Bell className="w-5 h-5" />
              )}
              {notifications.unreadCount > 0 && (
                <span className="absolute top-1.5 end-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#C2410C] text-white text-[10px] font-bold tabular-nums inline-flex items-center justify-center">
                  {notifications.unreadCount > 9 ? '+٩' : toArabicNumber(notifications.unreadCount)}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
              title={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
              className="min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#6B7776] dark:text-[#96A8A7] hover:bg-[#EFEAE0]/60 dark:hover:bg-[#1B2629] transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="تسجيل الخروج"
              title="تسجيل الخروج"
              className="min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#6B7776] dark:text-[#96A8A7] hover:text-[#C2410C] dark:hover:text-[#F87171] hover:bg-[#C2410C]/8 transition-colors cursor-pointer"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* =====================================================================
          MAIN EDITORIAL CONTENT STREAM (max-w-4xl centered on desktop)
         ===================================================================== */}
      <main className="flex-1 w-full min-w-0 px-3.5 sm:px-6 lg:px-10 pt-4 sm:pt-8 pb-[calc(7.5rem+env(safe-area-inset-bottom))] lg:pb-12">
        <div className="w-full max-w-4xl mx-auto">
          <OfflineBanner />

          {activeTab === 'dean' && (
            <ChecklistView
              list="dean"
              title="استقبال العميد"
              subtitle="تجهيزات ومهام الاستقبال — المهام المنجزة تبقى مقفولة حتى إعادة فتحها يدوياً."
              items={deanTasks}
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
              onReorder={(orderedIds) => reorderMutation.mutate({ list: 'dean', orderedIds })}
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
              onReorder={(orderedIds) => reorderMutation.mutate({ list: 'daily', orderedIds })}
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

          {activeTab === 'history' && <HistoryExportView todayDate={todayDate} />}
        </div>
      </main>

      {/* =====================================================================
          MOBILE FLOATING "+ إضافة" BUTTON (on tabs 1-3)
         ===================================================================== */}
      {activeTab !== 'history' && (
        <button
          type="button"
          onClick={openFabAction}
          aria-label={activeTab === 'notes' ? 'إضافة ملاحظة جديدة' : 'إضافة مهمة جديدة'}
          className="sm:hidden fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] end-4 z-30 min-h-[48px] px-5 rounded-full bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] font-display font-bold text-sm shadow-lg shadow-[#0F6B63]/25 inline-flex items-center gap-2 active:scale-95 transition-transform cursor-pointer no-print"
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
        className="lg:hidden fixed bottom-0 inset-x-0 w-full z-30 bg-white/95 dark:bg-[#141D1F]/95 backdrop-blur-md border-t border-[#E6E0D4] dark:border-[#222F32] pb-safe no-print"
      >
        <div className="w-full grid grid-cols-3 h-16 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full h-full min-w-0 px-1 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active
                    ? 'text-[#0F6B63] dark:text-[#3CC1B1]'
                    : 'text-[#6B7776] dark:text-[#8E9F9E]'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" strokeWidth={active ? 2.4 : 1.9} />
                <span className="max-w-full truncate text-[11px] font-display font-bold leading-none whitespace-nowrap">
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
              title: values.title,
              owner_id: values.owner_id,
              remind_at: values.remind_at,
            });
          } else {
            createTaskMutation.mutate({
              list: currentTaskList,
              title: values.title,
              owner_id: values.owner_id,
              remind_at: values.remind_at,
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
              <div className="rounded-2xl border border-[#B7791F]/35 bg-[#B7791F]/10 dark:bg-[#D69E2E]/15 p-3.5 flex items-start gap-2.5 text-xs text-[#966114] dark:text-[#ECC06D] leading-relaxed">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  أنت تستخدم صلاحية <strong>تجاوز الإدارة (Master)</strong> لإعادة فتح مهمة أنجزها{' '}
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
              <p className="text-sm text-[#6B7776] dark:text-[#96A8A7] leading-relaxed">
                ستعود المهمة إلى حالة <strong>«لسه»</strong> وسيُفتح قفل التعديل عليها لجميع أعضاء الفريق حتى يتم إنجازها مجدداً.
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
                  });
                }}
                className={`flex-1 min-h-[46px] px-4 py-2.5 rounded-xl font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 ${
                  reopenTarget.isAdminOverride
                    ? 'bg-[#B7791F] hover:bg-[#966114] text-white'
                    : 'bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818]'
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
                className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[#E6E0D4] dark:border-[#28373A] text-sm font-medium text-[#6B7776] dark:text-[#96A8A7] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] transition-colors cursor-pointer"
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
            <div className="rounded-2xl border border-[#C2410C]/35 bg-[#C2410C]/10 dark:bg-[#EA580C]/15 p-3.5 flex items-start gap-2.5 text-xs text-[#A53508] dark:text-[#FDBA8C] leading-relaxed">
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
                className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#C2410C] hover:bg-[#A53508] text-white font-display font-bold text-sm transition-colors cursor-pointer disabled:opacity-50"
              >
                {deleteTaskMutation.isPending ? 'جاري الحذف...' : 'تأكيد الحذف (تجاوز الإدارة)'}
              </button>
              <button
                type="button"
                onClick={() => setDeleteOverrideTarget(null)}
                className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[#E6E0D4] dark:border-[#28373A] text-sm font-medium text-[#6B7776] dark:text-[#96A8A7] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] transition-colors cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* Master-Only Audit Log Sheet */}
      <AdminAuditSheet
        open={auditSheetOpen}
        onClose={() => setAuditSheetOpen(false)}
        isMaster={isMaster}
      />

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
        onLogout={() => {
          setNotifSheetOpen(false);
          void handleLogout();
        }}
      />
    </div>
  );
}
