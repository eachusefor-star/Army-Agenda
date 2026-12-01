import {
  AlertTriangle,
  AtSign,
  BellOff,
  BellRing,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  Mic,
  RefreshCw,
  Square,
  StickyNote,
  CheckSquare,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  claimVoiceIdempotencyKey,
  lookupDeanDayOwner,
  recordVoiceIdempotencyEntity,
  releaseVoiceIdempotencyKeyOnFailure,
} from '../lib/voiceClient';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import {
  cairoToday,
  formatArabicShortDate,
  isValidIsoDate,
  toArabicNumber,
} from '../shared/cairoTime';
import {
  getMemberName,
  type Member,
  type TaskListType,
} from '../shared/types';
import {
  VOICE_CONFIDENCE_THRESHOLD,
  type VoiceSourceContext,
} from '../shared/voiceSchema';
import { BottomSheet } from './BottomSheet';
import { MemberChip, MemberSelect } from './MemberChip';

interface VoiceInputSheetProps {
  open: boolean;
  sourceContext: VoiceSourceContext;
  members: Member[];
  currentUserId: string | null;
  boundMemberId: number | null;
  activeDeanDate: string;
  activeDeanOwnerId: number | null;
  onClose: () => void;
  onConfirmNote: (payload: { body: string; notifyEveryone: boolean }) => Promise<{ id?: string } | void>;
  onConfirmTask: (payload: {
    list: TaskListType;
    title: string;
    owner_id: number | null;
    remind_at: string | null;
    log_date: string;
  }) => Promise<{ task_id?: string } | void>;
}

function formatTimerArabic(ms: number): string {
  const totalSec = Math.min(60, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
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

export function VoiceInputSheet({
  open,
  sourceContext,
  members,
  currentUserId,
  boundMemberId,
  activeDeanDate,
  activeDeanOwnerId,
  onClose,
  onConfirmNote,
  onConfirmTask,
}: VoiceInputSheetProps) {
  const recorder = useVoiceRecorder(sourceContext);
  const autoStartedRef = useRef(false);

  // Editable Review Card state
  const [chosenType, setChosenType] = useState<'note' | 'task'>('note');
  const [titleText, setTitleText] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [section, setSection] = useState<TaskListType>('daily');
  const [assigneeId, setAssigneeId] = useState<number | null>(null);
  const [dueDate, setDueDate] = useState<string>(cairoToday());
  const [remindAtLocal, setRemindAtLocal] = useState<string>('');
  const [notifyEveryone, setNotifyEveryone] = useState<boolean>(true);
  const [transcriptExpanded, setTranscriptExpanded] = useState(false);
  const [reviewAcknowledged, setReviewAcknowledged] = useState(false);
  const [resolvedDeanOwnerId, setResolvedDeanOwnerId] = useState<number | null>(activeDeanOwnerId);
  const [deanOwnerLoading, setDeanOwnerLoading] = useState(false);
  const confirmLockRef = useRef(false);

  // Start recording automatically when the sheet opens
  useEffect(() => {
    if (open && !autoStartedRef.current) {
      autoStartedRef.current = true;
      confirmLockRef.current = false;
      void recorder.startRecording();
    } else if (!open && autoStartedRef.current) {
      autoStartedRef.current = false;
      confirmLockRef.current = false;
      recorder.cancelAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Hydrate editable Review Card whenever a new structured proposal arrives
  useEffect(() => {
    const res = recorder.result;
    if (!res) return;
    const p = res.proposal;
    const effectiveType: 'note' | 'task' =
      p.intent === 'note' || p.intent === 'task' ? p.intent : res.defaultIntentFromContext;

    setChosenType(effectiveType);
    setTitleText(p.title || res.transcript.slice(0, 220));
    setBodyText(p.body || '');
    const inferredSection: TaskListType =
      p.section === 'dean' || p.section === 'daily'
        ? p.section
        : sourceContext === 'dean'
          ? 'dean'
          : 'daily';
    setSection(inferredSection);
    setAssigneeId(p.assignee_member_id);
    setDueDate(
      p.due_date && isValidIsoDate(p.due_date)
        ? p.due_date
        : inferredSection === 'dean'
          ? activeDeanDate
          : cairoToday()
    );
    setRemindAtLocal(isoToLocalInputValue(p.remind_at));
    setNotifyEveryone(p.notify_everyone);
    setTranscriptExpanded(false);
    setReviewAcknowledged(false);
    confirmLockRef.current = false;
  }, [recorder.result, sourceContext, activeDeanDate]);

  // Keep Dean day's authoritative read-only owner synced for the chosen dueDate
  useEffect(() => {
    if (!open || recorder.state !== 'reviewing' || chosenType !== 'task' || section !== 'dean') {
      return;
    }
    if (dueDate === activeDeanDate) {
      setResolvedDeanOwnerId(activeDeanOwnerId);
      setDeanOwnerLoading(false);
      return;
    }
    let alive = true;
    setDeanOwnerLoading(true);
    void lookupDeanDayOwner(dueDate).then((ownerId) => {
      if (!alive) return;
      setResolvedDeanOwnerId(ownerId);
      setDeanOwnerLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [open, recorder.state, chosenType, section, dueDate, activeDeanDate, activeDeanOwnerId]);

  const mentionableTeammates = useMemo(
    () =>
      members.filter(
        (m) =>
          (boundMemberId == null || m.id !== boundMemberId) &&
          (!currentUserId || m.auth_user_id !== currentUserId)
      ),
    [members, boundMemberId, currentUserId]
  );

  const proposal = recorder.result?.proposal ?? null;
  const isLowConfidence = Boolean(proposal && proposal.confidence < VOICE_CONFIDENCE_THRESHOLD);
  const hasAmbiguities = Boolean(proposal && proposal.ambiguities.length > 0);
  const dailyMissingAssignee = chosenType === 'task' && section === 'daily' && assigneeId === null;

  // Dean section mismatch warning: spoken person differs from that day's assigned Dean host
  const deanHostMismatch = useMemo(() => {
    if (chosenType !== 'task' || section !== 'dean' || !proposal) return null;
    const spokenId = proposal.assignee_member_id;
    const spokenName = proposal.assignee_spoken_name;
    if (!spokenId && !spokenName) return null;
    if (resolvedDeanOwnerId !== null && spokenId === resolvedDeanOwnerId) return null;
    const spokenLabel = spokenId ? getMemberName(spokenId, members) : spokenName;
    const dayHostLabel = resolvedDeanOwnerId ? getMemberName(resolvedDeanOwnerId, members) : null;
    return { spokenLabel, dayHostLabel };
  }, [chosenType, section, proposal, resolvedDeanOwnerId, members]);

  const needsManualConfirmation =
    (isLowConfidence ||
      hasAmbiguities ||
      recorder.result?.usedFallback ||
      recorder.result?.promptInjectionDetected) &&
    !reviewAcknowledged;

  const canConfirm =
    recorder.state === 'reviewing' &&
    titleText.trim().length > 0 &&
    !dailyMissingAssignee &&
    !needsManualConfirmation;

  const handleClose = () => {
    if (recorder.state === 'saving') return;
    recorder.cancelAll();
    onClose();
  };

  const handleConfirm = async () => {
    if (!canConfirm || confirmLockRef.current || !currentUserId) return;
    confirmLockRef.current = true;
    recorder.setSavingState(true);

    const idemKey =
      recorder.idempotencyKey ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

    try {
      const claim = await claimVoiceIdempotencyKey({
        idempotencyKey: idemKey,
        userId: currentUserId,
        entityType: chosenType,
      });
      if (claim.duplicate) {
        toast.info('تم حفظ هذا العنصر بالفعل.');
        recorder.cancelAll();
        onClose();
        return;
      }

      if (chosenType === 'note') {
        const combinedBody = bodyText.trim()
          ? `${titleText.trim()}\n${bodyText.trim()}`
          : titleText.trim();
        const created = await onConfirmNote({
          body: combinedBody.slice(0, 1500),
          notifyEveryone,
        });
        if (created && typeof created === 'object' && 'id' in created && created.id) {
          void recordVoiceIdempotencyEntity(idemKey, created.id);
        }
      } else {
        const taskTitle = bodyText.trim()
          ? `${titleText.trim()} — ${bodyText.trim()}`.slice(0, 220)
          : titleText.trim().slice(0, 220);
        const targetLogDate = isValidIsoDate(dueDate)
          ? dueDate
          : section === 'dean'
            ? activeDeanDate
            : cairoToday();

        // Respect Dean day-level ownership rule: NEVER pass per-task owner_id for Dean tasks
        const created = await onConfirmTask({
          list: section,
          title: taskTitle,
          owner_id: section === 'dean' ? null : assigneeId,
          remind_at: localInputValueToIso(remindAtLocal),
          log_date: targetLogDate,
        });
        if (created && typeof created === 'object' && 'task_id' in created && created.task_id) {
          void recordVoiceIdempotencyEntity(idemKey, created.task_id);
        }
      }

      recorder.cancelAll();
      onClose();
    } catch (err) {
      await releaseVoiceIdempotencyKeyOnFailure(idemKey);
      confirmLockRef.current = false;
      recorder.setSavingState(false);
      toast.error(err instanceof Error ? err.message : 'تعذر حفظ العنصر. حاول مرة أخرى.');
    }
  };

  const insertMentionIntoNote = (memberName: string) => {
    const token = `@${memberName} `;
    setTitleText((prev) => {
      if (!prev) return token;
      const needsSpace = !/\s$/.test(prev);
      return `${prev}${needsSpace ? ' ' : ''}${token}`;
    });
    setReviewAcknowledged(true);
  };

  const sheetTitle =
    recorder.state === 'recording'
      ? 'جاري التسجيل الصوتي...'
      : recorder.state === 'uploading' || recorder.state === 'transcribing'
        ? 'جاري التفريغ والتحليل...'
        : recorder.state === 'error'
          ? 'تعذر إكمال التسجيل الصوتي'
          : 'مراجعة الإدخال الصوتي';

  const sheetSubtitle =
    recorder.state === 'recording'
      ? 'تحدّث بوضوح باللهجة المصرية — الحد الأقصى ٦٠ ثانية.'
      : recorder.state === 'reviewing' || recorder.state === 'saving'
        ? 'راجع التفاصيل وعدّل ما يلزم قبل الحفظ. الإدخال الصوتي لا يحفظ تلقائياً.'
        : undefined;

  return (
    <BottomSheet open={open} onClose={handleClose} title={sheetTitle} subtitle={sheetSubtitle}>
      {/* =====================================================================
          STATE 1: RECORDING (Tap-to-stop, live timer, waveform, cancel)
         ===================================================================== */}
      {recorder.state === 'recording' && (
        <div className="space-y-5 py-2">
          <div className="rounded-2xl border border-red-200 dark:border-red-500/35 bg-red-50/70 dark:bg-red-500/10 p-5 flex flex-col items-center gap-4">
            {/* Timer */}
            <div className="flex items-center gap-2 text-2xl font-bold tabular-nums text-red-700 dark:text-red-300">
              <Mic className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span dir="ltr">{formatTimerArabic(recorder.elapsedMs)}</span>
              <span className="text-xs font-semibold text-[var(--text-muted)]" dir="ltr">
                / 01:00
              </span>
            </div>

            {/* Live Audio Level Bars (compositor-only scaleY transform) */}
            <div
              className="w-full max-w-xs h-14 flex items-center justify-center gap-1.5"
              aria-hidden="true"
            >
              {recorder.levels.map((lvl, idx) => (
                <span
                  key={idx}
                  className="w-1.5 h-full rounded-full bg-red-500/80 dark:bg-red-400/80 origin-center transition-transform duration-75"
                  style={{ transform: `scaleY(${lvl})` }}
                />
              ))}
            </div>

            <p className="text-xs text-[var(--text-secondary)] text-center leading-relaxed">
              مثال: «اعمل مهمة لمازن يراجع التقرير بكرة» أو «ملاحظة للفريق الاجتماع اتأجل للساعة ٢»
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={recorder.stopRecording}
              aria-label="إيقاف التسجيل وتحليل الصوت"
              className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
            >
              <Square className="w-4 h-4 fill-current shrink-0" />
              <span>إيقاف وتحليل</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[48px] px-4 py-3 rounded-xl border border-[var(--border-default)] text-sm font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-[0.98] transition-all cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          STATE 2: UPLOADING / TRANSCRIBING / UNDERSTANDING
         ===================================================================== */}
      {(recorder.state === 'uploading' || recorder.state === 'transcribing') && (
        <div className="py-8 flex flex-col items-center text-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-bold text-[var(--text-primary)]">
              {recorder.transcript
                ? 'جاري فهم النص وتجهيز بطاقة المراجعة...'
                : 'جاري تفريغ التسجيل الصوتي...'}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              لا يتم تخزين التسجيل الصوتي — تتم معالجته لحظياً وحذفه فوراً.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="min-h-[44px] px-4 rounded-xl border border-[var(--border-default)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            إلغاء
          </button>
        </div>
      )}

      {/* =====================================================================
          STATE 3: ERROR WITH FRIENDLY RECOVERY & RETRY
         ===================================================================== */}
      {recorder.state === 'error' && recorder.error && (
        <div className="space-y-4 py-2">
          <div className="rounded-2xl border border-red-200 dark:border-red-500/35 bg-red-50/75 dark:bg-red-500/12 p-4 flex items-start gap-3">
            {recorder.error.code === 'network_error' ? (
              <WifiOff className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-bold text-red-800 dark:text-red-200">
                {recorder.error.message}
              </p>
              {recorder.error.hint && (
                <p className="text-xs text-red-700/90 dark:text-red-300/90 leading-relaxed">
                  {recorder.error.hint}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {recorder.error.canRetryUpload ? (
              <button
                type="button"
                onClick={recorder.retryLastUpload}
                className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4 shrink-0" />
                <span>إعادة المحاولة</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void recorder.startRecording()}
                className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Mic className="w-4 h-4 shrink-0" />
                <span>تسجيل جديد</span>
              </button>
            )}

            {recorder.error.canFallbackAsNote && (
              <button
                type="button"
                onClick={recorder.fallbackToPlainNote}
                className="min-h-[46px] px-4 py-2.5 rounded-xl border border-blue-300 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-bold text-xs cursor-pointer"
              >
                حفظ كملاحظة عادية
              </button>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[var(--border-default)] text-sm font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          STATE 4: EDITABLE REVIEW CARD (Always requires explicit confirmation)
         ===================================================================== */}
      {(recorder.state === 'reviewing' || recorder.state === 'saving') && recorder.result && proposal && (
        <div className="space-y-4">
          {/* Segmented Intent Switcher: Note vs Task */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]">
            <button
              type="button"
              onClick={() => {
                setChosenType('note');
                setReviewAcknowledged(true);
              }}
              className={`min-h-[44px] px-3 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                chosenType === 'note'
                  ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <StickyNote className="w-4 h-4 shrink-0" />
              <span>ملاحظة للفريق</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setChosenType('task');
                setReviewAcknowledged(true);
              }}
              className={`min-h-[44px] px-3 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                chosenType === 'task'
                  ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <CheckSquare className="w-4 h-4 shrink-0" />
              <span>مهمة جديدة</span>
            </button>
          </div>

          {/* Ambiguity / Low Confidence Warning Banner (requires user resolution before Confirm) */}
          {(isLowConfidence || hasAmbiguities || recorder.result.usedFallback) && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50/90 dark:bg-amber-500/15 p-3.5 space-y-2">
              <div className="flex items-start gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>
                  يرجى المراجعة قبل الحفظ (دقة الاستخراج:{' '}
                  <span className="tabular-nums">
                    {toArabicNumber(Math.round(proposal.confidence * 100))}٪
                  </span>
                  )
                </span>
              </div>
              {proposal.ambiguities.length > 0 && (
                <ul className="list-disc list-inside space-y-1 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  {proposal.ambiguities.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              )}
              {needsManualConfirmation && (
                <button
                  type="button"
                  onClick={() => setReviewAcknowledged(true)}
                  className="min-h-[38px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>راجعت البيانات وأؤكد صحتها</span>
                </button>
              )}
            </div>
          )}

          {/* Main Editable Text */}
          <div>
            <label
              htmlFor="voice-review-title"
              className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
            >
              {chosenType === 'note' ? 'نص الملاحظة' : 'عنوان المهمة'}
            </label>
            <textarea
              id="voice-review-title"
              rows={chosenType === 'note' ? 3 : 2}
              maxLength={chosenType === 'note' ? 1500 : 220}
              value={titleText}
              onChange={(e) => {
                setTitleText(e.target.value);
                setReviewAcknowledged(true);
              }}
              className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-[var(--text-primary)] leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 resize-none"
            />
          </div>

          {bodyText && (
            <div>
              <label
                htmlFor="voice-review-body"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                تفاصيل إضافية (اختياري)
              </label>
              <textarea
                id="voice-review-body"
                rows={2}
                maxLength={1000}
                value={bodyText}
                onChange={(e) => {
                  setBodyText(e.target.value);
                  setReviewAcknowledged(true);
                }}
                className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 py-2 text-xs text-[var(--text-primary)] leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 resize-none"
              />
            </div>
          )}

          {/* NOTE-SPECIFIC CONTROLS */}
          {chosenType === 'note' ? (
            <div className="space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/50 p-3">
              <button
                type="button"
                role="switch"
                aria-checked={notifyEveryone}
                onClick={() => {
                  setNotifyEveryone((v) => !v);
                  setReviewAcknowledged(true);
                }}
                className="w-full min-h-[40px] flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  {notifyEveryone ? (
                    <BellRing className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  ) : (
                    <BellOff className="w-4 h-4 text-[var(--text-muted)]" />
                  )}
                  <span>إشعار الجميع بهذه الملاحظة</span>
                </span>
                <span
                  className={`w-10 h-5 rounded-full p-0.5 transition-colors inline-flex items-center shrink-0 ${
                    notifyEveryone
                      ? 'bg-blue-600 dark:bg-blue-500 justify-start'
                      : 'bg-slate-300 dark:bg-slate-700 justify-end'
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                </span>
              </button>

              {mentionableTeammates.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-[var(--border-default)]">
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                    <AtSign className="w-3 h-3" />
                    إشارة لعضو:
                  </span>
                  {mentionableTeammates.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => insertMentionIntoNote(m.name)}
                      className="min-h-[32px] px-2.5 rounded-lg text-xs font-semibold bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-blue-700 dark:hover:text-blue-300 cursor-pointer"
                    >
                      @{m.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* TASK-SPECIFIC CONTROLS */
            <div className="space-y-3.5">
              {/* Section selector: Daily vs Dean */}
              <div>
                <span className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                  القسم
                </span>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]">
                  <button
                    type="button"
                    onClick={() => {
                      setSection('daily');
                      setReviewAcknowledged(true);
                    }}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      section === 'daily'
                        ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    المهام اليومية
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSection('dean');
                      setReviewAcknowledged(true);
                    }}
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      section === 'dean'
                        ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    استقبال العميد
                  </button>
                </div>
              </div>

              {/* Assignee (Daily editable vs Dean read-only day owner + mismatch warning) */}
              {section === 'dean' ? (
                <div className="space-y-2">
                  <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/65 dark:bg-slate-800/50 px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                      <UserCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>مسؤول اليوم ({formatArabicShortDate(dueDate)}):</span>
                    </span>
                    {deanOwnerLoading ? (
                      <span className="text-xs text-[var(--text-muted)]">جاري التحقق...</span>
                    ) : resolvedDeanOwnerId ? (
                      <MemberChip memberId={resolvedDeanOwnerId} compact />
                    ) : (
                      <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                        غير محدد بعد — ستُسنَد تلقائياً عند اختيار مسؤول اليوم
                      </span>
                    )}
                  </div>

                  {deanHostMismatch && (
                    <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/15 px-3.5 py-2.5 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>
                        تنبيه: ذكرتَ <strong>{deanHostMismatch.spokenLabel}</strong>، لكن مهام «استقبال العميد» تتبع مسؤول اليوم تلقائياً
                        {deanHostMismatch.dayHostLabel
                          ? ` (${deanHostMismatch.dayHostLabel})`
                          : ''}
                        . لن يتم تغيير مسؤول اليوم تلقائياً — يمكنك تبديل القسم إلى «المهام اليومية» إذا أردت إسنادها لشخص محدد.
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div
                  className={`rounded-xl p-3 border transition-colors ${
                    dailyMissingAssignee
                      ? 'border-amber-400 dark:border-amber-500/60 bg-amber-50/70 dark:bg-amber-500/10'
                      : 'border-[var(--border-default)] bg-[var(--bg-subtle)]/40'
                  }`}
                >
                  <label
                    htmlFor="voice-assignee-select"
                    className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                  >
                    المسؤول عن المهمة{' '}
                    {dailyMissingAssignee && (
                      <span className="text-amber-700 dark:text-amber-300 font-bold">
                        (مطلوب الاختيار)
                      </span>
                    )}
                  </label>

                  {/* Quick candidate buttons if ambiguous name matched multiple teammates */}
                  {recorder.result.ambiguousCandidateIds.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap mb-2">
                      <span className="text-[11px] text-amber-800 dark:text-amber-300">
                        الأسماء المرشحة:
                      </span>
                      {recorder.result.ambiguousCandidateIds.map((cid) => (
                        <button
                          key={cid}
                          type="button"
                          onClick={() => {
                            setAssigneeId(cid);
                            setReviewAcknowledged(true);
                          }}
                          className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold border cursor-pointer ${
                            assigneeId === cid
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-amber-300 dark:border-amber-500/40'
                          }`}
                        >
                          {getMemberName(cid, members)}
                        </button>
                      ))}
                    </div>
                  )}

                  {assigneeId !== null ? (
                    <MemberSelect
                      id="voice-assignee-select"
                      value={assigneeId}
                      onChange={(id) => {
                        setAssigneeId(id);
                        setReviewAcknowledged(true);
                      }}
                      ariaLabel="المسؤول عن المهمة"
                      className="w-full"
                    />
                  ) : (
                    <select
                      id="voice-assignee-select"
                      value=""
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (val > 0) {
                          setAssigneeId(val);
                          setReviewAcknowledged(true);
                        }
                      }}
                      aria-label="اختر المسؤول عن المهمة"
                      className="w-full min-h-[44px] rounded-xl border border-amber-400 dark:border-amber-500/60 bg-[var(--bg-surface)] px-3 text-sm font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    >
                      <option value="">— اختر المسؤول من الفريق —</option>
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {/* Due date & optional reminder */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="voice-due-date"
                    className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                  >
                    <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>تاريخ المهمة</span>
                  </label>
                  <input
                    id="voice-due-date"
                    type="date"
                    value={dueDate}
                    min={cairoToday()}
                    onChange={(e) => {
                      if (e.target.value) setDueDate(e.target.value);
                      setReviewAcknowledged(true);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>

                <div>
                  <label
                    htmlFor="voice-remind-at"
                    className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                  >
                    <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>تذكير (اختياري)</span>
                  </label>
                  <div className="flex items-center">
                    <input
                      id="voice-remind-at"
                      type="datetime-local"
                      value={remindAtLocal}
                      onChange={(e) => {
                        setRemindAtLocal(e.target.value);
                        setReviewAcknowledged(true);
                      }}
                      className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                    {remindAtLocal && (
                      <button
                        type="button"
                        onClick={() => setRemindAtLocal('')}
                        aria-label="مسح التذكير"
                        className="ms-1 min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Collapsible Original Transcript */}
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/40 overflow-hidden">
            <button
              type="button"
              onClick={() => setTranscriptExpanded((v) => !v)}
              aria-expanded={transcriptExpanded}
              className="w-full min-h-[42px] px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <span>النص الأصلي المفرّغ</span>
              {transcriptExpanded ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>
            {transcriptExpanded && (
              <div className="px-3.5 pb-3 pt-1 text-xs text-[var(--text-secondary)] leading-relaxed border-t border-[var(--border-default)] whitespace-pre-wrap break-words">
                {recorder.result.transcript}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={!canConfirm || recorder.state === 'saving'}
              onClick={() => void handleConfirm()}
              className="flex-1 min-h-[48px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all cursor-pointer disabled:opacity-45 disabled:pointer-events-none"
            >
              {recorder.state === 'saving' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري الحفظ...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>{chosenType === 'note' ? 'تأكيد وإرسال الملاحظة' : 'تأكيد وإضافة المهمة'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={recorder.state === 'saving'}
              onClick={() => void recorder.startRecording()}
              aria-label="إعادة التسجيل"
              title="إعادة التسجيل"
              className="min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-xl border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-blue-600 dark:hover:text-blue-400 hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-45"
            >
              <Mic className="w-4 h-4" />
            </button>

            <button
              type="button"
              disabled={recorder.state === 'saving'}
              onClick={handleClose}
              className="min-h-[48px] px-3.5 py-2.5 rounded-xl border border-[var(--border-default)] text-sm font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-45"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
