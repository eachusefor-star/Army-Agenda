import { Calendar, Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { formatArabicShortDate, formatCairoTime, toArabicNumber } from '../shared/cairoTime';
import { NOTE_TYPE_META, type NoteItem, type NoteType } from '../shared/types';
import { EmptyState } from './EmptyState';
import { MemberChip } from './MemberChip';
import { RichArabicText } from './RichArabicText';
import { SkeletonCards } from './SkeletonCards';

type NoteFilter = 'all' | NoteType | 'none';

interface NotesViewProps {
  notes: NoteItem[];
  isLoading: boolean;
  onAddClick: () => void;
  onEditClick: (note: NoteItem) => void;
  onToggleDone: (note: NoteItem) => void;
  onArchive: (note: NoteItem) => void;
}

export function NotesView({
  notes,
  isLoading,
  onAddClick,
  onEditClick,
  onToggleDone,
  onArchive,
}: NotesViewProps) {
  const [filter, setFilter] = useState<NoteFilter>('all');

  const counts = useMemo(() => {
    return {
      all: notes.length,
      important: notes.filter((n) => n.type === 'important').length,
      general: notes.filter((n) => n.type === 'general').length,
      none: notes.filter((n) => n.type === null).length,
      open: notes.filter((n) => !n.is_done).length,
    };
  }, [notes]);

  const sortedAndFiltered = useMemo(() => {
    const filtered = notes.filter((n) => {
      if (filter === 'all') return true;
      if (filter === 'none') return n.type === null;
      return n.type === filter;
    });

    // Sort: active before done, then هام first, then by date (earliest first), then newest
    return [...filtered].sort((a, b) => {
      if (a.is_done !== b.is_done) return a.is_done ? 1 : -1;
      const aImp = a.type === 'important' ? 0 : 1;
      const bImp = b.type === 'important' ? 0 : 1;
      if (aImp !== bImp) return aImp - bImp;

      const aHasDate = a.note_date ? 0 : 1;
      const bHasDate = b.note_date ? 0 : 1;
      if (aHasDate !== bHasDate) return aHasDate - bHasDate;
      if (a.note_date && b.note_date && a.note_date !== b.note_date) {
        return a.note_date.localeCompare(b.note_date);
      }

      return b.created_at.localeCompare(a.created_at);
    });
  }, [notes, filter]);

  const filterChips: Array<{ id: NoteFilter; label: string; count: number; accent?: string }> = [
    { id: 'all', label: 'الكل', count: counts.all },
    { id: 'important', label: 'هام', count: counts.important, accent: '#C2410C' },
    { id: 'general', label: 'عامة', count: counts.general, accent: '#0F6B63' },
    { id: 'none', label: 'بدون نوع', count: counts.none },
  ];

  return (
    <section aria-label="الملاحظات" className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6E0D4] dark:border-[#233134]">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#1B2A2F] dark:text-[#E8EFEF] tracking-tight">
            ملاحظات الفريق
          </h1>
          <p className="text-sm text-[#6B7776] dark:text-[#96A8A7] mt-0.5">
            طلبات الشراء، النواقص، وأي تذكير مستمر — تفضل موجودة لحد ما تخلصها ({toArabicNumber(counts.open)} مفتوحة).
          </p>
        </div>

        <button
          type="button"
          onClick={onAddClick}
          className="hidden sm:inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] font-display font-bold text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>ملاحظة جديدة</span>
        </button>
      </div>

      {/* Type Filter Chips (incl. بدون نوع) */}
      <div
        className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
        role="tablist"
        aria-label="تصفية الملاحظات حسب النوع"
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

      {/* Notes Stream */}
      {isLoading ? (
        <SkeletonCards count={3} />
      ) : notes.length === 0 ? (
        <EmptyState
          variant="notes"
          title="مفيش ملاحظات حالياً"
          description="اكتب أي حاجة ناقصة، طلب شراء، أو ملاحظة سريعة للفريق وهتظهر عند الكل لحظياً."
          actionLabel="إضافة أول ملاحظة"
          onAction={onAddClick}
        />
      ) : sortedAndFiltered.length === 0 ? (
        <EmptyState
          variant="filter"
          title="مفيش ملاحظات في التصنيف ده"
          description="جرّب تعرض كل الملاحظات أو تضيف ملاحظة جديدة."
          actionLabel="عرض كل الملاحظات"
          onAction={() => setFilter('all')}
        />
      ) : (
        <div className="space-y-3">
          <AnimatePresence initial={false}>
            {sortedAndFiltered.map((note) => {
              const isImportant = note.type === 'important';
              const typeMeta = note.type ? NOTE_TYPE_META[note.type] : null;

              return (
                <motion.article
                  key={note.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: note.is_done ? 0.72 : 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                  className={`rounded-2xl bg-white dark:bg-[#172123] border paper-card p-4 sm:p-5 transition-colors ${
                    isImportant && !note.is_done
                      ? 'border-[#C2410C]/35 dark:border-[#EA580C]/40'
                      : 'border-[#E6E0D4]/90 dark:border-[#243235]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => onToggleDone(note)}
                      aria-label={note.is_done ? 'إلغاء إتمام الملاحظة' : 'تحديد الملاحظة كمنجزة'}
                      className={`mt-0.5 w-7 h-7 rounded-full border-2 inline-flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                        note.is_done
                          ? 'bg-[#1E8E5A] border-[#1E8E5A] text-white'
                          : 'border-[#CFC6B5] dark:border-[#3A4D51] hover:border-[#0F6B63] dark:hover:border-[#3CC1B1]'
                      }`}
                    >
                      {note.is_done && <Check className="w-4 h-4 stroke-[2.6]" />}
                    </button>

                    <div className="flex-1 min-w-0">
                      <p
                        className={`text-base leading-relaxed whitespace-pre-line text-[#1B2A2F] dark:text-[#E8EFEF] ${
                          note.is_done ? 'line-through decoration-[#1E8E5A]/60 text-[#6B7776] dark:text-[#8E9F9E]' : ''
                        }`}
                      >
                        <RichArabicText text={note.body} />
                      </p>

                      {/* Clean metadata line (zero pill-sandwich clutter) */}
                      <div className="mt-3 pt-2.5 border-t border-[#F2EEE6] dark:border-[#202D30] flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#6B7776] dark:text-[#8E9F9E]">
                          {typeMeta && (
                            <span
                              className={`font-display font-bold ${
                                isImportant
                                  ? 'text-[#C2410C] dark:text-[#FDBA8C]'
                                  : 'text-[#0F6B63] dark:text-[#6EE0D2]'
                              }`}
                            >
                              {typeMeta.label}
                            </span>
                          )}

                          {typeMeta && (note.note_date || note.created_by || note.done_at) && (
                            <span aria-hidden="true">·</span>
                          )}

                          {note.note_date && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{formatArabicShortDate(note.note_date)}</span>
                            </span>
                          )}

                          {note.created_by && (
                            <MemberChip memberId={note.created_by} compact />
                          )}

                          {note.is_done && note.done_at && (
                            <span className="tabular-nums text-[#1E8E5A] dark:text-[#6EE7A8]">
                              تمت {formatCairoTime(note.done_at)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-0.5 ms-auto">
                          <button
                            type="button"
                            onClick={() => onEditClick(note)}
                            aria-label="تعديل الملاحظة"
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#6B7776] hover:text-[#0F6B63] dark:text-[#8E9F9E] dark:hover:text-[#3CC1B1] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onArchive(note)}
                            aria-label="أرشفة الملاحظة"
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
