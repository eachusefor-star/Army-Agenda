import { CheckCircle2, Lock, LogOut, UserCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { MEMBER_STYLES, TEAM_MEMBERS, type Member } from '../shared/types';

interface MemberLinkGateProps {
  userId: string;
  email: string | null;
  members: Member[];
  onLinked: () => void;
  onLogout: () => void;
}

/**
 * Mandatory first-login onboarding gate: requires every authenticated user to link
 * their Supabase account to an available (unlinked) team member before entering the app.
 * Already-linked members are visibly locked so no user can claim another member's identity.
 */
export function MemberLinkGate({
  userId,
  email,
  members,
  onLinked,
  onLogout,
}: MemberLinkGateProps) {
  const effectiveMembers = members.length > 0 ? members : [...TEAM_MEMBERS];
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const availableMembers = effectiveMembers.filter(
    (m) => !m.auth_user_id || m.auth_user_id === userId
  );

  const handleConfirm = async () => {
    if (!selectedId) {
      toast.error('يرجى اختيار اسمك في الفريق للمتابعة.');
      return;
    }
    setSubmitting(true);
    try {
      await api.bindMemberIdentity(selectedId);
      const chosen = effectiveMembers.find((m) => m.id === selectedId);
      toast.success(`تم ربط حسابك باسم «${chosen?.name ?? 'عضو'}» بنجاح.`);
      onLinked();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر ربط حسابك بهذا العضو.';
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] flex flex-col items-center justify-center p-5 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 inset-x-0 mx-auto w-[420px] h-[220px] rounded-full bg-blue-500/10 dark:bg-blue-500/15 blur-3xl"
      />

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: 'easeOut' }}
        className="w-full max-w-md relative z-10"
      >
        <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-6 sm:p-7 space-y-5">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400">
              <UserCheck className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-[var(--text-primary)]">
              ربط حسابك باسمك في الفريق
            </h1>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              هذه الخطوة مطلوبة مرة واحدة عند أول دخول لضمان توجيه الإشارات، إسناد المهام، وملكية الإنجاز لحسابك الصحيح فقط.
            </p>
            {email && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)]">
                <span>الحساب المسجّل:</span>
                <bdi dir="ltr" className="font-mono font-semibold text-[var(--text-primary)]">
                  {email}
                </bdi>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {effectiveMembers.map((member) => {
              const style = MEMBER_STYLES[member.id] ?? MEMBER_STYLES[1];
              const takenByOther = Boolean(member.auth_user_id && member.auth_user_id !== userId);
              const selected = selectedId === member.id;

              return (
                <button
                  key={member.id}
                  type="button"
                  disabled={takenByOther || submitting}
                  onClick={() => setSelectedId(member.id)}
                  className={`min-h-[60px] px-3.5 py-3 rounded-2xl border text-start flex items-center justify-between gap-2.5 transition-all ${
                    takenByOther
                      ? 'border-[var(--border-default)] bg-[var(--bg-subtle)]/60 opacity-55 cursor-not-allowed'
                      : selected
                        ? 'border-blue-600 dark:border-blue-400 bg-blue-50 dark:bg-blue-500/15 ring-2 ring-blue-500/25 cursor-pointer'
                        : 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-blue-300 dark:hover:border-blue-500/50 cursor-pointer active:scale-[0.98]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-9 h-9 rounded-full inline-flex items-center justify-center font-bold text-sm shrink-0 ${style.bg} ${style.text}`}
                    >
                      {style.initial}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                        {member.name}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {takenByOther ? 'مرتبط بحساب آخر' : 'متاح للربط'}
                      </div>
                    </div>
                  </div>
                  {takenByOther ? (
                    <Lock className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  ) : selected ? (
                    <CheckCircle2 className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                  ) : null}
                </button>
              );
            })}
          </div>

          {availableMembers.length === 0 && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
              جميع أسماء الفريق الأربعة مرتبطة بحسابات حالياً. يرجى التواصل مع مسؤول النظام لفحص الروابط في قاعدة البيانات أو تبديل الحساب.
            </div>
          )}

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={!selectedId || submitting || availableMembers.length === 0}
              onClick={() => void handleConfirm()}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
            >
              <UserCheck className="w-4 h-4 shrink-0" />
              <span>{submitting ? 'جاري الربط...' : 'تأكيد ربط حسابي والمتابعة'}</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[var(--border-default)] text-xs font-semibold text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>تسجيل الخروج / تبديل الحساب</span>
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
