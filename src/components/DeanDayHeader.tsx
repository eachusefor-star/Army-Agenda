import {
  AlertTriangle,
  Calendar,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Repeat2,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  formatArabicDate,
  formatArabicShortDate,
  shiftIsoDate,
} from '../shared/cairoTime';
import {
  MEMBER_STYLES,
  TEAM_MEMBERS,
  getMemberName,
  resolveUserDisplayName,
  type DeanDayMeta,
  type Member,
  type UserProfile,
} from '../shared/types';

interface DeanDayHeaderProps {
  selectedDate: string;
  todayDate: string;
  members: Member[];
  profiles: UserProfile[];
  assignment: DeanDayMeta | undefined;
  isLoading: boolean;
  isSaving: boolean;
  onSelectDate: (nextDate: string) => void;
  onSelectMember: (memberId: number | null) => void;
  onAssignConsecutiveDays?: (memberId: number) => void;
}

export function DeanDayHeader({
  selectedDate,
  todayDate,
  members,
  profiles,
  assignment,
  isLoading,
  isSaving,
  onSelectDate,
  onSelectMember,
  onAssignConsecutiveDays,
}: DeanDayHeaderProps) {
  const effectiveMembers = members.length > 0 ? members : [...TEAM_MEMBERS];
  const tomorrowDate = shiftIsoDate(todayDate, 1);
  const nextAfterSelectedDate = shiftIsoDate(selectedDate, 1);
  const yesterdayDate = shiftIsoDate(todayDate, -1);

  const isToday = selectedDate === todayDate;
  const isTomorrow = selectedDate === tomorrowDate;
  const isYesterday = selectedDate === yesterdayDate;
  const isPastDay = selectedDate < todayDate;

  const relativeLabel = isToday
    ? 'اليوم'
    : isTomorrow
      ? 'غداً'
      : isYesterday
        ? 'أمس'
        : null;

  const fullArabicDate = formatArabicDate(selectedDate);
  const selectedMemberId = assignment?.member_id ?? null;
  const selectedMemberName =
    selectedMemberId !== null ? getMemberName(selectedMemberId, effectiveMembers) : null;
  const prevAssignment = assignment?.previousAssignment ?? null;
  const prevMemberName = prevAssignment
    ? getMemberName(prevAssignment.member_id, effectiveMembers)
    : null;

  const canRepeatPrevious = Boolean(
    prevAssignment && prevAssignment.member_id !== selectedMemberId
  );

  const setByName = assignment?.set_by
    ? resolveUserDisplayName(assignment.set_by, profiles, effectiveMembers)
    : null;

  return (
    <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-4 sm:p-5 space-y-4">
      {/* Row 1: Day Title + Date Switcher (Today / Tomorrow / Prev-Next / Calendar Picker) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[var(--border-subtle)]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] tracking-tight">
              {relativeLabel ? (
                <>
                  <span>{relativeLabel}</span>
                  <span className="mx-1.5 text-[var(--text-muted)] font-normal" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-semibold text-[var(--text-secondary)]">
                    {fullArabicDate}
                  </span>
                </>
              ) : (
                fullArabicDate
              )}
            </h2>
            {isPastDay && (
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                (يوم سابق — المهام للعرض فقط)
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            تحديد مسؤول استقبال العميد لهذا اليوم ينطبق تلقائياً على جميع المهام المفتوحة.
          </p>
        </div>

        {/* Interactive Day Controls */}
        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          <div
            className="inline-flex items-center rounded-xl bg-[var(--bg-subtle)] p-1 border border-[var(--border-default)]"
            role="group"
            aria-label="اختيار اليوم بسرعة"
          >
            <button
              type="button"
              onClick={() => onSelectDate(todayDate)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                isToday
                  ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              اليوم
            </button>
            <button
              type="button"
              onClick={() => onSelectDate(tomorrowDate)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                isTomorrow
                  ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              غداً
            </button>
          </div>

          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => onSelectDate(shiftIsoDate(selectedDate, -1))}
              aria-label="اليوم السابق"
              title="اليوم السابق"
              className="min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <label className="relative min-h-[44px] px-2.5 inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors">
              <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
              <span className="tabular-nums whitespace-nowrap">
                {formatArabicShortDate(selectedDate)}
              </span>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) onSelectDate(e.target.value);
                }}
                aria-label="اختر تاريخاً محدداً لاستقبال العميد"
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
            </label>

            <button
              type="button"
              onClick={() => onSelectDate(shiftIsoDate(selectedDate, 1))}
              aria-label="اليوم التالي"
              title="اليوم التالي"
              className="min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Prominent Unassigned Day Banner */}
      {!isLoading && selectedMemberId === null && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 dark:border-amber-500/45 bg-amber-50 dark:bg-amber-500/15 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle
              className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                لم يتم تحديد مسؤول استقبال العميد لهذا اليوم بعد
              </p>
              <p className="text-xs text-amber-800/90 dark:text-amber-300/90 mt-0.5 leading-relaxed">
                اختر أحد أعضاء الفريق أدناه ليتم إسناد جميع المهام المفتوحة له تلقائياً.
              </p>
            </div>
          </div>

          {prevAssignment && prevMemberName && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => onSelectMember(prevAssignment.member_id)}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
            >
              <Repeat2 className="w-4 h-4 shrink-0" />
              <span>تكرار مسؤول اليوم السابق ({prevMemberName})</span>
            </button>
          )}
        </div>
      )}

      {/* Row 2: "Who receives the Dean on this day?" Member Selector */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <UserCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
            <span className="text-sm font-bold text-[var(--text-primary)]">
              من يستقبل العميد في هذا اليوم؟
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {assignment?.isAutoCarried && selectedMemberId !== null && (
              <span className="text-[11px] font-medium text-[var(--text-muted)]">
                مكرّر تلقائياً من اليوم السابق · قابل للتعديل
              </span>
            )}
            {!assignment?.isAutoCarried && setByName && selectedMemberId !== null && (
              <span className="text-[11px] font-medium text-[var(--text-muted)]">
                حدّده {setByName}
              </span>
            )}
          </div>
        </div>

        {/* Team Member Tactile Selector Grid */}
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-2"
          role="radiogroup"
          aria-label="اختر مسؤول استقبال العميد لهذا اليوم"
        >
          {effectiveMembers.map((member) => {
            const active = selectedMemberId === member.id;
            const st = MEMBER_STYLES[member.id] ?? MEMBER_STYLES[1];
            return (
              <button
                key={member.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={isSaving || isLoading}
                onClick={() => {
                  if (!active) onSelectMember(member.id);
                }}
                className={`min-h-[48px] px-3 py-2 rounded-xl border text-sm font-semibold flex items-center justify-between gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 ${
                  active
                    ? 'bg-blue-600/10 dark:bg-blue-500/20 border-blue-500 dark:border-blue-400 text-blue-800 dark:text-blue-200 ring-1 ring-blue-500/25'
                    : 'bg-[var(--bg-subtle)]/65 dark:bg-slate-800/50 border-[var(--border-default)] text-[var(--text-primary)] hover:border-slate-300 dark:hover:border-slate-600 hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-full inline-flex items-center justify-center text-xs font-bold shrink-0 ring-1 ring-inset ${st.bg} ${st.text} ${st.ring}`}
                    aria-hidden="true"
                  >
                    {st.initial}
                  </span>
                  <span className="truncate">{member.name}</span>
                </span>
                {active && (
                  <Check
                    className="w-4 h-4 text-blue-600 dark:text-blue-300 shrink-0"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Utility Row: Assign 2 Days in a Row + Repeat Previous Day + Clear Selection */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            {selectedMemberId !== null &&
              selectedMemberName &&
              !isPastDay &&
              onAssignConsecutiveDays && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => onAssignConsecutiveDays(selectedMemberId)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold border border-blue-200 dark:border-blue-500/35 bg-blue-50 hover:bg-blue-100 dark:bg-blue-500/15 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <CalendarPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    تعيين {selectedMemberName} لليوم التالي أيضاً (
                    {formatArabicShortDate(nextAfterSelectedDate)})
                  </span>
                </button>
              )}

            {prevAssignment && prevMemberName ? (
              <button
                type="button"
                disabled={isSaving || !canRepeatPrevious}
                onClick={() => onSelectMember(prevAssignment.member_id)}
                className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-all whitespace-nowrap ${
                  canRepeatPrevious
                    ? 'border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300 dark:hover:bg-blue-500/15 dark:hover:text-blue-300 text-[var(--text-secondary)] active:scale-95 cursor-pointer'
                    : 'text-[var(--text-muted)] cursor-default opacity-75'
                }`}
              >
                <Repeat2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {canRepeatPrevious
                    ? `تكرار مسؤول اليوم السابق (${prevMemberName})`
                    : `مطابق لمسؤول اليوم السابق (${prevMemberName})`}
                </span>
              </button>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">
                كل مهام استقبال العميد لهذا اليوم تُسند تلقائياً لنفس الشخص المختار.
              </span>
            )}
          </div>

          {selectedMemberId !== null && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => onSelectMember(null)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12 inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
            >
              <UserX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>مسح الاختيار</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
