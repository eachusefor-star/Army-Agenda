import { useQuery } from '@tanstack/react-query';
import {
  CalendarDays,
  Check,
  Clock,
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

export function HistoryExportView({ todayDate, userId }: HistoryExportViewProps) {
  const [selectedDate, setSelectedDate] = useState<string>(() => cairoDateOffset(-1));
  const [fromDate, setFromDate] = useState<string>(() => cairoDateOffset(-6));
  const [toDate, setToDate] = useState<string>(() => todayDate);
  const [sections, setSections] = useState<ExportSections>({
    dean: true,
    daily: true,
    notes: true,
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

  const handlePrintPdf = () => {
    window.print();
  };

  const handleExcelExport = async () => {
    if (!sections.dean && !sections.daily && !sections.notes) {
      toast.error('اختار قسم واحد على الأقل للتصدير.');
      return;
    }
    if (fromDate > toDate) {
      toast.error('تاريخ البداية لازم يكون قبل أو يساوي تاريخ النهاية.');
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

  return (
    <>
      <section aria-label="السجل والتصدير" className="space-y-6 no-print">
        {/* Page Header Card */}
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-4 sm:p-5">
          <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
            السجل والتصدير
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5 leading-relaxed">
            استعرض أي يوم سابق بدقة تامة، اطبع تقرير اليوم كـ PDF، أو صدّر تقارير Excel لأي فترة.
          </p>
        </div>

        {/* Excel Export Panel */}
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span>تصدير إلى Excel (.xlsx)</span>
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                ملف عربي من اليمين لليسار (RTL) بصف عناوين ثابت وفلاتر جاهزة وأوراق: ملخص، استقبال العميد، المهام اليومية، الملاحظات.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="export-from"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                من تاريخ
              </label>
              <input
                id="export-from"
                type="date"
                value={fromDate}
                max={cairoToday()}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="export-to"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                إلى تاريخ
              </label>
              <input
                id="export-to"
                type="date"
                value={toDate}
                max={cairoToday()}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
              />
            </div>
          </div>

          {/* Section checkboxes */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {(
              [
                { key: 'dean', label: 'استقبال العميد' },
                { key: 'daily', label: 'المهام اليومية' },
                { key: 'notes', label: 'الملاحظات' },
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
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2 border active:scale-[0.98] transition-all cursor-pointer ${
                    checked
                      ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/35'
                      : 'bg-[var(--bg-subtle)]/70 dark:bg-slate-900 text-[var(--text-muted)] border-[var(--border-default)]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border ${
                      checked
                        ? 'bg-blue-600 dark:bg-blue-500 border-transparent text-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                  <span>{sec.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={handleExcelExport}
              disabled={exporting}
              className="w-full sm:w-auto sm:ms-auto min-h-[44px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm shadow-sm shadow-blue-600/20 inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{exporting ? 'جاري التجهيز...' : 'تحميل ملف Excel'}</span>
            </button>
          </div>
        </div>

        {/* Daily History Viewer (Read-only) */}
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                <CalendarDays className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span>سجل الأيام السابقة (للقراءة فقط)</span>
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {formatArabicFullDate(selectedDate)}
              </p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap w-full sm:w-auto">
              <input
                type="date"
                aria-label="اختيار يوم من السجل"
                value={selectedDate}
                max={cairoToday()}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="flex-1 sm:flex-initial min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
              />

              <button
                type="button"
                onClick={handlePrintPdf}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>طباعة / PDF</span>
              </button>
            </div>
          </div>

          {/* Quick Recent Dates Chips */}
          {availableDates.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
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
                    className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-xs'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Day Summary Strip */}
          {historyQuery.isLoading ? (
            <SkeletonCards count={3} />
          ) : totalTasks === 0 ? (
            <EmptyState
              variant="history"
              title="لا يوجد سجل محفوظ لهذا اليوم"
              description="اختر يوماً آخر من التقويم أو من الأيام المسجلة أعلاه لعرض تفاصيله."
            />
          ) : (
            <div className="space-y-6">
              <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <ProgressRing completed={totalDone} total={totalTasks} size={50} strokeWidth={4.5} />
                  <div>
                    <div className="text-sm font-bold text-[var(--text-primary)]">
                      ملخص يوم {formatArabicShortDate(selectedDate)}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] tabular-nums mt-0.5">
                      أُنجز {toArabicNumber(totalDone)} من أصل {toArabicNumber(totalTasks)} مهمة
                    </div>
                  </div>
                </div>
                <span className="text-xs font-medium text-[var(--text-muted)]">عرض للقراءة فقط</span>
              </div>

              <ReadOnlySection title="استقبال العميد" items={dean} />
              <ReadOnlySection title="المهام اليومية" items={daily} />
            </div>
          )}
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
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold text-[var(--text-primary)]">{title}</h3>
        <span className="text-xs text-[var(--text-muted)] tabular-nums">
          {toArabicNumber(doneCount)} / {toArabicNumber(items.length)} منجزة
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)] py-4">
          لا توجد مهام مسجلة في هذا القسم.
        </p>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)] rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card overflow-hidden">
          {items.map((item) => (
            <div
              key={item.task_id}
              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {item.title_snapshot}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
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
