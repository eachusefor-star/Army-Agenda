import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { cairoToday, msUntilNextCairoMidnight } from '../shared/cairoTime';

/**
 * Keeps the active calendar date synchronized with Africa/Cairo midnight.
 * Calls idempotent ensure_day_logs(date) on initial load, on Cairo midnight rollover,
 * and whenever a backgrounded tab becomes visible on a new Cairo date.
 */
export function useCairoMidnight(
  enabled: boolean,
  onMidnightRollover?: (newDate: string) => void
) {
  const [today, setToday] = useState<string>(() => cairoToday());

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let timeoutId: number | undefined;

    const ensureForDate = async (dateStr: string) => {
      try {
        await api.ensureDayLogs(dateStr);
      } catch {
        // Silent retry happens automatically on next query
      }
    };

    const scheduleNextRollover = () => {
      const waitMs = msUntilNextCairoMidnight();
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        const freshDate = cairoToday();
        setToday(freshDate);
        void ensureForDate(freshDate).then(() => {
          if (!cancelled) onMidnightRollover?.(freshDate);
        });
        scheduleNextRollover();
      }, waitMs);
    };

    // Ensure logs on mount for current Cairo date
    const current = cairoToday();
    if (current !== today) {
      setToday(current);
    }
    void ensureForDate(current);
    scheduleNextRollover();

    // Also catch laptops waking from sleep across Cairo midnight
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const freshDate = cairoToday();
        setToday((prev) => {
          if (prev !== freshDate) {
            void ensureForDate(freshDate).then(() => {
              if (!cancelled) onMidnightRollover?.(freshDate);
            });
            return freshDate;
          }
          return prev;
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled, onMidnightRollover]);

  return today;
}
