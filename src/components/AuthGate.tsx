import { ArrowLeft, KeyRound, Lock, Mail, Sparkles, UserPlus } from 'lucide-react';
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
    <div className="min-h-dvh bg-[#F7F4EE] dark:bg-[#101617] flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-md">
        {/* Editorial Brand Header */}
        <div className="text-center mb-7">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[#0F6B63] dark:bg-[#3CC1B1] text-white dark:text-[#0E1818] mb-4 shadow-sm">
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
          <h1 className="font-display text-3xl font-extrabold text-[#1B2A2F] dark:text-[#E8EFEF] tracking-tight">
            أجندة اليوم
          </h1>
          <p className="text-sm text-[#6B7776] dark:text-[#96A8A7] mt-1.5">{todayFormatted}</p>

          {/* Subtle team roster line */}
          <div className="mt-4 flex items-center justify-center gap-2 flex-wrap">
            {TEAM_MEMBERS.map((member) => {
              const st = MEMBER_STYLES[member.id];
              return (
                <span
                  key={member.id}
                  className="inline-flex items-center gap-1.5 text-xs text-[#6B7776] dark:text-[#96A8A7]"
                >
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center font-display font-bold text-[10px] ${st.bg} ${st.text}`}
                  >
                    {st.initial}
                  </span>
                  <span>{member.name}</span>
                </span>
              );
            })}
          </div>
        </div>

        {/* Main Paper Card */}
        <div className="rounded-3xl bg-white dark:bg-[#172123] border border-[#E6E0D4] dark:border-[#243235] paper-card p-6 sm:p-7">
          {status.missingSupabaseConfig ? (
            <div className="space-y-3 text-start">
              <h2 className="font-display text-lg font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                إعداد ربط Supabase مطلوب
              </h2>
              <p className="text-sm text-[#6B7776] dark:text-[#96A8A7] leading-relaxed">
                التطبيق يعمل حالياً على استضافة ثابتة ولم يتم العثور على متغيرات اتصال Supabase بعد.
              </p>
              <ol className="text-xs text-[#1B2A2F] dark:text-[#DCE6E6] space-y-2 list-decimal list-inside leading-relaxed bg-[#FAF8F4] dark:bg-[#121B1D] rounded-2xl p-4 border border-[#E6E0D4] dark:border-[#243235]">
                <li>افتح مشروعك في Vercel ثم انتقل إلى Settings → Environment Variables.</li>
                <li>أضف المتغيرين VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY.</li>
                <li>أعد النشر (Redeploy) ثم سجّل الدخول بحسابك الفردي.</li>
              </ol>
            </div>
          ) : (
            <>
              {/* Mode Switcher for Individual Accounts (Supabase Mode) */}
              {supportsSignUp && (
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#F2EEE6] dark:bg-[#121B1D] mb-5">
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className={`min-h-[40px] rounded-xl text-xs font-display font-bold transition-colors cursor-pointer ${
                      mode === 'login'
                        ? 'bg-white dark:bg-[#1E2B2E] text-[#1B2A2F] dark:text-[#E8EFEF] shadow-sm'
                        : 'text-[#6B7776] dark:text-[#96A8A7]'
                    }`}
                  >
                    تسجيل الدخول
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('signup')}
                    className={`min-h-[40px] rounded-xl text-xs font-display font-bold transition-colors cursor-pointer ${
                      mode === 'signup'
                        ? 'bg-white dark:bg-[#1E2B2E] text-[#1B2A2F] dark:text-[#E8EFEF] shadow-sm'
                        : 'text-[#6B7776] dark:text-[#96A8A7]'
                    }`}
                  >
                    حساب فردي جديد
                  </button>
                </div>
              )}

              <div className="mb-5">
                <h2 className="font-display text-lg font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                  {mode === 'signup'
                    ? 'إنشاء حساب عضو جديد'
                    : mode === 'setup'
                      ? 'إعداد الدخول'
                      : 'تسجيل الدخول بحسابك'}
                </h2>
                <p className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-1 leading-relaxed">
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
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>{previewLoading ? 'جاري فتح الأجندة...' : 'دخول سريع للمعاينة الفورية'}</span>
                    <ArrowLeft className="w-4 h-4 shrink-0" />
                  </button>

                  <div className="relative flex items-center my-5">
                    <div className="flex-1 border-t border-[#ECE6DA] dark:border-[#253336]" />
                    <span className="px-3 text-xs text-[#6B7776] dark:text-[#8E9F9E]">أو بالبريد الإلكتروني</span>
                    <div className="flex-1 border-t border-[#ECE6DA] dark:border-[#253336]" />
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'signup' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5">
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
                            className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                              active
                                ? 'border-[#0F6B63] dark:border-[#3CC1B1] bg-[#0F6B63]/10 dark:bg-[#3CC1B1]/15 text-[#0F6B63] dark:text-[#6EE0D2]'
                                : 'border-[#E6E0D4] dark:border-[#28373A] bg-[#FAF8F4] dark:bg-[#121B1D] text-[#1B2A2F] dark:text-[#DCE6E6]'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-full inline-flex items-center justify-center font-display font-bold text-[11px] shrink-0 ${st.bg} ${st.text}`}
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
                    className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
                  >
                    البريد الإلكتروني
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#6B7776] dark:text-[#8E9F9E] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="team-email"
                      type="email"
                      dir="ltr"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@office.edu.eg"
                      autoComplete="email"
                      className="w-full min-h-[44px] ps-10 pe-3.5 rounded-xl border border-[#E6E0D4] dark:border-[#28373A] bg-[#FAF8F4] dark:bg-[#121B1D] text-sm text-[#1B2A2F] dark:text-[#E8EFEF] placeholder:text-[#9AA5A4] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40 text-end"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="team-password"
                    className="block text-xs font-semibold text-[#1B2A2F] dark:text-[#DCE6E6] mb-1.5"
                  >
                    كلمة المرور
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#6B7776] dark:text-[#8E9F9E] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="team-password"
                      type="password"
                      required
                      minLength={mode === 'signup' ? 6 : 4}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      className="w-full min-h-[44px] ps-10 pe-3.5 rounded-xl border border-[#E6E0D4] dark:border-[#28373A] bg-[#FAF8F4] dark:bg-[#121B1D] text-sm text-[#1B2A2F] dark:text-[#E8EFEF] placeholder:text-[#9AA5A4] focus:outline-none focus:ring-2 focus:ring-[#0F6B63]/40 dark:focus:ring-[#3CC1B1]/40"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl font-display font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 ${
                    status.previewAllowed
                      ? 'border border-[#0F6B63] dark:border-[#3CC1B1] text-[#0F6B63] dark:text-[#3CC1B1] hover:bg-[#0F6B63]/8 dark:hover:bg-[#3CC1B1]/10'
                      : 'bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818]'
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
      </div>
    </div>
  );
}
