import { Clock, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { TEAM_MEMBERS, type NoteItem, type NoteType } from '../shared/types';
import { BottomSheet } from './BottomSheet';

interface NoteFormSheetProps {
  open: boolean;
  editingNote: NoteItem | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (values: {
    body: string;
    type: NoteType | null;
    note_date: string | null;
    created_by: number | null;
    remind_at: string | null;
  }) => void;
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

export function NoteFormSheet({
  open,
  editingNote,
  submitting,
  onClose,
  onSubmit,
}: NoteFormSheetProps) {
  const [body, setBody] = useState('');
  const [type, setType] = useState<NoteType | null>(null);
  const [noteDate, setNoteDate] = useState<string>('');
  const [createdBy, setCreatedBy] = useState<number | null>(null);
  const [remindAt, setRemindAt] = useState<string>('');

  useEffect(() => {
    if (open) {
      if (editingNote) {
        setBody(editingNote.body);
        setType(editingNote.type);
        setNoteDate(editingNote.note_date ?? '');
        setCreatedBy(editingNote.created_by);
        setRemindAt(isoToLocalInputValue(editingNote.remind_at));
      } else {
        setBody('');
        setType(null);
        setNoteDate('');
        setCreatedBy(null);
        setRemindAt('');
      }
    }
  }, [open, editingNote]);

  const insertMention = (name: string) => {
    setBody((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed} @${name} ` : `@${name} `;
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = body.trim();
    if (!cleaned) return;
    onSubmit({
      body: cleaned,
      type,
      note_date: noteDate.trim() || null,
      created_by: createdBy,
      remind_at: localInputValueToIso(remindAt),
    });
  };

  const typeOptions: Array<{ value: NoteType | null; label: string }> = [
    { value: null, label: 'بدون نوع' },
    { value: 'general', label: 'عامة' },
    { value: 'important', label: 'هام' },
  ];

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editingNote ? 'تعديل الملاحظة' : 'إضافة ملاحظة جديدة'}
      subtitle="الملاحظات لا تُمسح يومياً — تظل محفوظة حتى يتم إنجازها أو أرشفتها. النوع والتاريخ والتذكير اختياريون."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="note-body-input"
            className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
          >
            نص الملاحظة <span className="text-[#C2410C]">*</span>
          </label>
          <textarea
            id="note-body-input"
            rows={4}
            required
            maxLength={1500}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="مثال: محتاجين نشتري ورق طباعة A4 وحبر قبل يوم الأحد..."
            className="w-full rounded-xl border border-[#E6E0D4] dark:border-[#28373A] bg-[#FAF8F4] dark:bg-[#121B1D] px-3.5 py-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF] placeholder:text-[#9AA5A4] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40 resize-none"
          />

          {/* Quick @mention chips */}
          <div className="mt-2 flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-[#6B7776] dark:text-[#8E9F9E] me-1">إشارة لعضو:</span>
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

        {/* Optional Note Type */}
        <div>
          <span className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5">
            النوع (اختياري)
          </span>
          <div className="grid grid-cols-3 gap-2">
            {typeOptions.map((opt) => {
              const active = type === opt.value;
              return (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setType(opt.value)}
                  className={`min-h-[44px] rounded-xl text-sm font-semibold border transition-colors cursor-pointer ${
                    active
                      ? opt.value === 'important'
                        ? 'bg-[#C2410C] text-white border-transparent'
                        : 'bg-[#0F6B63] dark:bg-[#3CC1B1] text-white dark:text-[#0E1818] border-transparent'
                      : 'bg-[#FAF8F4] dark:bg-[#121B1D] text-[#1B2A2F] dark:text-[#DCE6E6] border-[#E6E0D4] dark:border-[#273538]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Optional Date & Optional Author */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="note-date-input"
              className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
            >
              التاريخ (اختياري)
            </label>
            <div className="relative flex items-center">
              <input
                id="note-date-input"
                type="date"
                value={noteDate}
                onChange={(e) => setNoteDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-[#FAF8F4] dark:bg-[#121B1D] px-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40"
              />
              {noteDate && (
                <button
                  type="button"
                  onClick={() => setNoteDate('')}
                  aria-label="مسح التاريخ"
                  className="ms-1.5 min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-[#6B7776] hover:text-[#1B2A2F] dark:hover:text-[#E8EFEF] hover:bg-[#F2EEE6] dark:hover:bg-[#1F2C2F] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {!editingNote && (
            <div>
              <label
                htmlFor="note-author-select"
                className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
              >
                أضافها (اختياري)
              </label>
              <select
                id="note-author-select"
                value={createdBy ?? ''}
                onChange={(e) => setCreatedBy(e.target.value ? Number(e.target.value) : null)}
                className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-[#FAF8F4] dark:bg-[#121B1D] px-3 text-sm font-medium text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40"
              >
                <option value="">غير محدد</option>
                {TEAM_MEMBERS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Optional Server-Side Scheduled Reminder */}
        <div>
          <label
            htmlFor="note-remind-at"
            className="flex items-center gap-1.5 text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
          >
            <Clock className="w-3.5 h-3.5 text-[#0F6B63] dark:text-[#3CC1B1]" />
            <span>وقت التذكير (اختياري)</span>
          </label>
          <div className="flex items-center">
            <input
              id="note-remind-at"
              type="datetime-local"
              value={remindAt}
              onChange={(e) => setRemindAt(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[#E6E0D4] dark:border-[#273538] bg-[#FAF8F4] dark:bg-[#121B1D] px-3 text-sm text-[#1B2A2F] dark:text-[#E8EFEF] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40"
            />
            {remindAt && (
              <button
                type="button"
                onClick={() => setRemindAt('')}
                aria-label="مسح وقت التذكير"
                className="ms-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#6B7776] hover:text-[#1B2A2F] dark:hover:text-[#E8EFEF] hover:bg-[#F2EEE6] dark:hover:bg-[#1F2C2F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <p className="text-[11px] text-[#6B7776] dark:text-[#96A8A7] mt-1">
            يرسل الخادم إشعاراً لصاحب الملاحظة في هذا الموعد حتى لو التطبيق مغلق.
          </p>
        </div>

        <div className="flex items-center gap-2.5 pt-2">
          <button
            type="submit"
            disabled={submitting || !body.trim()}
            className="flex-1 min-h-[46px] px-5 py-2.5 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] font-display font-bold text-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'جاري الحفظ...' : editingNote ? 'حفظ التعديل' : 'حفظ الملاحظة'}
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
