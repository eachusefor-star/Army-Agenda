export const CAIRO_TIMEZONE = 'Africa/Cairo';

const cairoDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CAIRO_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const cairoPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: CAIRO_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const cairoTimeArabicFormatter = new Intl.DateTimeFormat('ar-EG', {
  timeZone: CAIRO_TIMEZONE,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const arabicWeekdayDayMonthFormatter = new Intl.DateTimeFormat('ar-EG', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

const arabicFullDateFormatter = new Intl.DateTimeFormat('ar-EG', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const arabicShortDateFormatter = new Intl.DateTimeFormat('ar-EG', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
});

export const WORK_DAY_START_HOUR = 2;

/**
 * Raw calendar YYYY-MM-DD in Africa/Cairo (midnight boundary).
 */
export function cairoCalendarDate(now: Date = new Date()): string {
  return cairoDateFormatter.format(now);
}

/**
 * Shared Work Day function (mirrors SQL `public.work_date(timestamptz)`):
 * A work day starts at 02:00 AM Africa/Cairo and ends at 02:00 AM the next day.
 * Anything between 12:00 AM and 01:59 AM Cairo time belongs to the previous work day.
 */
export function workDate(now: Date = new Date()): string {
  const clock = cairoClock(now);
  if (clock.hour < WORK_DAY_START_HOUR) {
    return shiftIsoDate(clock.dateStr, -1);
  }
  return clock.dateStr;
}

/**
 * Single source of truth for today's active work day (YYYY-MM-DD in Africa/Cairo,
 * starting at 2:00 AM Cairo time). Never uses a fixed UTC offset so DST is respected.
 */
export function cairoToday(now: Date = new Date()): string {
  return workDate(now);
}

/**
 * Returns active Cairo work date shifted by `daysDelta` days (e.g., -1 for yesterday).
 */
export function cairoDateOffset(daysDelta: number, now: Date = new Date()): string {
  const today = workDate(now);
  return shiftIsoDate(today, daysDelta);
}

/**
 * Shifts any YYYY-MM-DD calendar date by `daysDelta` days safely in UTC.
 */
export function shiftIsoDate(isoDate: string, daysDelta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const utcDate = new Date(Date.UTC(y, m - 1, d + daysDelta));
  const yy = utcDate.getUTCFullYear();
  const mm = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns current wall-clock hour, minute, second, and YYYY-MM-DD in Africa/Cairo.
 */
export function cairoClock(now: Date = new Date()): {
  dateStr: string;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = cairoPartsFormatter.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');

  const year = get('year');
  const month = String(get('month')).padStart(2, '0');
  const day = String(get('day')).padStart(2, '0');
  const rawHour = get('hour');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = get('minute');
  const second = get('second');

  return {
    dateStr: `${year}-${month}-${day}`,
    hour,
    minute,
    second,
  };
}

/**
 * Computes accurate milliseconds until the next 02:00:02 Africa/Cairo work-day rollover,
 * handling DST boundaries safely.
 */
export function msUntilNextWorkDay(now: Date = new Date()): number {
  const currentWorkDay = workDate(now);
  const clock = cairoClock(now);
  const secondsPassed = clock.hour * 3600 + clock.minute * 60 + clock.second;
  const targetSeconds = WORK_DAY_START_HOUR * 3600;
  const deltaSeconds =
    clock.hour < WORK_DAY_START_HOUR
      ? targetSeconds - secondsPassed
      : 86400 - secondsPassed + targetSeconds;

  const roughMs = Math.max(2000, deltaSeconds * 1000 + 2000);
  const probe = new Date(now.getTime() + roughMs);
  if (workDate(probe) === currentWorkDay) {
    // Fall-back DST day (25 hours): add 1 hour
    return roughMs + 3600 * 1000;
  }
  if (roughMs > 3600 * 1000 + 5000) {
    const earlierProbe = new Date(now.getTime() + roughMs - 3600 * 1000);
    if (workDate(earlierProbe) !== currentWorkDay) {
      return roughMs - 3600 * 1000;
    }
  }
  return roughMs;
}

/**
 * Alias preserved for backwards compatibility — targets the 02:00 AM Cairo work-day rollover.
 */
export function msUntilNextCairoMidnight(now: Date = new Date()): number {
  return msUntilNextWorkDay(now);
}

/**
 * Returns milliseconds until 21:00 (9:00 PM) Africa/Cairo today.
 * If Cairo time is already >= 21:00 today, returns 0.
 */
export function msUntilCairo9PM(now: Date = new Date()): number {
  const clock = cairoClock(now);
  if (clock.hour >= 21) return 0;
  const secondsPassed = clock.hour * 3600 + clock.minute * 60 + clock.second;
  const targetSeconds = 21 * 3600;
  return Math.max(1000, (targetSeconds - secondsPassed) * 1000 + 1000);
}

/**
 * Formats an ISO YYYY-MM-DD date string in natural Arabic (e.g., "السبت ٢٨ نوفمبر").
 */
export function formatArabicDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return arabicWeekdayDayMonthFormatter.format(new Date(Date.UTC(y, m - 1, d, 12)));
}

/**
 * Formats an ISO YYYY-MM-DD date string with year (e.g., "السبت ٢٨ نوفمبر ٢٠٢٦").
 */
export function formatArabicFullDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return arabicFullDateFormatter.format(new Date(Date.UTC(y, m - 1, d, 12)));
}

/**
 * Formats an ISO YYYY-MM-DD date string compactly (e.g., "٢٨ نوفمبر").
 */
export function formatArabicShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return arabicShortDateFormatter.format(new Date(Date.UTC(y, m - 1, d, 12)));
}

const cairoDateTimeArabicFormatter = new Intl.DateTimeFormat('ar-EG', {
  timeZone: CAIRO_TIMEZONE,
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

/**
 * Formats an ISO timestamp string to Cairo wall-clock time with Arabic-Indic numerals.
 */
export function formatCairoTime(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '';
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '';
  return cairoTimeArabicFormatter.format(date);
}

/**
 * Formats an ISO timestamp string to Arabic Cairo date and time (e.g., "٢٩ نوفمبر، ٣:١٥ م").
 */
export function formatCairoDateTime(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '';
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '';
  return cairoDateTimeArabicFormatter.format(date);
}

/**
 * Formats a number using Arabic-Indic numerals via toLocaleString('ar-EG').
 */
export function toArabicNumber(value: number): string {
  return value.toLocaleString('ar-EG');
}

export function isValidIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}
