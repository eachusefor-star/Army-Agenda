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
        <span className="text-xs text-[#6B7776] dark:text-[#8E9F9E]">{prefix}</span>
      )}
      <span
        className={`inline-flex items-center gap-1.5 rounded-full ps-1 pe-2.5 py-0.5 ring-1 ring-inset ${style.bg} ${style.text} ${style.ring}`}
      >
        <span
          className={`inline-flex items-center justify-center rounded-full bg-white/75 dark:bg-black/25 font-display font-bold ${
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
      className={`min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-[#FAF8F4] dark:bg-[#121B1D] px-3 text-sm font-medium text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40 transition-colors ${className}`}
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
