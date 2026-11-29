import { useQuery } from '@tanstack/react-query';
import { History, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatCairoDateTime } from '../shared/cairoTime';
import {
  STATUS_META,
  getMemberName,
  resolveUserDisplayName,
  type AdminActionType,
} from '../shared/types';
import { BottomSheet } from './BottomSheet';

interface AdminAuditSheetProps {
  open: boolean;
  onClose: () => void;
  isMaster: boolean;
}

const ACTION_LABELS: Record<AdminActionType, { label: string; tone: string }> = {
  reopen_done_task: {
    label: 'إعادة فتح مهمة منجزة',
    tone: 'bg-[#B7791F]/12 text-[#966114] dark:bg-[#D69E2E]/20 dark:text-[#ECC06D] border-[#B7791F]/30',
  },
  edit_done_task: {
    label: 'تعديل مهمة منجزة',
    tone: 'bg-[#2563A8]/12 text-[#1E508A] dark:bg-[#3B82F6]/20 dark:text-[#82B8FA] border-[#2563A8]/30',
  },
  reassign_done_task: {
    label: 'إعادة إسناد مهمة منجزة',
    tone: 'bg-[#0F6B63]/12 text-[#0F6B63] dark:bg-[#3CC1B1]/20 dark:text-[#6EE0D2] border-[#0F6B63]/30',
  },
  delete_done_task: {
    label: 'حذف مهمة منجزة',
    tone: 'bg-[#C2410C]/12 text-[#A53508] dark:bg-[#EA580C]/20 dark:text-[#FDBA8C] border-[#C2410C]/30',
  },
};

export function AdminAuditSheet({ open, onClose, isMaster }: AdminAuditSheetProps) {
  const [tab, setTab] = useState<'admin' | 'status'>('admin');

  const auditQuery = useQuery({
    queryKey: ['admin-audit-logs'],
    queryFn: () => api.getAdminAuditLogs(),
    enabled: open && isMaster,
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
          <div className="inline-flex rounded-xl bg-[#F2EEE6] dark:bg-[#1E2A2D] p-1 gap-1">
            <button
              type="button"
              onClick={() => setTab('admin')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-display font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                tab === 'admin'
                  ? 'bg-white dark:bg-[#141D1F] text-[#1B2A2F] dark:text-[#E8EFEF] shadow-sm'
                  : 'text-[#6B7776] dark:text-[#96A8A7]'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>تجاوزات الإدارة ({actions.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('status')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-display font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                tab === 'status'
                  ? 'bg-white dark:bg-[#141D1F] text-[#1B2A2F] dark:text-[#E8EFEF] shadow-sm'
                  : 'text-[#6B7776] dark:text-[#96A8A7]'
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
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-[#E6E0D4] dark:border-[#243235] text-[#6B7776] dark:text-[#96A8A7] hover:text-[#1B2A2F] dark:hover:text-[#E8EFEF] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${auditQuery.isFetching ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {auditQuery.isLoading ? (
          <div className="py-10 text-center text-sm text-[#6B7776] dark:text-[#96A8A7]">
            جاري تحميل سجل التدقيق...
          </div>
        ) : tab === 'admin' ? (
          actions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#E6E0D4] dark:border-[#243235] p-6 text-center space-y-2">
              <ShieldCheck className="w-7 h-7 mx-auto text-[#0F6B63] dark:text-[#3CC1B1]" />
              <p className="text-sm font-semibold text-[#1B2A2F] dark:text-[#E8EFEF]">
                لا توجد تجاوزات إدارية مسجّلة بعد
              </p>
              <p className="text-xs text-[#6B7776] dark:text-[#96A8A7]">
                أي تعديل أو إعادة فتح أو حذف ينفّذه الماستر على مهمة أنجزها عضو آخر سيظهر هنا فوراً.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[52vh] overflow-y-auto pe-1">
              {actions.map((act) => {
                const meta = ACTION_LABELS[act.action] ?? {
                  label: act.action,
                  tone: 'bg-[#F2EEE6] text-[#1B2A2F] border-[#E6E0D4]',
                };
                const masterName = resolveUserDisplayName(act.master_user_id, profiles, members);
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
                    className="rounded-2xl border border-[#E6E0D4] dark:border-[#243235] bg-[#FAF8F4] dark:bg-[#121B1D] p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-display font-bold border ${meta.tone}`}
                      >
                        {meta.label}
                      </span>
                      <span className="text-[11px] text-[#6B7776] dark:text-[#8E9F9E] tabular-nums">
                        {formatCairoDateTime(act.created_at)}
                      </span>
                    </div>

                    {(oldTitle || newTitle) && (
                      <div className="text-xs font-semibold text-[#1B2A2F] dark:text-[#E8EFEF] break-words">
                        {newTitle && oldTitle && newTitle !== oldTitle ? (
                          <span>
                            <span className="line-through text-[#6B7776] me-1.5">{oldTitle}</span>
                            <span>← {newTitle}</span>
                          </span>
                        ) : (
                          <span>{newTitle || oldTitle}</span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6B7776] dark:text-[#96A8A7]">
                      <span>بواسطة الماستر: {masterName}</span>
                      {prevCompleterName && <span>المنجز الأصلي: {prevCompleterName}</span>}
                      {oldOwner && newOwner && oldOwner !== newOwner && (
                        <span>
                          المسؤول: {oldOwner} ← {newOwner}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : statusLogs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E6E0D4] dark:border-[#243235] p-6 text-center text-xs text-[#6B7776] dark:text-[#96A8A7]">
            لا توجد تغييرات حالة مسجّلة بعد.
          </div>
        ) : (
          <div className="space-y-2 max-h-[52vh] overflow-y-auto pe-1">
            {statusLogs.map((entry) => {
              const actorName = resolveUserDisplayName(entry.user_id, profiles, members);
              const oldLabel = entry.old_status ? STATUS_META[entry.old_status]?.label : 'جديدة';
              const newLabel = STATUS_META[entry.new_status]?.label ?? entry.new_status;
              return (
                <div
                  key={entry.id}
                  className="rounded-xl border border-[#E6E0D4] dark:border-[#243235] bg-[#FAF8F4] dark:bg-[#121B1D] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#1B2A2F] dark:text-[#E8EFEF]">
                      {actorName}
                    </span>
                    <span className="text-[#6B7776] dark:text-[#96A8A7]">
                      {oldLabel} ← <strong className="text-[#1B2A2F] dark:text-[#E8EFEF]">{newLabel}</strong>
                    </span>
                    {entry.is_admin_override && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-display font-bold bg-[#B7791F]/15 text-[#966114] dark:text-[#ECC06D]">
                        تجاوز الإدارة
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-[#6B7776] dark:text-[#8E9F9E] tabular-nums">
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
