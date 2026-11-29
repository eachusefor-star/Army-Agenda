import { ArrowLeft, KeyRound, Lock, Mail, Sparkles, UserPlus } from 'lucide-react';
import { motion } from 'motion/react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { api, setAuthToken, type AuthStatusResponse } from '../lib/api';
import { cairoToday, formatArabicFullDate } from '../shared/cairoTime';
import { MEMBER_STYLES, TEAM_MEMBERS } from '../shared/types';

interface AuthGateProps {
  status: AuthStatusResponse;
  onAuthenticated: () => void;
}

export function AuthGate({ status, onAuthenticated }: AuthGateProps) {
  const supportsSignUp = Boolean(status.supportsIndividualSignUp);
  const [mode, setMode] = useState<'login' | 'signup' | 'setup'>(
    status.configured ? 'login' : 'setup'
  );
  const [email, setEmail] = useState(status.hintEmail || '');
  const [password, setPassword] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);

  const todayFormatted = formatArabicFullDate(cairoToday());

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const minLen = mode === 'signup' ? 6 : 4;
    if (!email.trim() || password.length < minLen) {
      toast.error(
        mode === 'signup'
          ? 'يرجى إدخال البريد الإلكتروني وكلمة مرور من ٦ أحرف على الأقل.'
          : 'يرجى إدخال البريد الإلكتروني وكلمة مرور من ٤ أحرف على الأقل.'
      );
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const result = await api.signUp({
          email: email.trim(),
          password,
          memberId: selectedMemberId,
        });
        if (result.needsEmailConfirmation) {
          toast.success('تم إنشاء حسابك! يرجى تأكيد البريد الإلكتروني ثم تسجيل الدخول.');
          setMode('login');
          return;
        }
        if (result.token) setAuthToken(result.token);
        toast.success('تم إنشاء حسابك الشخصي بنجاح — أهلاً بك في أجندة اليوم.');
        onAuthenticated();
      } else {
        const result =
          mode === 'setup'
            ? await api.setupTeam(email.trim(), password)
            : await api.login(email.trim(), password);
        setAuthToken(result.token);
        toast.success(mode === 'setup' ? 'تم إعداد الحساب بنجاح.' : 'أهلاً بك في أجندة اليوم.');
        onAuthenticated();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تسجيل الدخول.';
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickPreview = async () => {
    setPreviewLoading(true);
    try {
      const result = await api.previewLogin();
      setAuthToken(result.token);
      toast.success('تم فتح مساحة العمل السريعة بنجاح.');
      onAuthenticated();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر فتح المعاينة.';
      toast.error(message);
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] flex flex-col items-center justify-center p-5 relative overflow-hidden">
      {/* Subtle atmospheric accent glow */}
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
        {/* Brand Header */}
        <div className="text-center mb-7">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-blue-600 dark:bg-blue-500 text-white mb-4 shadow-md shadow-blue-600/25">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <rect x="4" y="5" width="20" height="19" rx="4" stroke="currentColor" strokeWidth="2" />
              <path d="M9 3V7M19 3V7M4 11H24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <path
                d="M10 17L13 20L18.5 14.5"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h1 className="text-3xl font-bold text-[var(--text-primary)] tracking-tight">
            أجندة اليوم
          </h1>
          <p className="text-sm text-[var(--text-muted)] mt-1.5">{todayFormatted}</p>

          {/* Team roster strip */}
          <div className="mt-4 flex items-center justify-center gap-2.5 flex-wrap">
            {TEAM_MEMBERS.map((member) => {
              const st = MEMBER_STYLES[member.id];
              return (
                <span
                  key={member.id}
                  className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]"
                >
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center font-bold text-[10px] ${st.bg} ${st.text}`}
                  >
                    {st.initial}
                  </span>
                  <span>{member.name}</span>
                </span>
              );
            })}
          </div>
        </div>

        {/* Main Slate Surface Card */}
        <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-6 sm:p-7">
          {status.missingSupabaseConfig ? (
            <div className="space-y-3 text-start">
              <h2 className="text-lg font-bold text-[var(--text-primary)]">
                إعداد ربط Supabase مطلوب
              </h2>
              <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                التطبيق يعمل حالياً على استضافة ثابتة ولم يتم العثور على متغيرات اتصال Supabase بعد.
              </p>
              <ol className="text-xs text-[var(--text-secondary)] space-y-2 list-decimal list-inside leading-relaxed bg-[var(--bg-subtle)] rounded-2xl p-4 border border-[var(--border-default)]">
                <li>افتح مشروعك في Vercel ثم انتقل إلى Settings → Environment Variables.</li>
                <li>أضف المتغيرين VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY.</li>
                <li>أعد النشر (Redeploy) ثم سجّل الدخول بحسابك الفردي.</li>
              </ol>
            </div>
          ) : (
            <>
              {/* Mode Switcher for Individual Accounts */}
              {supportsSignUp && (
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[var(--bg-subtle)] mb-5">
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className={`min-h-[44px] rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      mode === 'login'
                        ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    تسجيل الدخول
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('signup')}
                    className={`min-h-[44px] rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      mode === 'signup'
                        ? 'bg-[var(--bg-surface)] text-blue-700 dark:text-blue-300 shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    حساب فردي جديد
                  </button>
                </div>
              )}

              <div className="mb-5">
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  {mode === 'signup'
                    ? 'إنشاء حساب عضو جديد'
                    : mode === 'setup'
                      ? 'إعداد الدخول'
                      : 'تسجيل الدخول بحسابك'}
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                  {mode === 'signup'
                    ? 'لكل عضو حساب مستقل لتسجيل ملكية إنجاز المهام والإشعارات بدقة.'
                    : supportsSignUp
                      ? 'سجّل الدخول بحسابك الشخصي لتسجيل إنجازاتك ومزامنة المهام لحظياً.'
                      : 'سجّل الدخول لمتابعة مهام اليوم لحظياً.'}
                </p>
              </div>

              {status.previewAllowed && (
                <div className="mb-5">
                  <button
                    type="button"
                    onClick={handleQuickPreview}
                    disabled={previewLoading}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm shadow-sm shadow-blue-600/20 inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>{previewLoading ? 'جاري فتح الأجندة...' : 'دخول سريع للمعاينة الفورية'}</span>
                    <ArrowLeft className="w-4 h-4 shrink-0" />
                  </button>

                  <div className="relative flex items-center my-5">
                    <div className="flex-1 border-t border-[var(--border-default)]" />
                    <span className="px-3 text-xs text-[var(--text-muted)]">أو بالبريد الإلكتروني</span>
                    <div className="flex-1 border-t border-[var(--border-default)]" />
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'signup' && (
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                      اختر اسمك في الفريق (اختياري)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {TEAM_MEMBERS.map((member) => {
                        const st = MEMBER_STYLES[member.id];
                        const active = selectedMemberId === member.id;
                        return (
                          <button
                            key={member.id}
                            type="button"
                            onClick={() =>
                              setSelectedMemberId(active ? null : member.id)
                            }
                            className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 active:scale-[0.98] transition-all cursor-pointer ${
                              active
                                ? 'border-blue-600 dark:border-blue-400 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                : 'border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 text-[var(--text-secondary)] hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-full inline-flex items-center justify-center font-bold text-[11px] shrink-0 ${st.bg} ${st.text}`}
                            >
                              {st.initial}
                            </span>
                            <span className="truncate">{member.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="team-email"
                    className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                  >
                    البريد الإلكتروني
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[var(--text-muted)] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="team-email"
                      type="email"
                      dir="ltr"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@office.edu.eg"
                      autoComplete="email"
                      className="w-full min-h-[44px] ps-10 pe-3.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 text-sm text-[var(--text-primary)] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 text-end transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="team-password"
                    className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                  >
                    كلمة المرور
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[var(--text-muted)] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="team-password"
                      type="password"
                      required
                      minLength={mode === 'signup' ? 6 : 4}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      className="w-full min-h-[44px] ps-10 pe-3.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 text-sm text-[var(--text-primary)] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition-colors"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 ${
                    status.previewAllowed
                      ? 'border border-blue-600 dark:border-blue-400 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-500/12'
                      : 'bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white shadow-sm shadow-blue-600/20'
                  }`}
                >
                  {mode === 'signup' ? (
                    <UserPlus className="w-4 h-4 shrink-0" />
                  ) : (
                    <KeyRound className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {submitting
                      ? 'جاري التحقق...'
                      : mode === 'signup'
                        ? 'إنشاء الحساب والدخول'
                        : mode === 'setup'
                          ? 'حفظ كلمة المرور والدخول'
                          : 'تسجيل الدخول'}
                  </span>
                </button>
              </form>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
