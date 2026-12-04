import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { shiftIsoDate } from '../shared/cairoTime';
import type { WeeklyCommitment } from '../shared/types';
import {
  formatMilitaryTimeArabic,
  formatPdfFileName,
  formatWeekRangeLabel,
  getCalendarTodayCairo,
  getWeekEndFriday,
  getWeekStartSaturday,
  groupWeekCommitments,
  toArabicDigits,
} from '../shared/weeklyCommitments';
import { SkeletonCards } from './SkeletonCards';
import { WeeklyCommitmentFormSheet } from './WeeklyCommitmentFormSheet';
import { WeeklyCommitmentsPreviewModal } from './WeeklyCommitmentsPreviewModal';
import {
  WeeklyCommitmentsPrintPage,
  computeBalancedRowHeightPx,
} from './WeeklyCommitmentsPrintPage';

interface WeeklyCommitmentsViewProps {
  userId: string | null;
}

interface PageMeasurement {
  capacityRows: number;
  remainingExtraRows: number;
  isOverflowing: boolean;
  balancedRowHeightPx: number | null;
}

export function WeeklyCommitmentsView({ userId }: WeeklyCommitmentsViewProps) {
  const qc = useQueryClient();

  // Real calendar date in Africa/Cairo (NOT the 2:00 AM work-day boundary)
  const calendarToday = useMemo(() => getCalendarTodayCairo(), []);
  const currentWeekStart = useMemo(() => getWeekStartSaturday(calendarToday), [calendarToday]);

  const [weekStart, setWeekStart] = useState<string>(currentWeekStart);
  const weekEnd = useMemo(() => getWeekEndFriday(weekStart), [weekStart]);

  // Add/Edit sheet state
  const [formOpen, setFormOpen] = useState(false);
  const [formInitialDate, setFormInitialDate] = useState<string>(currentWeekStart);
  const [editingItem, setEditingItem] = useState<WeeklyCommitment | null>(null);

  // Print preview modal & direct PDF generation state
  const [previewOpen, setPreviewOpen] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);

  // Mark body print mode while Weekly Commitments screen is mounted so Ctrl+P / Print isolates the A4 portal
  useEffect(() => {
    document.body.dataset.printMode = 'weekly';
    return () => {
      if (document.body.dataset.printMode === 'weekly') {
        delete document.body.dataset.printMode;
      }
    };
  }, []);

  // Offscreen DOM measurement refs for real A4 capacity & water-filled row heights
  const measureInnerRef = useRef<HTMLDivElement | null>(null);
  const measureHeaderRef = useRef<HTMLDivElement | null>(null);
  const measureTheadRef = useRef<HTMLTableSectionElement | null>(null);
  const measureTbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const singleRowProbeRef = useRef<HTMLTableRowElement | null>(null);

  const [measurement, setMeasurement] = useState<PageMeasurement>({
    capacityRows: 16,
    remainingExtraRows: 9,
    isOverflowing: false,
    balancedRowHeightPx: null,
  });

  const queryKey = useMemo(
    () => ['weekly-commitments', userId ?? 'anon', weekStart] as const,
    [userId, weekStart]
  );

  const commitmentsQuery = useQuery({
    queryKey,
    queryFn: () => api.getWeeklyCommitments(weekStart, weekEnd),
    enabled: Boolean(userId),
    staleTime: 30_000,
  });

  const commitments = commitmentsQuery.data ?? [];

  const { days: dayGroups, totalRows } = useMemo(
    () => groupWeekCommitments(weekStart, commitments),
    [weekStart, commitments]
  );

  const weekDays = useMemo(() => dayGroups.map((g) => g.day), [dayGroups]);

  // Live DOM measurement of exact A4 single-page capacity & balanced row heights
  const measureRenderedA4 = useCallback(() => {
    const innerEl = measureInnerRef.current;
    const headerEl = measureHeaderRef.current;
    const theadEl = measureTheadRef.current;
    const tbodyEl = measureTbodyRef.current;
    const probeRowEl = singleRowProbeRef.current;

    if (!innerEl || !headerEl || !theadEl || !tbodyEl) return;

    const innerHeight = innerEl.getBoundingClientRect().height;
    const headerStyle = window.getComputedStyle(headerEl);
    const headerMarginBottom = Number.parseFloat(headerStyle.marginBottom) || 0;
    const headerTotalHeight = headerEl.getBoundingClientRect().height + headerMarginBottom;
    const theadHeight = theadEl.getBoundingClientRect().height;

    // 2px outer table border safety margin
    const availableBodyHeight = Math.max(0, innerHeight - headerTotalHeight - theadHeight - 2);
    if (availableBodyHeight <= 0) return;

    const rowEls = Array.from(
      tbodyEl.querySelectorAll<HTMLTableRowElement>('tr[data-weekly-row]')
    );
    const naturalRowHeights = rowEls.map((tr) => tr.getBoundingClientRect().height);
    const naturalBodyHeight = naturalRowHeights.reduce((sum, h) => sum + h, 0);

    const probeHeight = probeRowEl?.getBoundingClientRect().height ?? 0;
    const baselineRowHeight =
      probeHeight > 10
        ? probeHeight
        : naturalRowHeights.length > 0
          ? Math.min(...naturalRowHeights)
          : 40;

    const freePx = availableBodyHeight - naturalBodyHeight;
    const isOverflowing = freePx < -1;
    const remainingExtraRows = isOverflowing
      ? 0
      : Math.max(0, Math.floor(freePx / baselineRowHeight));
    const capacityRows = Math.max(totalRows, totalRows + remainingExtraRows);

    const balancedRowHeightPx = computeBalancedRowHeightPx(
      naturalRowHeights,
      availableBodyHeight
    );

    setMeasurement((prev) => {
      if (
        prev.capacityRows === capacityRows &&
        prev.remainingExtraRows === remainingExtraRows &&
        prev.isOverflowing === isOverflowing &&
        prev.balancedRowHeightPx === balancedRowHeightPx
      ) {
        return prev;
      }
      return {
        capacityRows,
        remainingExtraRows,
        isOverflowing,
        balancedRowHeightPx,
      };
    });
  }, [totalRows]);

  useLayoutEffect(() => {
    measureRenderedA4();
  }, [measureRenderedA4, dayGroups, weekStart]);

  // Re-measure once web fonts finish loading so measurements use actual IBM Plex Sans Arabic metrics
  useEffect(() => {
    let active = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (active) measureRenderedA4();
      });
    }
    return () => {
      active = false;
    };
  }, [measureRenderedA4]);

  // Determines whether adding/moving a commitment to targetDate would overflow the 1-page A4 sheet
  const wouldOverflowForDate = useCallback(
    (targetDate: string, editing: WeeklyCommitment | null): boolean => {
      const targetGroup = dayGroups.find((g) => g.day.isoDate === targetDate);
      if (!targetGroup) return false;

      if (!editing) {
        // Adding to an empty day fills its existing 1 empty row (delta = 0)
        // Adding to a non-empty day appends 1 new row (delta = +1)
        const deltaRows = targetGroup.items.length === 0 ? 0 : 1;
        if (deltaRows === 0) return measurement.isOverflowing;
        return measurement.remainingExtraRows < deltaRows;
      }

      // Editing on the same day never adds a new row
      if (editing.commitment_date === targetDate) {
        return false;
      }

      const sourceGroup = dayGroups.find((g) => g.day.isoDate === editing.commitment_date);
      const sourceDelta = sourceGroup && sourceGroup.items.length > 1 ? -1 : 0;
      const targetDelta = targetGroup.items.length === 0 ? 0 : 1;
      const netDelta = sourceDelta + targetDelta;
      return netDelta > measurement.remainingExtraRows;
    },
    [dayGroups, measurement.isOverflowing, measurement.remainingExtraRows]
  );

  // Page is full for adding new rows when no extra row capacity remains
  const isPageFull = measurement.remainingExtraRows <= 0;
  // Every single day already has at least 1 commitment AND no extra rows remain
  const isCompletelyFull =
    isPageFull && dayGroups.every((g) => g.items.length > 0);

  // Mutations
  const createMutation = useMutation({
    mutationFn: (payload: {
      commitment_date: string;
      commitment_time: string | null;
      title: string;
    }) => api.createWeeklyCommitment(payload),
    onSuccess: () => {
      setFormOpen(false);
      setEditingItem(null);
      toast.success('تم إضافة الالتزام.');
      void qc.invalidateQueries({ queryKey: ['weekly-commitments'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر إضافة الالتزام.');
    },
  });

  const updateMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      commitment_date: string;
      commitment_time: string | null;
      title: string;
    }) =>
      api.updateWeeklyCommitment(payload.id, {
        commitment_date: payload.commitment_date,
        commitment_time: payload.commitment_time,
        title: payload.title,
      }),
    onSuccess: () => {
      setFormOpen(false);
      setEditingItem(null);
      toast.success('تم تحديث الالتزام.');
      void qc.invalidateQueries({ queryKey: ['weekly-commitments'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر تحديث الالتزام.');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteWeeklyCommitment(id),
    onSuccess: () => {
      setFormOpen(false);
      setEditingItem(null);
      toast.success('تم حذف الالتزام.');
      void qc.invalidateQueries({ queryKey: ['weekly-commitments'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر حذف الالتزام.');
    },
  });

  const handleOpenAddForDay = (isoDate: string) => {
    if (wouldOverflowForDate(isoDate, null)) {
      toast.error('الصفحة ممتلئة — لا يمكن إضافة التزامات إضافية في هذا الأسبوع.');
      return;
    }
    setEditingItem(null);
    setFormInitialDate(isoDate);
    setFormOpen(true);
  };

  const handleOpenEdit = (item: WeeklyCommitment) => {
    setEditingItem(item);
    setFormInitialDate(item.commitment_date);
    setFormOpen(true);
  };

  const handleSave = (payload: {
    id?: string;
    commitment_date: string;
    commitment_time: string | null;
    title: string;
  }) => {
    if (payload.id) {
      updateMutation.mutate({
        id: payload.id,
        commitment_date: payload.commitment_date,
        commitment_time: payload.commitment_time,
        title: payload.title,
      });
    } else {
      createMutation.mutate({
        commitment_date: payload.commitment_date,
        commitment_time: payload.commitment_time,
        title: payload.title,
      });
    }
  };

  const handleDownloadPdf = useCallback(async () => {
    if (savingPdf) return;
    setSavingPdf(true);
    try {
      const { downloadWeeklyCommitmentsPdf } = await import('../lib/weeklyCommitmentsPdf');
      const { fileName } = await downloadWeeklyCommitmentsPdf(weekStart, dayGroups);
      toast.success(`تم حفظ الملف: ${fileName}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF.';
      toast.error(message);
    } finally {
      setSavingPdf(false);
    }
  }, [dayGroups, savingPdf, weekStart]);

  const handlePrint = useCallback(() => {
    const previousTitle = document.title;
    const previousOverflow = document.body.style.overflow;
    document.title = formatPdfFileName(weekStart);
    document.body.dataset.printMode = 'weekly';
    document.body.style.overflow = '';

    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true;
      document.title = previousTitle;
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('afterprint', restore);
    };

    window.addEventListener('afterprint', restore);
    // Call window.print() synchronously inside the click gesture so mobile browsers never block it
    window.print();
    window.setTimeout(restore, 3000);
  }, [weekStart]);

  const isCurrentWeek = weekStart === currentWeekStart;
  const weekRangeLabel = formatWeekRangeLabel(weekStart);

  return (
    <>
      {/* =====================================================================
          INTERACTIVE MOBILE-FIRST SCREEN (hidden during print)
         ===================================================================== */}
      <section aria-label="جدول الالتزامات الأسبوعية" className="space-y-3.5 no-print">
        {/* Compact Header Row: Title + Capacity Counter + PDF Button */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] tracking-tight leading-snug truncate">
                جدول الالتزامات الأسبوعية
              </h1>
              <div className="flex items-center gap-2 text-xs mt-0.5 tabular-nums">
                <span
                  className={
                    isPageFull
                      ? 'font-bold text-amber-600 dark:text-amber-400'
                      : 'font-medium text-[var(--text-muted)]'
                  }
                >
                  {toArabicDigits(totalRows)} / {toArabicDigits(measurement.capacityRows)} صف
                </span>
                {isPageFull && (
                  <>
                    <span className="text-[var(--text-muted)]" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-bold text-red-600 dark:text-red-400">
                      {isCompletelyFull ? 'الصفحة ممتلئة' : 'الصفحة ممتلئة (يمكن تعبئة الأيام الفارغة فقط)'}
                    </span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="min-h-[42px] px-3.5 sm:px-4 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm shadow-blue-600/20 active:scale-[0.97] transition-all cursor-pointer shrink-0 whitespace-nowrap"
            >
              <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>PDF</span>
            </button>
          </div>

          {/* Compact Week Navigator (matches DailyDayHeader rhythm) */}
          <div className="flex items-center gap-1.5 sm:gap-2 w-full min-w-0">
            <button
              type="button"
              onClick={() => setWeekStart(currentWeekStart)}
              className={`min-h-[42px] px-3 sm:px-3.5 rounded-full text-xs font-bold border transition-all cursor-pointer shrink-0 whitespace-nowrap active:scale-[0.97] ${
                isCurrentWeek
                  ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-xs'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
              }`}
            >
              هذا الأسبوع
            </button>

            <div className="flex-1 min-w-0 min-h-[44px] rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] flex items-center justify-between px-0.5">
              <button
                type="button"
                onClick={() => setWeekStart((prev) => shiftIsoDate(prev, -7))}
                aria-label="الأسبوع السابق"
                title="الأسبوع السابق"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <span className="flex-1 min-w-0 text-center text-xs sm:text-[13px] font-bold text-[var(--text-primary)] tabular-nums truncate px-1">
                {weekRangeLabel}
              </span>

              <button
                type="button"
                onClick={() => setWeekStart((prev) => shiftIsoDate(prev, 7))}
                aria-label="الأسبوع التالي"
                title="الأسبوع التالي"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Loading / Error / 7 Day Sections */}
        {commitmentsQuery.isLoading ? (
          <SkeletonCards count={4} />
        ) : commitmentsQuery.isError ? (
          <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-6 text-center space-y-3">
            <div className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-red-500/15 text-red-400">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                تعذر تحميل التزامات هذا الأسبوع
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {commitmentsQuery.error instanceof Error
                  ? commitmentsQuery.error.message
                  : 'تأكد من الاتصال وتطبيق ترحيل قاعدة البيانات ثم أعد المحاولة.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void commitmentsQuery.refetch()}
              className="min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {dayGroups.map(({ day, items }) => {
              const isTodayDay = day.isoDate === calendarToday;
              const dayAddBlocked = wouldOverflowForDate(day.isoDate, null);

              return (
                <div
                  key={day.isoDate}
                  className={`rounded-2xl bg-[var(--bg-surface)] border surface-card overflow-hidden ${
                    isTodayDay
                      ? 'border-blue-500/50 dark:border-blue-400/45'
                      : 'border-[var(--border-default)]'
                  }`}
                >
                  {/* Day Header Strip */}
                  <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-subtle)]/45">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <h2 className="text-sm font-bold text-[var(--text-primary)] whitespace-nowrap">
                        {day.weekdayName}
                      </h2>
                      <span className="text-xs text-[var(--text-muted)] tabular-nums truncate">
                        {day.shortLabel}
                      </span>
                      {isTodayDay && (
                        <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                          · اليوم
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenAddForDay(day.isoDate)}
                      aria-disabled={dayAddBlocked}
                      aria-label={`إضافة التزام ليوم ${day.weekdayName}`}
                      title={dayAddBlocked ? 'الصفحة ممتلئة' : `إضافة التزام ليوم ${day.weekdayName}`}
                      className={`min-h-[40px] min-w-[40px] -my-1 -me-1 inline-flex items-center justify-center rounded-xl transition-all cursor-pointer shrink-0 ${
                        dayAddBlocked
                          ? 'text-[var(--text-muted)] opacity-45 hover:opacity-70'
                          : 'text-blue-600 dark:text-blue-400 hover:bg-blue-600/10 dark:hover:bg-blue-500/15 active:scale-95'
                      }`}
                    >
                      <Plus className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Day Commitments List or Empty State */}
                  {items.length === 0 ? (
                    <div className="px-3.5 py-3 text-xs text-[var(--text-muted)]">
                      لا توجد التزامات
                    </div>
                  ) : (
                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {items.map((item) => {
                        const militaryTime = formatMilitaryTimeArabic(item.commitment_time);
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(item)}
                              className="w-full min-h-[48px] px-3.5 py-2.5 text-start flex items-center justify-between gap-3 hover:bg-[var(--bg-subtle)]/65 active:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                            >
                              <span className="flex-1 min-w-0 text-sm font-medium text-[var(--text-primary)] leading-relaxed break-words">
                                {item.title}
                              </span>
                              <span
                                className={`shrink-0 text-sm tabular-nums ${
                                  militaryTime
                                    ? 'font-bold text-blue-600 dark:text-blue-300'
                                    : 'text-xs font-medium text-[var(--text-muted)]'
                                }`}
                              >
                                {militaryTime ? <bdi dir="ltr">{militaryTime}</bdi> : '—'}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* =====================================================================
          ADD / EDIT BOTTOM SHEET (MOBILE) / MODAL (DESKTOP)
         ===================================================================== */}
      <WeeklyCommitmentFormSheet
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditingItem(null);
        }}
        weekDays={weekDays}
        initialDate={formInitialDate}
        editingItem={editingItem}
        saving={createMutation.isPending || updateMutation.isPending}
        deleting={deleteMutation.isPending}
        wouldOverflowForDate={wouldOverflowForDate}
        onSave={handleSave}
        onDelete={(item) => deleteMutation.mutate(item.id)}
      />

      {/* =====================================================================
          PRINT PREVIEW MODAL (EXACT SCALED A4 PAGE + "حفظ PDF" + "طباعة")
         ===================================================================== */}
      <WeeklyCommitmentsPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        weekStartSaturday={weekStart}
        dayGroups={dayGroups}
        totalRows={totalRows}
        balancedRowHeightPx={measurement.balancedRowHeightPx}
        savingPdf={savingPdf}
        onDownloadPdf={() => void handleDownloadPdf()}
        onPrint={handlePrint}
      />

      {/* =====================================================================
          OFF-SCREEN EXACT A4 MEASURER (computes true page capacity & row fill)
         ===================================================================== */}
      <div
        aria-hidden="true"
        className="no-print"
        style={{
          position: 'fixed',
          top: 0,
          left: '-99999px',
          visibility: 'hidden',
          pointerEvents: 'none',
          zIndex: -1,
        }}
      >
        <WeeklyCommitmentsPrintPage
          weekStartSaturday={weekStart}
          dayGroups={dayGroups}
          totalRows={totalRows}
          mode="measure"
          innerRef={measureInnerRef}
          headerRef={measureHeaderRef}
          theadRef={measureTheadRef}
          tbodyRef={measureTbodyRef}
        />
        {/* Single-line added-row height probe using exact same table CSS at fixed 19pt/20pt */}
        <table className="weekly-a4-table weekly-a4-table--measure" style={{ width: '190mm' }}>
          <colgroup>
            <col style={{ width: '22%' }} />
            <col style={{ width: '62%' }} />
            <col style={{ width: '16%' }} />
          </colgroup>
          <tbody>
            <tr ref={singleRowProbeRef} className="weekly-a4-row-day-cont">
              <td />
              <td className="weekly-a4-title-cell">التزام تجريبي من سطر واحد</td>
              <td className="weekly-a4-time-cell">١٤٠٠</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* =====================================================================
          DEDICATED PRINT-ONLY ONE-PAGE A4 DOCUMENT (Portaled to document.body)
         ===================================================================== */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="print-only weekly-print-portal">
            <WeeklyCommitmentsPrintPage
              weekStartSaturday={weekStart}
              dayGroups={dayGroups}
              totalRows={totalRows}
              mode="full"
              balancedRowHeightPx={measurement.balancedRowHeightPx}
            />
          </div>,
          document.body
        )}
    </>
  );
}
