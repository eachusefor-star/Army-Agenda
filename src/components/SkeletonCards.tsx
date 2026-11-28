export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="جاري تحميل البيانات">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-2xl bg-white dark:bg-[#172123] border border-[#E6E0D4]/80 dark:border-[#243235] p-4 sm:p-5 animate-pulse"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1 space-y-2.5">
              <div className="h-5 w-3/4 rounded-lg bg-[#EAE4D8] dark:bg-[#233134]" />
              <div className="flex items-center gap-3">
                <div className="h-6 w-20 rounded-full bg-[#EFEAE0] dark:bg-[#1F2C2F]" />
                <div className="h-4 w-16 rounded bg-[#EFEAE0] dark:bg-[#1F2C2F]" />
              </div>
            </div>
            <div className="h-10 w-24 rounded-xl bg-[#EAE4D8] dark:bg-[#233134]" />
          </div>
        </div>
      ))}
    </div>
  );
}
