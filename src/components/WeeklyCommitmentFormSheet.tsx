import { Clock, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { WeeklyCommitment } from '../shared/types';
import {
  convert12HourToDbTime,
  formatMilitaryTimeArabic,
  normalizeToAsciiDigits,
  parseDbTimeTo12Hour,
  type TimePeriod,
  type WeekDayMeta,
} from '../shared/weeklyCommitments';
import { BottomSheet } from './BottomSheet';

interface WeeklyCommitmentFormSheetProps {
  open: boolean;
  onClose: () => void;
  weekDays: WeekDayMeta[];
  initialDate: string;
  editingItem: WeeklyCommitment | null;
  saving: boolean;
  deleting: boolean;
  /** Returns true if saving/moving to targetDate would exceed the one-page A4 capacity */
  wouldOverflowForDate: (targetDate: string, editing: WeeklyCommitment | null) => boolean;
  onSave: (payload: {
    id?: string;
    commitment_date: string;
    commitment_time: string | null;
    title: string;
  }) => void;
  onDelete?: (item: WeeklyCommitment) => void;
}

export function WeeklyCommitmentFormSheet({
  open,
  onClose,
  weekDays,
  initialDate,
  editingItem,
  saving,
  deleting,
  wouldOverflowForDate,
  onSave,
  onDelete,
}: WeeklyCommitmentFormSheetProps) {
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [title, setTitle] = useState('');
  const [hourInput, setHourInput] = useState('');
  const [minuteInput, setMinuteInput] = useState('');
  const [period, setPeriod] = useState<TimePeriod>('am');
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Hydrate fields whenever the sheet opens or target changes
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    if (editingItem) {
      setSelectedDate(editingItem.commitment_date);
      setTitle(editingItem.title);
      const parsed = parseDbTimeTo12Hour(editingItem.commitment_time);
      if (parsed) {
        setHourInput(String(parsed.hour12));
        setMinuteInput(String(parsed.minute).padStart(2, '0'));
        setPeriod(parsed.period);
      } else {
        setHourInput('');
        setMinuteInput('');
        setPeriod('am');
      }
    } else {
      setSelectedDate(initialDate);
      setTitle('');
      setHourInput('');
      setMinuteInput('');
      setPeriod('am');
    }
  }, [open, editingItem, initialDate]);

  // Live parse of 12-hour input -> DB 24h time & Arabic military preview
  const timeEvaluation = useMemo(() => {
    const cleanHour = normalizeToAsciiDigits(hourInput).replace(/\D/g, '');
    const cleanMin = normalizeToAsciiDigits(minuteInput).replace(/\D/g, '');

    if (!cleanHour && !cleanMin) {
      return {
        empty: true,
        valid: true,
        dbTime: null as string | null,
        previewArabic: '',
        error: null as string | null,
      };
    }

    if (!cleanHour) {
      return {
        empty: false,
        valid: false,
        dbTime: null,
        previewArabic: '',
        error: 'أدخل الساعة (من ١ إلى ١٢).',
      };
    }

    const hourNum = Number(cleanHour);
    const minNum = cleanMin === '' ? 0 : Number(cleanMin);

    if (!Number.isInteger(hourNum) || hourNum < 1 || hourNum > 12) {
      return {
        empty: false,
        valid: false,
        dbTime: null,
        previewArabic: '',
        error: 'الساعة يجب أن تكون بين ١ و ١٢.',
      };
    }

    if (!Number.isInteger(minNum) || minNum < 0 || minNum > 59) {
      return {
        empty: false,
        valid: false,
        dbTime: null,
        previewArabic: '',
        error: 'الدقائق يجب أن تكون بين ٠٠ و ٥٩.',
      };
    }

    const dbTime = convert12HourToDbTime(hourNum, minNum, period);
    return {
      empty: false,
      valid: Boolean(dbTime),
      dbTime,
      previewArabic: formatMilitaryTimeArabic(dbTime),
      error: null,
    };
  }, [hourInput, minuteInput, period]);

  const dateWouldOverflow = wouldOverflowForDate(selectedDate, editingItem);
  const canSubmit =
    Boolean(title.trim()) &&
    timeEvaluation.valid &&
    !dateWouldOverflow &&
    !saving &&
    !deleting;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    onSave({
      id: editingItem?.id,
      commitment_date: selectedDate,
      commitment_time: timeEvaluation.dbTime,
      title: title.trim(),
    });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editingItem ? 'تعديل التزام' : 'إضافة التزام جديد'}
      subtitle={editingItem ? 'عدّل تفاصيل الالتزام أو التوقيت أو اليوم' : 'أضف التزاماً إلى جدول الأسبوع'}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Day selector */}
        <div>
          <label
            htmlFor="commitment-day-select"
            className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
          >
            اليوم
          </label>
          <select
            id="commitment-day-select"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            {weekDays.map((d) => (
              <option key={d.isoDate} value={d.isoDate}>
                {d.weekdayName} — {d.shortLabel}
              </option>
            ))}
          </select>
          {dateWouldOverflow && (
            <p className="mt-1.5 text-xs font-semibold text-red-600 dark:text-red-400">
              الصفحة ممتلئة — لا يمكن إضافة صف جديد في هذا اليوم.
            </p>
          )}
        </div>

        {/* 12-hour Time Input with live 24h military preview */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <span>التوقيت (اختياري — نظام ١٢ ساعة)</span>
            </label>
            {(!timeEvaluation.empty) && (
              <button
                type="button"
                onClick={() => {
                  setHourInput('');
                  setMinuteInput('');
                }}
                className="min-h-[32px] px-2 text-xs font-semibold text-[var(--text-muted)] hover:text-red-500 inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>مسح الوقت</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Hour & Minute inputs (LTR pair so HH : MM reads naturally) */}
            <div className="flex items-center gap-1.5 flex-1 min-w-0" dir="ltr">
              <input
                id="commitment-hour"
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={hourInput}
                onChange={(e) => {
                  const normalized = normalizeToAsciiDigits(e.target.value).replace(/\D/g, '').slice(0, 2);
                  setHourInput(normalized);
                }}
                placeholder="الساعة"
                aria-label="الساعة من ١ إلى ١٢"
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-2.5 text-center text-sm font-bold tabular-nums text-[var(--text-primary)] placeholder:text-xs placeholder:font-normal placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <span className="text-base font-bold text-[var(--text-muted)] select-none">:</span>
              <input
                id="commitment-minute"
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={minuteInput}
                onChange={(e) => {
                  const normalized = normalizeToAsciiDigits(e.target.value).replace(/\D/g, '').slice(0, 2);
                  setMinuteInput(normalized);
                }}
                placeholder="٠٠"
                aria-label="الدقائق من ٠٠ إلى ٥٩"
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-2.5 text-center text-sm font-bold tabular-nums text-[var(--text-primary)] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            {/* AM / PM (ص / م) toggle */}
            <div
              className="inline-flex items-center rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)] p-0.5 shrink-0"
              role="group"
              aria-label="صباحاً أو مساءً"
            >
              <button
                type="button"
                aria-pressed={period === 'am'}
                onClick={() => setPeriod('am')}
                className={`min-h-[40px] min-w-[46px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  period === 'am'
                    ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                ص
              </button>
              <button
                type="button"
                aria-pressed={period === 'pm'}
                onClick={() => setPeriod('pm')}
                className={`min-h-[40px] min-w-[46px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  period === 'pm'
                    ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                م
              </button>
            </div>
          </div>

          {/* Live Converted Military Time Display */}
          <div className="mt-2 min-h-[20px] flex items-center justify-between text-xs">
            {timeEvaluation.error ? (
              <span className="text-red-600 dark:text-red-400 font-semibold">
                {timeEvaluation.error}
              </span>
            ) : timeEvaluation.previewArabic ? (
              <span className="text-blue-600 dark:text-blue-400 font-semibold tabular-nums">
                سيظهر في الجدول:{' '}
                <bdi dir="ltr" className="font-extrabold text-sm">
                  {timeEvaluation.previewArabic}
                </bdi>
              </span>
            ) : (
              <span className="text-[var(--text-muted)]">
                اتركه فارغاً إذا كان الالتزام بدون توقيت محدد
              </span>
            )}
          </div>
        </div>

        {/* Commitment Title (supports Enter for intentional line breaks in UI & PDF) */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor="commitment-title"
              className="block text-xs font-semibold text-[var(--text-secondary)]"
            >
              الالتزام
            </label>
            <span className="text-[11px] text-[var(--text-muted)]">
              اضغط Enter للنزول سطر جديد في PDF
            </span>
          </div>
          <textarea
            id="commitment-title"
            rows={3}
            required
            maxLength={320}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={'مثال:\nمحاضرة إدارة الأفراد\nللسنة الثانية بكالوريوس تجارة (أونلاين)'}
            className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-y leading-relaxed"
          />
        </div>

        {/* Save / Delete Buttons */}
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center gap-2.5">
            <button
              type="submit"
              disabled={!canSubmit}
              className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[var(--border-default)] text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
            >
              إلغاء
            </button>
          </div>

          {editingItem && onDelete && (
            confirmDelete ? (
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-red-500/10 border border-red-500/30">
                <span className="flex-1 text-xs font-semibold text-red-600 dark:text-red-300">
                  تأكيد حذف هذا الالتزام؟
                </span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => onDelete(editingItem)}
                  className="min-h-[40px] px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {deleting ? 'جاري الحذف...' : 'حذف'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[40px] px-3 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  تراجع
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(true)}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-red-200 dark:border-red-500/30 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>حذف الالتزام</span>
              </button>
            )
          )}
        </div>
      </form>
    </BottomSheet>
  );
}
