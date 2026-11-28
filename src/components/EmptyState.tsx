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
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-2xl border border-dashed border-[#DFD8CA] dark:border-[#263437] bg-white/50 dark:bg-[#172123]/50">
      <div className="mb-4 text-[#0F6B63] dark:text-[#3CC1B1]" aria-hidden="true">
        {variant === 'tasks' && (
          <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
            <rect
              x="10"
              y="8"
              width="36"
              height="40"
              rx="8"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeOpacity="0.4"
            />
            <path
              d="M19 20H37M19 28H33M19 36H27"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeOpacity="0.65"
            />
            <circle cx="38" cy="37" r="9" className="fill-[#F7F4EE] dark:fill-[#101617]" />
            <circle cx="38" cy="37" r="8" stroke="currentColor" strokeWidth="1.75" />
            <path
              d="M34.5 37L37 39.5L41.5 34.5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {variant === 'notes' && (
          <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
            <path
              d="M14 12C14 9.79086 15.7909 8 18 8H38C40.2091 8 42 9.79086 42 12V35L33 44H18C15.7909 44 14 42.2091 14 40V12Z"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeOpacity="0.5"
            />
            <path
              d="M33 44V37C33 35.8954 33.8954 35 35 35H42"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeOpacity="0.5"
            />
            <path
              d="M21 19H35M21 26H31"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        )}

        {variant === 'filter' && (
          <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
            <circle
              cx="26"
              cy="26"
              r="14"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeOpacity="0.5"
            />
            <path
              d="M36.5 36.5L45 45"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M21 26H31"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeOpacity="0.7"
            />
          </svg>
        )}

        {variant === 'history' && (
          <svg width="56" height="56" viewBox="0 0 56 56" fill="none">
            <rect
              x="9"
              y="13"
              width="38"
              height="33"
              rx="7"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeOpacity="0.5"
            />
            <path
              d="M9 22H47M19 9V16M37 9V16"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <circle cx="28" cy="34" r="5" stroke="currentColor" strokeWidth="1.75" />
            <path
              d="M28 31.5V34L30 35.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        )}
      </div>

      <h3 className="font-display text-base font-bold text-[#1B2A2F] dark:text-[#E8EFEF] mb-1">
        {title}
      </h3>
      <p className="text-sm text-[#6B7776] dark:text-[#96A8A7] max-w-xs leading-relaxed">
        {description}
      </p>

      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 min-h-[44px] px-5 py-2 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#2FAF9F] text-white dark:text-[#0F1B1A] text-sm font-semibold transition-colors cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
