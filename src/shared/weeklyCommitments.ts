import { cairoCalendarDate, shiftIsoDate } from './cairoTime';
import type { WeeklyCommitment } from './types';

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'] as const;

const ARABIC_WEEKDAYS_SAT_TO_FRI = [
  'السبت',
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
] as const;

const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

/**
 * Converts ASCII digits 0-9 into Arabic-Indic digits ٠-٩ without introducing
 * thousands separators (critical for years and 24-hour military times like ١٤٠٠).
 */
export function toArabicDigits(input: string | number): string {
  return String(input).replace(/\d/g, (ch) => ARABIC_INDIC_DIGITS[Number(ch)] ?? ch);
}

/**
 * Normalizes Arabic-Indic (٠-٩) and Eastern Arabic (۰-۹) digits to ASCII 0-9
 * so users typing on Arabic mobile keyboards can enter hours/minutes seamlessly.
 */
export function normalizeToAsciiDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

/**
 * Returns today's real calendar date in Africa/Cairo (midnight boundary, NOT 2 AM work-day).
 */
export function getCalendarTodayCairo(now: Date = new Date()): string {
  return cairoCalendarDate(now);
}

/**
 * Returns the Saturday (YYYY-MM-DD) starting the Saturday-to-Friday week
 * that contains the given calendar date.
 */
export function getWeekStartSaturday(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const utc = new Date(Date.UTC(y, m - 1, d));
  const dow = utc.getUTCDay(); // 0=Sun, 1=Mon, ..., 5=Fri, 6=Sat
  const offsetFromSaturday = (dow + 1) % 7; // Sat=0, Sun=1, ..., Fri=6
  return shiftIsoDate(isoDate, -offsetFromSaturday);
}

/**
 * Returns the Friday (YYYY-MM-DD) ending the Saturday-to-Friday week.
 */
export function getWeekEndFriday(weekStartSaturday: string): string {
  return shiftIsoDate(weekStartSaturday, 6);
}

export interface WeekDayMeta {
  index: number; // 0 = Saturday .. 6 = Friday
  isoDate: string;
  weekdayName: string;
  shortLabel: string; // e.g. "٢٩ نوفمبر"
  slashDate: string; // e.g. "٢٠٢٥/٣/١"
}

/**
 * Builds the 7 ordered days (Saturday -> Friday) for a given Saturday start date.
 */
export function buildWeekDays(weekStartSaturday: string): WeekDayMeta[] {
  return ARABIC_WEEKDAYS_SAT_TO_FRI.map((weekdayName, index) => {
    const isoDate = shiftIsoDate(weekStartSaturday, index);
    return {
      index,
      isoDate,
      weekdayName,
      shortLabel: formatArabicDayMonth(isoDate),
      slashDate: formatArabicSlashDate(isoDate),
    };
  });
}

/**
 * Formats YYYY-MM-DD as "٢٩ نوفمبر" using Arabic-Indic digits.
 */
export function formatArabicDayMonth(isoDate: string): string {
  const [, m, d] = isoDate.split('-').map(Number);
  if (!m || !d) return toArabicDigits(isoDate);
  const monthName = ARABIC_MONTHS[m - 1] ?? '';
  return `${toArabicDigits(d)} ${monthName}`;
}

/**
 * Formats YYYY-MM-DD as "٢٠٢٥/٣/١" (no leading zeros, Arabic-Indic digits).
 */
export function formatArabicSlashDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return toArabicDigits(isoDate);
  return toArabicDigits(`${y}/${m}/${d}`);
}

/**
 * Formats the week navigator range label: "٢٩ نوفمبر - ٥ ديسمبر".
 */
export function formatWeekRangeLabel(weekStartSaturday: string): string {
  const weekEnd = getWeekEndFriday(weekStartSaturday);
  return `${formatArabicDayMonth(weekStartSaturday)} - ${formatArabicDayMonth(weekEnd)}`;
}

/**
 * Formats the PDF header period line: "عن الفترة من ٢٠٢٥/٣/١ إلى ٢٠٢٥/٣/٧".
 */
export function formatPdfPeriodLine(weekStartSaturday: string): string {
  const weekEnd = getWeekEndFriday(weekStartSaturday);
  return `عن الفترة من ${formatArabicSlashDate(weekStartSaturday)} إلى ${formatArabicSlashDate(weekEnd)}`;
}

/**
 * Formats the suggested PDF document title / filename: "جدول-الالتزامات-٢٠٢٥-٣-١".
 */
export function formatPdfFileName(weekStartSaturday: string): string {
  const [y, m, d] = weekStartSaturday.split('-').map(Number);
  if (!y || !m || !d) return `جدول-الالتزامات-${toArabicDigits(weekStartSaturday)}`;
  return `جدول-الالتزامات-${toArabicDigits(y)}-${toArabicDigits(m)}-${toArabicDigits(d)}`;
}

// -----------------------------------------------------------------------------
// 12-hour input <-> 24-hour DB time <-> Military no-colon Arabic-Indic display
// -----------------------------------------------------------------------------

export type TimePeriod = 'am' | 'pm';

/**
 * Converts 12-hour input (hour 1..12, minute 0..59, ص/م) to Postgres `time` string "HH:MM:00".
 */
export function convert12HourToDbTime(
  hour12: number,
  minute: number,
  period: TimePeriod
): string | null {
  if (!Number.isInteger(hour12) || hour12 < 1 || hour12 > 12) return null;
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  let h24 = hour12 % 12; // 12 -> 0, 1..11 -> 1..11
  if (period === 'pm') {
    h24 += 12; // 12 PM -> 12, 1 PM -> 13 .. 11 PM -> 23
  }
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

/**
 * Parses a stored Postgres `time` string ("HH:MM" or "HH:MM:SS") back into 12-hour form fields.
 */
export function parseDbTimeTo12Hour(timeStr: string | null | undefined): {
  hour12: number;
  minute: number;
  period: TimePeriod;
} | null {
  if (!timeStr) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(timeStr.trim());
  if (!match) return null;
  const h24 = Number(match[1]);
  const minute = Number(match[2]);
  if (h24 < 0 || h24 > 23 || minute < 0 || minute > 59) return null;
  const period: TimePeriod = h24 >= 12 ? 'pm' : 'am';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute, period };
}

/**
 * Formats a stored 24-hour time string ("HH:MM" / "HH:MM:SS") into a single
 * ASCII number with NO colon according to the schedule rules:
 * - 2:00 PM (14:00)  -> "1400"
 * - 9:00 AM (09:00)  -> "900"
 * - 9:05 AM (09:05)  -> "905"
 * - 9:10 AM (09:10)  -> "910"
 * - 9:59 AM (09:59)  -> "959"
 * - 12:00 PM (12:00) -> "1200"
 * - 11:30 PM (23:30) -> "2330"
 * - 12:30 AM (00:30) -> "0030" (only the 12 AM hour is padded to 4 digits)
 * - 12:00 AM (00:00) -> "0000"
 */
export function formatMilitaryTimeAscii(timeStr: string | null | undefined): string {
  if (!timeStr) return '';
  const match = /^(\d{1,2}):(\d{2})/.exec(timeStr.trim());
  if (!match) return '';
  const h24 = Number(match[1]);
  const minute = Number(match[2]);
  if (h24 < 0 || h24 > 23 || minute < 0 || minute > 59) return '';
  const mm = String(minute).padStart(2, '0');
  if (h24 === 0) {
    return `00${mm}`;
  }
  return `${h24}${mm}`;
}

/**
 * Same as `formatMilitaryTimeAscii`, rendered with Arabic-Indic digits (١٤٠٠, ٩١٠, ٠٠٣٠).
 */
export function formatMilitaryTimeArabic(timeStr: string | null | undefined): string {
  const ascii = formatMilitaryTimeAscii(timeStr);
  return ascii ? toArabicDigits(ascii) : '';
}

/**
 * Sorts commitments within a day: timed commitments earliest-first, untimed (null) last,
 * tie-breaking by created_at ascending.
 */
export function sortDayCommitments(items: WeeklyCommitment[]): WeeklyCommitment[] {
  return [...items].sort((a, b) => {
    const aHas = Boolean(a.commitment_time);
    const bHas = Boolean(b.commitment_time);
    if (aHas && !bHas) return -1;
    if (!aHas && bHas) return 1;
    if (aHas && bHas) {
      const cmp = (a.commitment_time ?? '').localeCompare(b.commitment_time ?? '');
      if (cmp !== 0) return cmp;
    }
    return (a.created_at ?? '').localeCompare(b.created_at ?? '');
  });
}

export interface WeekDayGroup {
  day: WeekDayMeta;
  items: WeeklyCommitment[];
  /** Each day takes at least 1 row on the A4 sheet (even when empty). */
  rowCount: number;
}

/**
 * Groups week commitments into all 7 Saturday-to-Friday day sections and computes
 * the total rendered row count on the A4 sheet.
 */
export function groupWeekCommitments(
  weekStartSaturday: string,
  commitments: WeeklyCommitment[]
): {
  days: WeekDayGroup[];
  totalRows: number;
  totalCommitments: number;
} {
  const byDate = new Map<string, WeeklyCommitment[]>();
  for (const item of commitments) {
    const list = byDate.get(item.commitment_date) ?? [];
    list.push(item);
    byDate.set(item.commitment_date, list);
  }

  const days = buildWeekDays(weekStartSaturday).map((day) => {
    const sorted = sortDayCommitments(byDate.get(day.isoDate) ?? []);
    return {
      day,
      items: sorted,
      rowCount: Math.max(1, sorted.length),
    };
  });

  const totalRows = days.reduce((sum, g) => sum + g.rowCount, 0);
  const totalCommitments = days.reduce((sum, g) => sum + g.items.length, 0);
  return { days, totalRows, totalCommitments };
}
