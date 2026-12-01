import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CircleDashed,
  Clock,
  Lock,
} from 'lucide-react';
import {
  STATUS_BADGE_TOKENS,
  useStatusLabels,
  type DisplayStatusKey,
} from '../shared/statusLabels';

export function getStatusIcon(status: DisplayStatusKey) {
  switch (status) {
    case 'todo':
      return CircleDashed;
    case 'doing':
      return Clock;
    case 'done':
      return CheckCircle2;
    case 'cancelled':
      return Ban;
    case 'overdue':
      return AlertTriangle;
  }
}

interface StatusLabelTextProps {
  status: DisplayStatusKey;
  className?: string;
}

/**
 * Renders a display-only status label safely isolated inside RTL Arabic text
 * using <bdi> with matching IBM Plex Sans Arabic typography.
 */
export function StatusLabelText({ status, className = '' }: StatusLabelTextProps) {
  const { locale, getLabel } = useStatusLabels();
  return (
    <bdi
      dir={locale === 'en' ? 'ltr' : 'rtl'}
      className={`font-sans tracking-normal ${className}`}
    >
      {getLabel(status)}
    </bdi>
  );
}

interface StatusBadgeProps {
  status: DisplayStatusKey;
  locked?: boolean;
  size?: 'xs' | 'sm';
  className?: string;
}

/**
 * Compact colored status badge with semantic icon and RTL-safe <bdi> isolation.
 * To Do: gray | In Progress: blue | Done: green | Overdue: orange-red.
 */
export function StatusBadge({
  status,
  locked = false,
  size = 'sm',
  className = '',
}: StatusBadgeProps) {
  const { locale, getLabel } = useStatusLabels();
  const tokens = STATUS_BADGE_TOKENS[status];
  const Icon = locked && status === 'done' ? Lock : getStatusIcon(status);
  const label = getLabel(status);

  const sizeClasses =
    size === 'xs'
      ? 'px-2 py-0.5 text-[11px] gap-1'
      : 'px-2.5 py-1 text-xs gap-1.5';

  return (
    <span
      dir={locale === 'en' ? 'ltr' : 'rtl'}
      className={`inline-flex items-center justify-center rounded-full border font-sans font-semibold leading-none whitespace-nowrap shrink-0 select-none ${sizeClasses} ${tokens.bg} ${tokens.text} ${tokens.border} ${className}`}
    >
      <Icon
        className={size === 'xs' ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'}
        aria-hidden="true"
      />
      <bdi dir={locale === 'en' ? 'ltr' : 'rtl'}>{label}</bdi>
    </span>
  );
}
