import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Loader2,
  Pencil,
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
  DEFAULT_WEEKLY_PDF_OPTIONS,
  WEEKLY_PDF_TEMPLATES,
  WeeklyCommitmentsPrintPage,
  computeBalancedRowHeightPx,
  type WeeklyPdfOptions,
  type WeeklyPdfTemplateId,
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

const PDF_OPTIONS_STORAGE_KEY = 'agenda-weekly-pdf-options';

function readStoredPdfOptions(): WeeklyPdfOptions {
  if (typeof window === 'undefined') return DEFAULT_WEEKLY_PDF_OPTIONS;
  try {
    const raw = localStorage.getItem(PDF_OPTIONS_STORAGE_KEY);
    if (!raw) return DEFAULT_WEEKLY_PDF_OPTIONS;
    const parsed = JSON.parse(raw) as Partial<WeeklyPdfOptions>;
    return {
      textAlign: parsed.textAlign === 'right' ? 'right' : 'center',
      fontSize:
        parsed.fontSize === 'compact' || parsed.fontSize === 'large' ? parsed.fontSize : 'normal',
      lineSpacing:
        parsed.lineSpacing === 'tight' || parsed.lineSpacing === 'relaxed'
          ? parsed.lineSpacing
          : 'normal',
      showBlankRows: typeof parsed.showBlankRows === 'boolean' ? parsed.showBlankRows : true,
    };
  } catch {
    return DEFAULT_WEEKLY_PDF_OPTIONS;
  }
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

  // Selected ink-saving PDF template (1–4)
  const [pdfTemplate, setPdfTemplate] = useState<WeeklyPdfTemplateId>(() => {
    if (typeof window === 'undefined') return 'framed';
    const saved = localStorage.getItem('agenda-weekly-pdf-template');
    if (saved === 'classic' || saved === 'editorial' || saved === 'strips' || saved === 'framed') {
      return saved;
    }
    return 'framed';
  });

  // Live PDF text formatting options (alignment, font size, line spacing, blank rows)
  const [pdfOptions, setPdfOptions] = useState<WeeklyPdfOptions>(readStoredPdfOptions);

  const handleSelectPdfTemplate = useCallback((next: WeeklyPdfTemplateId) => {
    setPdfTemplate(next);
    try {
      localStorage.setItem('agenda-weekly-pdf-template', next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleUpdatePdfOptions = useCallback((patch: Partial<WeeklyPdfOptions>) => {
    setPdfOptions((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PDF_OPTIONS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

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
  const measureTbodyRef = useRef<HTMLElement | null>(null);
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
    staleTime: 5 * 60_000,
    gcTime: 15 * 60_000,
    placeholderData: keepPreviousData,
  });

  // Background-prefetch previous & next weeks so week switching is instant (0ms)
  useEffect(() => {
    if (!userId) return;
    const prevStart = shiftIsoDate(weekStart, -7);
    const nextStart = shiftIsoDate(weekStart, 7);

    const timer = window.setTimeout(() => {
      void qc.prefetchQuery({
        queryKey: ['weekly-commitments', userId, prevStart] as const,
        queryFn: () => api.getWeeklyCommitments(prevStart, getWeekEndFriday(prevStart)),
        staleTime: 5 * 60_000,
      });
      void qc.prefetchQuery({
        queryKey: ['weekly-commitments', userId, nextStart] as const,
        queryFn: () => api.getWeeklyCommitments(nextStart, getWeekEndFriday(nextStart)),
        staleTime: 5 * 60_000,
      });
    }, 120);

    return () => window.clearTimeout(timer);
  }, [qc, userId, weekStart]);

  // While showing previous week's placeholder during an uncached fetch, don't flash wrong week's items
  const commitments = commitmentsQuery.isPlaceholderData ? [] : (commitmentsQuery.data ?? []);
  const isSwitchingWeek = commitmentsQuery.isFetching && commitmentsQuery.isPlaceholderData;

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

    const innerStyle = window.getComputedStyle(innerEl);
    const padTop = Number.parseFloat(innerStyle.paddingTop) || 0;
    const padBottom = Number.parseFloat(innerStyle.paddingBottom) || 0;
    const borderTop = Number.parseFloat(innerStyle.borderTopWidth) || 0;
    const borderBottom = Number.parseFloat(innerStyle.borderBottomWidth) || 0;
    const innerUsableHeight =
      innerEl.getBoundingClientRect().height - padTop - padBottom - borderTop - borderBottom;

    const headerStyle = window.getComputedStyle(headerEl);
    const headerMarginBottom = Number.parseFloat(headerStyle.marginBottom) || 0;
    const headerTotalHeight = headerEl.getBoundingClientRect().height + headerMarginBottom;
    const theadHeight = theadEl.getBoundingClientRect().height;

    const closingRuleEl = innerEl.querySelector<HTMLElement>('.weekly-a4-closing-double-rule');
    const closingRuleHeight = closingRuleEl
      ? closingRuleEl.getBoundingClientRect().height +
        (Number.parseFloat(window.getComputedStyle(closingRuleEl).marginTop) || 0)
      : 0;

    // Account for outer wrapper padding/borders or inter-card gaps in 'strips' template
    let extraChromeHeight = 5;
    if (pdfTemplate === 'strips') {
      const stripsBodyStyle = window.getComputedStyle(tbodyEl);
      const cardGap = Number.parseFloat(stripsBodyStyle.rowGap || stripsBodyStyle.gap) || 8;
      const stripsHeadEl = innerEl.querySelector<HTMLElement>('.weekly-a4-strips-head');
      const headMarginBottom = stripsHeadEl
        ? Number.parseFloat(window.getComputedStyle(stripsHeadEl).marginBottom) || 0
        : 0;
      const cards = tbodyEl.querySelectorAll<HTMLElement>('.weekly-a4-strip-card');
      const cardBorders = Array.from(cards).reduce((sum, card) => {
        const cs = window.getComputedStyle(card);
        return (
          sum +
          (Number.parseFloat(cs.borderTopWidth) || 0) +
          (Number.parseFloat(cs.borderBottomWidth) || 0)
        );
      }, 0);
      extraChromeHeight =
        headMarginBottom + Math.max(0, cards.length - 1) * cardGap + cardBorders + 6;
    } else if (pdfTemplate === 'classic') {
      const wrapEl = innerEl.querySelector<HTMLElement>('.weekly-a4-table-wrap');
      if (wrapEl) {
        const ws = window.getComputedStyle(wrapEl);
        extraChromeHeight =
          (Number.parseFloat(ws.paddingTop) || 0) +
          (Number.parseFloat(ws.paddingBottom) || 0) +
          (Number.parseFloat(ws.borderTopWidth) || 0) +
          (Number.parseFloat(ws.borderBottomWidth) || 0) +
          4;
      }
    }

    const availableBodyHeight = Math.max(
      0,
      innerUsableHeight - headerTotalHeight - theadHeight - closingRuleHeight - extraChromeHeight
    );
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
  }, [totalRows, pdfTemplate]);

  // Defer measurement slightly when switching weeks so the UI paints immediately without blocking
  useLayoutEffect(() => {
    if (isSwitchingWeek) return;
    const rafId = window.requestAnimationFrame(() => {
      measureRenderedA4();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [measureRenderedA4, dayGroups, weekStart, pdfTemplate, pdfOptions, isSwitchingWeek]);

  // Re-measure once web fonts finish loading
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
        const deltaRows = targetGroup.items.length === 0 ? 0 : 1;
        if (deltaRows === 0) return measurement.isOverflowing;
        return measurement.remainingExtraRows < deltaRows;
      }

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

  const isPageFull = measurement.remainingExtraRows <= 0;
  const isCompletelyFull = isPageFull && dayGroups.every((g) => g.items.length > 0);

  // Optimistic Mutations for instant responsiveness
  const createMutation = useMutation({
    mutationFn: (payload: {
      commitment_date: string;
      commitment_time: string | null;
      title: string;
    }) => api.createWeeklyCommitment(payload),
    onMutate: async (payload) => {
      await qc.cancelQueries({ queryKey });
      const previous = qc.getQueryData<WeeklyCommitment[]>(queryKey);
      const tempId = `temp-wc-${Date.now()}`;
      const nowIso = new Date().toISOString();

      setFormOpen(false);
      setEditingItem(null);

      const optimisticItem: WeeklyCommitment = {
        id: tempId,
        commitment_date: payload.commitment_date,
        commitment_time: payload.commitment_time,
        title: payload.title.replace(/\r\n/g, '\n').trim(),
        created_by: userId,
        created_at: nowIso,
        updated_by: userId,
        updated_at: nowIso,
      };
      qc.setQueryData<WeeklyCommitment[]>(queryKey, (curr = []) => [...curr, optimisticItem]);
      return { previous, tempId };
    },
    onSuccess: (created, _vars, ctx) => {
      qc.setQueryData<WeeklyCommitment[]>(queryKey, (curr = []) =>
        curr.map((item) => (item.id === ctx?.tempId ? created : item))
      );
      toast.success('تم إضافة الالتزام.');
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        qc.setQueryData(queryKey, ctx.previous);
      }
      toast.error(err instanceof Error ? err.message : 'تعذر إضافة الالتزام.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey });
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
    onMutate: async (payload) => {
      await qc.cancelQueries({ queryKey });
      const previous = qc.getQueryData<WeeklyCommitment[]>(queryKey);
      setFormOpen(false);
      setEditingItem(null);
      qc.setQueryData<WeeklyCommitment[]>(queryKey, (curr = []) =>
        curr.map((item) =>
          item.id === payload.id
            ? {
                ...item,
                commitment_date: payload.commitment_date,
                commitment_time: payload.commitment_time,
                title: payload.title.replace(/\r\n/g, '\n').trim(),
                updated_at: new Date().toISOString(),
              }
            : item
        )
      );
      return { previous };
    },
    onSuccess: (updated) => {
      qc.setQueryData<WeeklyCommitment[]>(queryKey, (curr = []) =>
        curr.map((item) => (item.id === updated.id ? updated : item))
      );
      toast.success('تم تحديث الالتزام.');
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        qc.setQueryData(queryKey, ctx.previous);
      }
      toast.error(err instanceof Error ? err.message : 'تعذر تحديث الالتزام.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteWeeklyCommitment(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey });
      const previous = qc.getQueryData<WeeklyCommitment[]>(queryKey);
      setFormOpen(false);
      setEditingItem(null);
      qc.setQueryData<WeeklyCommitment[]>(queryKey, (curr = []) =>
        curr.filter((item) => item.id !== id)
      );
      return { previous };
    },
    onSuccess: () => {
      toast.success('تم حذف الالتزام.');
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous !== undefined) {
        qc.setQueryData(queryKey, ctx.previous);
      }
      toast.error(err instanceof Error ? err.message : 'تعذر حذف الالتزام.');
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey });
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
      const { fileName } = await downloadWeeklyCommitmentsPdf(
        weekStart,
        dayGroups,
        pdfTemplate,
        pdfOptions
      );
      toast.success(`تم حفظ الملف: ${fileName}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF.';
      toast.error(message);
    } finally {
      setSavingPdf(false);
    }
  }, [dayGroups, pdfOptions, pdfTemplate, savingPdf, weekStart]);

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
    window.print();
    window.setTimeout(restore, 3000);
  }, [weekStart]);

  const isCurrentWeek = weekStart === currentWeekStart;
  const weekRangeLabel = formatWeekRangeLabel(weekStart);
  const activeTemplateMeta =
    WEEKLY_PDF_TEMPLATES.find((t) => t.id === pdfTemplate) ?? WEEKLY_PDF_TEMPLATES[0];

  return (
    <>
      {/* =====================================================================
          INTERACTIVE ENTRY SCREEN (hidden during print)
         ===================================================================== */}
      <section aria-label="جدول الالتزامات الأسبوعية" className="space-y-4 no-print">
        {/* Header & Week Switcher Card */}
        <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <CalendarRange className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] truncate">
                  جدول الالتزامات الأسبوعية
                </h1>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)] tabular-nums">
                <span
                  className={
                    isPageFull
                      ? 'font-bold text-amber-700 dark:text-amber-300'
                      : 'font-medium'
                  }
                >
                  {toArabicDigits(totalRows)} / {toArabicDigits(measurement.capacityRows)} صف في صفحة A4
                </span>
                <span aria-hidden="true">·</span>
                <span>تصميم PDF: {activeTemplateMeta.num}. {activeTemplateMeta.label}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>معاينة وتصاميم PDF (٤)</span>
            </button>
          </div>

          {/* Week Navigator */}
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-subtle)]/75 border border-[var(--border-default)] p-1.5">
            <button
              type="button"
              onClick={() => setWeekStart((prev) => shiftIsoDate(prev, -7))}
              aria-label="الأسبوع السابق"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] active:scale-95 transition-all cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="flex-1 min-w-0 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2.5 text-center px-1">
              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[var(--text-primary)] tabular-nums truncate">
                {isSwitchingWeek && (
                  <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                )}
                <span>{weekRangeLabel}</span>
              </span>
              {!isCurrentWeek && (
                <button
                  type="button"
                  onClick={() => setWeekStart(currentWeekStart)}
                  className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
                >
                  الأسبوع الحالي
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setWeekStart((prev) => shiftIsoDate(prev, 7))}
              aria-label="الأسبوع التالي"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] active:scale-95 transition-all cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          {isPageFull && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-500/12 border border-amber-200 dark:border-amber-500/30 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
              {isCompletelyFull
                ? 'اكتملت سعة صفحة A4 الواحدة لهذا الأسبوع. يمكنك تعديل أو حذف التزام لإضافة آخر.'
                : 'اكتملت الصفوف الإضافية في صفحة A4 — يمكنك الإضافة فقط في الأيام الفارغة حالياً.'}
            </div>
          )}
        </div>

        {/* Loading / Error / 7 Day Cards (Saturday to Friday) */}
        {commitmentsQuery.isLoading && !commitmentsQuery.isPlaceholderData ? (
          <SkeletonCards count={4} />
        ) : commitmentsQuery.isError ? (
          <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] p-6 text-center space-y-3">
            <div className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400">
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
          <div
            className={`space-y-2.5 transition-opacity duration-150 ${
              isSwitchingWeek ? 'opacity-65' : 'opacity-100'
            }`}
          >
            {dayGroups.map((group) => {
              const isToday = group.day.isoDate === calendarToday;
              const disabledAdd = wouldOverflowForDate(group.day.isoDate, null);

              return (
                <article
                  key={group.day.isoDate}
                  className={`rounded-2xl bg-[var(--bg-surface)] border surface-card overflow-hidden transition-colors ${
                    isToday
                      ? 'border-blue-400/85 dark:border-blue-500/55 ring-1 ring-blue-500/20'
                      : 'border-[var(--border-default)]'
                  }`}
                >
                  {/* Day Card Header */}
                  <div
                    className={`px-4 py-3 flex items-center justify-between gap-2 border-b ${
                      isToday
                        ? 'bg-blue-50/75 dark:bg-blue-500/12 border-blue-200/70 dark:border-blue-500/25'
                        : 'bg-[var(--bg-subtle)]/55 border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
                        {group.day.weekdayName}
                      </h2>
                      <span className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                        {group.day.slashDate}
                      </span>
                      {isToday && (
                        <span className="text-[11px] font-bold text-blue-700 dark:text-blue-300">
                          · اليوم
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={disabledAdd}
                      onClick={() => handleOpenAddForDay(group.day.isoDate)}
                      aria-label={`إضافة التزام ليوم ${group.day.weekdayName}`}
                      className="min-h-[38px] px-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-blue-50 dark:hover:bg-blue-500/15 hover:border-blue-300 dark:hover:border-blue-500/40 text-xs font-bold text-blue-700 dark:text-blue-300 inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>إضافة</span>
                    </button>
                  </div>

                  {/* Commitments List for Day */}
                  {group.items.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-[var(--text-muted)]">
                      {isSwitchingWeek ? 'جاري تحميل التزامات الأسبوع...' : 'لا توجد التزامات مسجلة لهذا اليوم'}
                    </div>
                  ) : (
                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {group.items.map((item) => {
                        const timeStr = formatMilitaryTimeArabic(item.commitment_time);
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(item)}
                              className="w-full px-4 py-3 text-right hover:bg-[var(--bg-subtle)]/65 active:bg-[var(--bg-subtle)] transition-colors flex items-center justify-between gap-3 cursor-pointer group"
                            >
                              <span className="text-sm font-semibold text-[var(--text-primary)] leading-relaxed whitespace-pre-line break-words flex-1 min-w-0">
                                {item.title}
                              </span>

                              <span className="flex items-center gap-2 shrink-0">
                                {timeStr && (
                                  <span className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 dark:text-blue-300 tabular-nums">
                                    <Clock className="w-3.5 h-3.5 opacity-75" aria-hidden="true" />
                                    <bdi dir="ltr">{timeStr}</bdi>
                                  </span>
                                )}
                                <Pencil
                                  className="w-3.5 h-3.5 text-[var(--text-muted)] opacity-60 group-hover:opacity-100 transition-opacity"
                                  aria-hidden="true"
                                />
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </article>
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
          PRINT PREVIEW MODAL (4 INK-SAVING A4 PDF TEMPLATES + FORMATTING OPTIONS)
         ===================================================================== */}
      <WeeklyCommitmentsPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        weekStartSaturday={weekStart}
        dayGroups={dayGroups}
        totalRows={totalRows}
        balancedRowHeightPx={measurement.balancedRowHeightPx}
        savingPdf={savingPdf}
        template={pdfTemplate}
        pdfOptions={pdfOptions}
        onSelectTemplate={handleSelectPdfTemplate}
        onUpdatePdfOptions={handleUpdatePdfOptions}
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
          template={pdfTemplate}
          pdfOptions={pdfOptions}
          mode="measure"
          innerRef={measureInnerRef}
          headerRef={measureHeaderRef}
          theadRef={measureTheadRef}
          tbodyRef={measureTbodyRef}
        />
        {/* Single-line added-row height probe */}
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
              template={pdfTemplate}
              pdfOptions={pdfOptions}
              mode="full"
              balancedRowHeightPx={measurement.balancedRowHeightPx}
            />
          </div>,
          document.body
        )}
    </>
  );
}
