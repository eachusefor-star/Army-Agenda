import {
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Repeat2,
  UserX,
} from 'lucide-react';
import { useState } from 'react';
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
import { BottomSheet } from './BottomSheet';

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
  const [sheetOpen, setSheetOpen] = useState(false);

  const effectiveMembers = members.length > 0 ? members : [...TEAM_MEMBERS];
  const tomorrowDate = shiftIsoDate(todayDate, 1);
  const nextAfterSelectedDate = shiftIsoDate(selectedDate, 1);

  const isToday = selectedDate === todayDate;
  const isTomorrow = selectedDate === tomorrowDate;
  const isPastDay = selectedDate < todayDate;

  const fullArabicDate = formatArabicDate(selectedDate);
  const shortArabicDate = formatArabicShortDate(selectedDate);
  const nextDayShortDate = formatArabicShortDate(nextAfterSelectedDate);

  const selectedMemberId = assignment?.member_id ?? null;
  const selectedMemberName =
    selectedMemberId !== null ? getMemberName(selectedMemberId, effectiveMembers) : null;
  const selectedStyle =
    selectedMemberId !== null ? (MEMBER_STYLES[selectedMemberId] ?? MEMBER_STYLES[1]) : null;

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

  const handlePickMember = (memberId: number) => {
    if (selectedMemberId !== memberId) {
      onSelectMember(memberId);
    }
    setSheetOpen(false);
  };

  const handleAssignNextDay = () => {
    if (selectedMemberId === null || !onAssignConsecutiveDays || isPastDay) return;
    onAssignConsecutiveDays(selectedMemberId);
    setSheetOpen(false);
  };

  const handleClearSelection = () => {
    if (selectedMemberId === null) return;
    onSelectMember(null);
    setSheetOpen(false);
  };

  return (
    <>
      <div className="space-y-1">
        {/* Row 1: Single compact bar — Today|Tomorrow pill · Flex Date Bar · Receiver Chip */}
        <div className="flex items-center gap-1 sm:gap-2 w-full min-w-0">
          {/* Today | Tomorrow compact pill */}
          <div
            className="inline-flex items-center rounded-full bg-[var(--bg-subtle)] border border-[var(--border-default)] p-0.5 shrink-0"
            role="group"
            aria-label="اختيار اليوم بسرعة"
          >
            <button
              type="button"
              onClick={() => onSelectDate(todayDate)}
              className={`min-h-[40px] px-2 sm:px-3.5 rounded-full text-[11px] sm:text-xs font-bold whitespace-nowrap transition-all cursor-pointer active:scale-[0.97] ${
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
              className={`min-h-[40px] px-2 sm:px-3.5 rounded-full text-[11px] sm:text-xs font-bold whitespace-nowrap transition-all cursor-pointer active:scale-[0.97] ${
                isTomorrow
                  ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              غدًا
            </button>
          </div>

          {/* Date Bar: › ٢٩ نوفمبر ‹ (flex: 1, preserves prev/next & calendar picker) */}
          <div className="flex-1 min-w-0 min-h-[44px] rounded-full bg-[var(--bg-surface)] border border-[var(--border-default)] flex items-center justify-between px-0.5">
            <button
              type="button"
              onClick={() => onSelectDate(shiftIsoDate(selectedDate, -1))}
              aria-label="اليوم السابق"
              title="اليوم السابق"
              className="relative min-h-[40px] min-w-[28px] sm:min-w-[40px] after:content-[''] after:absolute after:-inset-x-1.5 after:inset-y-0 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <label className="relative flex-1 min-w-0 min-h-[40px] inline-flex items-center justify-center cursor-pointer px-0.5">
              <span className="text-[11px] sm:text-[13px] font-bold text-[var(--text-primary)] tabular-nums whitespace-nowrap truncate">
                {shortArabicDate}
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
              className="relative min-h-[40px] min-w-[28px] sm:min-w-[40px] after:content-[''] after:absolute after:-inset-x-1.5 after:inset-y-0 inline-flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          {/* Receiver Chip (Avatar ~20px + Name + ChevronDown, or Warning "اختر المستقبِل") */}
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            disabled={isSaving}
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            aria-label={
              selectedMemberName
                ? `مستقبِل العميد: ${selectedMemberName} — اضغط للتغيير`
                : 'اختر مستقبِل العميد لهذا اليوم'
            }
            className={`min-h-[44px] rounded-full border inline-flex items-center gap-1 sm:gap-1.5 shrink-0 active:scale-[0.97] transition-all cursor-pointer disabled:opacity-60 ${
              selectedMemberId !== null && selectedMemberName && selectedStyle
                ? 'ps-1.5 pe-1.5 sm:ps-2 sm:pe-2.5 bg-blue-50 dark:bg-blue-500/18 border-blue-200 dark:border-blue-400/35 text-blue-700 dark:text-blue-200 hover:bg-blue-100/80 dark:hover:bg-blue-500/25'
                : isLoading
                  ? 'px-2 sm:px-2.5 bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-muted)]'
                  : 'px-2 sm:px-2.5 bg-amber-50 dark:bg-amber-500/15 border-amber-300/90 dark:border-amber-400/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100/80 dark:hover:bg-amber-500/22'
            }`}
          >
            {selectedMemberId !== null && selectedMemberName && selectedStyle ? (
              <>
                <span
                  className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-bold shrink-0 ring-1 ring-inset ${selectedStyle.bg} ${selectedStyle.text} ${selectedStyle.ring}`}
                  aria-hidden="true"
                >
                  {selectedStyle.initial}
                </span>
                <span className="text-[11px] sm:text-xs font-bold whitespace-nowrap">
                  {selectedMemberName}
                </span>
              </>
            ) : isLoading ? (
              <span className="text-[11px] sm:text-xs font-semibold whitespace-nowrap">جاري...</span>
            ) : (
              <span className="text-[11px] sm:text-xs font-bold whitespace-nowrap">اختر المستقبِل</span>
            )}
            <ChevronDown className="w-3.5 h-3.5 opacity-80 shrink-0" aria-hidden="true" />
          </button>
        </div>

        {/* Minimal read-only hint ONLY when browsing a past day */}
        {isPastDay && (
          <div className="text-[11px] font-medium text-[var(--text-muted)] px-1">
            يوم سابق · المهام للعرض فقط
          </div>
        )}
      </div>

      {/* Receiver Selection Bottom Sheet */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="مستقبِل العميد"
        subtitle={fullArabicDate}
      >
        <div className="space-y-4">
          {/* 4 Member Chips — Single tap selects & auto-closes */}
          <div
            className="grid grid-cols-2 gap-2.5"
            role="radiogroup"
            aria-label="اختر مستقبِل العميد لهذا اليوم"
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
                  onClick={() => handlePickMember(member.id)}
                  className={`min-h-[48px] px-3.5 py-2.5 rounded-2xl border text-sm font-bold flex items-center justify-between gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 ${
                    active
                      ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-500 dark:border-blue-400 text-blue-800 dark:text-blue-200 ring-1 ring-blue-500/25'
                      : 'bg-[var(--bg-subtle)]/75 dark:bg-slate-800/60 border-[var(--border-default)] text-[var(--text-primary)] hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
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

          {/* Two Ghost Utility Actions */}
          <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
            <button
              type="button"
              disabled={isSaving || isPastDay || selectedMemberId === null || !onAssignConsecutiveDays}
              onClick={handleAssignNextDay}
              className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-500/15 inline-flex items-center justify-center sm:justify-start gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>تعيين لليوم التالي أيضًا ({nextDayShortDate})</span>
            </button>

            <button
              type="button"
              disabled={isSaving || selectedMemberId === null}
              onClick={handleClearSelection}
              className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/12 inline-flex items-center justify-center sm:justify-start gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <UserX className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>مسح الاختيار</span>
            </button>
          </div>

          {/* Optional repeat-previous-day ghost shortcut when unassigned */}
          {canRepeatPrevious && prevAssignment && prevMemberName && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handlePickMember(prevAssignment.member_id)}
              className="w-full min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
            >
              <Repeat2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>تكرار مستقبِل اليوم السابق ({prevMemberName})</span>
            </button>
          )}

          {/* Quiet explanatory note moved inside the sheet */}
          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed text-center pt-1">
            كل مهام استقبال العميد لهذا اليوم تُسند تلقائياً لنفس الشخص المختار.
            {assignment?.isAutoCarried && selectedMemberId !== null
              ? ' (مكرّر تلقائياً من اليوم السابق)'
              : !assignment?.isAutoCarried && setByName && selectedMemberId !== null
                ? ` · حدّده ${setByName}`
                : ''}
          </p>
        </div>
      </BottomSheet>
    </>
  );
}
