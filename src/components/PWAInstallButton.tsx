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
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15 active:scale-95 transition-all cursor-pointer"
        >
          <Download className="w-5 h-5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="w-full min-h-[44px] px-3.5 rounded-xl text-sm font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100/80 dark:hover:bg-blue-500/22 flex items-center justify-between gap-2 active:scale-[0.98] transition-all cursor-pointer"
        >
          <span className="flex items-center gap-2.5 whitespace-nowrap">
            <Download className="w-4 h-4 shrink-0" />
            <span>تثبيت التطبيق</span>
          </span>
          <bdi dir="ltr" className="text-[11px] font-semibold opacity-80 whitespace-nowrap">
            PWA
          </bdi>
        </button>
      )}

      <BottomSheet
        open={showIOSGuide}
        onClose={() => setShowIOSGuide(false)}
        title="تثبيت «أجندة اليوم» على iPhone"
        subtitle="أضف التطبيق للشاشة الرئيسية ليفتح بملء الشاشة مثل أي تطبيق عادي."
      >
        <div className="space-y-4">
          <ol className="space-y-3 text-sm text-[var(--text-secondary)] leading-relaxed">
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-bold text-xs inline-flex items-center justify-center shrink-0 mt-0.5">
                ١
              </span>
              <span>
                اضغط على زر <strong>المشاركة (Share)</strong>{' '}
                <Share className="inline w-4 h-4 mx-0.5 text-blue-600 dark:text-blue-400" />{' '}
                في شريط متصفح Safari بالأسفل.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-bold text-xs inline-flex items-center justify-center shrink-0 mt-0.5">
                ٢
              </span>
              <span>
                اسحب لأعلى واضغط على{' '}
                <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-bold text-xs inline-flex items-center justify-center shrink-0 mt-0.5">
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
            className="w-full min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm active:scale-[0.98] transition-all cursor-pointer"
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
      className="mb-4 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 px-4 py-3 flex items-center gap-2.5 text-xs font-medium text-amber-800 dark:text-amber-300 no-print"
    >
      <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>
        أنت غير متصل بالإنترنت حالياً — يتم عرض الواجهة المحفوظة وستتزامن البيانات تلقائياً عند عودة الاتصال.
      </span>
    </div>
  );
}
