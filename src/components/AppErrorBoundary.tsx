import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isChunkLoadError, recoverFromChunkErrorOnce } from '../lib/swUpdate';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Global React Error Boundary protecting the entire app from ever rendering a blank screen.
 * - Automatically triggers a single safe reload if a stale lazy-loaded chunk failed after a deploy.
 * - Renders a clean, high-contrast Arabic recovery card for any unexpected runtime error.
 */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'حدث خطأ غير متوقع في واجهة التطبيق.',
    };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    if (isChunkLoadError(error)) {
      recoverFromChunkErrorOnce();
    }
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleHardReset = async () => {
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // ignore cleanup errors
    } finally {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        dir="rtl"
        lang="ar"
        className="min-h-dvh w-full bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-5"
      >
        <div className="w-full max-w-sm rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-6 text-center space-y-4">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-[var(--text-primary)]">
              تعذر عرض هذه الشاشة
            </h1>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              قد يكون هناك تحديث جديد للتطبيق أو انقطاع مؤقت في الاتصال. اضغط لإعادة التحميل بأمان.
            </p>
            {this.state.message && (
              <p
                dir="ltr"
                className="text-[11px] font-mono text-[var(--text-muted)]/80 bg-[var(--bg-subtle)] rounded-lg px-2.5 py-1.5 break-words"
              >
                {this.state.message}
              </p>
            )}
          </div>
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>إعادة تحميل التطبيق</span>
            </button>
            <button
              type="button"
              onClick={() => void this.handleHardReset()}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[var(--border-default)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>تحديث الذاكرة المؤقتة وإعادة التشغيل</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
