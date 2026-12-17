import { shiftIsoDate } from './cairoTime';

/**
 * Alarm-style weekday order starting from Saturday (Egypt work week).
 * Numeric values match PostgreSQL `extract(dow from date)` and JS `Date.getUTCDay()`:
 * 0 = Sunday ... 6 = Saturday.
 */
export interface WeekdayOption {
  dow: number;
  short: string;
  full: string;
}

export const WEEKDAY_OPTIONS: readonly WeekdayOption[] = [
  { dow: 6, short: 'سبت', full: 'السبت' },
  { dow: 0, short: 'أحد', full: 'الأحد' },
  { dow: 1, short: 'إثن', full: 'الإثنين' },
  { dow: 2, short: 'ثلا', full: 'الثلاثاء' },
  { dow: 3, short: 'أرب', full: 'الأربعاء' },
  { dow: 4, short: 'خمي', full: 'الخميس' },
  { dow: 5, short: 'جمع', full: 'الجمعة' },
] as const;

export const ALL_WEEKDAYS: readonly number[] = [6, 0, 1, 2, 3, 4, 5];
export const SIX_DAYS_NO_FRIDAY: readonly number[] = [6, 0, 1, 2, 3, 4];

const DOW_ORDER_MAP = new Map<number, number>(ALL_WEEKDAYS.map((dow, idx) => [dow, idx]));

/**
 * Normalizes a weekday list:
 * - Deduplicates & filters to 0..6
 * - Orders Saturday -> Friday
 * - Returns `null` when empty or all 7 days (meaning "every day" for routine, or "one-time" for sudden)
 */
export function normalizeRepeatDays(days: readonly number[] | null | undefined): number[] | null {
  if (!days || days.length === 0) return null;
  const unique = Array.from(
    new Set(days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  );
  if (unique.length === 0 || unique.length >= 7) return null;
  return unique.sort((a, b) => (DOW_ORDER_MAP.get(a) ?? a) - (DOW_ORDER_MAP.get(b) ?? b));
}

/**
 * Returns the JS/PostgreSQL day-of-week (0=Sun..6=Sat) for a YYYY-MM-DD date string.
 */
export function getIsoWeekday(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return 0;
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}

/**
 * Checks whether an ISO date matches `repeatDays` (`null` / empty = matches every day).
 */
export function matchesRepeatDay(
  repeatDays: readonly number[] | null | undefined,
  isoDate: string
): boolean {
  if (!repeatDays || repeatDays.length === 0 || repeatDays.length >= 7) return true;
  return repeatDays.includes(getIsoWeekday(isoDate));
}

/**
 * Finds the nearest date >= `startIsoDate` whose weekday is in `repeatDays`.
 */
export function findNextMatchingDate(
  startIsoDate: string,
  repeatDays: readonly number[] | null | undefined
): string {
  if (!repeatDays || repeatDays.length === 0 || repeatDays.length >= 7) {
    return startIsoDate;
  }
  for (let offset = 0; offset < 7; offset += 1) {
    const candidate = offset === 0 ? startIsoDate : shiftIsoDate(startIsoDate, offset);
    if (repeatDays.includes(getIsoWeekday(candidate))) {
      return candidate;
    }
  }
  return startIsoDate;
}

/**
 * Formats a concise human-readable Arabic summary of repeat days (like a phone alarm clock).
 * Examples:
 * - All 7 days -> "يومياً (كل الأسبوع)"
 * - 6 days except Friday -> "٦ أيام · عدا الجمعة"
 * - Sat, Sun, Mon -> "السبت، الأحد، الإثنين"
 * - 5 days Sun..Thu -> "أحد – خميس"
 */
export function formatRepeatDaysSummary(
  repeatDays: readonly number[] | null | undefined,
  mode: 'routine' | 'sudden' = 'routine'
): string {
  const normalized = normalizeRepeatDays(repeatDays);
  if (!normalized) {
    return mode === 'routine' ? 'يومياً (كل الأسبوع)' : 'مرة واحدة';
  }

  if (normalized.length === 6) {
    const missing = WEEKDAY_OPTIONS.find((w) => !normalized.includes(w.dow));
    if (missing) {
      return `٦ أيام · عدا ${missing.full}`;
    }
  }

  if (
    normalized.length === 5 &&
    [0, 1, 2, 3, 4].every((d) => normalized.includes(d))
  ) {
    return 'أحد – خميس';
  }

  if (normalized.length <= 3) {
    return normalized
      .map((dow) => WEEKDAY_OPTIONS.find((w) => w.dow === dow)?.full ?? '')
      .filter(Boolean)
      .join('، ');
  }

  return normalized
    .map((dow) => WEEKDAY_OPTIONS.find((w) => w.dow === dow)?.short ?? '')
    .filter(Boolean)
    .join(' · ');
}
