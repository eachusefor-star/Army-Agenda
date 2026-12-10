import { useQuery } from '@tanstack/react-query';
import {
  Calendar,
  CalendarDays,
  Check,
  ChevronDown,
  Clock,
  Download,
  FileSpreadsheet,
  Printer,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { generateAgendaExcel, type ExportSections } from '../lib/excelExport';
import {
  cairoDateOffset,
  cairoToday,
  formatArabicFullDate,
  formatArabicShortDate,
  formatCairoTime,
  toArabicNumber,
} from '../shared/cairoTime';
import { getMemberName, type TaskLogItem } from '../shared/types';
import { BottomSheet } from './BottomSheet';
import { EmptyState } from './EmptyState';
import { PrintableDayReport } from './PrintableDayReport';
import { ProgressRing } from './ProgressRing';
import { SkeletonCards } from './SkeletonCards';
import { StatusBadge } from './StatusBadge';

interface HistoryExportViewProps {
  todayDate: string;
  userId?: string | null;
}

type ExportRangePreset = '7d' | '30d' | 'month' | 'custom';

function getStartOfMonthIso(isoDate: string): string {
  const [y, m] = isoDate.split('-');
  if (!y || !m) return isoDate;
  return `${y}-${m}-01`;
}

export function HistoryExportView({ todayDate, userId }: HistoryExportViewProps) {
  const yesterdayDate = cairoDateOffset(-1);
  const [selectedDate, setSelectedDate] = useState<string>(yesterdayDate);
  const [rangePreset, setRangePreset] = useState<ExportRangePreset>('7d');
  const [fromDate, setFromDate] = useState<string>(() => cairoDateOffset(-6));
  const [toDate, setToDate] = useState<string>(() => todayDate);
  const [sections, setSections] = useState<ExportSections>({
    daily: true,
    notes: true,
    dean: false,
  });
  const [exporting, setExporting] = useState(false);

  // Compact date selector popover/sheet for Past Day Review
  const [historyDateOpen, setHistoryDateOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );
  const historyDateRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!historyDateOpen || isMobileViewport) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (historyDateRef.current && !historyDateRef.current.contains(e.target as Node)) {
        setHistoryDateOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHistoryDateOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [historyDateOpen, isMobileViewport]);

  const historyQuery = useQuery({
    queryKey: ['history', userId ?? 'anon', selectedDate],
    queryFn: () => api.getHistory(selectedDate),
    enabled: Boolean(userId),
  });

  const dean = historyQuery.data?.dean ?? [];
  const daily = historyQuery.data?.daily ?? [];
  const availableDates = historyQuery.data?.availableDates ?? [];

  const totalTasks = dean.length + daily.length;
  const totalDone =
    dean.filter((i) => i.status === 'done').length +
    daily.filter((i) => i.status === 'done').length;

  const selectedSectionsCount =
    (sections.daily ? 1 : 0) + (sections.notes ? 1 : 0) + (sections.dean ? 1 : 0);

  const applyPreset = (preset: ExportRangePreset) => {
    setRangePreset(preset);
    if (preset === '7d') {
      setFromDate(cairoDateOffset(-6));
      setToDate(todayDate);
    } else if (preset === '30d') {
      setFromDate(cairoDateOffset(-29));
      setToDate(todayDate);
    } else if (preset === 'month') {
      setFromDate(getStartOfMonthIso(todayDate));
      setToDate(todayDate);
    }
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const handleExcelExport = async () => {
    if (selectedSectionsCount === 0) {
      toast.error('اختر قسماً واحداً على الأقل للتصدير.');
      return;
    }
    if (fromDate > toDate) {
      toast.error('تاريخ البداية يجب أن يكون قبل أو مساوياً لتاريخ النهاية.');
      return;
    }

    setExporting(true);
    try {
      const data = await api.getExportData(fromDate, toDate);
      await generateAgendaExcel(data, sections);
      toast.success('تم تحميل ملف Excel بنجاح.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.';
      toast.error(msg);
    } finally {
      setExporting(false);
    }
  };

  const toggleSection = (key: keyof ExportSections) => {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const presets: Array<{ id: ExportRangePreset; label: string }> = [
    { id: '7d', label: '٧ أيام' },
    { id: '30d', label: '٣٠ يوم' },
    { id: 'month', label: 'الشهر' },
    { id: 'custom', label: 'مخصص' },
  ];

  const selectedDayLabel =
    selectedDate === todayDate
      ? 'اليوم'
      : selectedDate === yesterdayDate
        ? 'أمس'
        : formatArabicShortDate(selectedDate);

  const renderHistoryDatePickerBody = () => (
    <div className="space-y-3.5">
      {availableDates.length > 0 && (
        <div>
          <span className="block text-[11px] font-semibold text-[var(--text-muted)] mb-2">
            الأيام المسجّلة مؤخراً
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {availableDates.slice(0, 8).map((d) => {
              const active = d === selectedDate;
              const label =
                d === todayDate
                  ? 'اليوم'
                  : d === yesterdayDate
                    ? 'أمس'
                    : formatArabicShortDate(d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setSelectedDate(d);
                    setHistoryDateOpen(false);
                  }}
                  className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border flex items-center justify-between gap-2 transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent'
                      : 'bg-[var(--bg-subtle)]/75 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="truncate">{label}</span>
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div>
        <label
          htmlFor="history-day-picker"
          className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1.5"
        >
          اختر تاريخاً من التقويم
        </label>
        <input
          id="history-day-picker"
          type="date"
          aria-label="اختيار يوم من السجل"
          value={selectedDate}
          max={cairoToday()}
          onChange={(e) => {
            if (e.target.value) {
              setSelectedDate(e.target.value);
              setHistoryDateOpen(false);
            }
          }}
          className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        />
      </div>
    </div>
  );

  return (
    <>
      <section aria-label="التصدير والسجل" className="space-y-4 no-print">
        {/* ===================================================================
            CARD 1: COMPACT EXCEL EXPORT
           =================================================================== */}
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)] flex items-center gap-2 min-w-0">
              <FileSpreadsheet className="w-4 h-4 sm:w-5 sm:h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="truncate">تصدير إلى Excel (.xlsx)</span>
            </h2>
            <button
              type="button"
              onClick={() => setRangePreset((prev) => (prev === 'custom' ? '7d' : 'custom'))}
              className="text-[11px] sm:text-xs font-medium text-[var(--text-muted)] hover:text-blue-600 dark:hover:text-blue-400 tabular-nums shrink-0 transition-colors cursor-pointer"
              title="تعديل الفترة المخصصة"
            >
              {formatArabicShortDate(fromDate)} — {formatArabicShortDate(toDate)}
            </button>
          </div>

          <div className="p-4 space-y-4">
            {/* Compact 1-row Period Segmented Control */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-secondary)]">الفترة الزمنية</span>
                {rangePreset !== 'custom' && (
                  <button
                    type="button"
                    onClick={() => setRangePreset('custom')}
                    className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    تخصيص التواريخ
                  </button>
                )}
              </div>

              <div
                className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]"
                role="radiogroup"
                aria-label="اختيار فترة التصدير السريعة"
              >
                {presets.map((preset) => {
                  const active = rangePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => applyPreset(preset.id)}
                      className={`min-h-[40px] px-2 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {/* Expand custom From/To inputs ONLY when custom range is active */}
              {rangePreset === 'custom' && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div>
                    <label
                      htmlFor="export-from"
                      className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1"
                    >
                      من تاريخ
                    </label>
                    <input
                      id="export-from"
                      type="date"
                      value={fromDate}
                      max={cairoToday()}
                      onChange={(e) => {
                        if (e.target.value) setFromDate(e.target.value);
                      }}
                      className="w-full min-h-[42px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 dark:bg-slate-900 px-2.5 text-xs sm:text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="export-to"
                      className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1"
                    >
                      إلى تاريخ
                    </label>
                    <input
                      id="export-to"
                      type="date"
                      value={toDate}
                      max={cairoToday()}
                      onChange={(e) => {
                        if (e.target.value) setToDate(e.target.value);
                      }}
                      className="w-full min-h-[42px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 dark:bg-slate-900 px-2.5 text-xs sm:text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Compact 1-row Sections Toggle Grid */}
            <div className="pt-3.5 border-t border-[var(--border-subtle)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-secondary)]">
                  الأقسام المضمّنة
                </span>
                <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                  {toArabicNumber(selectedSectionsCount)} / ٣
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { key: 'daily', label: 'المهام' },
                    { key: 'notes', label: 'الملاحظات' },
                    { key: 'dean', label: 'العميد' },
                  ] as const
                ).map((sec) => {
                  const checked = sections[sec.key];
                  return (
                    <button
                      key={sec.key}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => toggleSection(sec.key)}
                      className={`min-h-[44px] px-2.5 sm:px-3 rounded-xl text-xs font-bold flex items-center justify-between gap-1.5 border active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap ${
                        checked
                          ? 'bg-blue-600/10 dark:bg-blue-500/18 text-blue-700 dark:text-blue-200 border-blue-300 dark:border-blue-400/50'
                          : 'bg-[var(--bg-subtle)]/55 text-[var(--text-muted)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="truncate">{sec.label}</span>
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                          checked
                            ? 'bg-blue-600 dark:bg-blue-500 border-transparent text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-[var(--bg-surface)]'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Download Action Row */}
            <div className="pt-3.5 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <p className="text-[11px] sm:text-xs text-[var(--text-muted)]">
                ملف منسّق بالعربية (RTL) مع ورقة ملخص وفلاتر جاهزة.
              </p>
              <button
                type="button"
                onClick={handleExcelExport}
                disabled={exporting || selectedSectionsCount === 0}
                className="w-full sm:w-auto min-h-[44px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-xs sm:text-sm shadow-sm shadow-blue-600/20 inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{exporting ? 'جاري التجهيز...' : 'تحميل ملف Excel'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* ===================================================================
            CARD 2: COMPACT PAST DAY REVIEW & PDF PRINT
           =================================================================== */}
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)] flex items-center gap-2 min-w-0">
                <CalendarDays className="w-4 h-4 sm:w-5 sm:h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="truncate">مراجعة يوم سابق وطباعة PDF</span>
              </h2>
            </div>

            {/* Single compact control row: Date Trigger ▾ + Print/PDF */}
            <div className="flex items-center gap-2">
              <div ref={historyDateRef} className="relative flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => setHistoryDateOpen((o) => !o)}
                  aria-expanded={historyDateOpen}
                  aria-label="اختيار يوم من السجل"
                  className={`w-full min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-between gap-2 transition-all cursor-pointer ${
                    historyDateOpen
                      ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-500/60 text-blue-700 dark:text-blue-200'
                      : 'bg-[var(--bg-subtle)]/70 border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="truncate tabular-nums">
                      {selectedDayLabel} · {formatArabicFullDate(selectedDate)}
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform ${
                      historyDateOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {!isMobileViewport && historyDateOpen && (
                  <div className="absolute start-0 top-full mt-2 z-40 w-80 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl p-3.5">
                    {renderHistoryDatePickerBody()}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handlePrintPdf}
                className="min-h-[44px] px-3.5 sm:px-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 hover:bg-[var(--bg-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <Printer className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>طباعة / PDF</span>
              </button>
            </div>
          </div>

          <div className="p-4 space-y-4">
            {historyQuery.isLoading ? (
              <SkeletonCards count={3} />
            ) : totalTasks === 0 ? (
              <EmptyState
                variant="history"
                title="لا يوجد سجل محفوظ لهذا اليوم"
                description="اختر يوماً آخر من زر التاريخ بالأعلى لعرض تفاصيله."
              />
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
                  <div className="flex items-center gap-3 min-w-0">
                    <ProgressRing completed={totalDone} total={totalTasks} size={42} strokeWidth={4} />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                        ملخص يوم {formatArabicShortDate(selectedDate)}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] tabular-nums mt-0.5">
                        أُنجز {toArabicNumber(totalDone)} من أصل {toArabicNumber(totalTasks)} مهمة
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-[var(--text-muted)] shrink-0">
                    للقراءة فقط
                  </span>
                </div>

                <ReadOnlySection title="المهام اليومية" items={daily} />
                {dean.length > 0 && <ReadOnlySection title="استقبال العميد" items={dean} />}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Mobile BottomSheet for Past Day Date Picker */}
      <BottomSheet
        open={isMobileViewport && historyDateOpen}
        onClose={() => setHistoryDateOpen(false)}
        title="اختر يوماً للمراجعة"
      >
        {renderHistoryDatePickerBody()}
      </BottomSheet>

      {/* Dedicated Single-Day Arabic Print View (visible only in @media print) */}
      <PrintableDayReport date={selectedDate} dean={dean} daily={daily} />
    </>
  );
}

function ReadOnlySection({ title, items }: { title: string; items: TaskLogItem[] }) {
  const doneCount = items.filter((i) => i.status === 'done').length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">{title}</h3>
        <span className="text-xs text-[var(--text-muted)] tabular-nums">
          {toArabicNumber(doneCount)} / {toArabicNumber(items.length)} منجزة
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)] py-2">
          لا توجد مهام مسجلة في هذا القسم.
        </p>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)] rounded-xl bg-[var(--bg-subtle)]/35 border border-[var(--border-subtle)] overflow-hidden">
          {items.map((item) => {
            const ownerName = item.is_general
              ? 'عامة'
              : item.owner_id
                ? getMemberName(item.owner_id)
                : 'عامة';
            return (
              <div
                key={item.task_id}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--text-primary)] leading-snug">
                    {item.title_snapshot}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                    <span className="font-medium text-[var(--text-secondary)]">{ownerName}</span>
                    {item.status === 'done' && item.done_by && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>نفّذها: {getMemberName(item.done_by)}</span>
                      </>
                    )}
                    {item.status === 'done' && item.done_at && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="w-3 h-3" />
                          {formatCairoTime(item.done_at)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <StatusBadge status={item.status} size="xs" className="self-start sm:self-center" />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
