import { Sparkles, Sun, Sunset, Moon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo } from 'react';
import { cairoClock } from '../shared/cairoTime';

/**
 * Single easy-to-edit list of short optimistic Arabic lines shown below the
 * time-aware greeting right after login.
 */
export const WELCOME_OPTIMISTIC_LINES: readonly string[] = [
  'يومك موفق بإذن الله',
  'خطوة خطوة وهنخلص كل حاجة',
  'ربنا يسهّل شغلك النهارده',
  'بداية حلوة ليوم مليان إنجاز',
  'توكّل على الله وابدأ بأهم مهمة',
] as const;

export const WELCOME_AUTO_DISMISS_MS = 1200;

export interface WelcomeIdentity {
  profileName?: string | null;
  displayName?: string | null;
  email?: string | null;
}

/**
 * Extracts the user's first name from their profile/member display name.
 * Returns null if missing or if only an email / email-prefix fallback is present.
 */
export function extractWelcomeFirstName(identity: WelcomeIdentity): string | null {
  const rawProfile = identity.profileName?.trim();
  if (rawProfile && !rawProfile.includes('@')) {
    const first = rawProfile.split(/\s+/)[0]?.trim();
    if (first) return first;
  }

  const rawDisplay = identity.displayName?.trim();
  if (!rawDisplay || rawDisplay.includes('@')) return null;

  const emailLocal =
    identity.email && identity.email.includes('@')
      ? identity.email.split('@')[0]?.trim().toLowerCase()
      : null;
  if (emailLocal && rawDisplay.toLowerCase() === emailLocal) {
    return null;
  }

  const first = rawDisplay.split(/\s+/)[0]?.trim();
  return first || null;
}

/**
 * Returns the Cairo-time greeting line and time-of-day slot:
 * - 05:00 to 12:00: "صباح الخير يا [الاسم]" (fallback: "صباح الخير")
 * - 12:00 to 17:00: "أهلاً يا [الاسم]" (fallback: "أهلاً بك")
 * - 17:00 to 05:00: "مساء الخير يا [الاسم]" (fallback: "مساء الخير")
 */
export function buildCairoWelcomeGreeting(firstName: string | null, date = new Date()): {
  greeting: string;
  period: 'morning' | 'afternoon' | 'evening';
} {
  const { hour } = cairoClock(date);

  if (hour >= 5 && hour < 12) {
    return {
      greeting: firstName ? `صباح الخير يا ${firstName}` : 'صباح الخير',
      period: 'morning',
    };
  }

  if (hour >= 12 && hour < 17) {
    return {
      greeting: firstName ? `أهلاً يا ${firstName}` : 'أهلاً بك',
      period: 'afternoon',
    };
  }

  return {
    greeting: firstName ? `مساء الخير يا ${firstName}` : 'مساء الخير',
    period: 'evening',
  };
}

interface WelcomeOverlayProps {
  open: boolean;
  identity: WelcomeIdentity | null;
  onDismiss: () => void;
}

/**
 * Purely cosmetic, non-blocking post-login greeting overlay.
 * Renders over the already-mounted main app while data loads in parallel behind it.
 * Auto-dismisses after ~1.2s or immediately when tapped/clicked or via keyboard.
 */
export function WelcomeOverlay({ open, identity, onDismiss }: WelcomeOverlayProps) {
  // Snapshot greeting + random optimistic line once per open so background data renders never flicker it
  const content = useMemo(() => {
    if (!open || !identity) return null;
    const firstName = extractWelcomeFirstName(identity);
    const { greeting, period } = buildCairoWelcomeGreeting(firstName);
    const lineIndex = Math.floor(Math.random() * WELCOME_OPTIMISTIC_LINES.length);
    const optimisticLine = WELCOME_OPTIMISTIC_LINES[lineIndex] ?? WELCOME_OPTIMISTIC_LINES[0];
    return { greeting, period, optimisticLine };
  }, [open, identity]);

  useEffect(() => {
    if (!open) return;

    const timer = window.setTimeout(() => {
      onDismiss();
    }, WELCOME_AUTO_DISMISS_MS);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onDismiss]);

  const PeriodIcon =
    content?.period === 'morning'
      ? Sun
      : content?.period === 'afternoon'
        ? Sunset
        : Moon;

  const iconTone =
    content?.period === 'morning'
      ? 'bg-amber-500/15 text-amber-400 border-amber-500/25'
      : content?.period === 'afternoon'
        ? 'bg-blue-500/15 text-blue-400 border-blue-500/25'
        : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/25';

  return (
    <AnimatePresence>
      {open && content && (
        <motion.div
          role="button"
          tabIndex={0}
          aria-label="تخطي رسالة الترحيب"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          onClick={onDismiss}
          className="fixed inset-0 z-50 flex items-center justify-center p-5 bg-slate-950/60 backdrop-blur-sm cursor-pointer select-none"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="w-full max-w-sm rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card px-6 py-7 text-center shadow-2xl overflow-hidden relative"
          >
            <div className="flex flex-col items-center gap-3.5">
              <div
                className={`w-12 h-12 rounded-2xl border inline-flex items-center justify-center ${iconTone}`}
              >
                <PeriodIcon className="w-6 h-6" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight leading-snug">
                  {content.greeting}
                </h2>
                <p className="text-sm text-[var(--text-secondary)] inline-flex items-center justify-center gap-1.5 leading-relaxed">
                  <Sparkles className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400 shrink-0" />
                  <span>{content.optimisticLine}</span>
                </p>
              </div>
            </div>

            {/* Subtle 1.2s auto-dismiss progress bar */}
            <div className="mt-6 h-1 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <motion.div
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: WELCOME_AUTO_DISMISS_MS / 1000, ease: 'linear' }}
                className="h-full w-full origin-right bg-blue-500/80 dark:bg-blue-400/80 rounded-full"
              />
            </div>

            <p className="mt-2.5 text-[11px] text-[var(--text-muted)]">
              اضغط في أي مكان للمتابعة
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
