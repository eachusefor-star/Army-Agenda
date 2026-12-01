import { CalendarClock, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatArabicShortDate, shiftIsoDate } from '../shared/cairoTime';

interface DailyDayHeaderProps {
  selectedDate: string;
  todayDate: string;
  isMaster?: boolean;
  onSelectDate: (nextDate: string) => void;
}

/**
 * Compact Today | Tomorrow | ‹ Date › navigation bar for Daily Tasks,
 * matching the visual rhythm and touch targets of DeanDayHeader.
 */
export function DailyDayHeader({
  selectedDate,
  todayDate,
  isMaster = false,
  onSelectDate,
}: DailyDayHeaderProps) {
  const tomorrowDate = shiftIsoDate(todayDate, 1);
  const isToday = selectedDate === todayDate;
  const isTomorrow = selectedDate === tomorrowDate;
  const isFutureDay = selectedDate > todayDate;
  const isPastDay = selectedDate < todayDate;

  const shortArabicDate = formatArabicShortDate(selectedDate);

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 sm:gap-2 w-full min-w-0">
        {/* Today | Tomorrow compact pill */}
        <div
          className="inline-flex items-center rounded-full bg-[var(--bg-subtle)] border border-[var(--border-default)] p-0.5 shrink-0"
          role="group"
          aria-label="اختيار يوم العمل بسرعة"
        >
          <button
            type="button"
            onClick={() => onSelectDate(todayDate)}
            className={`min-h-[40px] px-2.5 sm:px-3.5 rounded-full text-xs font-bold whitespace-nowrap transition-all cursor-pointer active:scale-[0.97] ${
              isToday
                ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            اليوم
          </button>
          <button
            type="button"
            onClick={() => onSelectDate(tomorrowDate)}
            className={`min-h-[40px] px-2.5 sm:px-3.5 rounded-full text-xs font-bold whitespace-nowrap transition-all cursor-pointer active:scale-[0.97] ${
              isTomorrow
                ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            غدًا
          </button>
        </div>

        {/* Flex Date Bar: ‹ ١ ديسمبر › */}
        <div className="flex-1 min-w-0 min-h-[44px] rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] flex items-center justify-between px-0.5">
          <button
            type="button"
            onClick={() => onSelectDate(shiftIsoDate(selectedDate, -1))}
            aria-label="اليوم السابق"
            title="اليوم السابق"
            className="min-h-[40px] min-w-[36px] sm:min-w-[40px] inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <label className="relative flex-1 min-w-0 min-h-[40px] inline-flex items-center justify-center cursor-pointer px-1">
            <span className="text-xs sm:text-[13px] font-bold text-[var(--text-primary)] tabular-nums whitespace-nowrap truncate">
              {shortArabicDate}
            </span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) onSelectDate(e.target.value);
              }}
              aria-label="اختر تاريخاً محدداً للمهام اليومية"
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            />
          </label>

          <button
            type="button"
            onClick={() => onSelectDate(shiftIsoDate(selectedDate, 1))}
            aria-label="اليوم التالي"
            title="اليوم التالي"
            className="min-h-[40px] min-w-[36px] sm:min-w-[40px] inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {isFutureDay && (
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300 px-1">
          <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>مهام مجدولة ليوم {shortArabicDate} · لا تُحسب ضمن إنجاز اليوم</span>
        </div>
      )}

      {isPastDay && (
        <div className="text-[11px] font-medium text-[var(--text-muted)] px-1">
          {isMaster
            ? 'يوم سابق · يمكنك التعديل بصلاحية Master أو مراجعة تقرير أمس'
            : 'يوم سابق · المهام للعرض فقط'}
        </div>
      )}
    </div>
  );
}
