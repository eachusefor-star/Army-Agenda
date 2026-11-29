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
            className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
          >
            نص الملاحظة <span className="text-orange-600 dark:text-orange-400">*</span>
          </label>
          <textarea
            id="note-body-input"
            rows={4}
            required
            maxLength={1500}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="مثال: محتاجين نشتري ورق طباعة A4 وحبر قبل يوم الأحد..."
            className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 py-3 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 resize-none transition-colors"
          />

          {/* Quick @mention chips */}
          <div className="mt-2 flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-[var(--text-muted)] me-1">إشارة لعضو:</span>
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

        {/* Optional Note Type */}
        <div>
          <span className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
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
                  className={`min-h-[44px] rounded-xl text-sm font-semibold border active:scale-[0.98] transition-all cursor-pointer ${
                    active
                      ? opt.value === 'important'
                        ? 'bg-orange-600 text-white border-transparent shadow-xs'
                        : 'bg-blue-600 dark:bg-blue-500 text-white border-transparent shadow-xs'
                      : 'bg-[var(--bg-subtle)]/70 dark:bg-slate-900 text-[var(--text-secondary)] border-[var(--border-default)] hover:border-slate-300 dark:hover:border-slate-700'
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
              className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
            >
              التاريخ (اختياري)
            </label>
            <div className="relative flex items-center">
              <input
                id="note-date-input"
                type="date"
                value={noteDate}
                onChange={(e) => setNoteDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
              />
              {noteDate && (
                <button
                  type="button"
                  onClick={() => setNoteDate('')}
                  aria-label="مسح التاريخ"
                  className="ms-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer"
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
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                أضافها (اختياري)
              </label>
              <select
                id="note-author-select"
                value={createdBy ?? ''}
                onChange={(e) => setCreatedBy(e.target.value ? Number(e.target.value) : null)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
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
            className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
          >
            <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>وقت التذكير (اختياري)</span>
          </label>
          <div className="flex items-center">
            <input
              id="note-remind-at"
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
            يرسل الخادم إشعاراً لصاحب الملاحظة في هذا الموعد حتى لو التطبيق مغلق.
          </p>
        </div>

        <div className="flex items-center gap-2.5 pt-2">
          <button
            type="submit"
            disabled={submitting || !body.trim()}
            className="flex-1 min-h-[46px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm shadow-sm shadow-blue-600/20 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'جاري الحفظ...' : editingNote ? 'حفظ التعديل' : 'حفظ الملاحظة'}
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
