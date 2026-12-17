import {
  AtSign,
  Calendar,
  Clock,
  Mic,
  Repeat2,
  ShieldAlert,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  cairoToday,
  formatArabicShortDate,
  shiftIsoDate,
} from '../shared/cairoTime';
import {
  ALL_WEEKDAYS,
  SIX_DAYS_NO_FRIDAY,
  WEEKDAY_OPTIONS,
  formatRepeatDaysSummary,
  getIsoWeekday,
  normalizeRepeatDays,
} from '../shared/repeatDays';
import {
  MEMBER_STYLES,
  TEAM_MEMBERS,
  type Member,
  type TaskListType,
  type TaskLogItem,
  type TaskType,
} from '../shared/types';
import { BottomSheet } from './BottomSheet';
import { MemberChip } from './MemberChip';

export interface TaskFormValues {
  list: TaskListType;
  title: string;
  owner_id: number | null;
  is_general: boolean;
  task_type: TaskType;
  work_date: string;
  repeat_days: number[] | null;
  remind_at: string | null;
}

interface TaskFormSheetProps {
  open: boolean;
  list: TaskListType;
  editingTask: TaskLogItem | null;
  /** When converting a note to a task, pre-fills title & shows list switcher */
  initialTitle?: string;
  convertingNote?: boolean;
  defaultTaskType?: TaskType;
  defaultWorkDate?: string;
  defaultOwnerId?: number | null;
  deanDayOwnerId?: number | null;
  deanDayLabel?: string;
  members?: Member[];
  isAdminOverride?: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (values: TaskFormValues) => void;
  onOpenVoice?: () => void;
}

const QUICK_TIME_PRESETS = [
  { label: '٧:٠٠ ص', value: '07:00' },
  { label: '٩:٠٠ ص', value: '09:00' },
  { label: '١٢:٠٠ م', value: '12:00' },
  { label: '٣:٠٠ م', value: '15:00' },
] as const;

function isoToLocalTimeValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function combineWorkDateAndTimeToIso(workDate: string, timeValue: string): string | null {
  const cleaned = timeValue.trim();
  if (!cleaned || !/^\d{2}:\d{2}$/.test(cleaned)) return null;
  const [hourStr, minuteStr] = cleaned.split(':');
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return null;
  // Work day runs 02:00 AM -> 01:59 AM next calendar day (mirrors SQL map_due_time_to_work_date)
  const effectiveCalendarDate = hour < 2 ? shiftIsoDate(workDate, 1) : workDate;
  const parsed = new Date(`${effectiveCalendarDate}T${cleaned}:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function formatArabicTimeLabel(timeValue: string): string {
  if (!timeValue || !/^\d{2}:\d{2}$/.test(timeValue)) return '';
  const [h, m] = timeValue.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return timeValue;
  const d = new Date(2026, 0, 1, h, m);
  return new Intl.DateTimeFormat('ar-EG', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

type ExpandedDrawer = 'none' | 'date' | 'time' | 'suddenRepeat';

export function TaskFormSheet({
  open,
  list,
  editingTask,
  initialTitle,
  convertingNote = false,
  defaultTaskType,
  defaultWorkDate,
  defaultOwnerId = null,
  deanDayOwnerId = null,
  deanDayLabel,
  members,
  isAdminOverride = false,
  submitting,
  onClose,
  onSubmit,
  onOpenVoice,
}: TaskFormSheetProps) {
  const todayDate = cairoToday();
  const tomorrowDate = shiftIsoDate(todayDate, 1);

  const [selectedList, setSelectedList] = useState<TaskListType>(list);
  const [title, setTitle] = useState('');
  const [taskType, setTaskType] = useState<TaskType>('routine');
  const [isGeneral, setIsGeneral] = useState(false);
  const [ownerId, setOwnerId] = useState<number>(defaultOwnerId ?? 1);
  const [workDateValue, setWorkDateValue] = useState<string>(defaultWorkDate || todayDate);
  const [dueTime, setDueTime] = useState<string>('');
  /** Selected weekdays (0=Sun..6=Sat). For routine tasks: defaults to all 7 days. */
  const [selectedDays, setSelectedDays] = useState<number[]>([...ALL_WEEKDAYS]);
  /** Optional custom weekly repeat toggle when taskType === 'sudden' */
  const [suddenRepeatEnabled, setSuddenRepeatEnabled] = useState(false);

  const [mentionsOpen, setMentionsOpen] = useState(false);
  const [expandedDrawer, setExpandedDrawer] = useState<ExpandedDrawer>('none');

  const effectiveMembers = members && members.length > 0 ? members : [...TEAM_MEMBERS];
  const isDean = selectedList === 'dean';
  const isSudden = taskType === 'sudden';

  useEffect(() => {
    if (!open) return;
    setMentionsOpen(false);
    setExpandedDrawer('none');

    if (editingTask) {
      const nextType: TaskType = editingTask.task_type ?? 'routine';
      const existingRepeat = normalizeRepeatDays(editingTask.repeat_days);
      setSelectedList(editingTask.list);
      setTitle(editingTask.title_snapshot);
      setTaskType(nextType);
      setIsGeneral(Boolean(editingTask.is_general));
      setOwnerId(editingTask.owner_id ?? defaultOwnerId ?? 1);
      setWorkDateValue(editingTask.work_date || editingTask.log_date || todayDate);
      setDueTime(isoToLocalTimeValue(editingTask.due_at ?? editingTask.remind_at));

      if (nextType === 'routine') {
        setSelectedDays(existingRepeat ?? [...ALL_WEEKDAYS]);
        setSuddenRepeatEnabled(false);
      } else {
        setSuddenRepeatEnabled(Boolean(existingRepeat));
        setSelectedDays(existingRepeat ?? [...ALL_WEEKDAYS]);
      }
    } else {
      const nextType: TaskType = convertingNote ? 'sudden' : (defaultTaskType ?? 'routine');
      const initialDate = defaultWorkDate || todayDate;
      setSelectedList(list);
      setTitle(initialTitle ? initialTitle.slice(0, 220) : '');
      setTaskType(nextType);
      setIsGeneral(false);
      setOwnerId(defaultOwnerId ?? effectiveMembers[0]?.id ?? 1);
      setWorkDateValue(initialDate);
      setDueTime('');
      setSelectedDays([...ALL_WEEKDAYS]);
      setSuddenRepeatEnabled(false);
    }
  }, [
    open,
    editingTask,
    list,
    initialTitle,
    convertingNote,
    defaultTaskType,
    defaultWorkDate,
    defaultOwnerId,
    todayDate,
  ]);

  const effectiveRepeatDays = useMemo(() => {
    if (taskType === 'routine') {
      return normalizeRepeatDays(selectedDays);
    }
    return suddenRepeatEnabled ? normalizeRepeatDays(selectedDays) : null;
  }, [taskType, selectedDays, suddenRepeatEnabled]);

  const repeatSummary = useMemo(
    () =>
      formatRepeatDaysSummary(
        taskType === 'routine' || suddenRepeatEnabled ? selectedDays : null,
        taskType
      ),
    [taskType, suddenRepeatEnabled, selectedDays]
  );

  const isAllSevenDays = selectedDays.length === 7;
  const isSixDaysNoFriday =
    selectedDays.length === 6 && !selectedDays.includes(5);

  const toggleWeekday = (dow: number) => {
    setSelectedDays((prev) => {
      if (prev.includes(dow)) {
        // Keep at least one weekday selected for an active weekly schedule
        if (prev.length <= 1) return prev;
        return prev.filter((d) => d !== dow);
      }
      return [...prev, dow];
    });
  };

  const handleSelectTaskType = (nextType: TaskType) => {
    setTaskType(nextType);
    if (nextType === 'routine') {
      if (selectedDays.length === 0) setSelectedDays([...ALL_WEEKDAYS]);
      if (expandedDrawer === 'suddenRepeat') setExpandedDrawer('none');
    } else if (!suddenRepeatEnabled) {
      setExpandedDrawer((curr) => (curr === 'suddenRepeat' ? 'none' : curr));
    }
  };

  const handleToggleSuddenRepeat = () => {
    if (!suddenRepeatEnabled) {
      setSuddenRepeatEnabled(true);
      const currentDow = getIsoWeekday(workDateValue || todayDate);
      if (selectedDays.length === 7) {
        setSelectedDays([currentDow]);
      }
      setExpandedDrawer('suddenRepeat');
    } else {
      setExpandedDrawer((curr) => (curr === 'suddenRepeat' ? 'none' : 'suddenRepeat'));
    }
  };

  const insertMention = (name: string) => {
    setTitle((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed} @${name} ` : `@${name} `;
    });
  };

  const dateChipLabel =
    workDateValue === todayDate
      ? 'اليوم'
      : workDateValue === tomorrowDate
        ? 'غدًا'
        : formatArabicShortDate(workDateValue);

  const timeChipLabel = dueTime ? formatArabicTimeLabel(dueTime) : 'وقت التنبيه';

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = title.trim();
    if (!cleaned) return;
    const effectiveIsGeneral = isDean ? false : isGeneral;
    const effectiveDate = workDateValue || todayDate;
    onSubmit({
      list: selectedList,
      title: cleaned,
      owner_id: isDean || effectiveIsGeneral ? null : ownerId,
      is_general: effectiveIsGeneral,
      task_type: taskType,
      work_date: effectiveDate,
      repeat_days: effectiveRepeatDays,
      remind_at: combineWorkDateAndTimeToIso(effectiveDate, dueTime),
    });
  };

  const sheetTitle = editingTask
    ? 'تعديل المهمة'
    : convertingNote
      ? 'تحويل الملاحظة إلى مهمة'
      : isDean
        ? 'مهمة استقبال العميد'
        : 'مهمة جديدة';

  const sheetSubtitle = editingTask
    ? 'يحفظ سجل الأيام السابقة كما هو.'
    : convertingNote
      ? 'تبقى الملاحظة الأصلية محفوظة.'
      : undefined;

  const renderAlarmDayStrip = (accent: 'blue' | 'amber') => (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Repeat2
            className={`w-3.5 h-3.5 shrink-0 ${
              accent === 'amber'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-blue-600 dark:text-blue-400'
            }`}
            aria-hidden="true"
          />
          <span className="text-xs font-bold text-[var(--text-primary)] truncate">
            {repeatSummary}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setSelectedDays([...ALL_WEEKDAYS])}
            className={`px-2 py-1 rounded-lg transition-colors cursor-pointer ${
              isAllSevenDays
                ? accent === 'amber'
                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'bg-blue-600/12 text-blue-700 dark:text-blue-300'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            كل يوم
          </button>
          <span aria-hidden="true" className="text-[var(--border-default)]">
            ·
          </span>
          <button
            type="button"
            onClick={() => setSelectedDays([...SIX_DAYS_NO_FRIDAY])}
            className={`px-2 py-1 rounded-lg transition-colors cursor-pointer ${
              isSixDaysNoFriday
                ? accent === 'amber'
                  ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'bg-blue-600/12 text-blue-700 dark:text-blue-300'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            ٦ أيام
          </button>
          {accent === 'amber' && (
            <>
              <span aria-hidden="true" className="text-[var(--border-default)]">
                ·
              </span>
              <button
                type="button"
                onClick={() => {
                  setSuddenRepeatEnabled(false);
                  setExpandedDrawer('none');
                }}
                className="px-2 py-1 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
              >
                مرة واحدة
              </button>
            </>
          )}
        </div>
      </div>

      {/* Alarm-style 7-day selector strip (Sat -> Fri) */}
      <div
        className="grid grid-cols-7 gap-1.5"
        role="group"
        aria-label="أيام تكرار المهمة في الأسبوع"
      >
        {WEEKDAY_OPTIONS.map((day) => {
          const active = selectedDays.includes(day.dow);
          return (
            <button
              key={day.dow}
              type="button"
              aria-pressed={active}
              aria-label={day.full}
              title={day.full}
              onClick={() => toggleWeekday(day.dow)}
              className={`min-h-[42px] rounded-xl text-[11px] font-bold border transition-all active:scale-95 cursor-pointer flex items-center justify-center ${
                active
                  ? accent === 'amber'
                    ? 'bg-amber-500 border-amber-500 text-slate-950 shadow-xs shadow-amber-500/20'
                    : 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white shadow-xs shadow-blue-600/20'
                  : 'bg-[var(--bg-subtle)]/75 dark:bg-slate-900/70 border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-slate-400/60'
              }`}
            >
              {day.short}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={sheetTitle}
      subtitle={sheetSubtitle}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {isAdminOverride && (
          <div className="rounded-xl border border-amber-300/80 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/15 px-3 py-2 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>تجاوز الإدارة — سيتم تسجيل هذا التعديل في السجل.</span>
          </div>
        )}

        {/* Section switcher only when converting a note */}
        {convertingNote && !editingTask && (
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]">
            <button
              type="button"
              onClick={() => setSelectedList('daily')}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition-all cursor-pointer ${
                selectedList === 'daily'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              المهام اليومية
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedList('dean');
                setIsGeneral(false);
              }}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition-all cursor-pointer ${
                selectedList === 'dean'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              استقبال العميد
            </button>
          </div>
        )}

        {/* Row 1: Compact Mode Switcher (روتينية | مفاجئة) + Inline Voice Icon Button */}
        <div className="flex items-center gap-2">
          <div
            role="radiogroup"
            aria-label="نوع المهمة"
            className="flex-1 grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]"
          >
            <button
              type="button"
              role="radio"
              aria-checked={!isSudden}
              onClick={() => handleSelectTaskType('routine')}
              className={`min-h-[40px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                !isSudden
                  ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Repeat2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>يومية / روتينية</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={isSudden}
              onClick={() => handleSelectTaskType('sudden')}
              className={`min-h-[40px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                isSudden
                  ? 'bg-amber-500 text-slate-950 shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>مهمة مفاجئة</span>
            </button>
          </div>

          {!editingTask && !convertingNote && onOpenVoice && (
            <button
              type="button"
              onClick={onOpenVoice}
              aria-label="إضافة مهمة بالصوت"
              title="إضافة بالصوت"
              className="min-h-[48px] min-w-[48px] h-12 w-12 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/80 hover:bg-blue-600/12 hover:border-blue-400/50 text-blue-600 dark:text-blue-400 inline-flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <Mic className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Row 2: Clean Focal Title Composer + Collapsible @Mention Trigger */}
        <div
          className={`rounded-2xl border bg-[var(--bg-subtle)]/65 dark:bg-slate-900/80 transition-colors overflow-hidden ${
            isSudden
              ? 'border-[var(--border-default)] focus-within:border-amber-500 focus-within:ring-2 focus-within:ring-amber-500/25'
              : 'border-[var(--border-default)] focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/25'
          }`}
        >
          <textarea
            id="task-title-input"
            rows={2}
            required
            maxLength={220}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              isDean
                ? 'اكتب مهمة استقبال العميد...'
                : isSudden
                  ? 'اكتب المهمة المفاجئة...'
                  : 'اكتب عنوان المهمة اليومية...'
            }
            aria-label="عنوان المهمة"
            className="w-full bg-transparent px-3.5 pt-3 pb-2 text-[15px] font-medium text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none resize-none leading-relaxed"
          />

          <div className="px-2.5 py-1.5 border-t border-[var(--border-subtle)]/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 flex-wrap min-w-0">
              <button
                type="button"
                onClick={() => setMentionsOpen((prev) => !prev)}
                aria-expanded={mentionsOpen}
                className={`min-h-[30px] px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  mentionsOpen
                    ? 'bg-blue-600/12 text-blue-700 dark:text-blue-300'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                }`}
              >
                <AtSign className="w-3 h-3" aria-hidden="true" />
                <span>إشارة</span>
              </button>

              {mentionsOpen &&
                effectiveMembers.map((member) => (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => insertMention(member.name)}
                    className="min-h-[30px] px-2 rounded-lg text-[11px] font-semibold bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-blue-700 dark:hover:text-blue-300 active:scale-95 transition-all cursor-pointer"
                  >
                    @{member.name}
                  </button>
                ))}
            </div>

            {title.length > 140 && (
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                {title.length}/220
              </span>
            )}
          </div>
        </div>

        {/* Row 3: Compact 1-Row Visual Assignee Picker (replaces native select) */}
        {isDean ? (
          <div className="flex items-center justify-between gap-2 px-1 py-0.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
              <UserCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
              <span>مسؤول اليوم{deanDayLabel ? ` · ${deanDayLabel}` : ''}</span>
            </span>
            {deanDayOwnerId ? (
              <MemberChip memberId={deanDayOwnerId} compact />
            ) : (
              <span className="text-[var(--text-muted)] font-medium">غير محدد</span>
            )}
          </div>
        ) : (
          <div
            role="radiogroup"
            aria-label="المسؤول عن المهمة"
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
          >
            <button
              type="button"
              role="radio"
              aria-checked={isGeneral}
              onClick={() => setIsGeneral(true)}
              className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-all active:scale-[0.97] cursor-pointer whitespace-nowrap ${
                isGeneral
                  ? 'bg-teal-600/14 dark:bg-teal-500/20 border-teal-500/60 text-teal-800 dark:text-teal-200'
                  : 'bg-[var(--bg-subtle)]/70 border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>عامة</span>
            </button>

            {effectiveMembers.map((member) => {
              const selected = !isGeneral && ownerId === member.id;
              const st = MEMBER_STYLES[member.id] ?? MEMBER_STYLES[1];
              return (
                <button
                  key={member.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setIsGeneral(false);
                    setOwnerId(member.id);
                  }}
                  className={`min-h-[40px] ps-1.5 pe-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-all active:scale-[0.97] cursor-pointer whitespace-nowrap ${
                    selected
                      ? isSudden
                        ? 'bg-amber-500/14 border-amber-500/70 text-amber-900 dark:text-amber-200'
                        : 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-500/65 text-blue-800 dark:text-blue-200'
                      : 'bg-[var(--bg-subtle)]/70 border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-extrabold shrink-0 ${st.bg} ${st.text}`}
                    aria-hidden="true"
                  >
                    {st.initial}
                  </span>
                  <span>{member.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Row 4: Alarm-Style Weekly Repeat Days (Always visible & compact for Routine) */}
        {!isSudden && renderAlarmDayStrip('blue')}

        {/* Row 5: Ultra-Compact Collapsible Schedule Strip (Date · Time · Optional Sudden Repeat) */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Date Chip */}
            <button
              type="button"
              aria-expanded={expandedDrawer === 'date'}
              onClick={() =>
                setExpandedDrawer((curr) => (curr === 'date' ? 'none' : 'date'))
              }
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                expandedDrawer === 'date' || workDateValue !== todayDate
                  ? 'bg-blue-600/12 dark:bg-blue-500/18 border-blue-400/55 text-blue-700 dark:text-blue-200'
                  : 'bg-[var(--bg-subtle)]/70 border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">{dateChipLabel}</span>
            </button>

            {/* Time / Alarm Chip */}
            <div className="inline-flex items-center">
              <button
                type="button"
                aria-expanded={expandedDrawer === 'time'}
                onClick={() =>
                  setExpandedDrawer((curr) => (curr === 'time' ? 'none' : 'time'))
                }
                className={`min-h-[38px] px-3 border text-xs font-bold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                  dueTime ? 'rounded-s-xl border-e-0' : 'rounded-xl'
                } ${
                  expandedDrawer === 'time' || dueTime
                    ? 'bg-blue-600/12 dark:bg-blue-500/18 border-blue-400/55 text-blue-700 dark:text-blue-200'
                    : 'bg-[var(--bg-subtle)]/70 border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">{timeChipLabel}</span>
              </button>
              {dueTime && (
                <button
                  type="button"
                  onClick={() => setDueTime('')}
                  aria-label="مسح وقت التنبيه"
                  className="min-h-[38px] px-2 rounded-e-xl border border-blue-400/55 bg-blue-600/12 dark:bg-blue-500/18 text-blue-700 dark:text-blue-200 hover:bg-red-500/15 hover:text-red-600 dark:hover:text-red-300 inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Optional Alarm-Repeat Trigger for Sudden Tasks (Collapsed by default to stay minimal) */}
            {isSudden && (
              <button
                type="button"
                aria-expanded={expandedDrawer === 'suddenRepeat'}
                onClick={handleToggleSuddenRepeat}
                className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                  suddenRepeatEnabled || expandedDrawer === 'suddenRepeat'
                    ? 'bg-amber-500/15 border-amber-500/60 text-amber-800 dark:text-amber-300'
                    : 'bg-[var(--bg-subtle)]/70 border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Repeat2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{suddenRepeatEnabled ? repeatSummary : 'تكرار أيام'}</span>
              </button>
            )}
          </div>

          {/* Inline Drawer: Date Picker */}
          {expandedDrawer === 'date' && (
            <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setWorkDateValue(todayDate);
                  setExpandedDrawer('none');
                }}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer shrink-0 ${
                  workDateValue === todayDate
                    ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent'
                    : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-secondary)]'
                }`}
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() => {
                  setWorkDateValue(tomorrowDate);
                  setExpandedDrawer('none');
                }}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer shrink-0 ${
                  workDateValue === tomorrowDate
                    ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent'
                    : 'bg-[var(--bg-subtle)] border-[var(--border-default)] text-[var(--text-secondary)]'
                }`}
              >
                غدًا
              </button>
              <input
                type="date"
                value={workDateValue}
                onChange={(e) => {
                  if (e.target.value) setWorkDateValue(e.target.value);
                }}
                aria-label="اختيار تاريخ المهمة"
                className="flex-1 min-w-0 min-h-[40px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/35"
              />
            </div>
          )}

          {/* Inline Drawer: Alarm Time Picker */}
          {expandedDrawer === 'time' && (
            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
              <div className="flex items-center gap-1.5">
                <input
                  type="time"
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                  aria-label="وقت استحقاق المهمة"
                  className="flex-1 min-w-0 min-h-[40px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm font-semibold tabular-nums text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/35"
                />
                <button
                  type="button"
                  onClick={() => setExpandedDrawer('none')}
                  className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)] text-xs font-bold text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  تم
                </button>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {QUICK_TIME_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setDueTime(preset.value)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold tabular-nums border transition-colors cursor-pointer ${
                      dueTime === preset.value
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-[var(--bg-subtle)]/70 border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Inline Drawer: Optional Sudden Repeat Days */}
          {isSudden && expandedDrawer === 'suddenRepeat' && (
            <div className="pt-2 border-t border-[var(--border-subtle)]">
              {renderAlarmDayStrip('amber')}
            </div>
          )}
        </div>

        {/* Footer Primary CTA */}
        <div className="flex items-center gap-2 pt-1.5">
          <button
            type="submit"
            disabled={submitting || !title.trim()}
            className={`flex-1 min-h-[46px] px-5 rounded-xl font-bold text-sm shadow-sm active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 ${
              isSudden
                ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-amber-500/20'
                : 'bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white shadow-blue-600/20'
            }`}
          >
            {submitting
              ? 'جاري الحفظ...'
              : editingTask
                ? 'حفظ التعديل'
                : convertingNote
                  ? 'إنشاء المهمة'
                  : isSudden
                    ? 'إضافة مهمة مفاجئة'
                    : 'إضافة المهمة'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-4 rounded-xl border border-[var(--border-default)] text-sm font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-all cursor-pointer"
          >
            إلغاء
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
