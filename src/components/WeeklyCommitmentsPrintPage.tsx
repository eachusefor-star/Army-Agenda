import type { RefObject } from 'react';
import {
  formatMilitaryTimeArabic,
  formatPdfPeriodLine,
  type WeekDayGroup,
} from '../shared/weeklyCommitments';

export type WeeklyPdfTemplateId = 'classic' | 'minimal' | 'grid' | 'framed';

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
    shortDesc: 'إطار خارجي مزدوج رسمي وخطوط متقطعة فرعية على خلفية بيضاء صافية بدون أي تعبئة حبر.',
  },
  {
    id: 'minimal',
    num: '٢',
    label: 'السجل النظيف',
    shortDesc: 'أطراف جانبية مفتوحة وخطوط أفقية صريحة ورأس صفحة جانبي موفّر لأقصى قدر من الحبر.',
  },
  {
    id: 'grid',
    num: '٣',
    label: 'الشبكة الهندسية',
    shortDesc: 'صندوق عنوان مدمج أعلى جدول شبكي صريح مع فاصل دقيق بين اسم اليوم والتاريخ.',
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
  tbodyRef?: RefObject<HTMLTableSectionElement | null>;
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
 * Supports 4 selectable formal print templates ('classic' | 'minimal' | 'grid' | 'framed').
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
  const fallbackRowHeightMm = totalRows > 0 ? Number((232 / totalRows).toFixed(3)) : 33.1;

  const rowStyle = isMeasure
    ? undefined
    : balancedRowHeightPx && balancedRowHeightPx > 0
      ? { height: `${balancedRowHeightPx}px` }
      : { height: `${fallbackRowHeightMm}mm` };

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
          <h1 className="weekly-a4-title">جدول الالتزامات الأسبوعية</h1>
          {template === 'grid' && <div className="weekly-a4-title-rule" aria-hidden="true" />}
          <p className="weekly-a4-period">{periodLine}</p>
        </header>

        {/* Three-Column RTL Schedule Table (اليوم | الالتزام | التوقيت) */}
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
            <tbody ref={tbodyRef}>
              {dayGroups.map((group) => {
                // Empty day: always render exactly ONE empty row
                if (group.items.length === 0) {
                  return (
                    <tr
                      key={`${group.day.isoDate}-empty`}
                      data-weekly-row="empty"
                      className="weekly-a4-row-day-start"
                      style={rowStyle}
                    >
                      <td className="weekly-a4-day-cell">
                        <div className="weekly-a4-day-name">{group.day.weekdayName}</div>
                        {template === 'grid' && (
                          <div className="weekly-a4-day-sep" aria-hidden="true" />
                        )}
                        <div className="weekly-a4-day-date">{group.day.slashDate}</div>
                      </td>
                      <td className="weekly-a4-title-cell">&nbsp;</td>
                      <td className="weekly-a4-time-cell">&nbsp;</td>
                    </tr>
                  );
                }

                // Day with 1+ commitments: merged day cell spans all rows for that day
                return group.items.map((item, itemIdx) => {
                  const isFirstOfDay = itemIdx === 0;
                  const formattedTime = formatMilitaryTimeArabic(item.commitment_time);

                  return (
                    <tr
                      key={item.id}
                      data-weekly-row="item"
                      className={
                        isFirstOfDay ? 'weekly-a4-row-day-start' : 'weekly-a4-row-day-cont'
                      }
                      style={rowStyle}
                    >
                      {isFirstOfDay && (
                        <td rowSpan={group.items.length} className="weekly-a4-day-cell">
                          <div className="weekly-a4-day-name">{group.day.weekdayName}</div>
                          {template === 'grid' && (
                            <div className="weekly-a4-day-sep" aria-hidden="true" />
                          )}
                          <div className="weekly-a4-day-date">{group.day.slashDate}</div>
                        </td>
                      )}
                      <td className="weekly-a4-title-cell">{item.title}</td>
                      <td className="weekly-a4-time-cell">
                        {formattedTime ? <bdi dir="ltr">{formattedTime}</bdi> : ''}
                      </td>
                    </tr>
                  );
                });
              })}
            </tbody>
          </table>
        </div>

        {/* Quiet ink-saving footer bar for the Bordered Executive Document template */}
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
