import {
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState, type DragEvent } from 'react';
import { formatCairoTime, toArabicNumber } from '../shared/cairoTime';
import {
  STATUS_META,
  TEAM_MEMBERS,
  type TaskListType,
  type TaskLogItem,
  type TaskStatus,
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
  isLoading: boolean;
  onAddClick: () => void;
  onEditClick: (item: TaskLogItem) => void;
  onDelete: (item: TaskLogItem) => void;
  onStatusChange: (item: TaskLogItem, nextStatus: TaskStatus) => void;
  onDoneByChange: (item: TaskLogItem, doneBy: number) => void;
  onReorder: (orderedIds: string[]) => void;
}

export function ChecklistView({
  list,
  title,
  subtitle,
  items,
  isLoading,
  onAddClick,
  onEditClick,
  onDelete,
  onStatusChange,
  onDoneByChange,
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
          description="أضف مهام القسم مرة واحدة فقط، وهتتجدد تلقائياً كل يوم منتصف الليل بحالة «لسه»."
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

              return (
                <motion.article
                  key={item.task_id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: isDragging ? 0.55 : isDone ? 0.78 : 1, y: 0 }}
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
                      : 'border-[#E6E0D4]/90 dark:border-[#243235]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Drag Handle (desktop) + Quick Complete Check Circle */}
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

                      <button
                        type="button"
                        onClick={() => onStatusChange(item, isDone ? 'todo' : 'done')}
                        aria-label={isDone ? `إرجاع «${item.title_snapshot}» إلى لسه` : `تحديد «${item.title_snapshot}» كمنجزة`}
                        className={`w-7 h-7 rounded-full border-2 inline-flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                          isDone
                            ? 'bg-[#1E8E5A] border-[#1E8E5A] text-white'
                            : 'border-[#CFC6B5] dark:border-[#3A4D51] hover:border-[#0F6B63] dark:hover:border-[#3CC1B1]'
                        }`}
                      >
                        {isDone && <Check className="w-4 h-4 stroke-[2.6]" />}
                      </button>
                    </div>

                    {/* Title & Metadata Column */}
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <h2
                          className={`text-base sm:text-[17px] font-semibold leading-relaxed break-words text-[#1B2A2F] dark:text-[#E8EFEF] transition-all ${
                            isDone ? 'line-through decoration-[#1E8E5A]/60 text-[#6B7776] dark:text-[#8E9F9E]' : ''
                          }`}
                        >
                          <RichArabicText text={item.title_snapshot} />
                        </h2>

                        {/* Status Colored Pill-Select Dropdown */}
                        <motion.div
                          key={item.status}
                          initial={{ scale: 0.94 }}
                          animate={{ scale: 1 }}
                          transition={{ type: 'spring', stiffness: 450, damping: 24 }}
                          className="shrink-0"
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
                      </div>

                      {/* Metadata Row: Responsible + Done-By (when done) + Cairo Done Time + Actions */}
                      <div className="mt-3.5 pt-3 border-t border-[#F2EEE6] dark:border-[#202D30] flex flex-wrap items-center justify-between gap-y-2.5 gap-x-3">
                        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
                          <MemberChip memberId={item.owner_id} prefix="المسؤول:" />

                          {/* Done-by dropdown: visible ONLY when status = خلص */}
                          <AnimatePresence initial={false}>
                            {isDone && (
                              <motion.div
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.16 }}
                                className="inline-flex items-center gap-1.5"
                              >
                                <label
                                  htmlFor={`done-by-${item.task_id}`}
                                  className="text-xs text-[#6B7776] dark:text-[#8E9F9E]"
                                >
                                  نفّذها:
                                </label>
                                <select
                                  id={`done-by-${item.task_id}`}
                                  value={item.done_by ?? item.owner_id}
                                  onChange={(e) => onDoneByChange(item, Number(e.target.value))}
                                  aria-label={`من نفّذ المهمة: ${item.title_snapshot}`}
                                  className="min-h-[36px] rounded-full border border-[#1E8E5A]/30 dark:border-[#34D399]/35 bg-[#1E8E5A]/8 dark:bg-[#1E8E5A]/15 px-3 text-xs font-semibold text-[#177046] dark:text-[#6EE7A8] focus:outline-none focus:ring-2 focus:ring-[#1E8E5A]/40 cursor-pointer"
                                >
                                  {TEAM_MEMBERS.map((m) => (
                                    <option
                                      key={m.id}
                                      value={m.id}
                                      className="bg-white dark:bg-[#172123] text-[#1B2A2F] dark:text-[#E8EFEF]"
                                    >
                                      {m.name}
                                    </option>
                                  ))}
                                </select>
                              </motion.div>
                            )}
                          </AnimatePresence>

                          {/* Cairo Completion Time (quiet unboxed metadata) */}
                          {isDone && item.done_at && (
                            <span className="inline-flex items-center gap-1 text-xs text-[#6B7776] dark:text-[#8E9F9E] tabular-nums">
                              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{formatCairoTime(item.done_at)}</span>
                            </span>
                          )}
                        </div>

                        {/* Actions: Reorder (mobile/keyboard) + Edit + Delete */}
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

                          <button
                            type="button"
                            onClick={() => onEditClick(item)}
                            aria-label={`تعديل المهمة: ${item.title_snapshot}`}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#6B7776] hover:text-[#0F6B63] dark:text-[#8E9F9E] dark:hover:text-[#3CC1B1] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => onDelete(item)}
                            aria-label={`حذف المهمة: ${item.title_snapshot}`}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#6B7776] hover:text-[#C2410C] dark:text-[#8E9F9E] dark:hover:text-[#F87171] hover:bg-[#C2410C]/8 dark:hover:bg-[#C2410C]/15 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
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
