import { Clock, Mic, ShieldAlert, UserCheck, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  TEAM_MEMBERS,
  getMemberName,
  type Member,
  type TaskListType,
  type TaskLogItem,
} from '../shared/types';
import { BottomSheet } from './BottomSheet';
import { MemberChip, MemberSelect } from './MemberChip';

interface TaskFormSheetProps {
  open: boolean;
  list: TaskListType;
  editingTask: TaskLogItem | null;
  deanDayOwnerId?: number | null;
  deanDayLabel?: string;
  members?: Member[];
  isAdminOverride?: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (values: { title: string; owner_id: number | null; remind_at: string | null }) => void;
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
  deanDayOwnerId = null,
  deanDayLabel,
  members,
  isAdminOverride = false,
  submitting,
  onClose,
  onSubmit,
  onOpenVoice,
}: TaskFormSheetProps) {
  const [title, setTitle] = useState('');
  const [ownerId, setOwnerId] = useState<number>(1);
  const [remindAt, setRemindAt] = useState<string>('');

  const isDean = list === 'dean';

  useEffect(() => {
    if (open) {
      if (editingTask) {
        setTitle(editingTask.title_snapshot);
        setOwnerId(editingTask.owner_id ?? 1);
        setRemindAt(isoToLocalInputValue(editingTask.remind_at));
      } else {
        setTitle('');
        setOwnerId(1);
        setRemindAt('');
      }
    }
  }, [open, editingTask]);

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
    onSubmit({
      title: cleaned,
      owner_id: isDean ? null : ownerId,
      remind_at: localInputValueToIso(remindAt),
    });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editingTask ? 'تعديل المهمة' : `إضافة مهمة — ${listLabel}`}
      subtitle={
        editingTask
          ? 'التعديل يتحدث في جدول اليوم والأيام القادمة مع الحفاظ على سجل الأيام السابقة.'
          : 'المهمة المفتوحة تتجدد يومياً، والمهام المنجزة تبقى مقفولة حتى إعادة فتحها يدوياً.'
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
        {!editingTask && onOpenVoice && (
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
              list === 'dean'
                ? 'مثال: تجهيز قاعة الاجتماعات قبل وصول العميد'
                : 'مثال: متابعة البريد الوارد والخطابات الرسمية'
            }
            className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 py-3 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 resize-none transition-colors"
          />

          {/* Quick @mention chips */}
          <div className="mt-2 flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-[var(--text-muted)] me-1">إشارة سريعة:</span>
            {TEAM_MEMBERS.map((member) => (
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
            <MemberSelect
              id="task-owner-select"
              value={ownerId}
              onChange={setOwnerId}
              ariaLabel="المسؤول عن المهمة"
              className="w-full"
            />
          </div>
        )}

        {/* Optional Server-Side Scheduled Reminder */}
        <div>
          <label
            htmlFor="task-remind-at"
            className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
          >
            <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>وقت التذكير (اختياري)</span>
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
                aria-label="مسح وقت التذكير"
                className="ms-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            {isDean
              ? deanDayOwnerId
                ? `يرسل الخادم التذكير تلقائياً إلى مسؤول استقبال العميد في يوم التذكير (حالياً: ${getMemberName(deanDayOwnerId, members)}).`
                : 'يرسل الخادم التذكير تلقائياً إلى مسؤول استقبال العميد المختار لذلك اليوم حتى لو التطبيق مغلق.'
              : 'يرسل الخادم إشعاراً للمسؤول عن المهمة في هذا الموعد حتى لو التطبيق مغلق.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 pt-2">
          <button
            type="submit"
            disabled={submitting || !title.trim()}
            className="flex-1 min-h-[46px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm shadow-sm shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'جاري الحفظ...' : editingTask ? 'حفظ التعديل' : 'إضافة المهمة'}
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
