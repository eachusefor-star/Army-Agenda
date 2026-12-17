import {
  ArrowDown,
  ArrowUp,
  Ban,
  BellRing,
  Calendar,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Loader2,
  Lock,
  MessageSquareText,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import {
  readDailySortMode,
  readNavSessionState,
  writeDailySortMode,
  writeNavSessionState,
  type DailySortMode,
} from '../lib/startupCache';
import {
  formatArabicShortDate,
  formatCairoDateTime,
  shiftIsoDate,
  toArabicNumber,
} from '../shared/cairoTime';
import { formatRepeatDaysSummary } from '../shared/repeatDays';
import {
  STATUS_BADGE_TOKENS,
  isTaskOverdue,
  useStatusLabels,
  type DisplayStatusKey,
} from '../shared/statusLabels';
import {
  MEMBER_STYLES,
  TEAM_MEMBERS,
  getMemberName,
  resolveUserDisplayName,
  type Member,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
  type TaskType,
  type UserProfile,
} from '../shared/types';
import { AnimatedCheckbox } from './AnimatedCheckbox';
import { BottomSheet } from './BottomSheet';
import { EmptyState } from './EmptyState';
import { MemberChip } from './MemberChip';
import { RichArabicText } from './RichArabicText';
import { SkeletonCards } from './SkeletonCards';
import { StatusBadge, getStatusIcon } from './StatusBadge';
import { SwipeableCard } from './SwipeableCard';
import { TaskBoxMotif, resolveTaskBoxTheme } from './TaskCardChrome';

type StatusFilter = 'all' | DisplayStatusKey;
type MemberScope = 'all' | number;
type TaskTypeFilter = 'all' | TaskType;

const DAILY_SORT_OPTIONS: Array<{ id: DailySortMode; label: string; hint: string }> = [
  { id: 'time', label: 'بالوقت', hint: 'ذات الموعد أولاً (الأقرب أولاً) ثم بدون وقت' },
  { id: 'recent_done', label: 'الأحدث إنجازًا', hint: 'ترتيب المهام المنجزة من الأحدث إنجازاً' },
  { id: 'name', label: 'بالاسم', hint: 'ترتيب أبجدي حسب عنوان المهمة' },
];

interface ChecklistViewProps {
  list: TaskListType;
  mode?: 'daily' | 'sudden';
  title: string;
  subtitle: string;
  topSlot?: ReactNode;
  readOnlyDay?: boolean;
  viewingDate?: string;
  todayDate?: string;
  onSelectDate?: (nextDate: string) => void;
  boundMemberId?: number | null;
  deanDayMemberId?: number | null;
  items: TaskLogItem[];
  members: Member[];
  profiles: UserProfile[];
  currentUserId: string | null;
  isMaster: boolean;
  isLoading: boolean;
  /** True when today's work day has started but server daily rollover hasn't created instances yet */
  isPreparingDay?: boolean;
  onRefreshDay?: () => void;
  onAddClick: () => void;
  onVoiceClick?: () => void;
  onEditClick: (item: TaskLogItem, isAdminOverride: boolean) => void;
  onDelete: (item: TaskLogItem, isAdminOverride: boolean) => void;
  onStatusChange: (item: TaskLogItem, nextStatus: TaskStatus) => void;
  onRequestReopen: (item: TaskLogItem, isAdminOverride: boolean) => void;
  onCancelTask?: (item: TaskLogItem) => void;
  onSaveReason?: (item: TaskLogItem, reasonNote: string | null) => void;
  onReorder: (orderedIds: string[]) => void;
}

function normalizeArabic(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

function isTaskUnfinished(item: TaskLogItem): boolean {
  return item.status === 'todo' || item.status === 'doing';
}

function getTaskDueTimestamp(item: TaskLogItem): number {
  const iso = item.due_at ?? item.remind_at;
  if (!iso) return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

function getTaskCompletedTimestamp(item: TaskLogItem): number {
  const iso = item.completed_at ?? item.done_at;
  if (!iso) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

export function ChecklistView({
  list,
  mode = 'daily',
  title,
  topSlot,
  readOnlyDay = false,
  viewingDate,
  todayDate,
  onSelectDate,
  boundMemberId = null,
  deanDayMemberId = null,
  items,
  members,
  profiles,
  currentUserId,
  isMaster,
  isLoading,
  isPreparingDay = false,
  onRefreshDay,
  onAddClick,
  onVoiceClick,
  onEditClick,
  onDelete,
  onStatusChange,
  onRequestReopen,
  onCancelTask,
  onSaveReason,
  onReorder,
}: ChecklistViewProps) {
  const { locale, getLabel } = useStatusLabels();
  const isDean = list === 'dean';
  const isSuddenMode = !isDean && mode === 'sudden';

  // Restore active filters from sessionStorage (cleared on app close & logout, never across users)
  const restoredSessionRef = useRef<ReturnType<typeof readNavSessionState> | undefined>(undefined);
  if (restoredSessionRef.current === undefined) {
    restoredSessionRef.current = readNavSessionState(currentUserId ?? undefined);
  }
  const restoredDaily = !isDean
    ? isSuddenMode
      ? restoredSessionRef.current?.suddenFilters
      : restoredSessionRef.current?.dailyFilters
    : undefined;
  const restoredDean = isDean ? restoredSessionRef.current?.deanFilters : undefined;

  const [filter, setFilter] = useState<StatusFilter>(() =>
    isDean ? (restoredDean?.statusFilter ?? 'all') : (restoredDaily?.statusFilter ?? 'all')
  );
  const [memberScope, setMemberScope] = useState<MemberScope>(() => {
    if (isDean) return 'all';
    if (restoredDaily?.memberScope === 'all' || typeof restoredDaily?.memberScope === 'number') {
      return restoredDaily.memberScope;
    }
    if (isSuddenMode) return 'all';
    return boundMemberId ?? 'all';
  });
  const [generalOnly, setGeneralOnly] = useState<boolean>(() =>
    !isDean ? Boolean(restoredDaily?.generalOnly) : false
  );
  const [taskTypeFilter, setTaskTypeFilter] = useState<TaskTypeFilter>(() =>
    !isDean && !isSuddenMode ? (restoredDaily?.taskTypeFilter ?? 'all') : 'all'
  );
  const [sortMode, setSortMode] = useState<DailySortMode>(() => readDailySortMode());

  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );
  const dateDropdownRef = useRef<HTMLDivElement>(null);
  const memberDropdownRef = useRef<HTMLDivElement>(null);
  const filtersDropdownRef = useRef<HTMLDivElement>(null);
  const lastBoundMemberRef = useRef<number | null>(boundMemberId);
  const lastUserIdRef = useRef<string | null>(currentUserId);
  const userChangedScopeRef = useRef(
    Boolean(
      !isDean &&
        (restoredDaily?.memberScope === 'all' || typeof restoredDaily?.memberScope === 'number')
    )
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [reasonTarget, setReasonTarget] = useState<TaskLogItem | null>(null);
  const [reasonDraft, setReasonDraft] = useState('');

  const effectiveReadOnly = readOnlyDay && !isMaster;
  const isViewingFutureDay = Boolean(viewingDate && todayDate && viewingDate > todayDate);
  const isViewingPastDay = Boolean(viewingDate && todayDate && viewingDate < todayDate);

  // Reset filters cleanly if authenticated user changes (never bleed state across users)
  useEffect(() => {
    if (currentUserId === lastUserIdRef.current) return;
    const prevUser = lastUserIdRef.current;
    lastUserIdRef.current = currentUserId;
    if (prevUser != null && currentUserId !== prevUser) {
      setFilter('all');
      setGeneralOnly(false);
      setTaskTypeFilter('all');
      setSearchQuery('');
      setMemberScope(!isDean && !isSuddenMode && boundMemberId ? boundMemberId : 'all');
      userChangedScopeRef.current = false;
    }
  }, [currentUserId, boundMemberId, isDean, isSuddenMode]);

  // Sync default member scope to logged-in user on initial hydration or account switch (Daily mode only)
  useEffect(() => {
    if (isDean || isSuddenMode) return;
    if (boundMemberId !== lastBoundMemberRef.current) {
      const prevBound = lastBoundMemberRef.current;
      lastBoundMemberRef.current = boundMemberId;
      if (boundMemberId != null && (prevBound != null || !userChangedScopeRef.current)) {
        setMemberScope(boundMemberId);
        userChangedScopeRef.current = false;
      } else if (boundMemberId == null && prevBound != null) {
        setMemberScope('all');
        userChangedScopeRef.current = false;
      }
    }
  }, [boundMemberId, isDean, isSuddenMode]);

  // Persist active filters in sessionStorage so refreshes keep the exact view
  useEffect(() => {
    if (!currentUserId) return;
    if (isDean) {
      writeNavSessionState({
        userId: currentUserId,
        deanFilters: { statusFilter: filter },
      });
    } else if (isSuddenMode) {
      writeNavSessionState({
        userId: currentUserId,
        suddenFilters: {
          statusFilter: filter,
          memberScope: userChangedScopeRef.current ? memberScope : null,
          generalOnly,
          taskTypeFilter: 'all',
        },
      });
    } else {
      writeNavSessionState({
        userId: currentUserId,
        dailyFilters: {
          statusFilter: filter,
          memberScope: userChangedScopeRef.current ? memberScope : null,
          generalOnly,
          taskTypeFilter,
        },
      });
    }
  }, [currentUserId, isDean, isSuddenMode, filter, memberScope, generalOnly, taskTypeFilter]);

  // Responsive breakpoint listener for Desktop Dropdown vs Mobile BottomSheet
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const handleChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  // Close desktop popovers on outside click or Escape
  useEffect(() => {
    if ((!datePickerOpen && !memberPickerOpen && !filtersOpen) || isMobileViewport) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (datePickerOpen && dateDropdownRef.current && !dateDropdownRef.current.contains(target)) {
        setDatePickerOpen(false);
      }
      if (
        memberPickerOpen &&
        memberDropdownRef.current &&
        !memberDropdownRef.current.contains(target)
      ) {
        setMemberPickerOpen(false);
      }
      if (
        filtersOpen &&
        filtersDropdownRef.current &&
        !filtersDropdownRef.current.contains(target)
      ) {
        setFiltersOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDatePickerOpen(false);
        setMemberPickerOpen(false);
        setFiltersOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [datePickerOpen, memberPickerOpen, filtersOpen, isMobileViewport]);

  const nowMs = Date.now();

  const teamMembersList = useMemo(
    () => (members.length > 0 ? members : TEAM_MEMBERS),
    [members]
  );

  // Sudden tab shows strictly Sudden tasks only; Daily tab shows Daily routine + Sudden tasks together
  const modeBaseItems = useMemo(() => {
    if (isDean) return items;
    if (isSuddenMode) {
      return items.filter((item) => item.task_type === 'sudden');
    }
    return items;
  }, [items, isDean, isSuddenMode]);

  // Member-scoped base list (selected member's tasks + general tasks in current tab; Dean / All: everything)
  const memberScopedItems = useMemo(() => {
    if (isDean || memberScope === 'all') return modeBaseItems;
    return modeBaseItems.filter((item) => Boolean(item.is_general) || item.owner_id === memberScope);
  }, [modeBaseItems, isDean, memberScope]);

  // Dynamic unfinished counts for member picker & filter sheet
  const { generalOpenCount, suddenOpenCount, allTeamOpenCount, memberOpenCounts } =
    useMemo(() => {
      if (isDean) {
        return {
          generalOpenCount: 0,
          suddenOpenCount: 0,
          allTeamOpenCount: 0,
          memberOpenCounts: new Map<number, number>(),
        };
      }

      const memberMap = new Map<number, number>();
      let allOpen = 0;
      let genOpen = 0;
      let sudOpen = 0;

      for (const item of modeBaseItems) {
        if (!isTaskUnfinished(item)) continue;
        allOpen += 1;

        if (item.task_type === 'sudden') {
          sudOpen += 1;
        }
        if (item.is_general) {
          genOpen += 1;
        } else if (item.owner_id != null) {
          memberMap.set(item.owner_id, (memberMap.get(item.owner_id) ?? 0) + 1);
        }
      }

      return {
        generalOpenCount: genOpen,
        suddenOpenCount: sudOpen,
        allTeamOpenCount: allOpen,
        memberOpenCounts: memberMap,
      };
    }, [modeBaseItems, isDean]);

  // Items narrowed by member scope + general-only + task type
  const scopedItems = useMemo(() => {
    if (isDean) return modeBaseItems;
    return memberScopedItems.filter((item) => {
      if (generalOnly && !item.is_general) return false;
      if (!isSuddenMode && taskTypeFilter !== 'all' && (item.task_type ?? 'routine') !== taskTypeFilter) {
        return false;
      }
      return true;
    });
  }, [modeBaseItems, memberScopedItems, isDean, isSuddenMode, generalOnly, taskTypeFilter]);

  const counts = useMemo(() => {
    const todo = scopedItems.filter((i) => i.status === 'todo').length;
    const doing = scopedItems.filter((i) => i.status === 'doing').length;
    const done = scopedItems.filter((i) => i.status === 'done').length;
    const cancelled = scopedItems.filter((i) => i.status === 'cancelled').length;
    const overdue = scopedItems.filter((i) => isTaskOverdue(i, nowMs)).length;
    const activeTotal = scopedItems.length - cancelled;
    return { all: scopedItems.length, activeTotal, todo, doing, done, cancelled, overdue };
  }, [scopedItems, nowMs]);

  const filteredItems = useMemo(() => {
    const normalizedQuery = normalizeArabic(searchQuery);

    const matched = scopedItems.filter((item) => {
      if (filter === 'overdue') {
        if (!isTaskOverdue(item, nowMs)) return false;
      } else if (filter !== 'all' && item.status !== filter) {
        return false;
      }

      if (normalizedQuery) {
        const ownerName = item.is_general ? 'عامة' : getMemberName(item.owner_id, members);
        const statusEn = getLabel(item.status);
        const typeLabel = item.task_type === 'sudden' ? 'مفاجئة مفاجأة' : 'روتينية';
        const haystack = normalizeArabic(
          `${item.title_snapshot} ${ownerName} ${statusEn} ${item.status} ${typeLabel} ${item.reason_note ?? ''}`
        );
        if (!haystack.includes(normalizedQuery)) return false;
      }

      return true;
    });

    if (isDean) return matched;

    // Strict priority grouping + user-selectable sort inside each group:
    // Tier 0: Unfinished General tasks
    // Tier 1: Selected Member's Unfinished tasks (or all members' unfinished personal tasks)
    // Tier 2: Completed tasks (general + personal combined) — ALWAYS at the bottom
    // Tier 3: Cancelled tasks (general + personal combined)
    const indexById = new Map<string, number>();
    items.forEach((it, idx) => indexById.set(it.task_id, idx));

    const getPriorityTier = (item: TaskLogItem): number => {
      if (isTaskUnfinished(item)) {
        return item.is_general ? 0 : 1;
      }
      return item.status === 'done' ? 2 : 3;
    };

    return [...matched].sort((a, b) => {
      const tierA = getPriorityTier(a);
      const tierB = getPriorityTier(b);
      if (tierA !== tierB) return tierA - tierB;

      if (sortMode === 'name') {
        const nameDiff = a.title_snapshot.localeCompare(b.title_snapshot, 'ar', {
          numeric: true,
          sensitivity: 'base',
        });
        if (nameDiff !== 0) return nameDiff;
      } else if (sortMode === 'recent_done' && tierA === 2) {
        const doneDiff = getTaskCompletedTimestamp(b) - getTaskCompletedTimestamp(a);
        if (doneDiff !== 0) return doneDiff;
      } else {
        const dueDiff = getTaskDueTimestamp(a) - getTaskDueTimestamp(b);
        if (dueDiff !== 0) return dueDiff;
      }

      return (indexById.get(a.task_id) ?? 0) - (indexById.get(b.task_id) ?? 0);
    });
  }, [scopedItems, items, filter, searchQuery, members, getLabel, nowMs, isDean, sortMode]);

  const activeFilterCount =
    (filter !== 'all' ? 1 : 0) +
    (!isDean && generalOnly ? 1 : 0) +
    (!isDean && !isSuddenMode && taskTypeFilter !== 'all' ? 1 : 0) +
    (searchQuery.trim().length > 0 ? 1 : 0) +
    (!isDean && sortMode !== 'time' ? 1 : 0);

  const hasSecondaryFilters =
    filter !== 'all' ||
    (!isDean && generalOnly) ||
    (!isDean && !isSuddenMode && taskTypeFilter !== 'all') ||
    searchQuery.trim().length > 0;

  // Manual drag-and-drop reorder is enabled on Dean when unfiltered
  const canReorder = isDean && !effectiveReadOnly && !hasSecondaryFilters && items.length > 1;

  const handleSelectMemberScope = (next: MemberScope) => {
    userChangedScopeRef.current = true;
    setMemberScope(next);
    setMemberPickerOpen(false);
  };

  const handleSelectSortMode = (next: DailySortMode) => {
    setSortMode(next);
    writeDailySortMode(next);
  };

  const clearSecondaryFilters = () => {
    setFilter('all');
    setGeneralOnly(false);
    setTaskTypeFilter('all');
    setSearchQuery('');
    if (!isDean && sortMode !== 'time') {
      handleSelectSortMode('time');
    }
  };

  const openReasonModal = (item: TaskLogItem) => {
    setReasonTarget(item);
    setReasonDraft(item.reason_note ?? '');
  };

  const handleSubmitReason = (e: FormEvent) => {
    e.preventDefault();
    if (!reasonTarget || !onSaveReason) return;
    const cleaned = reasonDraft.trim();
    onSaveReason(reasonTarget, cleaned ? cleaned : null);
    setReasonTarget(null);
    setReasonDraft('');
  };

  const moveItemByDelta = (taskId: string, delta: -1 | 1) => {
    const idx = items.findIndex((i) => i.task_id === taskId);
    const targetIdx = idx + delta;
    if (idx === -1 || targetIdx < 0 || targetIdx >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    onReorder(next.map((i) => i.task_id));
  };

  const handleDragStart = (e: DragEvent<HTMLElement>, taskId: string) => {
    if (!canReorder) return;
    setDraggedId(taskId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', taskId);
  };

  const handleDragOver = (e: DragEvent<HTMLElement>, taskId: string) => {
    if (!canReorder || !draggedId || draggedId === taskId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverId(taskId);
  };

  const handleDrop = (e: DragEvent<HTMLElement>, targetId: string) => {
    e.preventDefault();
    if (!canReorder || !draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }

    const fromIdx = items.findIndex((i) => i.task_id === draggedId);
    const toIdx = items.findIndex((i) => i.task_id === targetId);
    if (fromIdx !== -1 && toIdx !== -1) {
      const next = [...items];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      onReorder(next.map((i) => i.task_id));
    }

    setDraggedId(null);
    setDragOverId(null);
  };

  const handleDragEnd = () => {
    setDraggedId(null);
    setDragOverId(null);
  };

  const statusChips: Array<{
    id: StatusFilter;
    label: string;
    count: number;
    isEnglishStatus?: boolean;
    statusKey?: DisplayStatusKey;
  }> = [
    { id: 'all', label: 'الكل', count: counts.all },
    {
      id: 'todo',
      label: getLabel('todo'),
      count: counts.todo,
      isEnglishStatus: locale === 'en',
      statusKey: 'todo',
    },
    {
      id: 'doing',
      label: getLabel('doing'),
      count: counts.doing,
      isEnglishStatus: locale === 'en',
      statusKey: 'doing',
    },
    {
      id: 'done',
      label: getLabel('done'),
      count: counts.done,
      isEnglishStatus: locale === 'en',
      statusKey: 'done',
    },
    ...(counts.cancelled > 0 || filter === 'cancelled'
      ? [
          {
            id: 'cancelled' as const,
            label: getLabel('cancelled'),
            count: counts.cancelled,
            isEnglishStatus: locale === 'en',
            statusKey: 'cancelled' as const,
          },
        ]
      : []),
    ...(counts.overdue > 0 || filter === 'overdue'
      ? [
          {
            id: 'overdue' as const,
            label: getLabel('overdue'),
            count: counts.overdue,
            isEnglishStatus: locale === 'en',
            statusKey: 'overdue' as const,
          },
        ]
      : []),
  ];

  const selectedMemberStyle =
    memberScope !== 'all' ? (MEMBER_STYLES[memberScope] ?? MEMBER_STYLES[1]) : null;
  const selectedMemberLabel =
    memberScope === 'all' ? 'كل الأعضاء' : getMemberName(memberScope, members);

  const tomorrowDate = todayDate ? shiftIsoDate(todayDate, 1) : '';
  const dateTriggerLabel = !viewingDate
    ? 'اليوم'
    : viewingDate === todayDate
      ? 'اليوم'
      : viewingDate === tomorrowDate
        ? 'غدًا'
        : formatArabicShortDate(viewingDate);

  const renderDatePickerBody = () => {
    if (!viewingDate || !todayDate || !onSelectDate) return null;
    const isToday = viewingDate === todayDate;
    const isTomorrow = viewingDate === tomorrowDate;

    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="اختيار سريع لليوم">
          <button
            type="button"
            onClick={() => {
              onSelectDate(todayDate);
              setDatePickerOpen(false);
            }}
            className={`min-h-[42px] rounded-xl text-xs font-bold border transition-all cursor-pointer active:scale-[0.98] ${
              isToday
                ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-xs'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
            }`}
          >
            اليوم
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectDate(tomorrowDate);
              setDatePickerOpen(false);
            }}
            className={`min-h-[42px] rounded-xl text-xs font-bold border transition-all cursor-pointer active:scale-[0.98] ${
              isTomorrow
                ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-xs'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
            }`}
          >
            غدًا
          </button>
        </div>

        <div className="min-h-[44px] rounded-xl bg-[var(--bg-subtle)]/70 border border-[var(--border-default)] flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => onSelectDate(shiftIsoDate(viewingDate, -1))}
            aria-label="اليوم السابق"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] active:scale-95 transition-all cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <label className="relative flex-1 min-w-0 min-h-[40px] inline-flex items-center justify-center cursor-pointer px-2">
            <span className="text-sm font-bold text-[var(--text-primary)] tabular-nums truncate">
              {formatArabicShortDate(viewingDate)}
            </span>
            <input
              type="date"
              value={viewingDate}
              onChange={(e) => {
                if (e.target.value) {
                  onSelectDate(e.target.value);
                  setDatePickerOpen(false);
                }
              }}
              aria-label="اختر تاريخاً محدداً"
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            />
          </label>

          <button
            type="button"
            onClick={() => onSelectDate(shiftIsoDate(viewingDate, 1))}
            aria-label="اليوم التالي"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] active:scale-95 transition-all cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  const renderMemberPickerOptions = (compactPopover: boolean) => (
    <div className={compactPopover ? 'py-1' : 'space-y-1.5'} role="listbox" aria-label="اختر العضو">
      {/* All Members Option */}
      <button
        type="button"
        role="option"
        aria-selected={memberScope === 'all'}
        onClick={() => handleSelectMemberScope('all')}
        className={`w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between gap-2.5 text-sm font-semibold transition-colors cursor-pointer ${
          memberScope === 'all'
            ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200'
            : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-7 h-7 rounded-full inline-flex items-center justify-center shrink-0 ${
              memberScope === 'all'
                ? 'bg-blue-600 text-white'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
            }`}
            aria-hidden="true"
          >
            <Users className="w-3.5 h-3.5" />
          </span>
          <span className="truncate">كل الأعضاء</span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          <span
            className={`min-w-[22px] h-[22px] px-1.5 rounded-full text-[11px] font-bold tabular-nums inline-flex items-center justify-center ${
              allTeamOpenCount > 0
                ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            {toArabicNumber(allTeamOpenCount)}
          </span>
          {memberScope === 'all' && <Check className="w-4 h-4 text-blue-600 dark:text-blue-300" />}
        </span>
      </button>

      <div className="my-1 border-t border-[var(--border-subtle)]" />

      {/* Individual Team Members */}
      {teamMembersList.map((member) => {
        const selected = memberScope === member.id;
        const isCurrentUser = boundMemberId != null && member.id === boundMemberId;
        const st = MEMBER_STYLES[member.id] ?? MEMBER_STYLES[1];
        const openCount = memberOpenCounts.get(member.id) ?? 0;

        return (
          <button
            key={member.id}
            type="button"
            role="option"
            aria-selected={selected}
            onClick={() => handleSelectMemberScope(member.id)}
            className={`w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between gap-2.5 text-sm font-semibold transition-colors cursor-pointer ${
              selected
                ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200'
                : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span
                className={`w-7 h-7 rounded-full inline-flex items-center justify-center text-xs font-bold shrink-0 ${st.bg} ${st.text}`}
                aria-hidden="true"
              >
                {st.initial}
              </span>
              <span className="truncate">{member.name}</span>
              {isCurrentUser && (
                <span className="text-[11px] font-semibold text-[var(--text-muted)] shrink-0">
                  (أنت)
                </span>
              )}
            </span>
            <span className="flex items-center gap-2 shrink-0">
              <span
                className={`min-w-[22px] h-[22px] px-1.5 rounded-full text-[11px] font-bold tabular-nums inline-flex items-center justify-center ${
                  openCount > 0
                    ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {toArabicNumber(openCount)}
              </span>
              {selected && <Check className="w-4 h-4 text-blue-600 dark:text-blue-300" />}
            </span>
          </button>
        );
      })}
    </div>
  );

  const renderFiltersPanelBody = () => (
    <div className="space-y-4">
      {/* Search Box */}
      <div>
        <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
          البحث
        </label>
        <div className="relative flex items-center">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`ابحث في ${title}...`}
            aria-label={`البحث في ${title}`}
            className="w-full min-h-[42px] ps-9 pe-9 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/35 focus:border-blue-500 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="مسح البحث"
              className="absolute end-1 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Status Filter */}
      <div>
        <span className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
          الحالة
        </span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="تصفية حسب الحالة">
          {statusChips.map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(chip.id)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition-all cursor-pointer active:scale-[0.97] ${
                  active
                    ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200 border-blue-400/60'
                    : 'bg-[var(--bg-subtle)]/65 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                }`}
              >
                <bdi dir={chip.isEnglishStatus ? 'ltr' : 'rtl'}>{chip.label}</bdi>
                <span className="tabular-nums opacity-80">{toArabicNumber(chip.count)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Type & Scope Filter (Daily shows Routine + Sudden + General; Sudden tab shows General filter) */}
      {!isDean && (
        <div>
          <span className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
            {isSuddenMode ? 'النطاق' : 'النوع والنطاق'}
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="تصفية حسب النوع والنطاق">
            <button
              type="button"
              aria-pressed={!generalOnly && taskTypeFilter === 'all'}
              onClick={() => {
                setGeneralOnly(false);
                setTaskTypeFilter('all');
              }}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer active:scale-[0.97] ${
                !generalOnly && taskTypeFilter === 'all'
                  ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200 border-blue-400/60'
                  : 'bg-[var(--bg-subtle)]/65 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
              }`}
            >
              الكل
            </button>

            {!isSuddenMode && (
              <>
                <button
                  type="button"
                  aria-pressed={taskTypeFilter === 'routine'}
                  onClick={() =>
                    setTaskTypeFilter((prev) => (prev === 'routine' ? 'all' : 'routine'))
                  }
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer active:scale-[0.97] ${
                    taskTypeFilter === 'routine'
                      ? 'bg-blue-600 text-white border-blue-600 dark:bg-blue-500 dark:border-blue-400'
                      : 'bg-[var(--bg-subtle)]/65 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  يومية روتينية
                </button>

                <button
                  type="button"
                  aria-pressed={taskTypeFilter === 'sudden'}
                  onClick={() =>
                    setTaskTypeFilter((prev) => (prev === 'sudden' ? 'all' : 'sudden'))
                  }
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition-all cursor-pointer active:scale-[0.97] ${
                    taskTypeFilter === 'sudden'
                      ? 'bg-amber-600 text-white border-amber-600 dark:bg-amber-500 dark:border-amber-400'
                      : 'bg-[var(--bg-subtle)]/65 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>مفاجئة</span>
                  {suddenOpenCount > 0 && (
                    <span className="tabular-nums opacity-85">
                      {toArabicNumber(suddenOpenCount)}
                    </span>
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              aria-pressed={generalOnly}
              onClick={() => setGeneralOnly((prev) => !prev)}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition-all cursor-pointer active:scale-[0.97] ${
                generalOnly
                  ? 'bg-teal-600 text-white border-teal-600 dark:bg-teal-500 dark:border-teal-400'
                  : 'bg-[var(--bg-subtle)]/65 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>عامة فقط</span>
              {generalOpenCount > 0 && (
                <span className="tabular-nums opacity-85">{toArabicNumber(generalOpenCount)}</span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Sort Selector (Daily & Sudden modes) */}
      {!isDean && (
        <div>
          <span className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
            الترتيب
          </span>
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="ترتيب المهام">
            {DAILY_SORT_OPTIONS.map((option) => {
              const selected = sortMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handleSelectSortMode(option.id)}
                  className={`min-h-[40px] px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer active:scale-[0.97] ${
                    selected
                      ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200 border-blue-400/60'
                      : 'bg-[var(--bg-subtle)]/65 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Footer Reset / Done Row */}
      <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
        {activeFilterCount > 0 ? (
          <button
            type="button"
            onClick={() => {
              clearSecondaryFilters();
              setFiltersOpen(false);
            }}
            className="min-h-[40px] px-3 rounded-xl text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12 cursor-pointer"
          >
            إعادة ضبط الكل
          </button>
        ) : (
          <span className="text-[11px] text-[var(--text-muted)]">
            {toArabicNumber(filteredItems.length)} مهمة ظاهرة
          </span>
        )}
        <button
          type="button"
          onClick={() => setFiltersOpen(false)}
          className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 text-white text-xs font-bold cursor-pointer active:scale-[0.98]"
        >
          عرض النتائج
        </button>
      </div>
    </div>
  );

  // Build concise human-readable active filter summary items ONLY when secondary filters are active
  const activeSummaryParts: string[] = [];
  if (filter !== 'all') activeSummaryParts.push(getLabel(filter));
  if (!isDean && !isSuddenMode && taskTypeFilter === 'routine') activeSummaryParts.push('يومية روتينية');
  if (!isDean && !isSuddenMode && taskTypeFilter === 'sudden') activeSummaryParts.push('مفاجئة');
  if (!isDean && generalOnly) activeSummaryParts.push('عامة فقط');
  if (!isDean && sortMode !== 'time') {
    const sortLabel = DAILY_SORT_OPTIONS.find((o) => o.id === sortMode)?.label;
    if (sortLabel) activeSummaryParts.push(`ترتيب: ${sortLabel}`);
  }
  if (searchQuery.trim()) activeSummaryParts.push(`«${searchQuery.trim()}»`);

  return (
    <section aria-label={title} className="space-y-2.5 sm:space-y-3">
      {/* =====================================================================
          SINGLE SLIM STICKY TOOLBAR (~44px): Date · Member/Receiver · Filters (+ Desktop Actions)
         ===================================================================== */}
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] lg:top-0 z-20 -mx-2.5 sm:-mx-6 lg:-mx-10 px-2.5 sm:px-6 lg:px-10 py-2 bg-[var(--bg-canvas)]/92 backdrop-blur-md border-b border-[var(--border-subtle)] space-y-1.5 no-print">
        <div className="flex items-center gap-1.5 sm:gap-2 min-h-[40px]">
          {/* 1. Compact Date Trigger */}
          {viewingDate && todayDate && onSelectDate && (
            <div ref={dateDropdownRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setDatePickerOpen((prev) => !prev);
                  setMemberPickerOpen(false);
                  setFiltersOpen(false);
                }}
                aria-haspopup="dialog"
                aria-expanded={datePickerOpen}
                aria-label={`التاريخ: ${dateTriggerLabel}`}
                className={`min-h-[40px] h-10 px-2.5 sm:px-3 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap ${
                  viewingDate !== todayDate
                    ? 'bg-blue-600/12 dark:bg-blue-500/18 text-blue-700 dark:text-blue-200 border-blue-300 dark:border-blue-400/45'
                    : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">{dateTriggerLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 opacity-75 shrink-0 transition-transform duration-150 ${
                    datePickerOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              <AnimatePresence>
                {datePickerOpen && !isMobileViewport && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute start-0 top-full mt-1.5 w-64 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-xl shadow-black/25 p-3 z-40"
                  >
                    {renderDatePickerBody()}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* 2. Member Selector (Daily / Sudden) OR Compact Receiver Chip (Dean) */}
          {isDean ? (
            <div className="min-w-0 shrink">{topSlot}</div>
          ) : (
            <div ref={memberDropdownRef} className="relative min-w-0 shrink">
              <button
                type="button"
                onClick={() => {
                  setMemberPickerOpen((prev) => !prev);
                  setDatePickerOpen(false);
                  setFiltersOpen(false);
                }}
                aria-haspopup="listbox"
                aria-expanded={memberPickerOpen}
                aria-label={`عرض مهام: ${selectedMemberLabel}`}
                className={`min-h-[40px] h-10 ps-2 pe-2.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 max-w-[145px] sm:max-w-[190px] active:scale-[0.97] transition-all cursor-pointer ${
                  memberScope !== 'all'
                    ? 'bg-blue-600/12 dark:bg-blue-500/18 text-blue-700 dark:text-blue-200 border-blue-300 dark:border-blue-400/45'
                    : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {selectedMemberStyle ? (
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-extrabold shrink-0 ${selectedMemberStyle.bg} ${selectedMemberStyle.text}`}
                    aria-hidden="true"
                  >
                    {selectedMemberStyle.initial}
                  </span>
                ) : (
                  <Users className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{selectedMemberLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 opacity-75 shrink-0 transition-transform duration-150 ${
                    memberPickerOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              <AnimatePresence>
                {memberPickerOpen && !isMobileViewport && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute start-0 top-full mt-1.5 w-60 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-xl shadow-black/25 p-1.5 z-40"
                  >
                    {renderMemberPickerOptions(true)}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* 3. Compact Filters & Search Button */}
          <div ref={filtersDropdownRef} className="relative ms-auto shrink-0">
            <button
              type="button"
              onClick={() => {
                setFiltersOpen((prev) => !prev);
                setDatePickerOpen(false);
                setMemberPickerOpen(false);
              }}
              aria-haspopup="dialog"
              aria-expanded={filtersOpen}
              aria-label={
                activeFilterCount > 0
                  ? `فلاتر وبحث (${toArabicNumber(activeFilterCount)} نشطة)`
                  : 'فلاتر وبحث'
              }
              className={`relative min-h-[40px] h-10 px-3 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap ${
                activeFilterCount > 0
                  ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-300 dark:border-blue-400/50 text-blue-700 dark:text-blue-200'
                  : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>فلاتر</span>
              {activeFilterCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 dark:bg-blue-500 text-white text-[10px] font-extrabold tabular-nums inline-flex items-center justify-center">
                  {toArabicNumber(activeFilterCount)}
                </span>
              )}
            </button>

            {/* Desktop Anchored Filters & Search Popover */}
            <AnimatePresence>
              {filtersOpen && !isMobileViewport && (
                <motion.div
                  initial={{ opacity: 0, y: -4, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98 }}
                  transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute end-0 top-full mt-1.5 w-80 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-xl shadow-black/25 p-4 z-40"
                >
                  {renderFiltersPanelBody()}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* 4. Desktop-only Voice + Add Task actions inline on the same single row */}
          {!effectiveReadOnly && (
            <div className="hidden sm:inline-flex items-center gap-1.5 shrink-0">
              {onVoiceClick && (
                <button
                  type="button"
                  onClick={onVoiceClick}
                  aria-label="إضافة مهمة بالصوت"
                  title="إضافة بالصوت"
                  className="min-h-[40px] min-w-[40px] h-10 w-10 inline-flex items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-blue-50 dark:hover:bg-blue-500/15 text-[var(--text-secondary)] hover:text-blue-600 dark:hover:text-blue-400 active:scale-95 transition-all cursor-pointer"
                >
                  <Mic className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onAddClick}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] h-10 px-3.5 rounded-full bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-xs shadow-xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>مهمة جديدة</span>
              </button>
            </div>
          )}
        </div>

        {/* Optional slim active-filter strip ONLY when user narrowed results */}
        {activeSummaryParts.length > 0 && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] px-1">
            <span className="truncate font-medium">
              التصفية: {activeSummaryParts.join(' · ')}
            </span>
            <button
              type="button"
              onClick={clearSecondaryFilters}
              className="shrink-0 font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              مسح
            </button>
          </div>
        )}

        {/* Minimal contextual day note ONLY when viewing a past or future day */}
        {isViewingFutureDay && viewingDate && (
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300 px-1">
            <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>مهام مجدولة ليوم {formatArabicShortDate(viewingDate)} · لا تُحسب ضمن إنجاز اليوم</span>
          </div>
        )}
        {isViewingPastDay && (
          <div className="text-[11px] font-medium text-[var(--text-muted)] px-1">
            {isMaster && !isDean
              ? 'يوم سابق · يمكنك التعديل بصلاحية Master أو مراجعة التقرير'
              : 'يوم سابق · المهام للعرض فقط'}
          </div>
        )}
      </div>

      {/* Task List */}
      {isLoading ? (
        <SkeletonCards count={4} />
      ) : modeBaseItems.length === 0 ? (
        isPreparingDay ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-5 py-8 sm:py-10 flex flex-col items-center text-center gap-3"
          >
            <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 inline-flex items-center justify-center">
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
            </div>
            <div className="space-y-1 max-w-xs">
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                جاري تجهيز مهام اليوم
              </h2>
              <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
                يتم الآن تجهيز مهام يوم العمل الجديد على الخادم، وستظهر القائمة تلقائياً فور جاهزيتها.
              </p>
            </div>
            {onRefreshDay && (
              <button
                type="button"
                onClick={onRefreshDay}
                className="min-h-[40px] px-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 hover:bg-[var(--bg-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>تحديث الآن</span>
              </button>
            )}
          </div>
        ) : isSuddenMode ? (
          <EmptyState
            variant="tasks"
            title="لا توجد مهام مفاجئة اليوم"
            description="المهام المفاجئة الطارئة منفصلة تماماً عن المهام اليومية وتظهر هنا فقط."
            actionLabel={!effectiveReadOnly ? 'إضافة مهمة مفاجئة' : undefined}
            onAction={!effectiveReadOnly ? onAddClick : undefined}
          />
        ) : isViewingFutureDay ? (
          <EmptyState
            variant="tasks"
            title="لا توجد مهام مجدولة لهذا اليوم بعد"
            description="يمكنك إضافة مهام مجدولة لهذا اليوم الآن، ولن تظهر ضمن مهام اليوم الحالي حتى يحين موعدها."
            actionLabel={!effectiveReadOnly ? 'إضافة مهمة لهذا اليوم' : undefined}
            onAction={!effectiveReadOnly ? onAddClick : undefined}
          />
        ) : effectiveReadOnly ? (
          <EmptyState
            variant="tasks"
            title="لا توجد مهام مسجلة في هذا اليوم"
            description="الأيام السابقة للعرض فقط، ويمكنك مراجعة ملخصها الكامل من شاشة التقرير."
          />
        ) : (
          <EmptyState
            variant="tasks"
            title={`مافيش مهام في ${title} لسه`}
            description="أضف مهام القسم مرة واحدة فقط؛ المهام الروتينية تتجدد يومياً الساعة ٢:٠٠ صباحاً والمنجزة تبقى مقفولة خلال اليوم."
            actionLabel="إضافة أول مهمة"
            onAction={onAddClick}
          />
        )
      ) : filteredItems.length === 0 ? (
        !isDean && !hasSecondaryFilters && memberScope !== 'all' ? (
          <EmptyState
            variant="filter"
            title={`لا توجد مهام لـ ${selectedMemberLabel} حالياً`}
            description="يمكنك استعراض مهام باقي أعضاء الفريق أو إضافة مهمة جديدة."
            actionLabel="عرض كل الأعضاء"
            onAction={() => handleSelectMemberScope('all')}
          />
        ) : (
          <EmptyState
            variant="filter"
            title="مافيش مهام مطابقة للتصفية الحالية"
            description="جرّب مسح التصفية أو تغيير النوع أو العضو المختار."
            actionLabel="مسح التصفية"
            onAction={clearSecondaryFilters}
          />
        )
      ) : (
        <div className="space-y-3" data-list={list}>
          {filteredItems.map((item, idx) => {
            const isDone = item.status === 'done';
            const isCancelled = item.status === 'cancelled';
            const overdue = isTaskOverdue(item, nowMs);
            const isDragging = draggedId === item.task_id;
            const isDragTarget = dragOverId === item.task_id;
            const statusTokens = STATUS_BADGE_TOKENS[item.status];
            const StatusIcon = getStatusIcon(item.status);
            const isGeneral = Boolean(item.is_general);
            const effectiveOwnerId = isGeneral
              ? null
              : isDean && !isDone
                ? (deanDayMemberId ?? item.owner_id)
                : item.owner_id;

            // Ownership & Master Admin override evaluation (mirrors DB trigger)
            const completedByUserId = item.completed_by ?? null;
            const isCompleter = Boolean(
              currentUserId && completedByUserId && currentUserId === completedByUserId
            );
            const isLegacyUnowned = isDone && !completedByUserId;
            const isAdminOverride = isDone && !isLegacyUnowned && !isCompleter && isMaster;
            const isLockedForMe =
              effectiveReadOnly ||
              (isDone && !isLegacyUnowned && !isCompleter && !isMaster) ||
              (isCancelled && !isMaster);
            const canMutateTask =
              !effectiveReadOnly &&
              !isCancelled &&
              (!isDone || isCompleter || isMaster || isLegacyUnowned);

            const isAssigneeForReason =
              isGeneral || (boundMemberId != null && effectiveOwnerId === boundMemberId);
            const canWriteReason =
              Boolean(onSaveReason) &&
              (isMaster ||
                (!effectiveReadOnly &&
                  !isDone &&
                  isAssigneeForReason &&
                  (overdue || Boolean(item.carried_from))));

            const canQuickCancel =
              Boolean(onCancelTask) &&
              !effectiveReadOnly &&
              !isDone &&
              !isCancelled &&
              Boolean(item.carried_from);

            const completedByName = isDone
              ? resolveUserDisplayName(completedByUserId, profiles, members, item.done_by)
              : '';
            const completedDateStr = formatCairoDateTime(item.completed_at ?? item.done_at);
            const reopenedAdminDateStr =
              !isDone && !isCancelled && item.reopened_by_admin_at
                ? formatCairoDateTime(item.reopened_by_admin_at)
                : '';
            const dueStr = item.due_at ?? item.remind_at;
            const reminderStr = dueStr ? formatCairoDateTime(dueStr) : '';

            const handleQuickToggle = () => {
              if (effectiveReadOnly || (isCancelled && !isMaster)) return;
              if (isDone) {
                onRequestReopen(item, isAdminOverride);
              } else if (isCancelled && isMaster) {
                onStatusChange(item, 'todo');
              } else {
                onStatusChange(item, 'done');
              }
            };

            const boxTheme = resolveTaskBoxTheme(item, list, {
              isViewingFutureDay,
              viewingDate,
            });
            const BoxTypeIcon = boxTheme.Icon;

            const cardFrameClass = isDragTarget
              ? 'bg-[var(--bg-surface)] border-blue-500 ring-2 ring-blue-500/25'
              : isCancelled
                ? 'bg-zinc-100/75 dark:bg-zinc-900/55 border-zinc-300/75 dark:border-zinc-700/75'
                : isDone
                  ? boxTheme.doneSurfaceClass
                  : overdue
                    ? `${boxTheme.cardSurfaceClass} ring-1 ring-orange-400/55 dark:ring-orange-500/40`
                    : isAdminOverride
                      ? `${boxTheme.cardSurfaceClass} ring-1 ring-amber-400/60`
                      : boxTheme.cardSurfaceClass;

            return (
              <div
                key={item.task_id}
                className={`transition-opacity duration-150 ${
                  isDragging
                    ? 'opacity-55'
                    : isCancelled
                      ? 'opacity-65'
                      : isDone
                        ? 'opacity-88'
                        : 'opacity-100'
                }`}
              >
                <SwipeableCard
                    disabled={isLockedForMe}
                    swipeRightAction={
                      canMutateTask
                        ? {
                            label: isDone ? 'إعادة فتح' : getLabel('done'),
                            icon: isDone ? (
                              <RotateCcw className="w-4 h-4" />
                            ) : (
                              <Check className="w-4 h-4" />
                            ),
                            toneClass: isDone
                              ? 'bg-amber-500 text-white'
                              : 'bg-emerald-600 text-white',
                            onTrigger: handleQuickToggle,
                          }
                        : undefined
                    }
                    swipeLeftAction={
                      canMutateTask
                        ? {
                            label: 'تعديل',
                            icon: <Pencil className="w-4 h-4" />,
                            toneClass: 'bg-blue-600 text-white',
                            onTrigger: () => onEditClick(item, isAdminOverride),
                          }
                        : undefined
                    }
                  >
                    <article
                      draggable={canReorder}
                      onDragStart={(e) =>
                        handleDragStart(e as unknown as DragEvent<HTMLElement>, item.task_id)
                      }
                      onDragOver={(e) =>
                        handleDragOver(e as unknown as DragEvent<HTMLElement>, item.task_id)
                      }
                      onDrop={(e) =>
                        handleDrop(e as unknown as DragEvent<HTMLElement>, item.task_id)
                      }
                      onDragEnd={handleDragEnd}
                      className={`relative overflow-hidden rounded-2xl border surface-card-interactive p-4 sm:p-5 ${cardFrameClass}`}
                    >
                      {/* Top-edge signature color bar per task type */}
                      {!isCancelled && (
                        <div
                          aria-hidden="true"
                          className={`absolute inset-x-0 top-0 h-[3px] ${
                            isDone ? boxTheme.doneTopBarClass : boxTheme.topBarClass
                          }`}
                        />
                      )}

                      {/* Custom subtle geometric corner SVG graphic per task type */}
                      {!isCancelled && (
                        <TaskBoxMotif
                          kind={boxTheme.kind}
                          className={
                            isDone
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : boxTheme.motifColorClass
                          }
                        />
                      )}

                      <div className="relative z-10 flex items-start gap-3">
                        {/* Drag Handle (desktop) + Animated Check / Lock Circle */}
                        <div className="flex items-center gap-1.5 pt-0.5 shrink-0">
                          {canReorder && (
                            <span
                              className="hidden sm:inline-flex items-center justify-center w-6 h-8 text-slate-300 dark:text-slate-600 cursor-grab active:cursor-grabbing hover:text-slate-500 dark:hover:text-slate-400"
                              title="اسحب لإعادة الترتيب"
                              aria-hidden="true"
                            >
                              <GripVertical className="w-4 h-4" />
                            </span>
                          )}

                          <AnimatedCheckbox
                            checked={isDone}
                            locked={isLockedForMe}
                            lockedTitle={
                              isCancelled
                                ? 'مهمة ملغية'
                                : `مقفولة — أنجزها ${completedByName}`
                            }
                            ariaLabel={
                              isCancelled
                                ? `مهمة ملغية: ${item.title_snapshot}`
                                : isLockedForMe
                                  ? `مهمة منجزة ومقفولة بواسطة ${completedByName}`
                                  : isDone
                                    ? `إعادة فتح «${item.title_snapshot}»`
                                    : `تحديد «${item.title_snapshot}» كمنجزة`
                            }
                            onToggle={handleQuickToggle}
                          />
                        </div>

                        {/* Title, Category Kicker & Metadata Column */}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-3">
                            <div className="min-w-0 space-y-1">
                              {/* Clean unboxed typographic type kicker with distinctive icon */}
                              <div
                                className={`flex items-center gap-1.5 flex-wrap text-[11px] font-bold tracking-tight ${
                                  isCancelled || isDone
                                    ? 'text-[var(--text-muted)]'
                                    : boxTheme.kickerTextClass
                                }`}
                              >
                                <BoxTypeIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>{boxTheme.label}</span>
                                {boxTheme.secondaryTags.map((tag) => (
                                  <span key={tag} className="inline-flex items-center gap-1.5">
                                    <span aria-hidden="true" className="opacity-50">
                                      ·
                                    </span>
                                    <span>{tag}</span>
                                  </span>
                                ))}
                                {item.repeat_days &&
                                  item.repeat_days.length > 0 &&
                                  item.repeat_days.length < 7 && (
                                    <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                                      <span aria-hidden="true" className="opacity-50">
                                        ·
                                      </span>
                                      <Repeat2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      <span>
                                        {formatRepeatDaysSummary(
                                          item.repeat_days,
                                          item.task_type ?? 'routine'
                                        )}
                                      </span>
                                    </span>
                                  )}
                                {isAdminOverride && (
                                  <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300">
                                    <span aria-hidden="true" className="opacity-50">
                                      ·
                                    </span>
                                    <ShieldAlert className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    <span>تجاوز الإدارة</span>
                                  </span>
                                )}
                              </div>

                              <h2
                                className={`text-[15px] sm:text-base font-semibold leading-relaxed break-words text-[var(--text-primary)] transition-colors ${
                                  isDone
                                    ? 'line-through decoration-emerald-500/60 text-[var(--text-muted)]'
                                    : isCancelled
                                      ? 'line-through decoration-zinc-500/60 text-[var(--text-muted)]'
                                      : ''
                                }`}
                              >
                                <RichArabicText text={item.title_snapshot} />
                              </h2>
                            </div>

                            {/* Status Control + Quick Cancel on Carried-over Tasks */}
                            <div className="shrink-0 flex items-center gap-1.5 flex-wrap">
                              {overdue && <StatusBadge status="overdue" size="sm" />}

                              {canQuickCancel && (
                                <button
                                  type="button"
                                  onClick={() => onCancelTask?.(item)}
                                  aria-label={`إلغاء المهمة المرحّلة: ${item.title_snapshot}`}
                                  className="min-h-[40px] sm:min-h-[36px] px-3 py-1 rounded-full text-xs font-bold border border-zinc-300 dark:border-zinc-600 bg-zinc-100 hover:bg-red-50 dark:bg-zinc-800/80 dark:hover:bg-red-500/15 text-zinc-700 hover:text-red-700 dark:text-zinc-300 dark:hover:text-red-300 inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                                >
                                  <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>إلغاء</span>
                                </button>
                              )}

                              {isCancelled ? (
                                <>
                                  <StatusBadge status="cancelled" size="sm" />
                                  {isMaster && (
                                    <button
                                      type="button"
                                      onClick={() => onStatusChange(item, 'todo')}
                                      className="min-h-[40px] sm:min-h-[36px] px-3 py-1 rounded-full text-xs font-bold border border-amber-300 dark:border-amber-500/45 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                                      <span>إعادة فتح</span>
                                    </button>
                                  )}
                                </>
                              ) : isDone ? (
                                <>
                                  <StatusBadge status="done" locked size="sm" />

                                  {!effectiveReadOnly &&
                                    (isCompleter || isMaster || isLegacyUnowned) && (
                                      <button
                                        type="button"
                                        onClick={() => onRequestReopen(item, isAdminOverride)}
                                        className={`min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer ${
                                          isAdminOverride
                                            ? 'border-amber-300 dark:border-amber-500/45 bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 text-amber-800 dark:text-amber-300'
                                            : 'border-[var(--border-default)] bg-[var(--bg-subtle)] hover:bg-slate-200/70 dark:hover:bg-slate-700/70 text-[var(--text-secondary)]'
                                        }`}
                                      >
                                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                                        <span>إعادة فتح</span>
                                      </button>
                                    )}
                                </>
                              ) : effectiveReadOnly ? (
                                <StatusBadge status={item.status} size="sm" />
                              ) : (
                                <div className="relative inline-flex items-center">
                                  <StatusIcon
                                    className={`w-3.5 h-3.5 pointer-events-none absolute start-3 ${statusTokens.text}`}
                                    aria-hidden="true"
                                  />
                                  <select
                                    value={item.status}
                                    dir={locale === 'en' ? 'ltr' : 'rtl'}
                                    onChange={(e) =>
                                      onStatusChange(item, e.target.value as TaskStatus)
                                    }
                                    aria-label={`حالة المهمة: ${item.title_snapshot}`}
                                    className={`appearance-none min-h-[40px] sm:min-h-[36px] rounded-full ps-8 pe-7 py-1 text-xs font-semibold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/40 transition-colors ${statusTokens.bg} ${statusTokens.text} ${statusTokens.border}`}
                                  >
                                    <option
                                      value="todo"
                                      className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                    >
                                      {getLabel('todo')}
                                    </option>
                                    <option
                                      value="doing"
                                      className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                    >
                                      {getLabel('doing')}
                                    </option>
                                    <option
                                      value="done"
                                      className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                    >
                                      {getLabel('done')}
                                    </option>
                                    {(isMaster || Boolean(item.carried_from)) && (
                                      <option
                                        value="cancelled"
                                        className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                      >
                                        {getLabel('cancelled')}
                                      </option>
                                    )}
                                  </select>
                                  <ChevronDown
                                    className={`w-3.5 h-3.5 pointer-events-none absolute end-2.5 opacity-75 ${statusTokens.text}`}
                                    aria-hidden="true"
                                  />
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Optional Reason Note Display */}
                          {item.reason_note && (
                            <div className="mt-2.5 rounded-xl bg-[var(--bg-subtle)]/80 dark:bg-slate-800/65 border border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] flex items-start gap-2">
                              <MessageSquareText
                                className="w-3.5 h-3.5 text-orange-500 shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                              <div className="min-w-0 flex-1 leading-relaxed break-words">
                                <span className="font-semibold text-[var(--text-primary)]">
                                  السبب:{' '}
                                </span>
                                <span>{item.reason_note}</span>
                              </div>
                            </div>
                          )}

                          {/* Metadata Row: Owner / General, Due Time, Lock Attribution, Reason & Actions */}
                          <div
                            className={`mt-3.5 pt-3 border-t flex flex-wrap items-center justify-between gap-y-2.5 gap-x-3 ${
                              isDone || isCancelled
                                ? 'border-[var(--border-subtle)]'
                                : boxTheme.dividerClass
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                              {isGeneral ? (
                                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-700 dark:text-teal-300">
                                  <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>عامة للفريق</span>
                                </span>
                              ) : effectiveOwnerId ? (
                                <MemberChip
                                  memberId={effectiveOwnerId}
                                  prefix={isDean ? 'مسؤول اليوم:' : 'المسؤول:'}
                                  compact={isDean}
                                />
                              ) : isDean ? (
                                <span className="text-xs font-medium text-[var(--text-muted)]">
                                  مسؤول اليوم غير محدد
                                </span>
                              ) : null}

                              {/* Scheduled reminder / due-date chip */}
                              {reminderStr && !isDone && !isCancelled && (
                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border tabular-nums ${
                                    overdue
                                      ? 'bg-orange-50 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-500/40'
                                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)]'
                                  }`}
                                >
                                  <BellRing className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span>{reminderStr}</span>
                                </span>
                              )}

                              {/* Read-only Completion Ownership attribution */}
                              {isDone && (
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                  <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>
                                    أنجزها {completedByName}
                                    {completedDateStr ? ` في ${completedDateStr}` : ''}
                                  </span>
                                </span>
                              )}

                              {/* Reopened by Master Admin attribution */}
                              {!isDone && !isCancelled && reopenedAdminDateStr && (
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>أعاد فتحها المسؤول في {reopenedAdminDateStr}</span>
                                </span>
                              )}
                            </div>

                            {/* Compact Tap Action Buttons (>= 40px touch targets) */}
                            <div className="flex items-center gap-0.5 ms-auto">
                              {canWriteReason && (
                                <button
                                  type="button"
                                  onClick={() => openReasonModal(item)}
                                  className="min-h-[40px] px-2.5 rounded-xl text-xs font-semibold text-orange-700 dark:text-orange-300 hover:bg-orange-50 dark:hover:bg-orange-500/15 inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                                >
                                  <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
                                  <span>{item.reason_note ? 'تعديل السبب' : 'إضافة سبب'}</span>
                                </button>
                              )}

                              {canReorder && (
                                <div className="inline-flex items-center">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => moveItemByDelta(item.task_id, -1)}
                                    aria-label={`تحريك «${item.title_snapshot}» لأعلى`}
                                    className="min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-25 active:scale-95 transition-all cursor-pointer"
                                  >
                                    <ArrowUp className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === items.length - 1}
                                    onClick={() => moveItemByDelta(item.task_id, 1)}
                                    aria-label={`تحريك «${item.title_snapshot}» لأسفل`}
                                    className="min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-25 active:scale-95 transition-all cursor-pointer"
                                  >
                                    <ArrowDown className="w-4 h-4" />
                                  </button>
                                </div>
                              )}

                              {canMutateTask && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onEditClick(item, isAdminOverride)}
                                    title={isAdminOverride ? 'تعديل (تجاوز الإدارة)' : 'تعديل المهمة'}
                                    aria-label={`تعديل المهمة: ${item.title_snapshot}`}
                                    className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl active:scale-95 transition-all cursor-pointer ${
                                      isAdminOverride
                                        ? 'text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/15'
                                        : 'text-[var(--text-muted)] hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15'
                                    }`}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => onDelete(item, isAdminOverride)}
                                    title={isAdminOverride ? 'حذف (تجاوز الإدارة)' : 'حذف المهمة'}
                                    aria-label={`حذف المهمة: ${item.title_snapshot}`}
                                    className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl active:scale-95 transition-all cursor-pointer ${
                                      isAdminOverride
                                        ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15'
                                        : 'text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15'
                                    }`}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>
                </SwipeableCard>
              </div>
            );
          })}
        </div>
      )}

      {/* Mobile Date Picker Bottom Sheet */}
      {viewingDate && todayDate && onSelectDate && (
        <BottomSheet
          open={datePickerOpen && isMobileViewport}
          onClose={() => setDatePickerOpen(false)}
          title="اختيار اليوم"
          subtitle="انتقل بين اليوم وغدًا أو أي تاريخ آخر"
        >
          {renderDatePickerBody()}
        </BottomSheet>
      )}

      {/* Mobile Member Scope Selector Bottom Sheet */}
      {!isDean && (
        <BottomSheet
          open={memberPickerOpen && isMobileViewport}
          onClose={() => setMemberPickerOpen(false)}
          title="عرض مهام"
          subtitle="اختر عضواً أو كل الأعضاء لتحديث القائمة"
        >
          {renderMemberPickerOptions(false)}
        </BottomSheet>
      )}

      {/* Mobile Filters & Search Bottom Sheet */}
      <BottomSheet
        open={filtersOpen && isMobileViewport}
        onClose={() => setFiltersOpen(false)}
        title="الفلاتر والبحث"
        subtitle={`تصفية وترتيب ${title}`}
      >
        {renderFiltersPanelBody()}
      </BottomSheet>

      {/* Optional Reason Note Bottom Sheet */}
      <BottomSheet
        open={Boolean(reasonTarget)}
        onClose={() => setReasonTarget(null)}
        title={reasonTarget?.reason_note ? 'تعديل سبب عدم التنفيذ' : 'إضافة سبب (اختياري)'}
        subtitle={reasonTarget?.title_snapshot}
      >
        <form onSubmit={handleSubmitReason} className="space-y-4">
          <div>
            <label
              htmlFor="task-reason-input"
              className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
            >
              سبب التأخير أو عدم التنفيذ
            </label>
            <textarea
              id="task-reason-input"
              rows={3}
              maxLength={500}
              value={reasonDraft}
              onChange={(e) => setReasonDraft(e.target.value)}
              placeholder="مثال: بانتظار توقيع أو رد من جهة أخرى..."
              className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 min-h-[46px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm active:scale-[0.98] transition-all cursor-pointer"
            >
              حفظ السبب
            </button>
            {reasonTarget?.reason_note && (
              <button
                type="button"
                onClick={() => {
                  if (reasonTarget && onSaveReason) {
                    onSaveReason(reasonTarget, null);
                  }
                  setReasonTarget(null);
                  setReasonDraft('');
                }}
                className="min-h-[46px] px-3.5 rounded-xl border border-red-200 dark:border-red-500/35 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12 cursor-pointer"
              >
                حذف السبب
              </button>
            )}
            <button
              type="button"
              onClick={() => setReasonTarget(null)}
              className="min-h-[46px] px-4 rounded-xl border border-[var(--border-default)] text-sm font-medium text-[var(--text-muted)] cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </form>
      </BottomSheet>
    </section>
  );
}
