import { Eye, EyeOff, KeyRound, Lock, Mail, Moon, Sun, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { api, type AuthStatusResponse } from '../lib/api';
import { cairoToday, formatArabicFullDate } from '../shared/cairoTime';
import { MEMBER_STYLES, TEAM_MEMBERS } from '../shared/types';

interface AuthGateProps {
  status: AuthStatusResponse;
  onAuthenticated: (mode: 'login' | 'signup') => Promise<void> | void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
}

export function AuthGate({ status, onAuthenticated, theme, onToggleTheme }: AuthGateProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const todayFormatted = formatArabicFullDate(cairoToday());

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const minLen = 6;
    if (!email.trim() || password.length < minLen) {
      toast.error('يرجى إدخال البريد الإلكتروني وكلمة مرور من ٦ أحرف على الأقل.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const result = await api.signUp({
          email: email.trim(),
          password,
        });
        if (result.needsEmailConfirmation) {
          toast.success('تم إنشاء حسابك! يرجى تأكيد البريد الإلكتروني ثم تسجيل الدخول.');
          setMode('login');
          setPassword('');
          return;
        }
        toast.success('تم إنشاء حسابك الشخصي بنجاح — اختر اسمك في الفريق للمتابعة.');
        await onAuthenticated('signup');
      } else {
        await api.login(email.trim(), password);
        await onAuthenticated('login');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تسجيل الدخول.';
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-transparent flex flex-col items-center justify-center px-5 py-8 pt-safe pb-safe relative overflow-x-clip">
      {/* Quick Theme Switcher on Login Screen */}
      {onToggleTheme && (
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
          title={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
          className="fixed top-[calc(1rem+env(safe-area-inset-top))] end-4 z-20 min-h-[42px] min-w-[42px] px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 text-xs font-bold active:scale-95 transition-all cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          <span className="hidden sm:inline">{theme === 'dark' ? 'فاتح' : 'داكن'}</span>
        </button>
      )}

      <div className="w-full max-w-md relative z-10">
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
                يعتمد التطبيق حصرياً على حسابات Supabase Auth الفردية، ولم يتم ضبط متغيرات الاتصال بعد.
              </p>
              <ol className="text-xs text-[var(--text-secondary)] space-y-2 list-decimal list-inside leading-relaxed bg-[var(--bg-subtle)] rounded-2xl p-4 border border-[var(--border-default)]">
                <li>
                  أضف المتغيرين <bdi dir="ltr" className="font-mono">VITE_SUPABASE_URL</bdi> و{' '}
                  <bdi dir="ltr" className="font-mono">VITE_SUPABASE_ANON_KEY</bdi> في إعدادات البيئة.
                </li>
                <li>أعد تشغيل/نشر التطبيق ثم سجّل الدخول بحسابك الشخصي.</li>
              </ol>
            </div>
          ) : (
            <>
              {/* Mode Switcher for Individual Accounts */}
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

              <div className="mb-5">
                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  {mode === 'signup' ? 'إنشاء حساب عضو جديد' : 'تسجيل الدخول بحسابك'}
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                  {mode === 'signup'
                    ? 'لكل عضو حساب مستقل لتسجيل ملكية إنجاز المهام والإشعارات بدقة.'
                    : 'سجّل الدخول بحسابك الشخصي على Supabase لمزامنة مهامك وإشعاراتك.'}
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="team-email"
                    className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
                  >
                    البريد الإلكتروني
                  </label>
                  <div className="relative" dir="ltr">
                    <Mail
                      className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="team-email"
                      type="email"
                      dir="ltr"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@army.com"
                      autoComplete="email"
                      className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 text-sm text-[var(--text-primary)] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 text-left transition-colors"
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
                  <div className="relative" dir="ltr">
                    <Lock
                      className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="team-password"
                      type={showPassword ? 'text' : 'password'}
                      dir="ltr"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      className="w-full min-h-[44px] pl-10 pr-11 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 text-sm text-[var(--text-primary)] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 text-left transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white shadow-sm shadow-blue-600/20"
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
