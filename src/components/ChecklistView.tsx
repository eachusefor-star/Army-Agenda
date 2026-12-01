import {
  ArrowDown,
  ArrowUp,
  BellRing,
  Check,
  ChevronDown,
  GripVertical,
  Lock,
  Mic,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { formatCairoDateTime, toArabicNumber } from '../shared/cairoTime';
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
import { EmptyState } from './EmptyState';
import { MemberChip } from './MemberChip';
import { ProgressRing } from './ProgressRing';
import { RichArabicText } from './RichArabicText';
import { SkeletonCards } from './SkeletonCards';
import { StatusBadge, getStatusIcon } from './StatusBadge';
import { SwipeableCard } from './SwipeableCard';

type StatusFilter = 'all' | DisplayStatusKey;

interface ChecklistViewProps {
  list: TaskListType;
  title: string;
  subtitle: string;
  topSlot?: ReactNode;
  readOnlyDay?: boolean;
  deanDayMemberId?: number | null;
  items: TaskLogItem[];
  members: Member[];
  profiles: UserProfile[];
  currentUserId: string | null;
  isMaster: boolean;
  isLoading: boolean;
  onAddClick: () => void;
  onVoiceClick?: () => void;
  onEditClick: (item: TaskLogItem, isAdminOverride: boolean) => void;
  onDelete: (item: TaskLogItem, isAdminOverride: boolean) => void;
  onStatusChange: (item: TaskLogItem, nextStatus: TaskStatus) => void;
  onRequestReopen: (item: TaskLogItem, isAdminOverride: boolean) => void;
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
  deanDayMemberId = null,
  items,
  members,
  profiles,
  currentUserId,
  isMaster,
  isLoading,
  onAddClick,
  onVoiceClick,
  onEditClick,
  onDelete,
  onStatusChange,
  onRequestReopen,
  onReorder,
}: ChecklistViewProps) {
  const { locale, getLabel } = useStatusLabels();
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const isDean = list === 'dean';

  const nowMs = Date.now();

  const counts = useMemo(() => {
    const todo = items.filter((i) => i.status === 'todo').length;
    const doing = items.filter((i) => i.status === 'doing').length;
    const done = items.filter((i) => i.status === 'done').length;
    const overdue = items.filter((i) => isTaskOverdue(i, nowMs)).length;
    return { all: items.length, todo, doing, done, overdue };
  }, [items, nowMs]);

  const filteredItems = useMemo(() => {
    const normalizedQuery = normalizeArabic(searchQuery);

    return items.filter((item) => {
      if (filter === 'overdue') {
        if (!isTaskOverdue(item, nowMs)) return false;
      } else if (filter !== 'all' && item.status !== filter) {
        return false;
      }

      if (!isDean && assigneeFilter !== null && item.owner_id !== assigneeFilter) {
        return false;
      }

      if (normalizedQuery) {
        const ownerName = getMemberName(item.owner_id, members);
        const statusEn = getLabel(item.status);
        const haystack = normalizeArabic(
          `${item.title_snapshot} ${ownerName} ${statusEn} ${item.status}`
        );
        if (!haystack.includes(normalizedQuery)) return false;
      }

      return true;
    });
  }, [items, filter, assigneeFilter, searchQuery, members, getLabel, nowMs]);

  const effectiveAssigneeFilter = isDean ? null : assigneeFilter;
  const hasActiveFilters =
    filter !== 'all' || effectiveAssigneeFilter !== null || searchQuery.trim().length > 0;
  const canReorder = !readOnlyDay && !hasActiveFilters && items.length > 1;

  const clearAllFilters = () => {
    setFilter('all');
    setAssigneeFilter(null);
    setSearchQuery('');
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

  const completionPct = counts.all > 0 ? Math.round((counts.done / counts.all) * 100) : 0;

  return (
    <section aria-label={title} className="space-y-5">
      {/* Section Header & Progress Card */}
      <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <ProgressRing
              completed={counts.done}
              total={counts.all}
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
                      completionPct === 100 && counts.all > 0
                        ? 'bg-emerald-500'
                        : 'bg-blue-600 dark:bg-blue-400'
                    }`}
                    style={{ width: `${completionPct}%` }}
                  />
                </div>
                <span className="text-[11px] font-semibold text-[var(--text-muted)] tabular-nums shrink-0">
                  {toArabicNumber(counts.done)} / {toArabicNumber(counts.all)}
                </span>
              </div>
            </div>
          </div>

          {/* Desktop primary add + voice actions */}
          {!readOnlyDay && (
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

      {/* Optional top slot (e.g., Dean Day Assignment Header) */}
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
            placeholder={
              isDean
                ? `ابحث في مهام ${title}...`
                : `ابحث في ${title} بالعنوان أو اسم المسؤول...`
            }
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

        {/* Assignee Quick Filter Strip (Daily list only; Dean list uses a single per-day person) */}
        {!isDean && (
          <div
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
            aria-label="تصفية حسب المسؤول"
          >
            <button
              type="button"
              onClick={() => setAssigneeFilter(null)}
              className={`min-h-[36px] px-3 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                assigneeFilter === null
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-transparent'
                  : 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
              }`}
            >
              كل الأعضاء
            </button>
            {TEAM_MEMBERS.map((member) => {
              const active = assigneeFilter === member.id;
              const st = MEMBER_STYLES[member.id] ?? MEMBER_STYLES[1];
              return (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => setAssigneeFilter(active ? null : member.id)}
                  className={`min-h-[36px] ps-1.5 pe-3 rounded-full text-xs font-semibold border inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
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
        )}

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
                <span>المسؤول: {getMemberName(assigneeFilter, members)}</span>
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

      {/* Task List */}
      {isLoading ? (
        <SkeletonCards count={4} />
      ) : items.length === 0 ? (
        <EmptyState
          variant="tasks"
          title={`مافيش مهام في ${title} لسه`}
          description="أضف مهام القسم مرة واحدة فقط؛ المهام المفتوحة تتجدد يومياً والمنجزة تبقى مقفولة حتى إعادة فتحها."
          actionLabel="إضافة أول مهمة"
          onAction={onAddClick}
        />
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
            const overdue = isTaskOverdue(item, nowMs);
            const isDragging = draggedId === item.task_id;
            const isDragTarget = dragOverId === item.task_id;
            const statusTokens = STATUS_BADGE_TOKENS[item.status];
            const StatusIcon = getStatusIcon(item.status);
            const effectiveOwnerId =
              isDean && !isDone ? (deanDayMemberId ?? item.owner_id) : item.owner_id;

            // Ownership & Master Admin override evaluation (mirrors DB trigger)
            const completedByUserId = item.completed_by ?? null;
            const isCompleter = Boolean(
              currentUserId && completedByUserId && currentUserId === completedByUserId
            );
            const isLegacyUnowned = isDone && !completedByUserId;
            const isAdminOverride = isDone && !isLegacyUnowned && !isCompleter && isMaster;
            const isLockedForMe =
              readOnlyDay || (isDone && !isLegacyUnowned && !isCompleter && !isMaster);
            const canMutateTask =
              !readOnlyDay && (!isDone || isCompleter || isMaster || isLegacyUnowned);

            const completedByName = isDone
              ? resolveUserDisplayName(completedByUserId, profiles, members, item.done_by)
              : '';
            const completedDateStr = formatCairoDateTime(item.completed_at ?? item.done_at);
            const reopenedAdminDateStr =
              !isDone && item.reopened_by_admin_at
                ? formatCairoDateTime(item.reopened_by_admin_at)
                : '';
            const reminderStr = item.remind_at ? formatCairoDateTime(item.remind_at) : '';

            const handleQuickToggle = () => {
              if (readOnlyDay) return;
              if (isDone) {
                onRequestReopen(item, isAdminOverride);
              } else {
                onStatusChange(item, 'done');
              }
            };

            return (
              <div
                key={item.task_id}
                className={`transition-opacity duration-150 ${
                  isDragging ? 'opacity-55' : isDone ? 'opacity-88' : 'opacity-100'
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
                          : overdue
                            ? 'border-orange-300/90 dark:border-orange-500/45'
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
                            lockedTitle={`مقفولة — أنجزها ${completedByName}`}
                            ariaLabel={
                              isLockedForMe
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
                                    : ''
                                }`}
                              >
                                <RichArabicText text={item.title_snapshot} />
                              </h2>

                              {/* Master Admin Override Badge on someone else's done task */}
                              {isAdminOverride && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border border-amber-300/80 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300">
                                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    تجاوز الإدارة (<bdi dir="ltr">Admin override</bdi>)
                                  </span>
                                </span>
                              )}
                            </div>

                            {/* Status Control: Interactive colored status select when open, Done badge + Reopen when done */}
                            <div className="shrink-0 flex items-center gap-2 flex-wrap">
                              {overdue && <StatusBadge status="overdue" size="sm" />}

                              {isDone ? (
                                <>
                                  <StatusBadge status="done" locked size="sm" />

                                  {!readOnlyDay && (isCompleter || isMaster || isLegacyUnowned) && (
                                    <button
                                      type="button"
                                      onClick={() => onRequestReopen(item, isAdminOverride)}
                                      className={`min-h-[38px] px-3 py-1.5 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer ${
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
                              ) : readOnlyDay ? (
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
                                  </select>
                                  <ChevronDown
                                    className={`w-3.5 h-3.5 pointer-events-none absolute end-2.5 opacity-75 ${statusTokens.text}`}
                                    aria-hidden="true"
                                  />
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Metadata Row: Read-only Owner Avatar/Name, Reminder/Due Chip, Lock Attribution, Actions */}
                          <div className="mt-3.5 pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-y-2.5 gap-x-3">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                              {effectiveOwnerId ? (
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
                              {reminderStr && !isDone && (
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
                              {!isDone && reopenedAdminDateStr && (
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>أعاد فتحها المسؤول في {reopenedAdminDateStr}</span>
                                </span>
                              )}
                            </div>

                            {/* Compact Tap Action Buttons (44px touch targets) */}
                            <div className="flex items-center gap-0.5 ms-auto">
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
    </section>
  );
}
