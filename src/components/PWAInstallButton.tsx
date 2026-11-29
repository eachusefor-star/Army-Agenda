import { Download, Share, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { BottomSheet } from './BottomSheet';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'compact';
}

export function PWAInstallButton({ variant = 'sidebar' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;
  if (!isInstallable && !isIOS) return null;

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      {variant === 'compact' ? (
        <button
          type="button"
          onClick={handleClick}
          aria-label="تثبيت التطبيق على الهاتف"
          className="min-h-[44px] min-w-[40px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#0F6B63] dark:text-[#3CC1B1] hover:bg-[#0F6B63]/10 dark:hover:bg-[#3CC1B1]/15 transition-colors cursor-pointer"
        >
          <Download className="w-5 h-5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="w-full min-h-[44px] px-3.5 rounded-xl text-sm font-semibold text-[#0F6B63] dark:text-[#52D9C9] bg-[#0F6B63]/8 dark:bg-[#3CC1B1]/12 hover:bg-[#0F6B63]/14 dark:hover:bg-[#3CC1B1]/18 flex items-center justify-between gap-2 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2.5 whitespace-nowrap">
            <Download className="w-4 h-4 shrink-0" />
            <span>تثبيت التطبيق</span>
          </span>
          <span className="text-[11px] opacity-80 whitespace-nowrap">PWA</span>
        </button>
      )}

      <BottomSheet
        open={showIOSGuide}
        onClose={() => setShowIOSGuide(false)}
        title="تثبيت «أجندة اليوم» على iPhone"
        subtitle="أضف التطبيق للشاشة الرئيسية ليفتح بملء الشاشة مثل أي تطبيق عادي."
      >
        <div className="space-y-4">
          <ol className="space-y-3 text-sm text-[#1B2A2F] dark:text-[#DCE6E6] leading-relaxed">
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#0F6B63]/12 dark:bg-[#3CC1B1]/18 text-[#0F6B63] dark:text-[#52D9C9] font-display font-bold text-xs inline-flex items-center justify-center shrink-0 mt-0.5">
                ١
              </span>
              <span>
                اضغط على زر <strong>المشاركة (Share)</strong>{' '}
                <Share className="inline w-4 h-4 mx-0.5 text-[#0F6B63] dark:text-[#3CC1B1]" />{' '}
                في شريط متصفح Safari بالأسفل.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#0F6B63]/12 dark:bg-[#3CC1B1]/18 text-[#0F6B63] dark:text-[#52D9C9] font-display font-bold text-xs inline-flex items-center justify-center shrink-0 mt-0.5">
                ٢
              </span>
              <span>
                اسحب لأعلى واضغط على <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#0F6B63]/12 dark:bg-[#3CC1B1]/18 text-[#0F6B63] dark:text-[#52D9C9] font-display font-bold text-xs inline-flex items-center justify-center shrink-0 mt-0.5">
                ٣
              </span>
              <span>
                اضغط <strong>إضافة (Add)</strong> — سيظهر التطبيق بأيقونته مباشرة على شاشتك.
              </span>
            </li>
          </ol>

          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            className="w-full min-h-[46px] rounded-xl bg-[#0F6B63] hover:bg-[#0C5A53] dark:bg-[#3CC1B1] dark:hover:bg-[#31B2A2] text-white dark:text-[#0E1818] font-display font-bold text-sm transition-colors cursor-pointer"
          >
            فهمت
          </button>
        </div>
      </BottomSheet>
    </>
  );
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="mb-4 rounded-2xl bg-[#FFF8EB] dark:bg-[#2A2215] border border-[#B7791F]/35 dark:border-[#D69E2E]/40 px-4 py-3 flex items-center gap-2.5 text-xs font-medium text-[#8A5A11] dark:text-[#F4CB7C] no-print"
    >
      <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>أنت غير متصل بالإنترنت حالياً — يتم عرض الواجهة المحفوظة وستتزامن البيانات تلقائياً عند عودة الاتصال.</span>
    </div>
  );
}
