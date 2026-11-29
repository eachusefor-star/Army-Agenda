import { Lock } from 'lucide-react';
import { motion } from 'motion/react';

interface AnimatedCheckboxProps {
  checked: boolean;
  locked?: boolean;
  lockedTitle?: string;
  ariaLabel: string;
  onToggle: () => void;
}

/**
 * 44x44px touch-friendly animated SVG completion checkbox.
 * Uses transform/opacity & pathLength draw-in only; renders read-only lock when locked.
 */
export function AnimatedCheckbox({
  checked,
  locked = false,
  lockedTitle,
  ariaLabel,
  onToggle,
}: AnimatedCheckboxProps) {
  if (locked) {
    return (
      <span
        title={lockedTitle}
        aria-label={ariaLabel}
        className="w-11 h-11 -m-2 inline-flex items-center justify-center shrink-0 cursor-not-allowed"
      >
        <span className="w-7 h-7 rounded-full border-2 bg-emerald-500/15 border-emerald-500/45 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center">
          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={ariaLabel}
      aria-pressed={checked}
      className="group w-11 h-11 -m-2 inline-flex items-center justify-center shrink-0 rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
    >
      <motion.span
        whileTap={{ scale: 0.86 }}
        animate={{ scale: checked ? [1, 1.14, 1] : 1 }}
        transition={{ duration: 0.22, ease: 'easeOut' }}
        className={`w-7 h-7 rounded-full border-2 inline-flex items-center justify-center transition-colors ${
          checked
            ? 'bg-emerald-500 border-emerald-500 text-white shadow-xs shadow-emerald-500/30'
            : 'border-slate-300 dark:border-slate-600 bg-[var(--bg-surface)] group-hover:border-blue-500 dark:group-hover:border-blue-400'
        }`}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <motion.path
            d="M3.5 8.2L6.6 11.3L12.7 5.1"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={false}
            animate={{
              pathLength: checked ? 1 : 0,
              opacity: checked ? 1 : 0,
            }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
          />
        </svg>
      </motion.span>
    </button>
  );
}
