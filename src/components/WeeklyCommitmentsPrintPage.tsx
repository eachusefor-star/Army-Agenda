import type { RefObject } from 'react';
import type { WeeklyCommitment } from '../shared/types';
import {
  formatMilitaryTimeArabic,
  formatPdfPeriodLine,
  type WeekDayGroup,
} from '../shared/weeklyCommitments';

export type WeeklyPdfTemplateId = 'classic' | 'editorial' | 'strips' | 'framed';
export type WeeklyPdfTextAlign = 'center' | 'right';
export type WeeklyPdfFontSize = 'compact' | 'normal' | 'large';
export type WeeklyPdfLineSpacing = 'tight' | 'normal' | 'relaxed';

export interface WeeklyPdfOptions {
  textAlign: WeeklyPdfTextAlign;
  fontSize: WeeklyPdfFontSize;
  lineSpacing: WeeklyPdfLineSpacing;
  showBlankRows: boolean;
}

export const DEFAULT_WEEKLY_PDF_OPTIONS: WeeklyPdfOptions = {
  textAlign: 'center',
  fontSize: 'normal',
  lineSpacing: 'normal',
  showBlankRows: true,
};

export const WEEKLY_PDF_TEMPLATES: Array<{
  id: WeeklyPdfTemplateId;
  num: string;
  label: string;
  shortDesc: string;
}> = [
  {
    id: 'classic',
    num: '١',
    label: 'الإطار المزدوج',
    shortDesc: 'إطار خارجي مزدوج رسمي وتقفيلة سفلية بالخطين المزدوجين على ورق أبيض صافٍ موفّر للحبر.',
  },
  {
    id: 'editorial',
    num: '٢',
    label: 'اللوحة الملكية',
    shortDesc: 'ترويسة بزوايا معمارية وجدول بحواف مستديرة ناعمة مع إطار أنيق يبرز كل توقيت بدون أي تعبئة.',
  },
  {
    id: 'strips',
    num: '٣',
    label: 'البطاقات اليومية',
    shortDesc: 'سبع بطاقات يومية منفصلة بحدود سوداء حادة وفاصل مزدوج لليوم لسهولة القراءة والطباعة الموفّرة.',
  },
  {
    id: 'framed',
    num: '٤',
    label: 'الجدول الرسمي',
    shortDesc: 'الجدول الرسمي بالخطوط المزدوجة بين الأيام والأعمدة وترويسة مسطّرة وصفوف منظّمة للطباعة المباشرة.',
  },
];

export interface ExpandedDaySlots {
  group: WeekDayGroup;
  /** Real commitment items followed by optional null entries representing ruled blank rows */
  slots: Array<WeeklyCommitment | null>;
}

/**
 * Computes the exact visual row slots per day for both HTML Print/Preview and 240-DPI Canvas PDF.
 * When `includeBlankRows` is enabled, inserts balanced blank writing rows (matching the formal
 * Word schedule style) while staying safely within 1 single A4 page (<= 19 total rows).
 */
export function expandDayGroupsForPdf(
  dayGroups: WeekDayGroup[],
  includeBlankRows: boolean
): {
  days: ExpandedDaySlots[];
  totalVisualRows: number;
} {
  const counts = dayGroups.map((g) => Math.max(1, g.items.length));
  let total = counts.reduce((sum, n) => sum + n, 0);

  if (includeBlankRows) {
    const MAX_BLANK_EXPANDED_ROWS = 19;

    // Pass 1: Ensure every day has at least 2 rows if space allows
    for (let i = 0; i < dayGroups.length; i += 1) {
      if (counts[i] < 2 && total < MAX_BLANK_EXPANDED_ROWS) {
        const add = Math.min(2 - counts[i], MAX_BLANK_EXPANDED_ROWS - total);
        counts[i] += add;
        total += add;
      }
    }

    // Pass 2: Add 1 extra writing row for days with 1–2 commitments (up to 3 rows) when room remains
    for (let i = 0; i < dayGroups.length; i += 1) {
      const realCount = dayGroups[i].items.length;
      if (realCount >= 1 && realCount <= 2 && counts[i] < 3 && total < MAX_BLANK_EXPANDED_ROWS) {
        counts[i] += 1;
        total += 1;
      }
    }
  }

  const days: ExpandedDaySlots[] = dayGroups.map((group, idx) => {
    const targetCount = counts[idx];
    const slots: Array<WeeklyCommitment | null> = [...group.items];
    while (slots.length < targetCount) {
      slots.push(null);
    }
    return { group, slots };
  });

  return { days, totalVisualRows: total };
}

export interface WeeklyCommitmentsPrintPageProps {
  weekStartSaturday: string;
  dayGroups: WeekDayGroup[];
  totalRows: number;
  template?: WeeklyPdfTemplateId;
  pdfOptions?: WeeklyPdfOptions;
  /**
   * 'measure': renders table with height:auto so callers can measure natural row heights & capacity.
   * 'full': renders the exact one-page A4 sheet with rows filling the full usable page height.
   */
  mode?: 'full' | 'measure';
  /**
   * Water-filled row height in px computed from live DOM measurement so rows fill
   * 100% of usable height without ever overflowing page 1 (even with wrapped 2-line rows).
   */
  balancedRowHeightPx?: number | null;
  innerRef?: RefObject<HTMLDivElement | null>;
  headerRef?: RefObject<HTMLDivElement | null>;
  theadRef?: RefObject<HTMLTableSectionElement | null>;
  tbodyRef?: RefObject<HTMLElement | null>;
}

/**
 * Water-filling height distributor:
 * Given natural measured heights of every row and the exact available tbody height,
 * returns the uniform target row height T such that sum(max(h_i, T)) === availableBodyPx.
 * Guarantees 100% page fill with zero overflow even when some rows wrap onto 2+ lines.
 */
export function computeBalancedRowHeightPx(
  naturalRowHeights: number[],
  availableBodyPx: number
): number | null {
  if (naturalRowHeights.length === 0 || availableBodyPx <= 0) return null;
  const totalNatural = naturalRowHeights.reduce((sum, h) => sum + h, 0);
  if (totalNatural >= availableBodyPx) {
    return null;
  }

  const sorted = [...naturalRowHeights].sort((a, b) => a - b);
  let remaining = availableBodyPx;
  let count = sorted.length;

  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const candidate = remaining / count;
    if (sorted[i] > candidate) {
      remaining -= sorted[i];
      count -= 1;
    } else {
      return Math.floor(candidate * 10) / 10;
    }
  }

  return null;
}

/**
 * Dedicated one-page A4 portrait RTL schedule sheet.
 * 100% ink-saving pure white paper (#FFFFFF) with crisp black borders & typography.
 * Supports 4 selectable formal print templates ('classic' | 'editorial' | 'strips' | 'framed')
 * and live text formatting options (alignment, font size, line spacing, blank writing rows).
 */
export function WeeklyCommitmentsPrintPage({
  weekStartSaturday,
  dayGroups,
  totalRows,
  template = 'classic',
  pdfOptions = DEFAULT_WEEKLY_PDF_OPTIONS,
  mode = 'full',
  balancedRowHeightPx,
  innerRef,
  headerRef,
  theadRef,
  tbodyRef,
}: WeeklyCommitmentsPrintPageProps) {
  const periodLine = formatPdfPeriodLine(weekStartSaturday);
  const isMeasure = mode === 'measure';
  // Blank rows are used when rendering the full sheet (never block real capacity during 'measure'!)
  const includeBlankRows = !isMeasure && pdfOptions.showBlankRows && template === 'framed';

  const { days: expandedDays, totalVisualRows } = expandDayGroupsForPdf(
    dayGroups,
    includeBlankRows
  );

  const effectiveRowCount = includeBlankRows ? totalVisualRows : totalRows;

  // Fallback equal-share height in mm before first measurement completes (or when expanded with blank rows)
  const usableFallbackMm =
    template === 'strips'
      ? 210
      : template === 'classic'
        ? 226
        : template === 'framed'
          ? 234
          : 230;
  const fallbackRowHeightMm =
    effectiveRowCount > 0 ? Number((usableFallbackMm / effectiveRowCount).toFixed(3)) : 31.5;

  // When blank rows are expanded on Template 4, let `.weekly-a4-table { height: 100% }` distribute
  // height cleanly across all rows (including multi-line rows) so the bottom border never clips.
  const rowStyle =
    isMeasure || includeBlankRows
      ? undefined
      : balancedRowHeightPx && balancedRowHeightPx > 0
        ? { height: `${balancedRowHeightPx}px` }
        : { height: `${fallbackRowHeightMm}mm` };

  const titleHeaderAlign = pdfOptions.textAlign === 'center' ? 'center' : 'right';

  const renderTimeContent = (formattedTime: string) => {
    if (!formattedTime) return null;
    if (template === 'editorial') {
      return (
        <span className="weekly-a4-time-box">
          <bdi dir="ltr">{formattedTime}</bdi>
        </span>
      );
    }
    return <bdi dir="ltr">{formattedTime}</bdi>;
  };

  const renderDayCell = (group: WeekDayGroup, rowSpan?: number) => (
    <td rowSpan={rowSpan} className="weekly-a4-day-cell">
      <div className="weekly-a4-day-name">{group.day.weekdayName}</div>
      {template === 'editorial' && <div className="weekly-a4-day-sep" aria-hidden="true" />}
      <div className="weekly-a4-day-date">{group.day.slashDate}</div>
    </td>
  );

  const renderExpandedDayRows = ({ group, slots }: ExpandedDaySlots) => {
    return slots.map((item, slotIdx) => {
      const isFirstOfDay = slotIdx === 0;
      const formattedTime = item ? formatMilitaryTimeArabic(item.commitment_time) : '';

      return (
        <tr
          key={item ? item.id : `${group.day.isoDate}-blank-${slotIdx}`}
          data-weekly-row={item ? 'item' : 'empty'}
          className={isFirstOfDay ? 'weekly-a4-row-day-start' : 'weekly-a4-row-day-cont'}
          style={rowStyle}
        >
          {isFirstOfDay && renderDayCell(group, slots.length > 1 ? slots.length : undefined)}
          <td className="weekly-a4-title-cell">
            {item ? item.title : '\u00A0'}
          </td>
          <td className="weekly-a4-time-cell">
            {formattedTime ? renderTimeContent(formattedTime) : '\u00A0'}
          </td>
        </tr>
      );
    });
  };

  const paperClasses = [
    'weekly-a4-paper',
    `weekly-pdf-tpl--${template}`,
    `weekly-pdf-align--${pdfOptions.textAlign}`,
    `weekly-pdf-size--${pdfOptions.fontSize}`,
    `weekly-pdf-lead--${pdfOptions.lineSpacing}`,
  ].join(' ');

  return (
    <div
      className={paperClasses}
      data-pdf-template={template}
      dir="rtl"
      lang="ar"
    >
      <div ref={innerRef} className="weekly-a4-inner">
        {/* Document Header */}
        <header ref={headerRef} className="weekly-a4-header">
          {template === 'editorial' && (
            <>
              <span className="weekly-a4-corner weekly-a4-corner--tr" aria-hidden="true" />
              <span className="weekly-a4-corner weekly-a4-corner--tl" aria-hidden="true" />
              <span className="weekly-a4-corner weekly-a4-corner--br" aria-hidden="true" />
              <span className="weekly-a4-corner weekly-a4-corner--bl" aria-hidden="true" />
            </>
          )}
          <h1 className="weekly-a4-title">جدول الالتزامات الأسبوعية</h1>
          {template === 'editorial' ? (
            <div className="weekly-a4-period-flanked">
              <span className="weekly-a4-period-dash" aria-hidden="true" />
              <p className="weekly-a4-period">{periodLine}</p>
              <span className="weekly-a4-period-dash" aria-hidden="true" />
            </div>
          ) : (
            <p className="weekly-a4-period">{periodLine}</p>
          )}
        </header>

        {/* Three-Column RTL Schedule Body (اليوم | الالتزام | التوقيت) */}
        {template === 'strips' ? (
          <div className="weekly-a4-strips-wrap">
            <table className="weekly-a4-strips-head">
              <colgroup>
                <col style={{ width: '22%' }} />
                <col style={{ width: '62%' }} />
                <col style={{ width: '16%' }} />
              </colgroup>
              <thead ref={theadRef}>
                <tr>
                  <th style={{ textAlign: 'center' }}>اليوم</th>
                  <th style={{ textAlign: titleHeaderAlign }}>الالتزام</th>
                  <th style={{ textAlign: 'center' }}>التوقيت</th>
                </tr>
              </thead>
            </table>

            <div
              ref={tbodyRef as RefObject<HTMLDivElement | null>}
              className={
                isMeasure
                  ? 'weekly-a4-strips-body weekly-a4-strips-body--measure'
                  : 'weekly-a4-strips-body'
              }
            >
              {expandedDays.map((dayEntry) => (
                <div key={dayEntry.group.day.isoDate} className="weekly-a4-strip-card">
                  <table
                    className={
                      isMeasure
                        ? 'weekly-a4-strip-table weekly-a4-table--measure'
                        : 'weekly-a4-strip-table'
                    }
                  >
                    <colgroup>
                      <col style={{ width: '22%' }} />
                      <col style={{ width: '62%' }} />
                      <col style={{ width: '16%' }} />
                    </colgroup>
                    <tbody>{renderExpandedDayRows(dayEntry)}</tbody>
                  </table>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="weekly-a4-table-wrap">
            <table
              className={
                isMeasure ? 'weekly-a4-table weekly-a4-table--measure' : 'weekly-a4-table'
              }
            >
              <colgroup>
                <col style={{ width: '22%' }} />
                <col style={{ width: '62%' }} />
                <col style={{ width: '16%' }} />
              </colgroup>
              <thead ref={theadRef}>
                <tr>
                  <th style={{ textAlign: 'center' }}>اليوم</th>
                  <th style={{ textAlign: titleHeaderAlign }}>الالتزام</th>
                  <th style={{ textAlign: 'center' }}>التوقيت</th>
                </tr>
              </thead>
              <tbody ref={tbodyRef as RefObject<HTMLTableSectionElement | null>}>
                {expandedDays.map((dayEntry) => renderExpandedDayRows(dayEntry))}
              </tbody>
            </table>
          </div>
        )}

        {/* Symmetrical bottom double-line closing rule for Template 1 ('classic') */}
        {template === 'classic' && (
          <div className="weekly-a4-closing-double-rule" aria-hidden="true" />
        )}
      </div>
    </div>
  );
}
