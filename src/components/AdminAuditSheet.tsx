import { useQuery } from '@tanstack/react-query';
import { History, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatArabicDate, formatCairoDateTime } from '../shared/cairoTime';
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
};

export function AdminAuditSheet({ open, onClose, isMaster, userId }: AdminAuditSheetProps) {
  const [tab, setTab] = useState<'admin' | 'status'>('admin');

  const auditQuery = useQuery({
    queryKey: ['admin-audit-logs', userId ?? 'anon'],
    queryFn: () => api.getAdminAuditLogs(),
    enabled: open && isMaster && Boolean(userId),
    staleTime: 10_000,
  });

  if (!isMaster) return null;

  const actions = auditQuery.data?.actions ?? [];
  const statusLogs = auditQuery.data?.statusLogs ?? [];
  const profiles = auditQuery.data?.profiles ?? [];
  const members = auditQuery.data?.members ?? [];

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="سجل تدقيق الإدارة"
      subtitle="سجل غير قابل للتعديل لجميع تجاوزات الماستر وتغييرات حالة المهام (مسجّل تلقائياً من قاعدة البيانات)."
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-xl bg-[var(--bg-subtle)] p-1 gap-1 border border-[var(--border-default)]">
            <button
              type="button"
              onClick={() => setTab('admin')}
              className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                tab === 'admin'
                  ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>تجاوزات الإدارة ({actions.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('status')}
              className={`min-h-[40px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                tab === 'status'
                  ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>تغييرات الحالة ({statusLogs.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void auditQuery.refetch()}
            disabled={auditQuery.isFetching}
            aria-label="تحديث السجل"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${auditQuery.isFetching ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {auditQuery.isLoading ? (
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
