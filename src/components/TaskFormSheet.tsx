import { Calendar, Clock, Mic, ShieldAlert, UserCheck, Users, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { cairoToday, shiftIsoDate } from '../shared/cairoTime';
import {
  TEAM_MEMBERS,
  getMemberName,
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
  remind_at: string | null;
}

interface TaskFormSheetProps {
  open: boolean;
  list: TaskListType;
  editingTask: TaskLogItem | null;
  /** When converting a note to a task, pre-fills title & shows list switcher */
  initialTitle?: string;
  convertingNote?: boolean;
  defaultWorkDate?: string;
  deanDayOwnerId?: number | null;
  deanDayLabel?: string;
  members?: Member[];
  isAdminOverride?: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (values: TaskFormValues) => void;
  onOpenVoice?: () => void;
}

function isoToLocalInputValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputValueToIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function TaskFormSheet({
  open,
  list,
  editingTask,
  initialTitle,
  convertingNote = false,
  defaultWorkDate,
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
  const [ownerId, setOwnerId] = useState<number>(1);
  const [workDateValue, setWorkDateValue] = useState<string>(defaultWorkDate || todayDate);
  const [remindAt, setRemindAt] = useState<string>('');

  const effectiveMembers = members && members.length > 0 ? members : [...TEAM_MEMBERS];
  const isDean = selectedList === 'dean';

  useEffect(() => {
    if (open) {
      if (editingTask) {
        setSelectedList(editingTask.list);
        setTitle(editingTask.title_snapshot);
        setTaskType(editingTask.task_type ?? 'routine');
        setIsGeneral(Boolean(editingTask.is_general));
        setOwnerId(editingTask.owner_id ?? 1);
        setWorkDateValue(editingTask.work_date || editingTask.log_date || todayDate);
        setRemindAt(isoToLocalInputValue(editingTask.due_at ?? editingTask.remind_at));
      } else {
        setSelectedList(list);
        setTitle(initialTitle ? initialTitle.slice(0, 220) : '');
        setTaskType(convertingNote ? 'sudden' : 'routine');
        setIsGeneral(false);
        setOwnerId(1);
        setWorkDateValue(defaultWorkDate || todayDate);
        setRemindAt('');
      }
    }
  }, [open, editingTask, list, initialTitle, convertingNote, defaultWorkDate, todayDate]);

  const listLabel = isDean ? 'استقبال العميد' : 'المهام اليومية';

  const insertMention = (name: string) => {
    setTitle((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed} @${name} ` : `@${name} `;
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = title.trim();
    if (!cleaned) return;
    const effectiveIsGeneral = isDean ? false : isGeneral;
    onSubmit({
      list: selectedList,
      title: cleaned,
      owner_id: isDean || effectiveIsGeneral ? null : ownerId,
      is_general: effectiveIsGeneral,
      task_type: taskType,
      work_date: workDateValue || todayDate,
      remind_at: localInputValueToIso(remindAt),
    });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={
        editingTask
          ? 'تعديل المهمة'
          : convertingNote
            ? 'تحويل الملاحظة إلى مهمة'
            : `إضافة مهمة — ${listLabel}`
      }
      subtitle={
        editingTask
          ? 'التعديل يُحدّث المهام الحالية والقادمة مع الحفاظ الكامل على سجل الأيام السابقة.'
          : convertingNote
            ? 'تبقى الملاحظة الأصلية كما هي مع إشارة «تحولت لمهمة».'
            : 'المهام الروتينية تتجدد يومياً الساعة ٢:٠٠ صباحاً، والمهام المفاجئة لا تتكرر تلقائياً.'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {isAdminOverride && (
          <div className="rounded-xl border border-amber-300/80 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/15 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>تجاوز الإدارة:</strong> أنت تعدّل مهمة منجزة بواسطة عضو آخر. سيتم تسجيل هذا التعديل تلقائياً في سجل تدقيق الإدارة.
            </span>
          </div>
        )}

        {!editingTask && !convertingNote && onOpenVoice && (
          <button
            type="button"
            onClick={onOpenVoice}
            aria-label="إضافة مهمة بالإدخال الصوتي"
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-blue-200 dark:border-blue-500/35 bg-blue-50/70 dark:bg-blue-500/12 hover:bg-blue-100/80 dark:hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 text-xs font-bold inline-flex items-center justify-center gap-2 active:scale-[0.99] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Mic className="w-4 h-4 shrink-0" />
            <span>أو أضف المهمة بالصوت (لهجة مصرية)</span>
          </button>
        )}

        {/* Section selector when converting a note */}
        {convertingNote && !editingTask && (
          <div>
            <span className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              القسم
            </span>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]">
              <button
                type="button"
                onClick={() => setSelectedList('daily')}
                className={`min-h-[40px] rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  selectedList === 'daily'
                    ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                className={`min-h-[40px] rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  selectedList === 'dean'
                    ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                استقبال العميد
              </button>
            </div>
          </div>
        )}

        {/* Title Input */}
        <div>
          <label
            htmlFor="task-title-input"
            className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
          >
            عنوان المهمة
          </label>
          <textarea
            id="task-title-input"
            rows={3}
            required
            maxLength={220}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={
              isDean
                ? 'مثال: تجهيز قاعة الاجتماعات قبل وصول العميد'
                : 'مثال: متابعة البريد الوارد والخطابات الرسمية'
            }
            className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 py-3 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 resize-none transition-colors"
          />

          {/* Quick @mention chips */}
          <div className="mt-2 flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-[var(--text-muted)] me-1">إشارة سريعة:</span>
            {effectiveMembers.map((member) => (
              <button
                key={member.id}
                type="button"
                onClick={() => insertMention(member.name)}
                className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-500/15 dark:hover:text-blue-300 active:scale-95 transition-all cursor-pointer"
              >
                @{member.name}
              </button>
            ))}
          </div>
        </div>

        {/* Task Type Segmented Control: روتينية / مفاجئة */}
        <div>
          <span className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
            نوع المهمة
          </span>
          <div
            role="radiogroup"
            aria-label="نوع المهمة"
            className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]"
          >
            <button
              type="button"
              role="radio"
              aria-checked={taskType === 'routine'}
              onClick={() => setTaskType('routine')}
              className={`min-h-[40px] rounded-lg text-xs font-bold transition-all cursor-pointer ${
                taskType === 'routine'
                  ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              روتينية
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={taskType === 'sudden'}
              onClick={() => setTaskType('sudden')}
              className={`min-h-[40px] rounded-lg text-xs font-bold transition-all cursor-pointer ${
                taskType === 'sudden'
                  ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              مفاجئة
            </button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            {taskType === 'routine'
              ? 'تتكرر يومياً من تاريخ بدايتها وتبدأ جديدة كل يوم عمل الساعة ٢:٠٠ صباحاً.'
              : 'مهمة لمرة واحدة؛ إذا لم تُنجز بنهاية اليوم تُرحّل تلقائياً لليوم التالي.'}
          </p>
        </div>

        {/* Assignee OR General ("عامة") */}
        {isDean ? (
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/65 dark:bg-slate-800/50 px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
              <UserCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
              <span>مسؤول اليوم{deanDayLabel ? ` (${deanDayLabel})` : ''}:</span>
            </span>
            {deanDayOwnerId ? (
              <MemberChip memberId={deanDayOwnerId} compact />
            ) : (
              <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                غير محدد بعد — ستُسنَد تلقائياً عند اختيار مسؤول اليوم
              </span>
            )}
          </div>
        ) : (
          <div>
            <label
              htmlFor="task-owner-select"
              className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
            >
              المسؤول عن المهمة
            </label>
            <select
              id="task-owner-select"
              value={isGeneral ? 'general' : String(ownerId)}
              onChange={(e) => {
                if (e.target.value === 'general') {
                  setIsGeneral(true);
                } else {
                  setIsGeneral(false);
                  setOwnerId(Number(e.target.value));
                }
              }}
              aria-label="المسؤول عن المهمة"
              className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
            >
              <option value="general">عامة (للفريق كله — أي عضو ينجزها)</option>
              {effectiveMembers.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
            {isGeneral && (
              <p className="mt-1 text-[11px] text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1">
                <Users className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>تظهر لجميع أعضاء الفريق، وأي عضو يمكنه إنجازها ويُسجّل اسمه ووقت الإنجاز.</span>
              </p>
            )}
          </div>
        )}

        {/* Scheduled Work Date (Today / Tomorrow quick toggle + Date Picker) */}
        <div>
          <label
            htmlFor="task-work-date"
            className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
          >
            <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>{taskType === 'routine' ? 'تاريخ البدء' : 'تاريخ المهمة'}</span>
          </label>
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setWorkDateValue(todayDate)}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  workDateValue === todayDate
                    ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() => setWorkDateValue(tomorrowDate)}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  workDateValue === tomorrowDate
                    ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                غدًا
              </button>
            </div>

            <input
              id="task-work-date"
              type="date"
              value={workDateValue}
              onChange={(e) => {
                if (e.target.value) setWorkDateValue(e.target.value);
              }}
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
            />
          </div>
          {workDateValue > todayDate && (
            <p className="text-[11px] text-sky-700 dark:text-sky-300 mt-1">
              مجدولة ليوم قادم — لن تظهر في قائمة اليوم ولن تُحسب ضمن إنجاز اليوم حتى يبدأ يومها.
            </p>
          )}
        </div>

        {/* Optional Due Time / Server-Side Late Escalation */}
        <div>
          <label
            htmlFor="task-remind-at"
            className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
          >
            <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>وقت الاستحقاق / التذكير (اختياري)</span>
          </label>
          <div className="flex items-center">
            <input
              id="task-remind-at"
              type="datetime-local"
              value={remindAt}
              onChange={(e) => setRemindAt(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
            />
            {remindAt && (
              <button
                type="button"
                onClick={() => setRemindAt('')}
                aria-label="مسح وقت الاستحقاق"
                className="ms-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            {isGeneral
              ? 'يرسل الخادم إشعاراً للفريق كله عند الموعد إذا لم تُنجز المهمة بعد.'
              : isDean
                ? deanDayOwnerId
                  ? `عند الموعد يُنبَّه مسؤول اليوم (${getMemberName(deanDayOwnerId, effectiveMembers)})، وبعد ساعة يُنبَّه الفريق كله.`
                  : 'عند الموعد يُنبَّه مسؤول استقبال العميد لذلك اليوم، وبعد ساعة يُنبَّه الفريق كله.'
                : 'عند الموعد يُنبَّه المسؤول عن المهمة، وإذا تأخرت ساعة يُنبَّه الفريق كله تلقائياً.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 pt-2">
          <button
            type="submit"
            disabled={submitting || !title.trim()}
            className="flex-1 min-h-[46px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm shadow-sm shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
          >
            {submitting
              ? 'جاري الحفظ...'
              : editingTask
                ? 'حفظ التعديل'
                : convertingNote
                  ? 'إنشاء المهمة من الملاحظة'
                  : 'إضافة المهمة'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[var(--border-default)] text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-all cursor-pointer"
          >
            إلغاء
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
