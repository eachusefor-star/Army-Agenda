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
import { getMemberName, STATUS_META, type TaskLogItem } from '../shared/types';
import { EmptyState } from './EmptyState';
import { MemberChip } from './MemberChip';
import { PrintableDayReport } from './PrintableDayReport';
import { ProgressRing } from './ProgressRing';
import { SkeletonCards } from './SkeletonCards';

interface HistoryExportViewProps {
  todayDate: string;
}

export function HistoryExportView({ todayDate }: HistoryExportViewProps) {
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
    queryKey: ['history', selectedDate],
    queryFn: () => api.getHistory(selectedDate),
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
      <section aria-label="السجل والتصدير" className="space-y-8 no-print">
        {/* Page Header */}
        <div className="pb-4 border-b border-[#E6E0D4] dark:border-[#233134]">
          <h1 className="font-display text-2xl font-extrabold text-[#1B2A2F] dark:text-[#E8EFEF] tracking-tight">
            السجل والتصدير
          </h1>
          <p className="text-sm text-[#6B7776] dark:text-[#96A8A7] mt-0.5">
            استعرض أي يوم سابق بدقة تامة، اطبع تقرير اليوم كـ PDF، أو صدّر تقارير Excel لأي فترة.
          </p>
        </div>

        {/* Excel Export Panel */}
        <div className="rounded-2xl bg-white dark:bg-[#172123] border border-[#E6E0D4] dark:border-[#243235] paper-card p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#1B2A2F] dark:text-[#E8EFEF] flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-[#0F6B63] dark:text-[#3CC1B1]" />
                <span>تصدير إلى Excel (.xlsx)</span>
              </h2>
              <p className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-0.5">
                ملف عربي من اليمين لليسار (RTL) بصف عناوين ثابت وفلاتر جاهزة وأوراق: ملخص، استقبال العميد، المهام اليومية، الملاحظات.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="export-from"
                className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
              >
                من تاريخ
              </label>
              <input
                id="export-from"
                type="date"
                value={fromDate}
                max={cairoToday()}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-[#FAF8F4] dark:bg-[#121B1D] px-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40"
              />
            </div>

            <div>
              <label
                htmlFor="export-to"
                className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
              >
                إلى تاريخ
              </label>
              <input
                id="export-to"
                type="date"
                value={toDate}
                max={cairoToday()}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-[#FAF8F4] dark:bg-[#121B1D] px-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40"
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
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-medium inline-flex items-center gap-2 border transition-colors cursor-pointer ${
                    checked
                      ? 'bg-[#0F6B63]/10 dark:bg-[#3CC1B1]/15 text-[#0F6B63] dark:text-[#6EE0D2] border-[#0F6B63]/30 dark:border-[#3CC1B1]/35'
                      : 'bg-[#FAF8F4] dark:bg-[#121B1D] text-[#6B7776] dark:text-[#8E9F9E] border-[#E6E0D4] dark:border-[#273538]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border ${
                      checked
                        ? 'bg-[#0F6B63] dark:bg-[#3CC1B1] border-transparent text-white dark:text-[#0E1818]'
                        : 'border-[#CFC6B5] dark:border-[#3A4D51]'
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
              className="w-full sm:w-auto sm:ms-auto min-h-[44px] px-5 py-2 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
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
              <h2 className="font-display text-lg font-bold text-[#1B2A2F] dark:text-[#E8EFEF] flex items-center gap-2">
                <CalendarDays className="w-5 h-5 text-[#0F6B63] dark:text-[#3CC1B1]" />
                <span>سجل الأيام السابقة (للقراءة فقط)</span>
              </h2>
              <p className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-0.5">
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
                className="flex-1 sm:flex-initial min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-white dark:bg-[#172123] px-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40"
              />

              <button
                type="button"
                onClick={handlePrintPdf}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-[#1B2A2F]/20 dark:border-[#E8EFEF]/25 bg-white dark:bg-[#172123] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] text-sm font-display font-bold text-[#1B2A2F] dark:text-[#E8EFEF] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-4 h-4 text-[#0F6B63] dark:text-[#3CC1B1]" />
                <span>طباعة / PDF</span>
              </button>
            </div>
          </div>

          {/* Quick Recent Dates Chips */}
          {availableDates.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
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
                    className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#1B2A2F] dark:bg-[#E8EFEF] text-white dark:text-[#101617] border-transparent'
                        : 'bg-white dark:bg-[#172123] text-[#1B2A2F] dark:text-[#DCE6E6] border-[#E6E0D4] dark:border-[#243235] hover:border-[#CFC6B5]'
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
              <div className="rounded-2xl bg-white dark:bg-[#172123] border border-[#E6E0D4] dark:border-[#243235] p-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <ProgressRing completed={totalDone} total={totalTasks} size={50} strokeWidth={4.5} />
                  <div>
                    <div className="font-display text-sm font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                      ملخص يوم {formatArabicShortDate(selectedDate)}
                    </div>
                    <div className="text-xs text-[#6B7776] dark:text-[#96A8A7] tabular-nums mt-0.5">
                      أُنجز {toArabicNumber(totalDone)} من أصل {toArabicNumber(totalTasks)} مهمة
                    </div>
                  </div>
                </div>
                <span className="text-xs text-[#6B7776] dark:text-[#8E9F9E]">عرض للقراءة فقط</span>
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
        <h3 className="font-display text-base font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
          {title}
        </h3>
        <span className="text-xs text-[#6B7776] dark:text-[#96A8A7] tabular-nums">
          {toArabicNumber(doneCount)} / {toArabicNumber(items.length)} خلص
        </span>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-[#6B7776] dark:text-[#96A8A7] py-4">
          لا توجد مهام مسجلة في هذا القسم.
        </p>
      ) : (
        <div className="divide-y divide-[#EFEAE0] dark:divide-[#202D30] rounded-2xl bg-white dark:bg-[#172123] border border-[#E6E0D4] dark:border-[#243235] overflow-hidden">
          {items.map((item) => {
            const meta = STATUS_META[item.status];
            return (
              <div key={item.task_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#1B2A2F] dark:text-[#E8EFEF]">
                    {item.title_snapshot}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6B7776] dark:text-[#96A8A7]">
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
                <span
                  className={`self-start sm:self-center text-xs font-display font-bold px-2.5 py-1 rounded-full border shrink-0 ${meta.bg} ${meta.text} ${meta.border}`}
                >
                  {meta.label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
