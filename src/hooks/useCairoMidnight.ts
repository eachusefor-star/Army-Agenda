import { useEffect, useState } from 'react';
import { cairoToday, msUntilNextWorkDay } from '../shared/cairoTime';

/**
 * Keeps the active work-day date synchronized with Africa/Cairo 2:00 AM rollover.
 * Never generates routine tasks from the client — server pg_cron owns rollover.
 * Triggers onMidnightRollover when the 2:00 AM boundary passes or when a backgrounded
 * tab becomes visible on a new work day.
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

    const scheduleNextRollover = () => {
      const waitMs = msUntilNextWorkDay();
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        const freshDate = cairoToday();
        setToday(freshDate);
        onMidnightRollover?.(freshDate);
        scheduleNextRollover();
      }, waitMs);
    };

    const current = cairoToday();
    if (current !== today) {
      setToday(current);
    }
    scheduleNextRollover();

    // Catch laptops/phones waking from sleep across the 2:00 AM Cairo boundary
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const freshDate = cairoToday();
        setToday((prev) => {
          if (prev !== freshDate) {
            if (!cancelled) onMidnightRollover?.(freshDate);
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
