import {
  ArrowLeftRight,
  CalendarCheck2,
  CalendarClock,
  GraduationCap,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { formatArabicShortDate } from '../shared/cairoTime';
import type { TaskListType, TaskLogItem } from '../shared/types';

export type TaskBoxKind = 'carried' | 'sudden' | 'general' | 'scheduled' | 'dean' | 'routine';

export interface TaskBoxTheme {
  kind: TaskBoxKind;
  /** Primary short Arabic category kicker rendered inline at top of the box */
  label: string;
  /** Optional secondary unboxed metadata qualifiers (e.g. "مفاجئة", "عامة") */
  secondaryTags: string[];
  Icon: LucideIcon;
  /** Distinct box surface + border classes for active (unfinished) state */
  cardSurfaceClass: string;
  /** Distinct box surface + border classes for completed state */
  doneSurfaceClass: string;
  /** Crisp top-edge gradient accent ribbon */
  topBarClass: string;
  /** Softened top-edge ribbon when completed */
  doneTopBarClass: string;
  /** Kicker icon & text tint */
  kickerTextClass: string;
  /** Subtle corner geometric SVG motif color */
  motifColorClass: string;
  /** Inner divider border tint harmonized with the box color */
  dividerClass: string;
}

const THEME_MAP: Record<TaskBoxKind, Omit<TaskBoxTheme, 'label' | 'secondaryTags'>> = {
  carried: {
    kind: 'carried',
    Icon: ArrowLeftRight,
    cardSurfaceClass:
      'bg-gradient-to-bl from-rose-50/92 via-red-50/30 to-white/95 dark:from-rose-950/55 dark:via-[#220E19]/92 dark:to-[#120B17]/92 border-rose-300/95 dark:border-rose-500/45',
    doneSurfaceClass:
      'bg-emerald-50/45 dark:bg-emerald-950/22 border-emerald-200/80 dark:border-emerald-500/28',
    topBarClass: 'bg-gradient-to-l from-rose-600 via-red-500 to-rose-300/25',
    doneTopBarClass: 'bg-gradient-to-l from-rose-400/55 via-emerald-400/40 to-transparent',
    kickerTextClass: 'text-rose-700 dark:text-rose-300',
    motifColorClass: 'text-rose-600 dark:text-rose-400',
    dividerClass: 'border-rose-200/75 dark:border-rose-500/20',
  },
  sudden: {
    kind: 'sudden',
    Icon: Zap,
    cardSurfaceClass:
      'bg-gradient-to-bl from-amber-50/94 via-orange-50/38 to-white/95 dark:from-amber-950/55 dark:via-[#24160A]/92 dark:to-[#16100B]/92 border-amber-300/95 dark:border-amber-500/48',
    doneSurfaceClass:
      'bg-emerald-50/45 dark:bg-emerald-950/22 border-emerald-200/80 dark:border-emerald-500/28',
    topBarClass: 'bg-gradient-to-l from-amber-500 via-orange-500 to-amber-300/25',
    doneTopBarClass: 'bg-gradient-to-l from-amber-400/55 via-emerald-400/40 to-transparent',
    kickerTextClass: 'text-amber-800 dark:text-amber-300',
    motifColorClass: 'text-amber-600 dark:text-amber-400',
    dividerClass: 'border-amber-200/80 dark:border-amber-500/22',
  },
  general: {
    kind: 'general',
    Icon: Users,
    cardSurfaceClass:
      'bg-gradient-to-bl from-teal-50/90 via-emerald-50/30 to-white/95 dark:from-teal-950/50 dark:via-[#0A2026]/92 dark:to-[#08151D]/92 border-teal-300/90 dark:border-teal-500/42',
    doneSurfaceClass:
      'bg-emerald-50/45 dark:bg-emerald-950/22 border-emerald-200/80 dark:border-emerald-500/28',
    topBarClass: 'bg-gradient-to-l from-teal-600 via-emerald-500 to-teal-300/25',
    doneTopBarClass: 'bg-gradient-to-l from-teal-400/55 via-emerald-400/40 to-transparent',
    kickerTextClass: 'text-teal-700 dark:text-teal-300',
    motifColorClass: 'text-teal-600 dark:text-teal-400',
    dividerClass: 'border-teal-200/75 dark:border-teal-500/20',
  },
  scheduled: {
    kind: 'scheduled',
    Icon: CalendarClock,
    cardSurfaceClass:
      'bg-gradient-to-bl from-sky-50/90 via-cyan-50/25 to-white/95 dark:from-sky-950/50 dark:via-[#0B1D33]/92 dark:to-[#081326]/92 border-sky-300/90 dark:border-sky-500/42',
    doneSurfaceClass:
      'bg-emerald-50/45 dark:bg-emerald-950/22 border-emerald-200/80 dark:border-emerald-500/28',
    topBarClass: 'bg-gradient-to-l from-sky-600 via-cyan-500 to-sky-300/25',
    doneTopBarClass: 'bg-gradient-to-l from-sky-400/55 via-emerald-400/40 to-transparent',
    kickerTextClass: 'text-sky-700 dark:text-sky-300',
    motifColorClass: 'text-sky-600 dark:text-sky-400',
    dividerClass: 'border-sky-200/75 dark:border-sky-500/20',
  },
  dean: {
    kind: 'dean',
    Icon: GraduationCap,
    cardSurfaceClass:
      'bg-gradient-to-bl from-violet-50/88 via-indigo-50/25 to-white/95 dark:from-violet-950/48 dark:via-[#171130]/92 dark:to-[#0F0C24]/92 border-violet-300/85 dark:border-violet-500/40',
    doneSurfaceClass:
      'bg-emerald-50/45 dark:bg-emerald-950/22 border-emerald-200/80 dark:border-emerald-500/28',
    topBarClass: 'bg-gradient-to-l from-violet-600 via-indigo-500 to-violet-300/25',
    doneTopBarClass: 'bg-gradient-to-l from-violet-400/55 via-emerald-400/40 to-transparent',
    kickerTextClass: 'text-violet-700 dark:text-violet-300',
    motifColorClass: 'text-violet-600 dark:text-violet-400',
    dividerClass: 'border-violet-200/75 dark:border-violet-500/20',
  },
  routine: {
    kind: 'routine',
    Icon: CalendarCheck2,
    cardSurfaceClass:
      'bg-gradient-to-bl from-blue-50/82 via-white/96 to-white/92 dark:from-blue-950/45 dark:via-[#0D1A38]/92 dark:to-[#0A142C]/90 border-blue-200/95 dark:border-blue-500/32',
    doneSurfaceClass:
      'bg-emerald-50/45 dark:bg-emerald-950/22 border-emerald-200/80 dark:border-emerald-500/28',
    topBarClass: 'bg-gradient-to-l from-blue-600 via-sky-500 to-blue-300/25',
    doneTopBarClass: 'bg-gradient-to-l from-blue-400/55 via-emerald-400/40 to-transparent',
    kickerTextClass: 'text-blue-700 dark:text-blue-300',
    motifColorClass: 'text-blue-600 dark:text-blue-400',
    dividerClass: 'border-blue-200/70 dark:border-blue-500/18',
  },
};

export function resolveTaskBoxTheme(
  item: TaskLogItem,
  list: TaskListType,
  options: { isViewingFutureDay?: boolean; viewingDate?: string }
): TaskBoxTheme {
  const isSudden = item.task_type === 'sudden';
  const isGeneral = Boolean(item.is_general);
  const isCarried = Boolean(item.carried_from);
  const secondaryTags: string[] = [];

  if (list === 'dean') {
    if (isCarried && item.carried_from) {
      secondaryTags.push(`مرحّلة من ${formatArabicShortDate(item.carried_from)}`);
    }
    return {
      ...THEME_MAP.dean,
      label: 'استقبال العميد',
      secondaryTags,
    };
  }

  if (isCarried && item.carried_from) {
    if (isSudden) secondaryTags.push('مفاجئة');
    if (isGeneral) secondaryTags.push('عامة');
    return {
      ...THEME_MAP.carried,
      label: `مرحّلة من ${formatArabicShortDate(item.carried_from)}`,
      secondaryTags,
    };
  }

  if (isSudden) {
    if (isGeneral) secondaryTags.push('عامة للفريق');
    if (options.isViewingFutureDay && options.viewingDate) {
      secondaryTags.push(`مجدولة لـ ${formatArabicShortDate(options.viewingDate)}`);
    }
    return {
      ...THEME_MAP.sudden,
      label: 'مهمة مفاجئة',
      secondaryTags,
    };
  }

  if (options.isViewingFutureDay && options.viewingDate) {
    if (isGeneral) secondaryTags.push('عامة');
    return {
      ...THEME_MAP.scheduled,
      label: `مجدولة لـ ${formatArabicShortDate(options.viewingDate)}`,
      secondaryTags,
    };
  }

  if (isGeneral) {
    return {
      ...THEME_MAP.general,
      label: 'مهمة عامة للفريق',
      secondaryTags,
    };
  }

  return {
    ...THEME_MAP.routine,
    label: 'مهمة يومية',
    secondaryTags,
  };
}

/**
 * Distinct subtle geometric SVG corner artwork rendered behind each task box
 * so each task type has its own recognizable architectural graphic signature.
 */
export function TaskBoxMotif({
  kind,
  className,
}: {
  kind: TaskBoxKind;
  className: string;
}) {
  switch (kind) {
    case 'sudden':
      // Sharp signal flash & pulse rings motif (Sudden / Urgent Added Task)
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 120 120"
          fill="none"
          className={`pointer-events-none select-none absolute -top-2 -end-2 w-24 h-24 opacity-[0.11] dark:opacity-[0.16] ${className}`}
        >
          <circle cx="92" cy="28" r="46" stroke="currentColor" strokeWidth="1.2" strokeDasharray="4 4" />
          <circle cx="92" cy="28" r="30" stroke="currentColor" strokeWidth="1.2" />
          <path
            d="M84 12L66 42H80L72 68L98 34H83L92 12H84Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.16"
          />
        </svg>
      );

    case 'carried':
      // Layered carry-over chevrons & return arc motif (Rolled-Over Task)
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 120 120"
          fill="none"
          className={`pointer-events-none select-none absolute -top-2 -end-2 w-24 h-24 opacity-[0.11] dark:opacity-[0.16] ${className}`}
        >
          <path
            d="M38 22H96V64"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeDasharray="3 3"
          />
          <path
            d="M54 34L42 46L54 58"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M72 34L60 46L72 58"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M90 34L78 46L90 58"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="92" cy="28" r="42" stroke="currentColor" strokeWidth="1" />
        </svg>
      );

    case 'general':
      // Interlocking rings / shared team constellation motif (General Team Task)
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 120 120"
          fill="none"
          className={`pointer-events-none select-none absolute -top-2 -end-2 w-24 h-24 opacity-[0.10] dark:opacity-[0.15] ${className}`}
        >
          <circle cx="76" cy="36" r="22" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="98" cy="24" r="22" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="92" cy="52" r="18" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3 3" />
          <circle cx="76" cy="36" r="4" fill="currentColor" fillOpacity="0.35" />
          <circle cx="98" cy="24" r="4" fill="currentColor" fillOpacity="0.35" />
        </svg>
      );

    case 'scheduled':
      // Orbital clock-dial motif (Future Scheduled Task)
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 120 120"
          fill="none"
          className={`pointer-events-none select-none absolute -top-2 -end-2 w-24 h-24 opacity-[0.10] dark:opacity-[0.15] ${className}`}
        >
          <circle cx="88" cy="34" r="32" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="88" cy="34" r="22" stroke="currentColor" strokeWidth="1" strokeDasharray="3 4" />
          <path
            d="M88 18V34L100 42"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'dean':
      // Architectural diamond crest motif (Dean Reception)
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 120 120"
          fill="none"
          className={`pointer-events-none select-none absolute -top-2 -end-2 w-24 h-24 opacity-[0.10] dark:opacity-[0.15] ${className}`}
        >
          <rect
            x="64"
            y="10"
            width="44"
            height="44"
            rx="4"
            transform="rotate(45 86 32)"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <rect
            x="72"
            y="18"
            width="28"
            height="28"
            rx="2"
            transform="rotate(45 86 32)"
            stroke="currentColor"
            strokeWidth="1.2"
            fill="currentColor"
            fillOpacity="0.12"
          />
        </svg>
      );

    case 'routine':
    default:
      // Structured geometric ledger grid & check arc motif (Daily Routine Task)
      return (
        <svg
          aria-hidden="true"
          viewBox="0 0 120 120"
          fill="none"
          className={`pointer-events-none select-none absolute -top-2 -end-2 w-24 h-24 opacity-[0.09] dark:opacity-[0.14] ${className}`}
        >
          <rect x="58" y="10" width="52" height="52" rx="10" stroke="currentColor" strokeWidth="1.5" />
          <path d="M58 26H110" stroke="currentColor" strokeWidth="1.3" />
          <path d="M74 10V26M94 10V26" stroke="currentColor" strokeWidth="1.3" />
          <path
            d="M72 44L81 53L98 35"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}
