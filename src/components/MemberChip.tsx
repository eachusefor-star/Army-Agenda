import { getMemberName, MEMBER_STYLES, TEAM_MEMBERS } from '../shared/types';

interface MemberChipProps {
  memberId: number | null;
  prefix?: string;
  compact?: boolean;
}

export function MemberChip({ memberId, prefix, compact = false }: MemberChipProps) {
  if (!memberId) return null;
  const style = MEMBER_STYLES[memberId] ?? MEMBER_STYLES[1];
  const name = getMemberName(memberId);

  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {prefix && (
        <span className="text-xs text-[var(--text-muted)]">{prefix}</span>
      )}
      <span
        className={`inline-flex items-center gap-1.5 rounded-full ps-1 pe-2.5 py-0.5 ring-1 ring-inset ${style.bg} ${style.text} ${style.ring}`}
      >
        <span
          className={`inline-flex items-center justify-center rounded-full bg-white/85 dark:bg-slate-900/60 font-bold ${
            compact ? 'w-4 h-4 text-[10px]' : 'w-5 h-5 text-[11px]'
          }`}
          aria-hidden="true"
        >
          {style.initial}
        </span>
        <span className={compact ? 'text-xs font-medium' : 'text-xs font-semibold'}>
          {name}
        </span>
      </span>
    </span>
  );
}

interface MemberSelectProps {
  value: number;
  onChange: (memberId: number) => void;
  ariaLabel: string;
  id?: string;
  className?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
}

export function MemberSelect({
  value,
  onChange,
  ariaLabel,
  id,
  className = '',
  allowEmpty = false,
  emptyLabel = 'غير محدد',
}: MemberSelectProps) {
  return (
    <select
      id={id}
      value={value || ''}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label={ariaLabel}
      className={`min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors ${className}`}
    >
      {allowEmpty && <option value="">{emptyLabel}</option>}
      {TEAM_MEMBERS.map((member) => (
        <option key={member.id} value={member.id}>
          {member.name}
        </option>
      ))}
    </select>
  );
}
