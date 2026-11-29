import {
  BellRing,
  Calendar,
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import {
  cairoToday,
  formatArabicShortDate,
  formatCairoDateTime,
  formatCairoTime,
  toArabicNumber,
} from '../shared/cairoTime';
import { isNoteOverdue } from '../shared/statusLabels';
import {
  getMemberName,
  NOTE_TYPE_META,
  type NoteItem,
  type NoteType,
} from '../shared/types';
import { AnimatedCheckbox } from './AnimatedCheckbox';
import { EmptyState } from './EmptyState';
import { MemberChip } from './MemberChip';
import { RichArabicText } from './RichArabicText';
import { SkeletonCards } from './SkeletonCards';
import { StatusBadge } from './StatusBadge';
import { SwipeableCard } from './SwipeableCard';

type NoteFilter = 'all' | NoteType | 'none';

interface NotesViewProps {
  notes: NoteItem[];
  isLoading: boolean;
  onAddClick: () => void;
  onEditClick: (note: NoteItem) => void;
  onToggleDone: (note: NoteItem) => void;
  onArchive: (note: NoteItem) => void;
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

export function NotesView({
  notes,
  isLoading,
  onAddClick,
  onEditClick,
  onToggleDone,
  onArchive,
}: NotesViewProps) {
  const [filter, setFilter] = useState<NoteFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const todayCairo = cairoToday();
  const nowMs = Date.now();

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
    const normalizedQuery = normalizeArabic(searchQuery);

    const filtered = notes.filter((n) => {
      if (filter === 'none' && n.type !== null) return false;
      if (filter !== 'all' && filter !== 'none' && n.type !== filter) return false;

      if (normalizedQuery) {
        const typeArabic = n.type ? NOTE_TYPE_META[n.type].label : 'بدون نوع';
        const typeEnglish = n.type ?? 'none';
        const authorName = n.created_by ? getMemberName(n.created_by) : '';
        const haystack = normalizeArabic(
          `${n.body} ${typeArabic} ${typeEnglish} ${authorName}`
        );
        if (!haystack.includes(normalizedQuery)) return false;
      }

      return true;
    });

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
  }, [notes, filter, searchQuery]);

  const filterChips: Array<{ id: NoteFilter; label: string; count: number; accent?: string }> = [
    { id: 'all', label: 'الكل', count: counts.all },
    { id: 'important', label: 'هام', count: counts.important, accent: '#EA580C' },
    { id: 'general', label: 'عامة', count: counts.general, accent: '#2563EB' },
    { id: 'none', label: 'بدون نوع', count: counts.none },
  ];

  const hasActiveFilterOrSearch = filter !== 'all' || searchQuery.trim().length > 0;
  const activeFilterLabel = filterChips.find((c) => c.id === filter)?.label;

  return (
    <section aria-label="الملاحظات" className="space-y-5">
      {/* Header Card */}
      <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
              ملاحظات الفريق
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5 leading-relaxed">
              طلبات الشراء، النواقص، وأي تذكير مستمر — تفضل موجودة لحد ما تخلصها ({toArabicNumber(counts.open)} مفتوحة).
            </p>
          </div>

          <button
            type="button"
            onClick={onAddClick}
            className="hidden sm:inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm shadow-sm shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>ملاحظة جديدة</span>
          </button>
        </div>
      </div>

      {/* Search & Filter Controls */}
      <div className="space-y-3">
        <div className="relative">
          <Search
            className="w-4 h-4 text-[var(--text-muted)] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث في الملاحظات بالمحتوى أو النوع (هام، عامة، بدون نوع)..."
            aria-label="البحث في الملاحظات حسب المحتوى أو النوع"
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

        {/* Type Filter Chips */}
        <div
          className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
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
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap shrink-0 border ${
                  active
                    ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-sm shadow-blue-600/20'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {chip.accent && (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: active ? '#FFFFFF' : chip.accent }}
                    aria-hidden="true"
                  />
                )}
                <span>{chip.label}</span>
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

        {/* Active Filter Chips */}
        {hasActiveFilterOrSearch && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">
              التصفية النشطة:
            </span>
            {filter !== 'all' && activeFilterLabel && (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="min-h-[32px] px-2.5 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/35 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>النوع: {activeFilterLabel}</span>
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="min-h-[32px] px-2.5 rounded-full text-xs font-semibold bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/35 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>بحث: «{searchQuery.trim()}»</span>
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFilter('all');
                setSearchQuery('');
              }}
              className="min-h-[32px] px-2.5 rounded-full text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
            >
              مسح الكل
            </button>
          </div>
        )}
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
          title={searchQuery.trim() ? 'مفيش نتائج مطابقة للبحث' : 'مفيش ملاحظات في التصنيف ده'}
          description="جرّب كلمة بحث تانية أو اعرض كل الملاحظات."
          actionLabel={hasActiveFilterOrSearch ? 'مسح البحث والتصفية' : 'عرض كل الملاحظات'}
          onAction={() => {
            setFilter('all');
            setSearchQuery('');
          }}
        />
      ) : (
        <div className="space-y-3">
          <AnimatePresence initial={false}>
            {sortedAndFiltered.map((note) => {
              const isImportant = note.type === 'important';
              const typeMeta = note.type ? NOTE_TYPE_META[note.type] : null;
              const overdue = isNoteOverdue(note, todayCairo, nowMs);
              const reminderStr = note.remind_at ? formatCairoDateTime(note.remind_at) : '';

              return (
                <motion.div
                  key={note.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: note.is_done ? 0.78 : 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                >
                  <SwipeableCard
                    swipeRightAction={{
                      label: note.is_done ? 'تراجع' : 'تم',
                      icon: note.is_done ? (
                        <RotateCcw className="w-4 h-4" />
                      ) : (
                        <Check className="w-4 h-4" />
                      ),
                      toneClass: note.is_done
                        ? 'bg-slate-600 text-white'
                        : 'bg-emerald-600 text-white',
                      onTrigger: () => onToggleDone(note),
                    }}
                    swipeLeftAction={{
                      label: 'تعديل',
                      icon: <Pencil className="w-4 h-4" />,
                      toneClass: 'bg-blue-600 text-white',
                      onTrigger: () => onEditClick(note),
                    }}
                  >
                    <article
                      className={`rounded-2xl bg-[var(--bg-surface)] border surface-card-interactive p-4 sm:p-5 ${
                        overdue
                          ? 'border-orange-300/90 dark:border-orange-500/45'
                          : isImportant && !note.is_done
                            ? 'border-orange-300/70 dark:border-orange-500/35'
                            : 'border-[var(--border-default)]'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="pt-0.5 shrink-0">
                          <AnimatedCheckbox
                            checked={note.is_done}
                            ariaLabel={
                              note.is_done ? 'إلغاء إتمام الملاحظة' : 'تحديد الملاحظة كمنجزة'
                            }
                            onToggle={() => onToggleDone(note)}
                          />
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2.5">
                            <p
                              className={`text-[15px] sm:text-base leading-relaxed whitespace-pre-line break-words text-[var(--text-primary)] ${
                                note.is_done
                                  ? 'line-through decoration-emerald-500/60 text-[var(--text-muted)]'
                                  : ''
                              }`}
                            >
                              <RichArabicText text={note.body} />
                            </p>

                            {overdue && <StatusBadge status="overdue" size="xs" />}
                          </div>

                          {/* Metadata & Actions */}
                          <div className="mt-3 pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-[var(--text-muted)]">
                              {typeMeta && (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${typeMeta.bg} ${typeMeta.text} ${typeMeta.border}`}
                                >
                                  {typeMeta.label}
                                </span>
                              )}

                              {note.note_date && (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border tabular-nums ${
                                    overdue
                                      ? 'bg-orange-50 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-500/40'
                                      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)]'
                                  }`}
                                >
                                  <Calendar className="w-3 h-3" aria-hidden="true" />
                                  <span>{formatArabicShortDate(note.note_date)}</span>
                                </span>
                              )}

                              {reminderStr && !note.is_done && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-default)] tabular-nums">
                                  <BellRing className="w-3 h-3" aria-hidden="true" />
                                  <span>{reminderStr}</span>
                                </span>
                              )}

                              {note.created_by && (
                                <MemberChip memberId={note.created_by} compact />
                              )}

                              {note.is_done && note.done_at && (
                                <span className="tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                                  تمت {formatCairoTime(note.done_at)}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-0.5 ms-auto">
                              <button
                                type="button"
                                onClick={() => onEditClick(note)}
                                aria-label="تعديل الملاحظة"
                                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15 active:scale-95 transition-all cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onArchive(note)}
                                aria-label="أرشفة الملاحظة"
                                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 active:scale-95 transition-all cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>
                  </SwipeableCard>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
}
