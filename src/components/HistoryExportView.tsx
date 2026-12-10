import { useQuery } from '@tanstack/react-query';
import {
  CalendarDays,
  Check,
  Clock,
  Download,
  FileSpreadsheet,
  Printer,
} from 'lucide-react';
import { useState } from 'react';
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
import { EmptyState } from './EmptyState';
import { MemberChip } from './MemberChip';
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
  const [selectedDate, setSelectedDate] = useState<string>(() => cairoDateOffset(-1));
  const [rangePreset, setRangePreset] = useState<ExportRangePreset>('7d');
  const [fromDate, setFromDate] = useState<string>(() => cairoDateOffset(-6));
  const [toDate, setToDate] = useState<string>(() => todayDate);
  const [sections, setSections] = useState<ExportSections>({
    daily: true,
    notes: true,
    dean: false,
  });
  const [exporting, setExporting] = useState(false);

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
    { id: '7d', label: 'آخر ٧ أيام' },
    { id: '30d', label: 'آخر ٣٠ يوم' },
    { id: 'month', label: 'هذا الشهر' },
    { id: 'custom', label: 'فترة مخصصة' },
  ];

  return (
    <>
      <section aria-label="التصدير والسجل" className="space-y-6 no-print">
        {/* ===================================================================
            CARD 1: EXCEL EXPORT (Cleanly structured into Range · Sections · Action)
           =================================================================== */}
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card overflow-hidden">
          {/* Card Header */}
          <div className="px-5 py-4 border-b border-[var(--border-subtle)]">
            <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>تصدير إلى Excel (.xlsx)</span>
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
              اختر الفترة الزمنية والأقسام المطلوبة لتنزيل ملف منسّق بالعربية (RTL).
            </p>
          </div>

          <div className="p-5 space-y-5">
            {/* Block 1: Date Range Presets + Clean Inputs */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-secondary)]">
                  ١. الفترة الزمنية
                </span>
                <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                  {formatArabicShortDate(fromDate)} — {formatArabicShortDate(toDate)}
                </span>
              </div>

              <div
                className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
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
                      className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer active:scale-[0.98] ${
                        active
                          ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-xs'
                          : 'bg-[var(--bg-subtle)]/70 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    htmlFor="export-from"
                    className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5"
                  >
                    من تاريخ
                  </label>
                  <input
                    id="export-from"
                    type="date"
                    value={fromDate}
                    max={cairoToday()}
                    onChange={(e) => {
                      if (e.target.value) {
                        setFromDate(e.target.value);
                        setRangePreset('custom');
                      }
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="export-to"
                    className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5"
                  >
                    إلى تاريخ
                  </label>
                  <input
                    id="export-to"
                    type="date"
                    value={toDate}
                    max={cairoToday()}
                    onChange={(e) => {
                      if (e.target.value) {
                        setToDate(e.target.value);
                        setRangePreset('custom');
                      }
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
                  />
                </div>
              </div>
            </div>

            {/* Block 2: Included Sections (Visually distinct from Period & Action) */}
            <div className="pt-4 border-t border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--text-secondary)]">
                  ٢. الأقسام المضمّنة في الملف
                </span>
                <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                  {toArabicNumber(selectedSectionsCount)} من ٣ أقسام
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    { key: 'daily', label: 'المهام اليومية' },
                    { key: 'notes', label: 'الملاحظات' },
                    { key: 'dean', label: 'استقبال العميد' },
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
                      className={`min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-between gap-2 border active:scale-[0.98] transition-all cursor-pointer ${
                        checked
                          ? 'bg-blue-600/10 dark:bg-blue-500/16 text-blue-700 dark:text-blue-200 border-blue-300 dark:border-blue-400/45'
                          : 'bg-[var(--bg-subtle)]/55 text-[var(--text-muted)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{sec.label}</span>
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 transition-colors ${
                          checked
                            ? 'bg-blue-600 dark:bg-blue-500 border-transparent text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-[var(--bg-surface)]'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Block 3: Dedicated Download Action Footer */}
            <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-[var(--text-muted)]">
                يشمل ورقة ملخص تلقائية مع صف عناوين ثابت وفلاتر جاهزة.
              </p>
              <button
                type="button"
                onClick={handleExcelExport}
                disabled={exporting || selectedSectionsCount === 0}
                className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm shadow-sm shadow-blue-600/20 inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{exporting ? 'جاري التجهيز...' : 'تحميل ملف Excel'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* ===================================================================
            CARD 2: DAILY HISTORY VIEWER & PDF PRINT (Cleanly Separated)
           =================================================================== */}
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                <CalendarDays className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>مراجعة يوم سابق وطباعة PDF</span>
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {formatArabicFullDate(selectedDate)}
              </p>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <input
                type="date"
                aria-label="اختيار يوم من السجل"
                value={selectedDate}
                max={cairoToday()}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="flex-1 sm:flex-initial min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
              />

              <button
                type="button"
                onClick={handlePrintPdf}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 hover:bg-[var(--bg-subtle)] text-xs sm:text-sm font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <Printer className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>طباعة / PDF</span>
              </button>
            </div>
          </div>

          <div className="p-5 space-y-5">
            {/* Quick Recent Dates Chips */}
            {availableDates.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {availableDates.slice(0, 8).map((d) => {
                  const active = d === selectedDate;
                  const label =
                    d === todayDate
                      ? 'اليوم'
                      : d === cairoDateOffset(-1)
                        ? 'أمس'
                        : formatArabicShortDate(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDate(d)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-xs'
                          : 'bg-[var(--bg-subtle)]/65 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Day Summary & Read-Only Task Lists */}
            {historyQuery.isLoading ? (
              <SkeletonCards count={3} />
            ) : totalTasks === 0 ? (
              <EmptyState
                variant="history"
                title="لا يوجد سجل محفوظ لهذا اليوم"
                description="اختر يوماً آخر من التقويم أو من الأيام المسجلة أعلاه لعرض تفاصيله."
              />
            ) : (
              <div className="space-y-5">
                <div className="rounded-xl bg-[var(--bg-subtle)]/60 border border-[var(--border-subtle)] p-3.5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <ProgressRing completed={totalDone} total={totalTasks} size={46} strokeWidth={4.5} />
                    <div>
                      <div className="text-sm font-bold text-[var(--text-primary)]">
                        ملخص يوم {formatArabicShortDate(selectedDate)}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] tabular-nums mt-0.5">
                        أُنجز {toArabicNumber(totalDone)} من أصل {toArabicNumber(totalTasks)} مهمة
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-[var(--text-muted)] shrink-0">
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
        <h3 className="text-sm font-bold text-[var(--text-primary)]">{title}</h3>
        <span className="text-xs text-[var(--text-muted)] tabular-nums">
          {toArabicNumber(doneCount)} / {toArabicNumber(items.length)} منجزة
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)] py-3">
          لا توجد مهام مسجلة في هذا القسم.
        </p>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)] rounded-xl bg-[var(--bg-subtle)]/35 border border-[var(--border-subtle)] overflow-hidden">
          {items.map((item) => (
            <div
              key={item.task_id}
              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {item.title_snapshot}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                  <MemberChip memberId={item.owner_id} prefix="المسؤول:" compact />
                  {item.status === 'done' && item.done_by && (
                    <span>نفّذها: {getMemberName(item.done_by)}</span>
                  )}
                  {item.status === 'done' && item.done_at && (
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock className="w-3 h-3" />
                      {formatCairoTime(item.done_at)}
                    </span>
                  )}
                </div>
              </div>
              <StatusBadge status={item.status} size="xs" className="self-start sm:self-center" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
