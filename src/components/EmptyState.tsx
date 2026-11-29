import { Plus } from 'lucide-react';

interface EmptyStateProps {
  variant: 'tasks' | 'notes' | 'filter' | 'history';
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  variant,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-2xl border border-dashed border-slate-300/90 dark:border-slate-700/80 bg-[var(--bg-surface)]/75 surface-card">
      <div
        className="mb-4 w-16 h-16 rounded-2xl bg-blue-50 dark:bg-blue-500/12 border border-blue-100 dark:border-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center"
        aria-hidden="true"
      >
        {variant === 'tasks' && (
          <svg width="36" height="36" viewBox="0 0 40 40" fill="none">
            <rect
              x="7"
              y="6"
              width="26"
              height="28"
              rx="6"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeOpacity="0.45"
            />
            <path
              d="M13 15H27M13 21H23M13 27H19"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeOpacity="0.7"
            />
            <circle cx="28" cy="27" r="7" className="fill-blue-50 dark:fill-slate-900" />
            <circle cx="28" cy="27" r="6" stroke="currentColor" strokeWidth="1.8" />
            <path
              d="M25.5 27L27.2 28.8L30.8 25.2"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {variant === 'notes' && (
          <svg width="36" height="36" viewBox="0 0 40 40" fill="none">
            <path
              d="M10 9C10 7.34315 11.3431 6 13 6H27C28.6569 6 30 7.34315 30 9V25L23.5 32H13C11.3431 32 10 30.6569 10 29V9Z"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeOpacity="0.55"
            />
            <path
              d="M23.5 32V27C23.5 25.8954 24.3954 25 25.5 25H30"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeOpacity="0.55"
            />
            <path
              d="M15 14.5H25M15 20H22"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        )}

        {variant === 'filter' && (
          <svg width="36" height="36" viewBox="0 0 40 40" fill="none">
            <circle
              cx="18.5"
              cy="18.5"
              r="9.5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeOpacity="0.55"
            />
            <path
              d="M25.5 25.5L32 32"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M15 18.5H22"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        )}

        {variant === 'history' && (
          <svg width="36" height="36" viewBox="0 0 40 40" fill="none">
            <rect
              x="7"
              y="10"
              width="26"
              height="23"
              rx="5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeOpacity="0.55"
            />
            <path
              d="M7 16.5H33M14 7V12M26 7V12"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <circle cx="20" cy="24.5" r="4.5" stroke="currentColor" strokeWidth="1.8" />
            <path
              d="M20 22.3V24.5L21.6 25.7"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        )}
      </div>

      <h3 className="text-base font-bold text-[var(--text-primary)] mb-1">
        {title}
      </h3>
      <p className="text-sm text-[var(--text-muted)] max-w-xs leading-relaxed">
        {description}
      </p>

      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-sm font-semibold shadow-sm shadow-blue-600/20 inline-flex items-center gap-2 active:scale-[0.98] transition-all cursor-pointer"
        >
          {variant !== 'filter' && <Plus className="w-4 h-4 shrink-0" />}
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
  );
}
