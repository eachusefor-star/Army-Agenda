import type { RefObject } from 'react';
import {
  formatMilitaryTimeArabic,
  formatPdfPeriodLine,
  type WeekDayGroup,
} from '../shared/weeklyCommitments';

export type WeeklyPdfTemplateId = 'classic' | 'editorial' | 'strips' | 'framed';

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
    label: 'الوثيقة المؤطّرة',
    shortDesc: 'برواز رسمي كامل حول صفحة A4 مع ترويسة مؤطّرة وتذييل طباعة رسمي بدون أي خلفيات داكنة.',
  },
];

export interface WeeklyCommitmentsPrintPageProps {
  weekStartSaturday: string;
  dayGroups: WeekDayGroup[];
  totalRows: number;
  template?: WeeklyPdfTemplateId;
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
 * Supports 4 selectable formal print templates ('classic' | 'editorial' | 'strips' | 'framed').
 */
export function WeeklyCommitmentsPrintPage({
  weekStartSaturday,
  dayGroups,
  totalRows,
  template = 'classic',
  mode = 'full',
  balancedRowHeightPx,
  innerRef,
  headerRef,
  theadRef,
  tbodyRef,
}: WeeklyCommitmentsPrintPageProps) {
  const periodLine = formatPdfPeriodLine(weekStartSaturday);
  const isMeasure = mode === 'measure';

  // Fallback equal-share height in mm before first measurement completes
  const usableFallbackMm = template === 'strips' ? 210 : template === 'classic' ? 226 : 230;
  const fallbackRowHeightMm =
    totalRows > 0 ? Number((usableFallbackMm / totalRows).toFixed(3)) : 31.5;

  const rowStyle = isMeasure
    ? undefined
    : balancedRowHeightPx && balancedRowHeightPx > 0
      ? { height: `${balancedRowHeightPx}px` }
      : { height: `${fallbackRowHeightMm}mm` };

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

  const renderDayRows = (group: WeekDayGroup) => {
    if (group.items.length === 0) {
      return (
        <tr
          key={`${group.day.isoDate}-empty`}
          data-weekly-row="empty"
          className="weekly-a4-row-day-start"
          style={rowStyle}
        >
          {renderDayCell(group)}
          <td className="weekly-a4-title-cell">&nbsp;</td>
          <td className="weekly-a4-time-cell">&nbsp;</td>
        </tr>
      );
    }

    return group.items.map((item, itemIdx) => {
      const isFirstOfDay = itemIdx === 0;
      const formattedTime = formatMilitaryTimeArabic(item.commitment_time);

      return (
        <tr
          key={item.id}
          data-weekly-row="item"
          className={isFirstOfDay ? 'weekly-a4-row-day-start' : 'weekly-a4-row-day-cont'}
          style={rowStyle}
        >
          {isFirstOfDay && renderDayCell(group, group.items.length)}
          <td className="weekly-a4-title-cell">{item.title}</td>
          <td className="weekly-a4-time-cell">{renderTimeContent(formattedTime)}</td>
        </tr>
      );
    });
  };

  return (
    <div
      className={`weekly-a4-paper weekly-pdf-tpl--${template}`}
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
                  <th style={{ textAlign: 'right' }}>الالتزام</th>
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
              {dayGroups.map((group) => (
                <div key={group.day.isoDate} className="weekly-a4-strip-card">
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
                    <tbody>{renderDayRows(group)}</tbody>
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
                  <th style={{ textAlign: 'right' }}>الالتزام</th>
                  <th style={{ textAlign: 'center' }}>التوقيت</th>
                </tr>
              </thead>
              <tbody ref={tbodyRef as RefObject<HTMLTableSectionElement | null>}>
                {dayGroups.map((group) => renderDayRows(group))}
              </tbody>
            </table>
          </div>
        )}

        {/* Symmetrical bottom double-line closing rule for Template 1 ('classic') */}
        {template === 'classic' && (
          <div className="weekly-a4-closing-double-rule" aria-hidden="true" />
        )}

        {/* Quiet ink-saving footer bar for Template 4 ('framed') */}
        {template === 'framed' && (
          <footer className="weekly-a4-footer">
            <span>أجندة اليوم — جدول الالتزامات الأسبوعية</span>
            <span>صفحة ١ من ١</span>
          </footer>
        )}
      </div>
    </div>
  );
}
