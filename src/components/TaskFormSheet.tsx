import { useEffect, useState, type FormEvent } from 'react';
import { TEAM_MEMBERS, type TaskListType, type TaskLogItem } from '../shared/types';
import { BottomSheet } from './BottomSheet';
import { MemberSelect } from './MemberChip';

interface TaskFormSheetProps {
  open: boolean;
  list: TaskListType;
  editingTask: TaskLogItem | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (values: { title: string; owner_id: number }) => void;
}

export function TaskFormSheet({
  open,
  list,
  editingTask,
  submitting,
  onClose,
  onSubmit,
}: TaskFormSheetProps) {
  const [title, setTitle] = useState('');
  const [ownerId, setOwnerId] = useState<number>(1);

  useEffect(() => {
    if (open) {
      if (editingTask) {
        setTitle(editingTask.title_snapshot);
        setOwnerId(editingTask.owner_id);
      } else {
        setTitle('');
        setOwnerId(1);
      }
    }
  }, [open, editingTask]);

  const listLabel = list === 'dean' ? 'استقبال العميد' : 'المهام اليومية';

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
    onSubmit({ title: cleaned, owner_id: ownerId });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editingTask ? 'تعديل المهمة' : `إضافة مهمة — ${listLabel}`}
      subtitle={
        editingTask
          ? 'التعديل يتحدث في جدول اليوم والأيام القادمة مع الحفاظ على سجل الأيام السابقة.'
          : 'المهمة تضاف بشكل دائم وتبدأ تلقائياً بحالة «لسه» كل يوم منتصف الليل.'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="task-title-input"
            className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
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
            className="w-full rounded-xl border border-[#E6E0D4] dark:border-[#28373A] bg-[#FAF8F4] dark:bg-[#121B1D] px-3.5 py-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF] placeholder:text-[#9AA5A4] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40 resize-none"
          />

          {/* Quick @mention chips */}
          <div className="mt-2 flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-[#6B7776] dark:text-[#8E9F9E] me-1">إشارة سريعة:</span>
            {TEAM_MEMBERS.map((member) => (
              <button
                key={member.id}
                type="button"
                onClick={() => insertMention(member.name)}
                className="min-h-[32px] px-2.5 rounded-lg text-xs font-medium bg-[#F2EEE6] dark:bg-[#1E2A2D] text-[#1B2A2F] dark:text-[#DCE6E6] hover:bg-[#0F6B63]/12 hover:text-[#0F6B63] dark:hover:bg-[#3CC1B1]/15 dark:hover:text-[#3CC1B1] transition-colors cursor-pointer"
              >
                @{member.name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="task-owner-select"
            className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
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

        <div className="flex items-center gap-2.5 pt-2">
          <button
            type="submit"
            disabled={submitting || !title.trim()}
            className="flex-1 min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] font-display font-bold text-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'جاري الحفظ...' : editingTask ? 'حفظ التعديل' : 'إضافة المهمة'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[#E6E0D4] dark:border-[#28373A] text-sm font-medium text-[#6B7776] dark:text-[#96A8A7] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] transition-colors cursor-pointer"
          >
            إلغاء
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
