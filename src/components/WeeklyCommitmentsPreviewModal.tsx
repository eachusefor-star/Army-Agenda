import {
  AlignCenter,
  AlignRight,
  FileDown,
  Loader2,
  Printer,
  Rows3,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { formatPdfFileName, type WeekDayGroup } from '../shared/weeklyCommitments';
import {
  WEEKLY_PDF_TEMPLATES,
  WeeklyCommitmentsPrintPage,
  type WeeklyPdfFontSize,
  type WeeklyPdfLineSpacing,
  type WeeklyPdfOptions,
  type WeeklyPdfTemplateId,
} from './WeeklyCommitmentsPrintPage';

interface WeeklyCommitmentsPreviewModalProps {
  open: boolean;
  onClose: () => void;
  weekStartSaturday: string;
  dayGroups: WeekDayGroup[];
  totalRows: number;
  balancedRowHeightPx: number | null;
  savingPdf: boolean;
  template: WeeklyPdfTemplateId;
  pdfOptions: WeeklyPdfOptions;
  onSelectTemplate: (next: WeeklyPdfTemplateId) => void;
  onUpdatePdfOptions: (patch: Partial<WeeklyPdfOptions>) => void;
  onDownloadPdf: () => void;
  onPrint: () => void;
}

// Exact A4 portrait CSS dimensions at 96 DPI (210mm x 297mm)
const A4_WIDTH_PX = 793.7;
const A4_HEIGHT_PX = 1122.5;

const FONT_SIZE_CHOICES: Array<{ id: WeeklyPdfFontSize; label: string }> = [
  { id: 'compact', label: 'صغير' },
  { id: 'normal', label: 'متوسط' },
  { id: 'large', label: 'كبير' },
];

const LINE_SPACING_CHOICES: Array<{ id: WeeklyPdfLineSpacing; label: string }> = [
  { id: 'tight', label: 'متقارب' },
  { id: 'normal', label: 'متوازن' },
  { id: 'relaxed', label: 'واسع' },
];

export function WeeklyCommitmentsPreviewModal({
  open,
  onClose,
  weekStartSaturday,
  dayGroups,
  totalRows,
  balancedRowHeightPx,
  savingPdf,
  template,
  pdfOptions,
  onSelectTemplate,
  onUpdatePdfOptions,
  onDownloadPdf,
  onPrint,
}: WeeklyCommitmentsPreviewModalProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.45);
  const [optionsExpanded, setOptionsExpanded] = useState(true);

  const suggestedFileName = `${formatPdfFileName(weekStartSaturday)}.pdf`;
  const activeTemplateMeta =
    WEEKLY_PDF_TEMPLATES.find((t) => t.id === template) ?? WEEKLY_PDF_TEMPLATES[0];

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
          className="fixed inset-0 z-50 flex flex-col bg-slate-950/88 backdrop-blur-sm no-print"
          role="dialog"
          aria-modal="true"
          aria-label="معاينة طباعة جدول الالتزامات الأسبوعية"
        >
          {/* Top Action Bar + 4 Ink-Saving PDF Template Switcher + Text Formatting Controls */}
          <div className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-default)] px-3 sm:px-5 py-2.5 pt-safe space-y-2">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)] truncate">
                  معاينة وتصاميم PDF (A4)
                </h2>
                <p className="text-[11px] text-[var(--text-muted)] truncate tabular-nums">
                  {suggestedFileName}
                </p>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setOptionsExpanded((prev) => !prev)}
                  aria-expanded={optionsExpanded}
                  aria-label="خيارات تنسيق النص"
                  title="خيارات تنسيق النص"
                  className={`min-h-[42px] px-2.5 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    optionsExpanded
                      ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-300 dark:border-blue-500/40 text-blue-700 dark:text-blue-300'
                      : 'border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <SlidersHorizontal className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">التنسيق</span>
                </button>

                <button
                  type="button"
                  disabled={savingPdf}
                  onClick={onDownloadPdf}
                  className="min-h-[42px] px-3.5 sm:px-4 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-sm shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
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
                  className="min-h-[42px] min-w-[42px] sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer text-xs font-bold"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">طباعة</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="إغلاق المعاينة"
                  className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* 4 Ink-Saving PDF Design Tabs */}
            <div className="max-w-4xl mx-auto space-y-1.5">
              <div
                className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
                role="tablist"
                aria-label="اختيار تصميم ملف PDF"
              >
                {WEEKLY_PDF_TEMPLATES.map((item) => {
                  const active = template === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onSelectTemplate(item.id)}
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer whitespace-nowrap truncate ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white shadow-xs'
                          : 'bg-[var(--bg-subtle)]/80 text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)] hover:border-slate-400 dark:hover:border-slate-500'
                      }`}
                    >
                      {item.num}. {item.label}
                    </button>
                  );
                })}
              </div>

              {/* Compact Live Text Formatting & Layout Bar */}
              {optionsExpanded && (
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border-subtle)] text-[11px]">
                  {/* Alignment */}
                  <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-0.5">
                    <button
                      type="button"
                      aria-pressed={pdfOptions.textAlign === 'center'}
                      onClick={() => onUpdatePdfOptions({ textAlign: 'center' })}
                      className={`min-h-[30px] px-2 rounded-md font-bold inline-flex items-center gap-1 transition-all cursor-pointer ${
                        pdfOptions.textAlign === 'center'
                          ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <AlignCenter className="w-3.5 h-3.5" />
                      <span>في المنتصف</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={pdfOptions.textAlign === 'right'}
                      onClick={() => onUpdatePdfOptions({ textAlign: 'right' })}
                      className={`min-h-[30px] px-2 rounded-md font-bold inline-flex items-center gap-1 transition-all cursor-pointer ${
                        pdfOptions.textAlign === 'right'
                          ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <AlignRight className="w-3.5 h-3.5" />
                      <span>يمين</span>
                    </button>
                  </div>

                  {/* Font Size */}
                  <div
                    className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-0.5"
                    role="group"
                    aria-label="حجم الخط"
                  >
                    <span className="px-1.5 text-[10px] font-semibold text-[var(--text-muted)]">
                      الخط:
                    </span>
                    {FONT_SIZE_CHOICES.map((choice) => {
                      const active = pdfOptions.fontSize === choice.id;
                      return (
                        <button
                          key={choice.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onUpdatePdfOptions({ fontSize: choice.id })}
                          className={`min-h-[30px] px-2 rounded-md font-bold transition-all cursor-pointer ${
                            active
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {choice.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Line Spacing */}
                  <div
                    className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-default)] p-0.5"
                    role="group"
                    aria-label="تباعد الأسطر"
                  >
                    <span className="px-1.5 text-[10px] font-semibold text-[var(--text-muted)]">
                      التباعد:
                    </span>
                    {LINE_SPACING_CHOICES.map((choice) => {
                      const active = pdfOptions.lineSpacing === choice.id;
                      return (
                        <button
                          key={choice.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onUpdatePdfOptions({ lineSpacing: choice.id })}
                          className={`min-h-[30px] px-2 rounded-md font-bold transition-all cursor-pointer ${
                            active
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {choice.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Blank Writing Rows toggle (for Template 4 official schedule) */}
                  {template === 'framed' && (
                    <button
                      type="button"
                      aria-pressed={pdfOptions.showBlankRows}
                      onClick={() =>
                        onUpdatePdfOptions({ showBlankRows: !pdfOptions.showBlankRows })
                      }
                      className={`min-h-[32px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                        pdfOptions.showBlankRows
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-300'
                          : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Rows3 className="w-3.5 h-3.5" />
                      <span>صفوف فارغة: {pdfOptions.showBlankRows ? 'مفعّل' : 'مغلق'}</span>
                    </button>
                  )}
                </div>
              )}

              <p className="text-[11px] text-[var(--text-muted)] truncate">
                {activeTemplateMeta.shortDesc}
              </p>
            </div>
          </div>

          {/* Scrollable Scaled A4 Paper Stage */}
          <div
            ref={stageRef}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-4 sm:py-6 flex flex-col items-center"
          >
            <motion.div
              key={`${template}-${pdfOptions.textAlign}-${pdfOptions.fontSize}-${pdfOptions.lineSpacing}-${pdfOptions.showBlankRows}`}
              initial={{ opacity: 0.82 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.14 }}
              style={{
                width: `${scaledWidth}px`,
                height: `${scaledHeight}px`,
              }}
              className="relative shrink-0 rounded-md shadow-2xl ring-1 ring-black/25 overflow-hidden bg-white"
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
                  template={template}
                  pdfOptions={pdfOptions}
                  mode="full"
                  balancedRowHeightPx={balancedRowHeightPx}
                />
              </div>
            </motion.div>

            <p className="mt-3 pb-safe text-[11px] text-slate-300 text-center">
              تُحفظ سطور Enter بنفس ترتيبها تلقائياً · يمكنك ضبط المحاذاة وحجم الخط وتباعد الأسطر قبل حفظ PDF
            </p>
          </div>
        </div>
      )}
    </AnimatePresence>
  );
}
