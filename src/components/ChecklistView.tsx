import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState, type DragEvent } from 'react';
import { formatCairoDateTime, toArabicNumber } from '../shared/cairoTime';
import {
  STATUS_META,
  resolveUserDisplayName,
  type Member,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
  type UserProfile,
} from '../shared/types';
import { EmptyState } from './EmptyState';
import { MemberChip } from './MemberChip';
import { ProgressRing } from './ProgressRing';
import { RichArabicText } from './RichArabicText';
import { SkeletonCards } from './SkeletonCards';

type StatusFilter = 'all' | TaskStatus;

interface ChecklistViewProps {
  list: TaskListType;
  title: string;
  subtitle: string;
  items: TaskLogItem[];
  members: Member[];
  profiles: UserProfile[];
  currentUserId: string | null;
  isMaster: boolean;
  isLoading: boolean;
  onAddClick: () => void;
  onEditClick: (item: TaskLogItem, isAdminOverride: boolean) => void;
  onDelete: (item: TaskLogItem, isAdminOverride: boolean) => void;
  onStatusChange: (item: TaskLogItem, nextStatus: TaskStatus) => void;
  onRequestReopen: (item: TaskLogItem, isAdminOverride: boolean) => void;
  onReorder: (orderedIds: string[]) => void;
}

export function ChecklistView({
  list,
  title,
  subtitle,
  items,
  members,
  profiles,
  currentUserId,
  isMaster,
  isLoading,
  onAddClick,
  onEditClick,
  onDelete,
  onStatusChange,
  onRequestReopen,
  onReorder,
}: ChecklistViewProps) {
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const todo = items.filter((i) => i.status === 'todo').length;
    const doing = items.filter((i) => i.status === 'doing').length;
    const done = items.filter((i) => i.status === 'done').length;
    return { all: items.length, todo, doing, done };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((i) => i.status === filter);
  }, [items, filter]);

  const canReorder = filter === 'all' && items.length > 1;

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

  const filterChips: Array<{ id: StatusFilter; label: string; count: number; accent?: string }> = [
    { id: 'all', label: 'الكل', count: counts.all },
    { id: 'todo', label: 'لسه', count: counts.todo, accent: '#B7791F' },
    { id: 'doing', label: 'شغال', count: counts.doing, accent: '#2563A8' },
    { id: 'done', label: 'خلص', count: counts.done, accent: '#1E8E5A' },
  ];

  return (
    <section aria-label={title} className="space-y-5">
      {/* Section Editorial Header & Progress Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6E0D4] dark:border-[#233134]">
        <div className="flex items-center gap-4">
          <ProgressRing
            completed={counts.done}
            total={counts.all}
            size={60}
            strokeWidth={5}
            label={`إنجاز ${title}`}
          />
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#1B2A2F] dark:text-[#E8EFEF] tracking-tight">
              {title}
            </h1>
            <p className="text-sm text-[#6B7776] dark:text-[#96A8A7] mt-0.5">{subtitle}</p>
          </div>
        </div>

        {/* Desktop primary add action */}
        <button
          type="button"
          onClick={onAddClick}
          className="hidden sm:inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] font-display font-bold text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>مهمة جديدة</span>
        </button>
      </div>

      {/* Status Filter Bar with Counters */}
      <div
        className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
        role="tablist"
        aria-label={`تصفية مهام ${title}`}
      >
        {filterChips.map((chip) => {
          const active = filter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(chip.id)}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-medium inline-flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 border ${
                active
                  ? 'bg-[#1B2A2F] dark:bg-[#E8EFEF] text-white dark:text-[#101617] border-transparent shadow-sm'
                  : 'bg-white dark:bg-[#172123] text-[#1B2A2F] dark:text-[#D5E1E1] border-[#E6E0D4] dark:border-[#243235] hover:border-[#CFC6B5] dark:hover:border-[#34474B]'
              }`}
            >
              {chip.accent && (
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: chip.accent }}
                  aria-hidden="true"
                />
              )}
              <span>{chip.label}</span>
              <span
                className={`text-xs font-display font-bold tabular-nums ${
                  active
                    ? 'text-white/80 dark:text-[#101617]/75'
                    : 'text-[#6B7776] dark:text-[#8E9F9E]'
                }`}
              >
                {toArabicNumber(chip.count)}
              </span>
            </button>
          );
        })}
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
          title="مافيش مهام بالحالة دي حالياً"
          description="جرّب تعرض كل المهام أو غيّر التصفية المختارة."
          actionLabel="عرض الكل"
          onAction={() => setFilter('all')}
        />
      ) : (
        <div className="space-y-3" data-list={list}>
          <AnimatePresence initial={false}>
            {filteredItems.map((item, idx) => {
              const statusMeta = STATUS_META[item.status];
              const isDone = item.status === 'done';
              const isDragging = draggedId === item.task_id;
              const isDragTarget = dragOverId === item.task_id;

              // Ownership & Master Admin override evaluation (mirrors DB trigger)
              const completedByUserId = item.completed_by ?? null;
              const isCompleter = Boolean(
                currentUserId && completedByUserId && currentUserId === completedByUserId
              );
              const isLegacyUnowned = isDone && !completedByUserId;
              const isAdminOverride = isDone && !isLegacyUnowned && !isCompleter && isMaster;
              const isLockedForMe = isDone && !isLegacyUnowned && !isCompleter && !isMaster;
              const canMutateTask = !isDone || isCompleter || isMaster || isLegacyUnowned;

              const completedByName = isDone
                ? resolveUserDisplayName(completedByUserId, profiles, members, item.done_by)
                : '';
              const completedDateStr = formatCairoDateTime(item.completed_at ?? item.done_at);
              const reopenedAdminDateStr =
                !isDone && item.reopened_by_admin_at
                  ? formatCairoDateTime(item.reopened_by_admin_at)
                  : '';

              return (
                <motion.article
                  key={item.task_id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: isDragging ? 0.55 : isDone ? 0.86 : 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                  draggable={canReorder}
                  onDragStart={(e) => handleDragStart(e as unknown as DragEvent<HTMLElement>, item.task_id)}
                  onDragOver={(e) => handleDragOver(e as unknown as DragEvent<HTMLElement>, item.task_id)}
                  onDrop={(e) => handleDrop(e as unknown as DragEvent<HTMLElement>, item.task_id)}
                  onDragEnd={handleDragEnd}
                  className={`rounded-2xl bg-white dark:bg-[#172123] border transition-colors paper-card p-4 sm:p-5 ${
                    isDragTarget
                      ? 'border-[#0F6B63] dark:border-[#3CC1B1] ring-2 ring-[#0F6B63]/20 dark:ring-[#3CC1B1]/25'
                      : isAdminOverride
                        ? 'border-[#B7791F]/40 dark:border-[#D69E2E]/40'
                        : 'border-[#E6E0D4]/90 dark:border-[#243235]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Drag Handle (desktop) + Quick Complete / Lock Check Circle */}
                    <div className="flex items-center gap-1.5 pt-0.5 shrink-0">
                      {canReorder && (
                        <span
                          className="hidden sm:inline-flex items-center justify-center w-6 h-8 text-[#B5ACA0] dark:text-[#4B5F62] cursor-grab active:cursor-grabbing hover:text-[#6B7776] dark:hover:text-[#96A8A7]"
                          title="اسحب لإعادة الترتيب"
                          aria-hidden="true"
                        >
                          <GripVertical className="w-4 h-4" />
                        </span>
                      )}

                      {isLockedForMe ? (
                        <span
                          title={`مقفولة — أنجزها ${completedByName}`}
                          aria-label={`مهمة منجزة ومقفولة بواسطة ${completedByName}`}
                          className="w-7 h-7 rounded-full border-2 bg-[#1E8E5A]/15 border-[#1E8E5A]/50 text-[#1E8E5A] dark:text-[#6EE7A8] inline-flex items-center justify-center shrink-0 cursor-not-allowed"
                        >
                          <Lock className="w-3.5 h-3.5" />
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (isDone) {
                              onRequestReopen(item, isAdminOverride);
                            } else {
                              onStatusChange(item, 'done');
                            }
                          }}
                          aria-label={
                            isDone
                              ? `إعادة فتح «${item.title_snapshot}»`
                              : `تحديد «${item.title_snapshot}» كمنجزة`
                          }
                          className={`w-7 h-7 rounded-full border-2 inline-flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                            isDone
                              ? 'bg-[#1E8E5A] border-[#1E8E5A] text-white'
                              : 'border-[#CFC6B5] dark:border-[#3A4D51] hover:border-[#0F6B63] dark:hover:border-[#3CC1B1]'
                          }`}
                        >
                          {isDone && <Check className="w-4 h-4 stroke-[2.6]" />}
                        </button>
                      )}
                    </div>

                    {/* Title & Metadata Column */}
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1.5">
                          <h2
                            className={`text-base sm:text-[17px] font-semibold leading-relaxed break-words text-[#1B2A2F] dark:text-[#E8EFEF] transition-all ${
                              isDone ? 'line-through decoration-[#1E8E5A]/60 text-[#6B7776] dark:text-[#8E9F9E]' : ''
                            }`}
                          >
                            <RichArabicText text={item.title_snapshot} />
                          </h2>

                          {/* Distinct Master Admin Override Badge on someone else's done task */}
                          {isAdminOverride && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold border border-[#B7791F]/35 bg-[#B7791F]/12 dark:bg-[#D69E2E]/20 text-[#966114] dark:text-[#ECC06D]">
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                              <span>تجاوز الإدارة (Admin override)</span>
                            </span>
                          )}
                        </div>

                        {/* Status Control: Select when open, Read-Only / Reopen when done */}
                        <div className="shrink-0 flex items-center gap-2">
                          {isDone ? (
                            <>
                              <span
                                className={`min-h-[38px] rounded-full px-3.5 py-1.5 text-xs font-display font-bold border inline-flex items-center gap-1.5 ${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`}
                              >
                                <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>خلص</span>
                              </span>

                              {(isCompleter || isMaster || isLegacyUnowned) && (
                                <button
                                  type="button"
                                  onClick={() => onRequestReopen(item, isAdminOverride)}
                                  className={`min-h-[38px] px-3 py-1.5 rounded-full text-xs font-display font-bold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                    isAdminOverride
                                      ? 'border-[#B7791F]/45 bg-[#B7791F]/12 hover:bg-[#B7791F]/20 text-[#966114] dark:text-[#ECC06D]'
                                      : 'border-[#E6E0D4] dark:border-[#2B3B3E] bg-[#FAF8F4] dark:bg-[#121B1D] hover:bg-[#EFEAE0] dark:hover:bg-[#1F2C2F] text-[#1B2A2F] dark:text-[#DCE6E6]'
                                  }`}
                                >
                                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                                  <span>إعادة فتح</span>
                                </button>
                              )}
                            </>
                          ) : (
                            <motion.div
                              key={item.status}
                              initial={{ scale: 0.94 }}
                              animate={{ scale: 1 }}
                              transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                            >
                              <select
                                value={item.status}
                                onChange={(e) => onStatusChange(item, e.target.value as TaskStatus)}
                                aria-label={`حالة المهمة: ${item.title_snapshot}`}
                                className={`min-h-[44px] sm:min-h-[38px] rounded-full px-3.5 py-1.5 text-xs font-display font-bold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40 transition-colors ${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`}
                              >
                                <option value="todo" className="bg-white dark:bg-[#172123] text-[#1B2A2F] dark:text-[#E8EFEF]">
                                  لسه
                                </option>
                                <option value="doing" className="bg-white dark:bg-[#172123] text-[#1B2A2F] dark:text-[#E8EFEF]">
                                  شغال
                                </option>
                                <option value="done" className="bg-white dark:bg-[#172123] text-[#1B2A2F] dark:text-[#E8EFEF]">
                                  خلص
                                </option>
                              </select>
                            </motion.div>
                          )}
                        </div>
                      </div>

                      {/* Metadata Row: Assignee + Completion Lock Info / Admin Reopen Info + Actions */}
                      <div className="mt-3.5 pt-3 border-t border-[#F2EEE6] dark:border-[#202D30] flex flex-wrap items-center justify-between gap-y-2.5 gap-x-3">
                        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
                          <MemberChip memberId={item.owner_id} prefix="المسؤول:" />

                          {/* Read-only Completion Ownership attribution with Lock icon */}
                          {isDone && (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#177046] dark:text-[#6EE7A8]">
                              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>
                                أنجزها {completedByName}
                                {completedDateStr ? ` في ${completedDateStr}` : ''}
                              </span>
                            </span>
                          )}

                          {/* Reopened by Master Admin attribution */}
                          {!isDone && reopenedAdminDateStr && (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#966114] dark:text-[#ECC06D]">
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>أعاد فتحها المسؤول في {reopenedAdminDateStr}</span>
                            </span>
                          )}
                        </div>

                        {/* Actions: Reorder + Edit/Delete (strictly hidden when locked for current user) */}
                        <div className="flex items-center gap-0.5 ms-auto">
                          {canReorder && (
                            <div className="inline-flex items-center">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveItemByDelta(item.task_id, -1)}
                                aria-label={`تحريك «${item.title_snapshot}» لأعلى`}
                                className="min-h-[40px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#6B7776] hover:text-[#1B2A2F] dark:text-[#8E9F9E] dark:hover:text-[#E8EFEF] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] disabled:opacity-25 transition-colors cursor-pointer"
                              >
                                <ArrowUp className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === items.length - 1}
                                onClick={() => moveItemByDelta(item.task_id, 1)}
                                aria-label={`تحريك «${item.title_snapshot}» لأسفل`}
                                className="min-h-[40px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#6B7776] hover:text-[#1B2A2F] dark:text-[#8E9F9E] dark:hover:text-[#E8EFEF] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] disabled:opacity-25 transition-colors cursor-pointer"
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
                                className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                                  isAdminOverride
                                    ? 'text-[#966114] dark:text-[#ECC06D] hover:bg-[#B7791F]/12'
                                    : 'text-[#6B7776] hover:text-[#0F6B63] dark:text-[#8E9F9E] dark:hover:text-[#3CC1B1] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F]'
                                }`}
                              >
                                <Pencil className="w-4 h-4" />
                              </button>

                              <button
                                type="button"
                                onClick={() => onDelete(item, isAdminOverride)}
                                title={isAdminOverride ? 'حذف (تجاوز الإدارة)' : 'حذف المهمة'}
                                aria-label={`حذف المهمة: ${item.title_snapshot}`}
                                className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                                  isAdminOverride
                                    ? 'text-[#C2410C] dark:text-[#F87171] hover:bg-[#C2410C]/12'
                                    : 'text-[#6B7776] hover:text-[#C2410C] dark:text-[#8E9F9E] dark:hover:text-[#F87171] hover:bg-[#C2410C]/8 dark:hover:bg-[#C2410C]/15'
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
                </motion.article>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
}
