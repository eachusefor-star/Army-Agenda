import { motion } from 'motion/react';
import { toArabicNumber } from '../shared/cairoTime';

interface ProgressRingProps {
  completed: number;
  total: number;
  size?: number;
  strokeWidth?: number;
  showLabel?: boolean;
  label?: string;
}

export function ProgressRing({
  completed,
  total,
  size = 52,
  strokeWidth = 4.5,
  showLabel = true,
  label,
}: ProgressRingProps) {
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label || `نسبة الإنجاز ${toArabicNumber(pct)} بالمئة`}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-200 dark:text-slate-800"
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={false}
          animate={{ strokeDashoffset: offset }}
          transition={{ type: 'spring', stiffness: 130, damping: 22 }}
          className={
            pct === 100 && total > 0
              ? 'text-emerald-500 dark:text-emerald-400'
              : 'text-blue-600 dark:text-blue-400'
          }
        />
      </svg>
      {showLabel && (
        <span
          className={`absolute font-bold tabular-nums leading-none text-[var(--text-primary)] ${
            size <= 40 ? 'text-[10px]' : size <= 48 ? 'text-[11px]' : 'text-xs'
          }`}
        >
          {toArabicNumber(pct)}٪
        </span>
      )}
    </div>
  );
}
