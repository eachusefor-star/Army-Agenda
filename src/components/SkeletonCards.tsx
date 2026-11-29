export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="جاري تحميل البيانات">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] surface-card p-4 sm:p-5"
        >
          <div className="flex items-start gap-3.5">
            <div className="w-7 h-7 rounded-full bg-slate-200/80 dark:bg-slate-800 skeleton-shimmer shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-3/4 rounded-lg bg-slate-200/80 dark:bg-slate-800 skeleton-shimmer" />
                  <div className="h-3.5 w-1/2 rounded-lg bg-slate-100 dark:bg-slate-800/70 skeleton-shimmer" />
                </div>
                <div className="h-7 w-24 rounded-full bg-slate-200/75 dark:bg-slate-800 skeleton-shimmer shrink-0" />
              </div>
              <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-6 w-20 rounded-full bg-slate-100 dark:bg-slate-800/80 skeleton-shimmer" />
                  <div className="h-5 w-16 rounded-full bg-slate-100 dark:bg-slate-800/70 skeleton-shimmer" />
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="h-8 w-8 rounded-lg bg-slate-100 dark:bg-slate-800/70 skeleton-shimmer" />
                  <div className="h-8 w-8 rounded-lg bg-slate-100 dark:bg-slate-800/70 skeleton-shimmer" />
                </div>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function CompactListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div
      className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] overflow-hidden"
      aria-busy="true"
      aria-label="جاري التحميل"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="p-3.5 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-slate-200/80 dark:bg-slate-800 skeleton-shimmer shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-2/3 rounded-md bg-slate-200/80 dark:bg-slate-800 skeleton-shimmer" />
            <div className="h-3 w-4/5 rounded-md bg-slate-100 dark:bg-slate-800/70 skeleton-shimmer" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function AppShellSkeleton() {
  return (
    <div
      className="min-h-dvh w-full bg-[var(--bg-canvas)] flex flex-col lg:flex-row"
      aria-busy="true"
      aria-label="جاري تجهيز أجندة اليوم"
    >
      <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:shrink-0 border-e border-[var(--border-default)] bg-[var(--bg-surface)] p-6 space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-200 dark:bg-slate-800 skeleton-shimmer" />
          <div className="h-5 w-28 rounded-lg bg-slate-200 dark:bg-slate-800 skeleton-shimmer" />
        </div>
        <div className="h-20 rounded-2xl bg-slate-100 dark:bg-slate-800/80 skeleton-shimmer" />
        <div className="space-y-2">
          <div className="h-11 rounded-xl bg-slate-100 dark:bg-slate-800/80 skeleton-shimmer" />
          <div className="h-11 rounded-xl bg-slate-100 dark:bg-slate-800/60 skeleton-shimmer" />
          <div className="h-11 rounded-xl bg-slate-100 dark:bg-slate-800/60 skeleton-shimmer" />
        </div>
      </aside>

      <div className="flex-1 min-w-0">
        <div className="lg:hidden h-14 px-4 border-b border-[var(--border-default)] bg-[var(--bg-surface)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-800 skeleton-shimmer" />
            <div className="h-4 w-28 rounded bg-slate-200 dark:bg-slate-800 skeleton-shimmer" />
          </div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 skeleton-shimmer" />
            <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 skeleton-shimmer" />
          </div>
        </div>
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8 space-y-6">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-full bg-slate-200 dark:bg-slate-800 skeleton-shimmer" />
            <div className="space-y-2 flex-1">
              <div className="h-6 w-44 rounded-lg bg-slate-200 dark:bg-slate-800 skeleton-shimmer" />
              <div className="h-3.5 w-64 max-w-full rounded-lg bg-slate-100 dark:bg-slate-800/70 skeleton-shimmer" />
            </div>
          </div>
          <SkeletonCards count={4} />
        </div>
      </div>
    </div>
  );
}
