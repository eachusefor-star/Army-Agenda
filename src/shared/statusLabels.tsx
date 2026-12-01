import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { NoteItem, TaskLogItem, TaskStatus } from './types';

/**
 * Display-only status keys.
 * Internal DB values remain strictly 'todo' | 'doing' | 'done'.
 * 'overdue' is derived solely for UI display when an open reminder/date has passed.
 */
export type DisplayStatusKey = TaskStatus | 'overdue';
export type StatusLabelLocale = 'en' | 'ar';

const STATUS_LOCALE_STORAGE_KEY = 'agenda-status-locale';

/**
 * Single centralized mapping object for all task status display labels.
 * Change labels here to update every badge, filter chip, history row, and audit log.
 */
export const STATUS_DISPLAY_LABELS: Record<
  DisplayStatusKey,
  { en: string; ar: string }
> = {
  todo: {
    en: 'To Do',
    ar: 'قيد الانتظار',
  },
  doing: {
    en: 'In Progress',
    ar: 'جاري التنفيذ',
  },
  done: {
    en: 'Done',
    ar: 'تم الإنجاز',
  },
  cancelled: {
    en: 'Cancelled',
    ar: 'ملغية',
  },
  overdue: {
    en: 'Overdue',
    ar: 'متأخر',
  },
};

/**
 * Semantic badge styling tokens aligned with Clean Bright Slate & Royal Blue.
 * To Do: neutral gray | In Progress: royal blue | Done: emerald green | Cancelled: muted zinc | Overdue: orange-red.
 */
export const STATUS_BADGE_TOKENS: Record<
  DisplayStatusKey,
  {
    bg: string;
    text: string;
    border: string;
    dot: string;
  }
> = {
  todo: {
    bg: 'bg-slate-100 dark:bg-slate-800/90',
    text: 'text-slate-700 dark:text-slate-200',
    border: 'border-slate-200 dark:border-slate-700',
    dot: '#64748B',
  },
  doing: {
    bg: 'bg-blue-50 dark:bg-blue-500/15',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-200 dark:border-blue-500/35',
    dot: '#2563EB',
  },
  done: {
    bg: 'bg-emerald-50 dark:bg-emerald-500/15',
    text: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-200 dark:border-emerald-500/35',
    dot: '#10B981',
  },
  cancelled: {
    bg: 'bg-zinc-100 dark:bg-zinc-800/80',
    text: 'text-zinc-600 dark:text-zinc-400',
    border: 'border-zinc-200 dark:border-zinc-700',
    dot: '#71717A',
  },
  overdue: {
    bg: 'bg-orange-50 dark:bg-orange-500/15',
    text: 'text-orange-700 dark:text-orange-300',
    border: 'border-orange-200 dark:border-orange-500/40',
    dot: '#EA580C',
  },
};

export function getStatusDisplayLabel(
  status: DisplayStatusKey,
  locale: StatusLabelLocale = 'en'
): string {
  return STATUS_DISPLAY_LABELS[status]?.[locale] ?? status;
}

/**
 * Pure presentation helper: returns true when an open task has a scheduled
 * due/reminder time in the past. Does not mutate or store any status.
 */
export function isTaskOverdue(
  item: Pick<TaskLogItem, 'status' | 'remind_at' | 'due_at'>,
  nowMs: number = Date.now()
): boolean {
  if (item.status === 'done' || item.status === 'cancelled') return false;
  const dueStr = item.due_at ?? item.remind_at;
  if (!dueStr) return false;
  const ts = Date.parse(dueStr);
  return !Number.isNaN(ts) && ts < nowMs;
}

/**
 * Pure presentation helper: returns true when an open note has a date earlier
 * than today (Cairo YYYY-MM-DD) or a past scheduled reminder.
 */
export function isNoteOverdue(
  note: Pick<NoteItem, 'is_done' | 'note_date' | 'remind_at'>,
  todayCairo: string,
  nowMs: number = Date.now()
): boolean {
  if (note.is_done) return false;
  if (note.remind_at) {
    const ts = Date.parse(note.remind_at);
    if (!Number.isNaN(ts) && ts < nowMs) return true;
  }
  if (note.note_date && note.note_date < todayCairo) {
    return true;
  }
  return false;
}

function readInitialLocale(): StatusLabelLocale {
  if (typeof window === 'undefined') return 'en';
  try {
    const stored = localStorage.getItem(STATUS_LOCALE_STORAGE_KEY);
    if (stored === 'ar' || stored === 'en') return stored;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

interface StatusLabelContextValue {
  locale: StatusLabelLocale;
  setLocale: (next: StatusLabelLocale) => void;
  toggleLocale: () => void;
  getLabel: (status: DisplayStatusKey) => string;
}

const StatusLabelContext = createContext<StatusLabelContextValue>({
  locale: 'en',
  setLocale: () => {},
  toggleLocale: () => {},
  getLabel: (status) => getStatusDisplayLabel(status, 'en'),
});

export function StatusLabelProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<StatusLabelLocale>(readInitialLocale);

  const setLocale = useCallback((next: StatusLabelLocale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(STATUS_LOCALE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: StatusLabelLocale = prev === 'en' ? 'ar' : 'en';
      try {
        localStorage.setItem(STATUS_LOCALE_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const getLabel = useCallback(
    (status: DisplayStatusKey) => getStatusDisplayLabel(status, locale),
    [locale]
  );

  const value = useMemo(
    () => ({ locale, setLocale, toggleLocale, getLabel }),
    [locale, setLocale, toggleLocale, getLabel]
  );

  return (
    <StatusLabelContext.Provider value={value}>
      {children}
    </StatusLabelContext.Provider>
  );
}

export function useStatusLabels() {
  return useContext(StatusLabelContext);
}
