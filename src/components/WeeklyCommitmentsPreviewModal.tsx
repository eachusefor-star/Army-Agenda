import { FileDown, Loader2, Printer, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { formatPdfFileName, type WeekDayGroup } from '../shared/weeklyCommitments';
import { WeeklyCommitmentsPrintPage } from './WeeklyCommitmentsPrintPage';

interface WeeklyCommitmentsPreviewModalProps {
  open: boolean;
  onClose: () => void;
  weekStartSaturday: string;
  dayGroups: WeekDayGroup[];
  totalRows: number;
  balancedRowHeightPx: number | null;
  savingPdf: boolean;
  onDownloadPdf: () => void;
  onPrint: () => void;
}

// Exact A4 portrait CSS dimensions at 96 DPI (210mm x 297mm)
const A4_WIDTH_PX = 793.7;
const A4_HEIGHT_PX = 1122.5;

export function WeeklyCommitmentsPreviewModal({
  open,
  onClose,
  weekStartSaturday,
  dayGroups,
  totalRows,
  balancedRowHeightPx,
  savingPdf,
  onDownloadPdf,
  onPrint,
}: WeeklyCommitmentsPreviewModalProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.45);

  const suggestedFileName = `${formatPdfFileName(weekStartSaturday)}.pdf`;

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const updateScale = () => {
      const el = stageRef.current;
      if (!el) return;
      const availableWidth = Math.max(240, el.clientWidth - 24);
      // Cap at 1.0 on large desktops; scale proportionally down on mobile (e.g. 360px)
      const nextScale = Math.min(1, availableWidth / A4_WIDTH_PX);
      setScale(Number(nextScale.toFixed(4)));
    };

    updateScale();
    const ro = new ResizeObserver(updateScale);
    if (stageRef.current) {
      ro.observe(stageRef.current);
    }

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      ro.disconnect();
    };
  }, [open, onClose]);

  const scaledWidth = Math.round(A4_WIDTH_PX * scale);
  const scaledHeight = Math.round(A4_HEIGHT_PX * scale);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-slate-950/85 backdrop-blur-sm no-print"
          role="dialog"
          aria-modal="true"
          aria-label="معاينة طباعة جدول الالتزامات الأسبوعية"
        >
          {/* Top Action Bar */}
          <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-default)] px-3 sm:px-5 py-2.5 pt-safe">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)] truncate">
                  معاينة صفحة PDF (A4)
                </h2>
                <p className="text-[11px] text-[var(--text-muted)] truncate tabular-nums">
                  {suggestedFileName}
                </p>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  disabled={savingPdf}
                  onClick={onDownloadPdf}
                  className="min-h-[44px] px-3.5 sm:px-4 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {savingPdf ? (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <FileDown className="w-4 h-4 shrink-0" />
                  )}
                  <span>{savingPdf ? 'جاري التجهيز...' : 'حفظ PDF'}</span>
                </button>

                <button
                  type="button"
                  onClick={onPrint}
                  aria-label="طباعة مباشرة"
                  title="طباعة مباشرة"
                  className="min-h-[44px] min-w-[44px] sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer text-xs font-bold"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">طباعة</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="إغلاق المعاينة"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>

          {/* Scrollable Scaled A4 Paper Stage */}
          <div
            ref={stageRef}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-4 sm:py-6 flex flex-col items-center"
          >
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              transition={{ duration: 0.18 }}
              style={{
                width: `${scaledWidth}px`,
                height: `${scaledHeight}px`,
              }}
              className="relative shrink-0 rounded-lg shadow-2xl ring-1 ring-black/20 overflow-hidden bg-white"
            >
              <div
                style={{
                  width: `${A4_WIDTH_PX}px`,
                  height: `${A4_HEIGHT_PX}px`,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top right',
                }}
              >
                <WeeklyCommitmentsPrintPage
                  weekStartSaturday={weekStartSaturday}
                  dayGroups={dayGroups}
                  totalRows={totalRows}
                  mode="full"
                  balancedRowHeightPx={balancedRowHeightPx}
                />
              </div>
            </motion.div>

            <p className="mt-3 pb-safe text-[11px] text-slate-300 text-center">
              صفحة A4 عمودية واحدة · اضغط «حفظ PDF» لتنزيل الملف مباشرة أو «طباعة» للطباعة الفورية
            </p>
          </div>
        </div>
      )}
    </AnimatePresence>
  );
}
