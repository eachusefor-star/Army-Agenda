import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  History,
  Mic,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { fetchVoiceDiagnostics } from '../lib/voiceClient';
import { formatArabicDate, formatCairoDateTime, toArabicNumber } from '../shared/cairoTime';
import {
  getMemberName,
  resolveUserDisplayName,
  type AdminActionType,
} from '../shared/types';
import { BottomSheet } from './BottomSheet';
import { CompactListSkeleton } from './SkeletonCards';
import { StatusBadge } from './StatusBadge';

interface AdminAuditSheetProps {
  open: boolean;
  onClose: () => void;
  isMaster: boolean;
  userId?: string | null;
}

const ACTION_LABELS: Record<AdminActionType, { label: string; tone: string }> = {
  reopen_done_task: {
    label: 'إعادة فتح مهمة منجزة',
    tone: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300 border-amber-200 dark:border-amber-500/35',
  },
  edit_done_task: {
    label: 'تعديل مهمة منجزة',
    tone: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 border-blue-200 dark:border-blue-500/35',
  },
  reassign_done_task: {
    label: 'إعادة إسناد مهمة منجزة',
    tone: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/35',
  },
  delete_done_task: {
    label: 'حذف مهمة منجزة',
    tone: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300 border-red-200 dark:border-red-500/35',
  },
  set_dean_day_assignment: {
    label: 'تعيين مسؤول استقبال العميد',
    tone: 'bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-300 border-teal-200 dark:border-teal-500/35',
  },
  edit_yesterday_report: {
    label: 'تعديل في تقرير أمس',
    tone: 'bg-purple-50 text-purple-800 dark:bg-purple-500/15 dark:text-purple-300 border-purple-200 dark:border-purple-500/35',
  },
  cancel_task: {
    label: 'إلغاء مهمة',
    tone: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700',
  },
  edit_reason: {
    label: 'تعديل سبب عدم التنفيذ',
    tone: 'bg-orange-50 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300 border-orange-200 dark:border-orange-500/35',
  },
  move_task_date: {
    label: 'نقل تاريخ مهمة',
    tone: 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300 border-sky-200 dark:border-sky-500/35',
  },
};

export function AdminAuditSheet({ open, onClose, isMaster, userId }: AdminAuditSheetProps) {
  const [tab, setTab] = useState<'admin' | 'status' | 'voice'>('admin');

  const auditQuery = useQuery({
    queryKey: ['admin-audit-logs', userId ?? 'anon'],
    queryFn: () => api.getAdminAuditLogs(),
    enabled: open && isMaster && Boolean(userId),
    staleTime: 10_000,
  });

  const voiceDiagQuery = useQuery({
    queryKey: ['voice-diagnostics', userId ?? 'anon'],
    queryFn: () => fetchVoiceDiagnostics(),
    enabled: open && isMaster && Boolean(userId) && tab === 'voice',
    staleTime: 10_000,
  });

  if (!isMaster) return null;

  const actions = auditQuery.data?.actions ?? [];
  const statusLogs = auditQuery.data?.statusLogs ?? [];
  const profiles = auditQuery.data?.profiles ?? [];
  const members = auditQuery.data?.members ?? [];
  const voiceDiag = voiceDiagQuery.data;

  const isRefreshing = tab === 'voice' ? voiceDiagQuery.isFetching : auditQuery.isFetching;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="سجل تدقيق الإدارة"
      subtitle="سجل غير قابل للتعديل لتجاوزات الماستر وتغييرات الحالة وتشخيص الإدخال الصوتي."
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex flex-wrap rounded-xl bg-[var(--bg-subtle)] p-1 gap-1 border border-[var(--border-default)]">
            <button
              type="button"
              onClick={() => setTab('admin')}
              className={`min-h-[40px] px-2.5 sm:px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                tab === 'admin'
                  ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>التجاوزات ({toArabicNumber(actions.length)})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('status')}
              className={`min-h-[40px] px-2.5 sm:px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                tab === 'status'
                  ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <History className="w-3.5 h-3.5 shrink-0" />
              <span>الحالات ({toArabicNumber(statusLogs.length)})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('voice')}
              className={`min-h-[40px] px-2.5 sm:px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                tab === 'voice'
                  ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Mic className="w-3.5 h-3.5 shrink-0" />
              <span>التشخيص الصوتي</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (tab === 'voice') void voiceDiagQuery.refetch();
              else void auditQuery.refetch();
            }}
            disabled={isRefreshing}
            aria-label="تحديث السجل"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {tab === 'voice' ? (
          voiceDiagQuery.isLoading ? (
            <CompactListSkeleton count={4} />
          ) : voiceDiagQuery.isError ? (
            <div className="rounded-2xl border border-red-200 dark:border-red-500/35 bg-red-50/70 dark:bg-red-500/12 p-4 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {voiceDiagQuery.error instanceof Error
                  ? voiceDiagQuery.error.message
                  : 'تعذر تحميل بيانات تشخيص الإدخال الصوتي.'}
              </span>
            </div>
          ) : voiceDiag?.migrationMissing ? (
            <div className="rounded-2xl border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/12 p-4 space-y-1.5 text-xs text-amber-900 dark:text-amber-200">
              <p className="font-bold">جدول سجلات الإدخال الصوتي غير مُنشأ بعد</p>
              <p className="leading-relaxed">
                نفّذ ملف الهجرة{' '}
                <code className="font-mono text-[11px]">0010_voice_input_logs_and_idempotency.sql</code>{' '}
                في Supabase لتفعيل إحصاءات النجاح والكمون وسجل الأخطاء.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Aggregate KPI Summary */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">نسبة النجاح</div>
                  <div className="text-lg font-bold text-[var(--text-primary)] tabular-nums mt-0.5">
                    {toArabicNumber(voiceDiag?.successRatePct ?? 0)}٪
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] tabular-nums mt-0.5">
                    {toArabicNumber(voiceDiag?.successCount ?? 0)} / {toArabicNumber(voiceDiag?.totalRequests ?? 0)}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">متوسط الكمون</div>
                  <div className="text-lg font-bold text-[var(--text-primary)] tabular-nums mt-0.5" dir="ltr">
                    {voiceDiag?.avgLatencyMs ?? 0} ms
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-0.5">آخر ٥٠٠ طلب</div>
                </div>

                <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 p-3">
                  <div className="text-[11px] text-[var(--text-muted)]">الأخطاء</div>
                  <div className="text-lg font-bold text-[var(--text-primary)] tabular-nums mt-0.5">
                    {toArabicNumber(voiceDiag?.failureCount ?? 0)}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-0.5">إجمالي الإخفاقات</div>
                </div>
              </div>

              {/* Per-step breakdown (Clean unboxed metadata) */}
              {voiceDiag && (
                <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <span className="tabular-nums">
                    تفريغ الصوت: {toArabicNumber(voiceDiag.byStep.transcribe.success)}/
                    {toArabicNumber(voiceDiag.byStep.transcribe.total)} · متوسط{' '}
                    <bdi dir="ltr">{voiceDiag.byStep.transcribe.avgLatencyMs}ms</bdi>
                  </span>
                  <span className="tabular-nums">
                    تحليل النص: {toArabicNumber(voiceDiag.byStep.understand.success)}/
                    {toArabicNumber(voiceDiag.byStep.understand.total)} · متوسط{' '}
                    <bdi dir="ltr">{voiceDiag.byStep.understand.avgLatencyMs}ms</bdi>
                  </span>
                </div>
              )}

              {/* Last 20 Errors */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-[var(--text-secondary)]">
                  آخر ٢٠ خطأ (بدون صوت أو نصوص)
                </h3>
                {!voiceDiag || voiceDiag.recentErrors.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-6 text-center text-xs text-[var(--text-muted)]">
                    لا توجد أخطاء مسجّلة في الإدخال الصوتي حتى الآن.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[38vh] overflow-y-auto pe-1">
                    {voiceDiag.recentErrors.map((errItem) => (
                      <div
                        key={errItem.id}
                        className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 dark:bg-slate-900/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center flex-wrap gap-2">
                            <span className="font-bold text-red-700 dark:text-red-300 font-mono text-[11px]">
                              {errItem.error_code || 'unknown_error'}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)]">
                              · {errItem.step === 'transcribe' ? 'تفريغ الصوت' : 'تحليل النص'}
                            </span>
                            <span className="text-[11px] text-[var(--text-secondary)] font-semibold">
                              · {errItem.user_label}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                            {errItem.latency_ms != null ? (
                              <span dir="ltr">{errItem.latency_ms} ms</span>
                            ) : (
                              '—'
                            )}
                            {errItem.duration_ms != null && (
                              <span>
                                {' '}
                                · مدة الصوت: {toArabicNumber(Math.round(errItem.duration_ms / 1000))} ث
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                          {formatCairoDateTime(errItem.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        ) : auditQuery.isLoading ? (
          <CompactListSkeleton count={4} />
        ) : tab === 'admin' ? (
          actions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-7 text-center space-y-2">
              <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 mx-auto flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <p className="text-sm font-bold text-[var(--text-primary)]">
                لا توجد تجاوزات إدارية مسجّلة بعد
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                أي تعديل أو إعادة فتح أو حذف ينفّذه الماستر على مهمة أنجزها عضو آخر سيظهر هنا فوراً.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[52vh] overflow-y-auto pe-1">
              {actions.map((act) => {
                const meta = ACTION_LABELS[act.action] ?? {
                  label: act.action,
                  tone: 'bg-slate-100 text-slate-700 border-slate-200',
                };
                const masterName = resolveUserDisplayName(act.master_user_id, profiles, members);
                const isDeanAssignment = act.action === 'set_dean_day_assignment';
                const deanDay =
                  typeof act.new_values?.day === 'string'
                    ? act.new_values.day
                    : typeof act.old_values?.day === 'string'
                      ? act.old_values.day
                      : null;
                const oldDeanMember =
                  typeof act.old_values?.member_name === 'string'
                    ? act.old_values.member_name
                    : typeof act.old_values?.member_id === 'number'
                      ? getMemberName(act.old_values.member_id, members)
                      : null;
                const newDeanMember =
                  typeof act.new_values?.member_name === 'string'
                    ? act.new_values.member_name
                    : typeof act.new_values?.member_id === 'number'
                      ? getMemberName(act.new_values.member_id, members)
                      : null;

                const oldTitle =
                  typeof act.old_values?.title === 'string' ? act.old_values.title : null;
                const newTitle =
                  typeof act.new_values?.title === 'string' ? act.new_values.title : null;
                const oldOwner =
                  typeof act.old_values?.owner_id === 'number'
                    ? getMemberName(act.old_values.owner_id, members)
                    : null;
                const newOwner =
                  typeof act.new_values?.owner_id === 'number'
                    ? getMemberName(act.new_values.owner_id, members)
                    : null;
                const prevCompleterId =
                  typeof act.old_values?.completed_by === 'string'
                    ? act.old_values.completed_by
                    : null;
                const prevCompleterName = prevCompleterId
                  ? resolveUserDisplayName(prevCompleterId, profiles, members)
                  : null;

                return (
                  <div
                    key={act.id}
                    className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 dark:bg-slate-900/70 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${meta.tone}`}
                      >
                        {meta.label}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatCairoDateTime(act.created_at)}
                      </span>
                    </div>

                    {isDeanAssignment ? (
                      <div className="text-xs font-semibold text-[var(--text-primary)] break-words">
                        استقبال العميد · {deanDay ? formatArabicDate(deanDay) : 'يوم محدد'}
                      </div>
                    ) : (
                      (oldTitle || newTitle) && (
                        <div className="text-xs font-semibold text-[var(--text-primary)] break-words">
                          {newTitle && oldTitle && newTitle !== oldTitle ? (
                            <span>
                              <span className="line-through text-[var(--text-muted)] me-1.5">
                                {oldTitle}
                              </span>
                              <span>← {newTitle}</span>
                            </span>
                          ) : (
                            <span>{newTitle || oldTitle}</span>
                          )}
                        </div>
                      )
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                      {isDeanAssignment ? (
                        <>
                          <span>بواسطة: {masterName}</span>
                          <span>
                            المسؤول: {oldDeanMember ?? 'غير محدد'} ← {newDeanMember ?? 'غير محدد'}
                          </span>
                        </>
                      ) : (
                        <>
                          <span>بواسطة الماستر: {masterName}</span>
                          {prevCompleterName && <span>المنجز الأصلي: {prevCompleterName}</span>}
                          {oldOwner && newOwner && oldOwner !== newOwner && (
                            <span>
                              المسؤول: {oldOwner} ← {newOwner}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : statusLogs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-7 text-center text-xs text-[var(--text-muted)]">
            لا توجد تغييرات حالة مسجّلة بعد.
          </div>
        ) : (
          <div className="space-y-2 max-h-[52vh] overflow-y-auto pe-1">
            {statusLogs.map((entry) => {
              const actorName = resolveUserDisplayName(entry.user_id, profiles, members);
              return (
                <div
                  key={entry.id}
                  className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 dark:bg-slate-900/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {actorName}
                    </span>
                    <div className="inline-flex items-center gap-1.5">
                      {entry.old_status ? (
                        <StatusBadge status={entry.old_status} size="xs" />
                      ) : (
                        <span className="text-[11px] text-[var(--text-muted)]">جديدة</span>
                      )}
                      <span className="text-[var(--text-muted)]">←</span>
                      <StatusBadge status={entry.new_status} size="xs" />
                    </div>
                    {entry.is_admin_override && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35">
                        تجاوز الإدارة
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    {formatCairoDateTime(entry.created_at)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
