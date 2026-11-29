import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, type ReactNode } from 'react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}

export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
}: BottomSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#101617]/50 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            className="relative z-10 w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#172123] border border-[#E6E0D4] dark:border-[#263437] shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden"
          >
            {/* Mobile grab handle */}
            <div className="sm:hidden pt-3 pb-1 flex justify-center" aria-hidden="true">
              <div className="w-10 h-1 rounded-full bg-[#D8D0C1] dark:bg-[#2E3F42]" />
            </div>

            <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3 border-b border-[#EFEAE0] dark:border-[#233134]">
              <div>
                <h2 className="font-display text-lg font-bold text-[#1B2A2F] dark:text-[#E8EFEF]">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-xs text-[#6B7776] dark:text-[#96A8A7] mt-0.5">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق"
                className="min-h-[44px] min-w-[44px] -me-2 -mt-2 inline-flex items-center justify-center rounded-xl text-[#6B7776] hover:text-[#1B2A2F] dark:text-[#96A8A7] dark:hover:text-[#E8EFEF] hover:bg-[#F7F4EE] dark:hover:bg-[#1F2C2F] transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5 overflow-y-auto">
              {children}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
