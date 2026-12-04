import type { RefObject } from 'react';
import {
  formatMilitaryTimeArabic,
  formatPdfPeriodLine,
  type WeekDayGroup,
} from '../shared/weeklyCommitments';

export interface WeeklyCommitmentsPrintPageProps {
  weekStartSaturday: string;
  dayGroups: WeekDayGroup[];
  totalRows: number;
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
 * Light background with dark ink regardless of app dark mode, prints crisply in B&W.
 * Always shows all 7 days (Saturday to Friday), with at least 1 row per day.
 */
export function WeeklyCommitmentsPrintPage({
  weekStartSaturday,
  dayGroups,
  totalRows,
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
  const fallbackRowHeightMm = totalRows > 0 ? Number((237 / totalRows).toFixed(3)) : 33.8;

  const rowStyle = isMeasure
    ? undefined
    : balancedRowHeightPx && balancedRowHeightPx > 0
      ? { height: `${balancedRowHeightPx}px` }
      : { height: `${fallbackRowHeightMm}mm` };

  return (
    <div className="weekly-a4-paper" dir="rtl" lang="ar">
      <div ref={innerRef} className="weekly-a4-inner">
        {/* Document Header */}
        <header ref={headerRef} className="weekly-a4-header">
          <h1 className="weekly-a4-title">جدول الالتزامات الأسبوعية</h1>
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
                const bandClass =
                  group.day.index % 2 === 0 ? 'weekly-a4-band-even' : 'weekly-a4-band-odd';

                // Empty day: always render exactly ONE empty row
                if (group.items.length === 0) {
                  return (
                    <tr
                      key={`${group.day.isoDate}-empty`}
                      data-weekly-row="empty"
                      className={`weekly-a4-row-day-start ${bandClass}`}
                      style={rowStyle}
                    >
                      <td className={`weekly-a4-day-cell ${bandClass}`}>
                        <div className="weekly-a4-day-name">{group.day.weekdayName}</div>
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
                      className={`${isFirstOfDay ? 'weekly-a4-row-day-start' : 'weekly-a4-row-day-cont'} ${bandClass}`}
                      style={rowStyle}
                    >
                      {isFirstOfDay && (
                        <td
                          rowSpan={group.items.length}
                          className={`weekly-a4-day-cell ${bandClass}`}
                        >
                          <div className="weekly-a4-day-name">{group.day.weekdayName}</div>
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
      </div>
    </div>
  );
}
