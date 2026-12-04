import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  Ban,
  BellRing,
  CalendarClock,
  Check,
  ChevronDown,
  GripVertical,
  Loader2,
  Lock,
  MessageSquareText,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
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
import { formatArabicShortDate, formatCairoDateTime, toArabicNumber } from '../shared/cairoTime';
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
  title: string;
  subtitle: string;
  topSlot?: ReactNode;
  readOnlyDay?: boolean;
  viewingDate?: string;
  todayDate?: string;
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
  title,
  topSlot,
  readOnlyDay = false,
  viewingDate,
  todayDate,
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

  // Restore active filters from sessionStorage (cleared on app close & logout, never across users)
  const restoredSessionRef = useRef<ReturnType<typeof readNavSessionState> | undefined>(undefined);
  if (restoredSessionRef.current === undefined) {
    restoredSessionRef.current = readNavSessionState(currentUserId ?? undefined);
  }
  const restoredDaily = !isDean ? restoredSessionRef.current?.dailyFilters : undefined;
  const restoredDean = isDean ? restoredSessionRef.current?.deanFilters : undefined;

  const [filter, setFilter] = useState<StatusFilter>(() =>
    isDean ? (restoredDean?.statusFilter ?? 'all') : (restoredDaily?.statusFilter ?? 'all')
  );
  const [memberScope, setMemberScope] = useState<MemberScope>(() => {
    if (isDean) return 'all';
    if (restoredDaily?.memberScope === 'all' || typeof restoredDaily?.memberScope === 'number') {
      return restoredDaily.memberScope;
    }
    return boundMemberId ?? 'all';
  });
  const [generalOnly, setGeneralOnly] = useState<boolean>(() =>
    !isDean ? Boolean(restoredDaily?.generalOnly) : false
  );
  const [taskTypeFilter, setTaskTypeFilter] = useState<TaskTypeFilter>(() =>
    !isDean ? (restoredDaily?.taskTypeFilter ?? 'all') : 'all'
  );
  const [sortMode, setSortMode] = useState<DailySortMode>(() => readDailySortMode());
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const sortDropdownRef = useRef<HTMLDivElement>(null);

  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );
  const memberDropdownRef = useRef<HTMLDivElement>(null);
  const lastBoundMemberRef = useRef<number | null>(boundMemberId);
  const lastUserIdRef = useRef<string | null>(currentUserId);
  const userChangedScopeRef = useRef(
    Boolean(
      !isDean &&
        (restoredDaily?.memberScope === 'all' || typeof restoredDaily?.memberScope === 'number')
    )
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [searchExpanded, setSearchExpanded] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [reasonTarget, setReasonTarget] = useState<TaskLogItem | null>(null);
  const [reasonDraft, setReasonDraft] = useState('');

  const effectiveReadOnly = readOnlyDay && !isMaster;
  const isViewingFutureDay = Boolean(viewingDate && todayDate && viewingDate > todayDate);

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
      setSearchExpanded(false);
      setMemberScope(!isDean && boundMemberId ? boundMemberId : 'all');
      userChangedScopeRef.current = false;
    }
  }, [currentUserId, boundMemberId, isDean]);

  // Sync default member scope to logged-in user on initial hydration or account switch
  useEffect(() => {
    if (isDean) return;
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
  }, [boundMemberId, isDean]);

  // Persist active filters in sessionStorage so refreshes keep the exact view
  useEffect(() => {
    if (!currentUserId) return;
    if (isDean) {
      writeNavSessionState({
        userId: currentUserId,
        deanFilters: { statusFilter: filter },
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
  }, [currentUserId, isDean, filter, memberScope, generalOnly, taskTypeFilter]);

  // Responsive breakpoint listener for Desktop Dropdown vs Mobile BottomSheet
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const handleChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  // Close desktop popovers (member dropdown & sort menu) on outside click or Escape
  useEffect(() => {
    if ((!memberPickerOpen && !sortMenuOpen) || isMobileViewport) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        memberPickerOpen &&
        memberDropdownRef.current &&
        !memberDropdownRef.current.contains(target)
      ) {
        setMemberPickerOpen(false);
      }
      if (sortMenuOpen && sortDropdownRef.current && !sortDropdownRef.current.contains(target)) {
        setSortMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMemberPickerOpen(false);
        setSortMenuOpen(false);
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
  }, [memberPickerOpen, sortMenuOpen, isMobileViewport]);

  useEffect(() => {
    if (!searchExpanded) return;
    const frame = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [searchExpanded]);

  const nowMs = Date.now();

  const teamMembersList = useMemo(
    () => (members.length > 0 ? members : TEAM_MEMBERS),
    [members]
  );

  // Member-scoped base list (Daily: selected member's tasks + all general tasks; Dean / All: everything)
  const memberScopedItems = useMemo(() => {
    if (isDean || memberScope === 'all') return items;
    return items.filter((item) => Boolean(item.is_general) || item.owner_id === memberScope);
  }, [items, isDean, memberScope]);

  // Dynamic unfinished counts for Row 2 badges & member picker
  const { generalOpenCount, routineOpenCount, suddenOpenCount, allTeamOpenCount, memberOpenCounts } =
    useMemo(() => {
      if (isDean) {
        return {
          generalOpenCount: 0,
          routineOpenCount: 0,
          suddenOpenCount: 0,
          allTeamOpenCount: 0,
          memberOpenCounts: new Map<number, number>(),
        };
      }

      const memberMap = new Map<number, number>();
      let allOpen = 0;
      let genOpen = 0;

      for (const item of items) {
        if (!isTaskUnfinished(item)) continue;
        allOpen += 1;

        if (item.is_general) {
          if (taskTypeFilter === 'all' || (item.task_type ?? 'routine') === taskTypeFilter) {
            genOpen += 1;
          }
        } else if (item.owner_id != null) {
          memberMap.set(item.owner_id, (memberMap.get(item.owner_id) ?? 0) + 1);
        }
      }

      const typeBase = generalOnly
        ? items.filter((item) => Boolean(item.is_general))
        : memberScopedItems;

      let routineOpen = 0;
      let suddenOpen = 0;
      for (const item of typeBase) {
        if (!isTaskUnfinished(item)) continue;
        if (item.task_type === 'sudden') {
          suddenOpen += 1;
        } else {
          routineOpen += 1;
        }
      }

      return {
        generalOpenCount: genOpen,
        routineOpenCount: routineOpen,
        suddenOpenCount: suddenOpen,
        allTeamOpenCount: allOpen,
        memberOpenCounts: memberMap,
      };
    }, [items, memberScopedItems, isDean, generalOnly, taskTypeFilter]);

  // Items narrowed by member scope + general-only + routine/sudden (used for Row 3 status counts & filtering)
  const scopedItems = useMemo(() => {
    if (isDean) return items;
    return memberScopedItems.filter((item) => {
      if (generalOnly && !item.is_general) return false;
      if (taskTypeFilter !== 'all' && (item.task_type ?? 'routine') !== taskTypeFilter) {
        return false;
      }
      return true;
    });
  }, [items, memberScopedItems, isDean, generalOnly, taskTypeFilter]);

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

    // Daily Tasks strict priority grouping + user-selectable sort inside each group:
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
        // Default ('time') inside EVERY group (unfinished general, unfinished personal,
        // and completed — including when all tasks are completed):
        // tasks with a due time first (earliest first), then tasks without a time.
        const dueDiff = getTaskDueTimestamp(a) - getTaskDueTimestamp(b);
        if (dueDiff !== 0) return dueDiff;
      }

      return (indexById.get(a.task_id) ?? 0) - (indexById.get(b.task_id) ?? 0);
    });
  }, [scopedItems, items, filter, searchQuery, members, getLabel, nowMs, isDean, sortMode]);

  const hasSecondaryFilters =
    filter !== 'all' ||
    (!isDean && (generalOnly || taskTypeFilter !== 'all')) ||
    searchQuery.trim().length > 0;

  // Manual drag-and-drop reorder is enabled on Dean when unfiltered; Daily uses automatic 3-tier priority sorting
  const canReorder = isDean && !effectiveReadOnly && !hasSecondaryFilters && items.length > 1;

  const handleSelectMemberScope = (next: MemberScope) => {
    userChangedScopeRef.current = true;
    setMemberScope(next);
    setMemberPickerOpen(false);
  };

  const handleSelectSortMode = (next: DailySortMode) => {
    setSortMode(next);
    writeDailySortMode(next);
    setSortMenuOpen(false);
  };

  const clearSecondaryFilters = () => {
    setFilter('all');
    setGeneralOnly(false);
    setTaskTypeFilter('all');
    setSearchQuery('');
    setSearchExpanded(false);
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

  const renderStatusAndSearchRow = (showDesktopActions: boolean) => (
    <div className="min-h-[40px] flex items-center gap-2">
      <AnimatePresence mode="wait" initial={false}>
        {searchExpanded ? (
          <motion.div
            key={`${list}-search-expanded`}
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="flex-1 min-w-0 relative flex items-center"
          >
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchQuery('');
                  setSearchExpanded(false);
                }
              }}
              placeholder={`ابحث في مهام ${title}...`}
              aria-label={`البحث في ${title}`}
              className="w-full h-10 min-h-[40px] ps-10 pe-10 rounded-full border border-blue-400/70 dark:border-blue-500/50 bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 transition-colors"
            />
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchExpanded(false);
              }}
              aria-label="إغلاق البحث"
              className="absolute end-0 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        ) : (
          <motion.div
            key={`${list}-filter-chips`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="flex-1 min-w-0 flex items-center gap-2"
          >
            <div
              className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
              role="tablist"
              aria-label={`تصفية مهام ${title} حسب الحالة`}
            >
              {statusChips.map((chip) => {
                const active = filter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(chip.id)}
                    className="min-h-[40px] py-1 inline-flex items-center shrink-0 cursor-pointer active:scale-[0.97] transition-transform"
                  >
                    <span
                      className={`h-8 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap border transition-colors ${
                        active
                          ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200 border-blue-300 dark:border-blue-400/45'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <bdi dir={chip.isEnglishStatus ? 'ltr' : 'rtl'}>{chip.label}</bdi>
                      <span className="tabular-nums font-bold opacity-90">
                        {toArabicNumber(chip.count)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Compact Sort Icon Button in Daily filter row (no extra row) */}
              {!isDean && (
                <div ref={sortDropdownRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setSortMenuOpen((prev) => !prev)}
                    aria-haspopup="listbox"
                    aria-expanded={sortMenuOpen}
                    aria-label={`ترتيب المهام: ${DAILY_SORT_OPTIONS.find((o) => o.id === sortMode)?.label ?? 'بالوقت'}`}
                    title={`ترتيب: ${DAILY_SORT_OPTIONS.find((o) => o.id === sortMode)?.label ?? 'بالوقت'}`}
                    className={`relative min-h-[40px] min-w-[40px] h-10 w-10 rounded-full border shrink-0 inline-flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                      sortMode !== 'time'
                        ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-300 dark:border-blue-400/45 text-blue-700 dark:text-blue-200'
                        : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <ArrowUpDown className="w-4 h-4" />
                    {sortMode !== 'time' && (
                      <span
                        className="absolute top-1.5 end-1.5 w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400"
                        aria-hidden="true"
                      />
                    )}
                  </button>

                  {/* Desktop Anchored Sort Popover */}
                  <AnimatePresence>
                    {sortMenuOpen && !isMobileViewport && (
                      <motion.div
                        initial={{ opacity: 0, y: -4, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.98 }}
                        transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute end-0 top-full mt-1.5 w-56 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-xl shadow-black/25 p-1.5 z-40"
                        role="listbox"
                        aria-label="خيارات ترتيب المهام"
                      >
                        {DAILY_SORT_OPTIONS.map((option) => {
                          const selected = sortMode === option.id;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              onClick={() => handleSelectSortMode(option.id)}
                              className={`w-full min-h-[40px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-xs font-bold transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200'
                                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                              }`}
                            >
                              <span>{option.label}</span>
                              {selected && (
                                <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-300 shrink-0" />
                              )}
                            </button>
                          );
                        })}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Circular Search Trigger Button */}
              <button
                type="button"
                onClick={() => setSearchExpanded(true)}
                aria-label={`بحث في مهام ${title}`}
                title="بحث"
                className={`min-h-[40px] min-w-[40px] h-10 w-10 rounded-full border shrink-0 inline-flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                  searchQuery.trim()
                    ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-300 dark:border-blue-400/45 text-blue-700 dark:text-blue-200'
                    : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <Search className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Desktop-only compact Voice + Add Task actions */}
      {showDesktopActions && !effectiveReadOnly && (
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
  );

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

  return (
    <section aria-label={title} className="space-y-2.5 sm:space-y-3">
      {isDean ? (
        /* Compact Sticky 2-Row Dean Bar (Row 1: Date & Receiver · Row 2: ~32px Filter Chips + Expandable Search) */
        <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] lg:top-0 z-20 -mx-2.5 sm:-mx-6 lg:-mx-10 px-2.5 sm:px-6 lg:px-10 pt-1.5 pb-2 bg-[var(--bg-canvas)]/92 backdrop-blur-md border-b border-[var(--border-subtle)] space-y-2 no-print">
          {topSlot}
          {renderStatusAndSearchRow(true)}
        </div>
      ) : (
        /* Compact Sticky 3-Row Daily Bar (Row 1: Date · Row 2: Member Selector + عامة/روتينية/مفاجئة Badges · Row 3: Status + Search) */
        <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] lg:top-0 z-20 -mx-2.5 sm:-mx-6 lg:-mx-10 px-2.5 sm:px-6 lg:px-10 pt-1.5 pb-2 bg-[var(--bg-canvas)]/92 backdrop-blur-md border-b border-[var(--border-subtle)] space-y-1.5 no-print">
          {/* Row 1: Today|Tomorrow + Flex Date Bar (+ Desktop Voice & Add actions) */}
          <div className="flex items-start sm:items-center gap-2">
            <div className="flex-1 min-w-0">{topSlot}</div>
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

          {/* Row 2: Member Scope Dropdown Trigger + عامة (Red Badge) + روتينية + مفاجئة */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-h-[44px]">
            {/* Member Scope Trigger + Anchored Desktop Dropdown Popover */}
            <div ref={memberDropdownRef} className="relative shrink-0 pt-1">
              <button
                type="button"
                onClick={() => setMemberPickerOpen((prev) => !prev)}
                aria-haspopup="listbox"
                aria-expanded={memberPickerOpen}
                aria-label={`عرض مهام: ${selectedMemberLabel}`}
                className={`min-h-[40px] h-10 ps-2 pe-2.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 max-w-[132px] sm:max-w-[190px] active:scale-[0.97] transition-all cursor-pointer ${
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

              {/* Desktop Anchored Dropdown Popover */}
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

            {/* Quick Type & General Filters with Floating Top-Corner Circular Unfinished Badges */}
            <div
              className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar pt-2 pb-0.5 ps-0.5 pe-2"
              role="group"
              aria-label="تصفية سريعة للمهام العامة والروتينية والمفاجئة"
            >
              {/* عامة (General Tasks — Red Circular Badge when open > 0) */}
              <button
                type="button"
                aria-pressed={generalOnly}
                onClick={() => setGeneralOnly((prev) => !prev)}
                className={`relative min-h-[40px] h-10 px-3 rounded-full text-xs font-bold border inline-flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all cursor-pointer ${
                  generalOnly
                    ? 'bg-red-600 text-white border-red-600 dark:bg-red-500 dark:border-red-400 shadow-xs'
                    : generalOpenCount > 0
                      ? 'bg-red-500/10 dark:bg-red-500/12 text-red-700 dark:text-red-300 border-red-300/80 dark:border-red-500/45 hover:bg-red-500/15'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <span>عامة</span>
                {generalOpenCount > 0 && (
                  <span
                    aria-label={`${toArabicNumber(generalOpenCount)} مهام عامة غير منجزة`}
                    className={`absolute -top-1.5 -end-1.5 min-w-[19px] h-[19px] px-1 rounded-full text-[10px] font-extrabold tabular-nums inline-flex items-center justify-center ring-2 ring-[var(--bg-canvas)] shadow-xs leading-none ${
                      generalOnly
                        ? 'bg-white text-red-600 dark:bg-slate-950 dark:text-red-400'
                        : 'bg-red-600 text-white'
                    }`}
                  >
                    {generalOpenCount > 99 ? '+٩٩' : toArabicNumber(generalOpenCount)}
                  </span>
                )}
              </button>

              {/* روتينية (Routine Tasks) */}
              <button
                type="button"
                aria-pressed={taskTypeFilter === 'routine'}
                onClick={() =>
                  setTaskTypeFilter((prev) => (prev === 'routine' ? 'all' : 'routine'))
                }
                className={`relative min-h-[40px] h-10 px-3 rounded-full text-xs font-bold border inline-flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all cursor-pointer ${
                  taskTypeFilter === 'routine'
                    ? 'bg-blue-600/14 dark:bg-blue-500/22 text-blue-700 dark:text-blue-200 border-blue-400/70 dark:border-blue-400/50'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <span>روتينية</span>
                {routineOpenCount > 0 && (
                  <span
                    aria-label={`${toArabicNumber(routineOpenCount)} مهام روتينية غير منجزة`}
                    className={`absolute -top-1.5 -end-1.5 min-w-[19px] h-[19px] px-1 rounded-full text-[10px] font-extrabold tabular-nums inline-flex items-center justify-center ring-2 ring-[var(--bg-canvas)] leading-none ${
                      taskTypeFilter === 'routine'
                        ? 'bg-blue-600 dark:bg-blue-500 text-white'
                        : 'bg-slate-700 dark:bg-slate-200 text-white dark:text-slate-900'
                    }`}
                  >
                    {routineOpenCount > 99 ? '+٩٩' : toArabicNumber(routineOpenCount)}
                  </span>
                )}
              </button>

              {/* مفاجئة (Sudden Tasks) */}
              <button
                type="button"
                aria-pressed={taskTypeFilter === 'sudden'}
                onClick={() =>
                  setTaskTypeFilter((prev) => (prev === 'sudden' ? 'all' : 'sudden'))
                }
                className={`relative min-h-[40px] h-10 px-3 rounded-full text-xs font-bold border inline-flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-[0.97] transition-all cursor-pointer ${
                  taskTypeFilter === 'sudden'
                    ? 'bg-amber-500/15 dark:bg-amber-500/22 text-amber-800 dark:text-amber-200 border-amber-400/75 dark:border-amber-400/50'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <span>مفاجئة</span>
                {suddenOpenCount > 0 && (
                  <span
                    aria-label={`${toArabicNumber(suddenOpenCount)} مهام مفاجئة غير منجزة`}
                    className={`absolute -top-1.5 -end-1.5 min-w-[19px] h-[19px] px-1 rounded-full text-[10px] font-extrabold tabular-nums inline-flex items-center justify-center ring-2 ring-[var(--bg-canvas)] leading-none ${
                      taskTypeFilter === 'sudden'
                        ? 'bg-amber-500 text-white'
                        : 'bg-amber-600/90 dark:bg-amber-500/90 text-white'
                    }`}
                  >
                    {suddenOpenCount > 99 ? '+٩٩' : toArabicNumber(suddenOpenCount)}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Row 3: Compact Status Chips + Circular Expandable Search */}
          {renderStatusAndSearchRow(false)}
        </div>
      )}

      {/* Task List */}
      {isLoading ? (
        <SkeletonCards count={4} />
      ) : items.length === 0 ? (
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
            description="الأيام السابقة للعرض فقط، ويمكنك مراجعة ملخصها الكامل من شاشة تقرير أمس."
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
                      className={`rounded-2xl bg-[var(--bg-surface)] border surface-card-interactive p-4 sm:p-5 ${
                        isDragTarget
                          ? 'border-blue-500 ring-2 ring-blue-500/25'
                          : isCancelled
                            ? 'border-zinc-300/70 dark:border-zinc-700/80'
                            : overdue
                              ? 'border-orange-300/90 dark:border-orange-500/45'
                              : item.carried_from && !isDone
                                ? 'border-amber-300/80 dark:border-amber-500/40'
                                : isAdminOverride
                                  ? 'border-amber-300/90 dark:border-amber-500/45'
                                  : 'border-[var(--border-default)]'
                      }`}
                    >
                      <div className="flex items-start gap-3">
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

                        {/* Title, Badges & Metadata Column */}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-3">
                            <div className="min-w-0 space-y-1.5">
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

                              {/* Contextual Task Badges: Carried Over / Future Scheduled / Sudden / Admin Override */}
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {item.carried_from && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border border-orange-300/80 dark:border-orange-500/40 bg-orange-50 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300">
                                    <ArrowLeftRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    <span>
                                      مرحّلة من {formatArabicShortDate(item.carried_from)}
                                    </span>
                                  </span>
                                )}

                                {isViewingFutureDay && viewingDate && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border border-sky-300/80 dark:border-sky-500/35 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300">
                                    <CalendarClock className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    <span>مجدولة لـ {formatArabicShortDate(viewingDate)}</span>
                                  </span>
                                )}

                                {item.task_type === 'sudden' && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border border-purple-200 dark:border-purple-500/35 bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-300">
                                    مفاجئة
                                  </span>
                                )}

                                {isAdminOverride && (
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border border-amber-300/80 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300">
                                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      تجاوز الإدارة (<bdi dir="ltr">Admin override</bdi>)
                                    </span>
                                  </span>
                                )}
                              </div>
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

                          {/* Metadata Row: Owner / General Chip, Due Chip, Lock Attribution, Reason & Actions */}
                          <div className="mt-3.5 pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-y-2.5 gap-x-3">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                              {isGeneral ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 ring-1 ring-inset ring-indigo-500/25">
                                  <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>عامة</span>
                                </span>
                              ) : effectiveOwnerId ? (
                                <MemberChip
                                  memberId={effectiveOwnerId}
                                  prefix={isDean ? 'مسؤول اليوم:' : 'المسؤول:'}
                                  compact={isDean}
                                />
                              ) : isDean ? (
                                <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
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

      {/* Mobile Member Scope Selector Bottom Sheet */}
      {!isDean && (
        <BottomSheet
          open={memberPickerOpen && isMobileViewport}
          onClose={() => setMemberPickerOpen(false)}
          title="عرض مهام"
          subtitle="اختر عضواً أو كل الأعضاء لتحديث القائمة والعدادات"
        >
          {renderMemberPickerOptions(false)}
        </BottomSheet>
      )}

      {/* Mobile Daily Sort Options Bottom Sheet */}
      {!isDean && (
        <BottomSheet
          open={sortMenuOpen && isMobileViewport}
          onClose={() => setSortMenuOpen(false)}
          title="ترتيب المهام"
          subtitle="تبقى المهام غير المنجزة أولاً والمنجزة في الأسفل دائماً"
        >
          <div className="space-y-1.5" role="listbox" aria-label="خيارات ترتيب المهام">
            {DAILY_SORT_OPTIONS.map((option) => {
              const selected = sortMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => handleSelectSortMode(option.id)}
                  className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-start transition-colors cursor-pointer ${
                    selected
                      ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold">{option.label}</div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5">{option.hint}</div>
                  </div>
                  {selected && (
                    <Check className="w-4 h-4 text-blue-600 dark:text-blue-300 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        </BottomSheet>
      )}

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
