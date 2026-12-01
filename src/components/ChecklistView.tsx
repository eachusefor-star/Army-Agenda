import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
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
  type UserProfile,
} from '../shared/types';
import { AnimatedCheckbox } from './AnimatedCheckbox';
import { BottomSheet } from './BottomSheet';
import { EmptyState } from './EmptyState';
import { MemberChip } from './MemberChip';
import { ProgressRing } from './ProgressRing';
import { RichArabicText } from './RichArabicText';
import { SkeletonCards } from './SkeletonCards';
import { StatusBadge, getStatusIcon } from './StatusBadge';
import { SwipeableCard } from './SwipeableCard';

type StatusFilter = 'all' | DisplayStatusKey;
type AssigneeFilterValue = number | 'general' | null;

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

export function ChecklistView({
  list,
  title,
  subtitle,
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
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<AssigneeFilterValue>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchExpanded, setSearchExpanded] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [reasonTarget, setReasonTarget] = useState<TaskLogItem | null>(null);
  const [reasonDraft, setReasonDraft] = useState('');
  const isDean = list === 'dean';
  const effectiveReadOnly = readOnlyDay && !isMaster;
  const isViewingFutureDay = Boolean(viewingDate && todayDate && viewingDate > todayDate);

  useEffect(() => {
    if (!searchExpanded) return;
    const frame = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [searchExpanded]);

  const nowMs = Date.now();

  const counts = useMemo(() => {
    const todo = items.filter((i) => i.status === 'todo').length;
    const doing = items.filter((i) => i.status === 'doing').length;
    const done = items.filter((i) => i.status === 'done').length;
    const cancelled = items.filter((i) => i.status === 'cancelled').length;
    const overdue = items.filter((i) => isTaskOverdue(i, nowMs)).length;
    const activeTotal = items.length - cancelled;
    return { all: items.length, activeTotal, todo, doing, done, cancelled, overdue };
  }, [items, nowMs]);

  const filteredItems = useMemo(() => {
    const normalizedQuery = normalizeArabic(searchQuery);

    return items.filter((item) => {
      if (filter === 'overdue') {
        if (!isTaskOverdue(item, nowMs)) return false;
      } else if (filter !== 'all' && item.status !== filter) {
        return false;
      }

      if (!isDean && assigneeFilter !== null) {
        if (assigneeFilter === 'general') {
          if (!item.is_general) return false;
        } else if (item.is_general || item.owner_id !== assigneeFilter) {
          return false;
        }
      }

      if (normalizedQuery) {
        const ownerName = item.is_general ? 'عامة' : getMemberName(item.owner_id, members);
        const statusEn = getLabel(item.status);
        const haystack = normalizeArabic(
          `${item.title_snapshot} ${ownerName} ${statusEn} ${item.status} ${item.reason_note ?? ''}`
        );
        if (!haystack.includes(normalizedQuery)) return false;
      }

      return true;
    });
  }, [items, filter, assigneeFilter, searchQuery, members, getLabel, nowMs, isDean]);

  const effectiveAssigneeFilter = isDean ? null : assigneeFilter;
  const hasActiveFilters =
    filter !== 'all' || effectiveAssigneeFilter !== null || searchQuery.trim().length > 0;
  const canReorder = !effectiveReadOnly && !hasActiveFilters && items.length > 1;

  const clearAllFilters = () => {
    setFilter('all');
    setAssigneeFilter(null);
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

  const completionPct =
    counts.activeTotal > 0 ? Math.round((counts.done / counts.activeTotal) * 100) : 0;

  return (
    <section aria-label={title} className={isDean ? 'space-y-2.5 sm:space-y-3' : 'space-y-5'}>
      {isDean ? (
        /* Compact Sticky 2-Row Dean Bar (Row 1: Date & Receiver · Row 2: ~32px Filter Chips + Expandable Search) */
        <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] lg:top-0 z-20 -mx-2.5 sm:-mx-6 lg:-mx-10 px-2.5 sm:px-6 lg:px-10 pt-1.5 pb-2 bg-[var(--bg-canvas)]/92 backdrop-blur-md border-b border-[var(--border-subtle)] space-y-2 no-print">
          {/* Row 1: Today|Tomorrow pill + Flex Date Bar + Receiver Chip */}
          {topSlot}

          {/* Row 2: Compact Status Filter Chips (~32px visual, >=40px tap target) + Expandable Search */}
          <div className="min-h-[40px] flex items-center gap-2">
            <AnimatePresence mode="wait" initial={false}>
              {searchExpanded ? (
                <motion.div
                  key="dean-search-expanded"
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
                  key="dean-filter-chips"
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
                </motion.div>
              )}
            </AnimatePresence>

            {/* Desktop-only compact Voice + Add Task actions */}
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
        </div>
      ) : (
        <>
          {/* Section Header & Progress Card */}
          <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <ProgressRing
                  completed={counts.done}
                  total={counts.activeTotal}
                  size={58}
                  strokeWidth={5}
                  label={`إنجاز ${title}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
                      {title}
                    </h1>
                    {counts.overdue > 0 && (
                      <StatusBadge status="overdue" size="xs" />
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5 leading-relaxed">
                    {subtitle}
                  </p>
                  {/* Subtle progress track */}
                  <div className="mt-2.5 flex items-center gap-2.5 max-w-xs">
                    <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          completionPct === 100 && counts.activeTotal > 0
                            ? 'bg-emerald-500'
                            : 'bg-blue-600 dark:bg-blue-400'
                        }`}
                        style={{ width: `${completionPct}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-semibold text-[var(--text-muted)] tabular-nums shrink-0">
                      {toArabicNumber(counts.done)} / {toArabicNumber(counts.activeTotal)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Desktop primary add + voice actions */}
              {!effectiveReadOnly && (
                <div className="hidden sm:flex items-center gap-2 shrink-0">
                  {onVoiceClick && (
                    <button
                      type="button"
                      onClick={onVoiceClick}
                      aria-label="إضافة مهمة بالصوت"
                      title="إضافة بالصوت"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/80 hover:bg-blue-50 dark:hover:bg-blue-500/15 text-[var(--text-secondary)] hover:text-blue-600 dark:hover:text-blue-400 active:scale-95 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onAddClick}
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm shadow-sm shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>مهمة جديدة</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Optional top slot */}
          {topSlot}

          {/* Search & Filter Controls */}
          <div className="space-y-3">
            {/* Instant Search Input */}
            <div className="relative">
              <Search
                className="w-4 h-4 text-[var(--text-muted)] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`ابحث في ${title} بالعنوان أو اسم المسؤول...`}
                aria-label={`البحث في ${title}`}
                className="w-full min-h-[46px] ps-10 pe-11 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/35 focus:border-blue-500 transition-all surface-card"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  className="absolute end-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Status Filter Tabs */}
            <div
              className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
              role="tablist"
              aria-label={`تصفية مهام ${title} حسب الحالة`}
            >
              {statusChips.map((chip) => {
                const active = filter === chip.id;
                const StatusIcon = chip.statusKey ? getStatusIcon(chip.statusKey) : null;
                const dotColor = chip.statusKey ? STATUS_BADGE_TOKENS[chip.statusKey].dot : undefined;

                return (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(chip.id)}
                    className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap shrink-0 border ${
                      active
                        ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-sm shadow-blue-600/20'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {StatusIcon && (
                      <StatusIcon
                        className="w-3.5 h-3.5 shrink-0"
                        style={!active && dotColor ? { color: dotColor } : undefined}
                        aria-hidden="true"
                      />
                    )}
                    <bdi dir={chip.isEnglishStatus ? 'ltr' : 'rtl'}>{chip.label}</bdi>
                    <span
                      className={`text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      {toArabicNumber(chip.count)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Assignee Quick Filter Strip (Daily list only, includes عامة) */}
            <div
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
              aria-label="تصفية حسب المسؤول"
            >
              <button
                type="button"
                onClick={() => setAssigneeFilter(null)}
                className={`min-h-[40px] px-3 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  assigneeFilter === null
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-transparent'
                    : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                }`}
              >
                كل الأعضاء
              </button>
              <button
                type="button"
                onClick={() => setAssigneeFilter(assigneeFilter === 'general' ? null : 'general')}
                className={`min-h-[40px] px-3 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  assigneeFilter === 'general'
                    ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-300 dark:border-indigo-400/50'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>عامة</span>
              </button>
              {TEAM_MEMBERS.map((member) => {
                const active = assigneeFilter === member.id;
                const st = MEMBER_STYLES[member.id] ?? MEMBER_STYLES[1];
                return (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => setAssigneeFilter(active ? null : member.id)}
                    className={`min-h-[40px] ps-1.5 pe-3 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-blue-50 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200 border-blue-300 dark:border-blue-400/50'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-bold ${st.bg} ${st.text}`}
                      aria-hidden="true"
                    >
                      {st.initial}
                    </span>
                    <span>{member.name}</span>
                  </button>
                );
              })}
            </div>

            {/* Visible Active-Filter Chips Bar */}
            {hasActiveFilters && (
              <div className="flex items-center gap-2 flex-wrap pt-0.5">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                  التصفية النشطة:
                </span>

                {filter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className="min-h-[32px] px-2.5 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/35 inline-flex items-center gap-1.5 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors cursor-pointer"
                  >
                    <span>الحالة:</span>
                    <bdi dir={locale === 'en' ? 'ltr' : 'rtl'}>{getLabel(filter)}</bdi>
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}

                {assigneeFilter !== null && (
                  <button
                    type="button"
                    onClick={() => setAssigneeFilter(null)}
                    className="min-h-[32px] px-2.5 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/35 inline-flex items-center gap-1.5 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors cursor-pointer"
                  >
                    <span>
                      المسؤول:{' '}
                      {assigneeFilter === 'general'
                        ? 'عامة'
                        : getMemberName(assigneeFilter, members)}
                    </span>
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}

                {searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="min-h-[32px] px-2.5 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/35 inline-flex items-center gap-1.5 hover:bg-blue-100 dark:hover:bg-blue-500/25 transition-colors cursor-pointer"
                  >
                    <span>بحث: «{searchQuery.trim()}»</span>
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="min-h-[32px] px-2.5 rounded-full text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                >
                  مسح الكل
                </button>
              </div>
            )}
          </div>
        </>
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
        <EmptyState
          variant="filter"
          title="مافيش مهام مطابقة للتصفية الحالية"
          description="جرّب مسح البحث أو تغيير الحالة أو العضو المختار."
          actionLabel="مسح التصفية وعرض الكل"
          onAction={clearAllFilters}
        />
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
