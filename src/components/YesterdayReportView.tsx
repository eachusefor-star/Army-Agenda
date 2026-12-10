import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MessageSquareText,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import {
  formatArabicDate,
  formatArabicShortDate,
  formatCairoTime,
  shiftIsoDate,
  toArabicNumber,
} from '../shared/cairoTime';
import {
  MEMBER_STYLES,
  TEAM_MEMBERS,
  getMemberName,
  resolveUserDisplayName,
  type TaskLogItem,
  type TaskStatus,
  type TaskType,
} from '../shared/types';
import { BottomSheet } from './BottomSheet';
import { EmptyState } from './EmptyState';
import { RichArabicText } from './RichArabicText';
import { SkeletonCards } from './SkeletonCards';

interface YesterdayReportViewProps {
  todayDate: string;
  userId: string | null;
  isMaster: boolean;
}

type PersonFilter = 'all' | 'general' | number;
type ReportSectionKey = 'done' | 'not_done' | 'carried_over' | 'cancelled';

export function YesterdayReportView({
  todayDate,
  userId,
  isMaster,
}: YesterdayReportViewProps) {
  const qc = useQueryClient();
  const yesterdayDate = useMemo(() => shiftIsoDate(todayDate, -1), [todayDate]);
  const dayBeforeYesterdayDate = useMemo(() => shiftIsoDate(todayDate, -2), [todayDate]);

  const [selectedDate, setSelectedDate] = useState<string>(yesterdayDate);
  const [personFilter, setPersonFilter] = useState<PersonFilter>('all');
  const [selectedSection, setSelectedSection] = useState<ReportSectionKey | null>(null);
  const sectionsContainerRef = useRef<HTMLDivElement | null>(null);

  // Compact dropdown / sheet triggers (matching ChecklistView single-row filter pattern)
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );
  const dateDropdownRef = useRef<HTMLDivElement>(null);
  const memberDropdownRef = useRef<HTMLDivElement>(null);

  // Master edit sheet state
  const [editingItem, setEditingItem] = useState<TaskLogItem | null>(null);
  const [draftStatus, setDraftStatus] = useState<TaskStatus>('todo');
  const [draftIsGeneral, setDraftIsGeneral] = useState(false);
  const [draftOwnerId, setDraftOwnerId] = useState<number>(1);
  const [draftTaskType, setDraftTaskType] = useState<TaskType>('routine');
  const [draftReason, setDraftReason] = useState('');
  const [draftDate, setDraftDate] = useState('');

  // Keep default aligned if todayDate rolls over at 2:00 AM
  useEffect(() => {
    setSelectedDate((curr) => (curr > todayDate ? yesterdayDate : curr));
  }, [todayDate, yesterdayDate]);

  // Track mobile breakpoint for Popover vs BottomSheet
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Close desktop popovers on outside click / Escape
  useEffect(() => {
    if (!datePickerOpen && !memberPickerOpen) return;
    if (isMobileViewport) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (datePickerOpen && dateDropdownRef.current && !dateDropdownRef.current.contains(target)) {
        setDatePickerOpen(false);
      }
      if (
        memberPickerOpen &&
        memberDropdownRef.current &&
        !memberDropdownRef.current.contains(target)
      ) {
        setMemberPickerOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDatePickerOpen(false);
        setMemberPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [datePickerOpen, memberPickerOpen, isMobileViewport]);

  const reportQueryKey = ['yesterday-report', userId ?? 'anon', selectedDate] as const;

  const reportQuery = useQuery({
    queryKey: reportQueryKey,
    queryFn: () => api.getYesterdayReport(selectedDate),
    enabled: Boolean(userId),
  });

  const members = reportQuery.data?.members?.length ? reportQuery.data.members : [...TEAM_MEMBERS];
  const profiles = reportQuery.data?.profiles ?? [];
  const items = reportQuery.data?.items ?? [];
  const carriedSet = useMemo(
    () => new Set(reportQuery.data?.carriedOverTaskIds ?? []),
    [reportQuery.data?.carriedOverTaskIds]
  );

  const generalCount = useMemo(() => items.filter((i) => Boolean(i.is_general)).length, [items]);

  // Filter items by person / general
  const filteredItems = useMemo(() => {
    if (personFilter === 'all') return items;
    if (personFilter === 'general') {
      return items.filter((item) => Boolean(item.is_general));
    }
    return items.filter((item) => !item.is_general && item.owner_id === personFilter);
  }, [items, personFilter]);

  // Bucket into the 4 explicit report sections
  const buckets = useMemo(() => {
    const done: TaskLogItem[] = [];
    const not_done: TaskLogItem[] = [];
    const carried_over: TaskLogItem[] = [];
    const cancelled: TaskLogItem[] = [];

    for (const item of filteredItems) {
      if (item.status === 'done') {
        done.push(item);
      } else if (item.status === 'cancelled') {
        cancelled.push(item);
      } else {
        const isCarried =
          carriedSet.has(item.task_id) ||
          item.task_type === 'sudden' ||
          Boolean(item.is_general);
        if (isCarried) {
          carried_over.push(item);
        } else {
          not_done.push(item);
        }
      }
    }

    return { done, not_done, carried_over, cancelled };
  }, [filteredItems, carriedSet]);

  const openMasterEdit = (item: TaskLogItem) => {
    if (!isMaster) return;
    setEditingItem(item);
    setDraftStatus(item.status);
    setDraftIsGeneral(Boolean(item.is_general));
    setDraftOwnerId(item.owner_id ?? 1);
    setDraftTaskType(item.task_type ?? 'routine');
    setDraftReason(item.reason_note ?? '');
    setDraftDate(item.log_date);
  };

  const masterSaveMutation = useMutation({
    mutationFn: async () => {
      if (!editingItem) return;
      const isDean = editingItem.list === 'dean';
      const nextIsGeneral = isDean ? false : draftIsGeneral;
      const nextOwnerId = nextIsGeneral ? null : draftOwnerId;

      await api.updateLog(editingItem.task_id, {
        log_date: editingItem.log_date,
        status: draftStatus,
        task_type: draftTaskType,
        is_general: nextIsGeneral,
        owner_id: nextOwnerId,
        reason_note: draftReason.trim() ? draftReason.trim() : null,
      });

      if (draftDate && draftDate !== editingItem.log_date) {
        await api.moveTaskLogDate(editingItem.task_id, editingItem.log_date, draftDate);
      }
    },
    onSuccess: () => {
      setEditingItem(null);
      toast.success('تم تحديث المهمة في التقرير بنجاح.');
      void qc.invalidateQueries({ queryKey: ['yesterday-report'] });
      void qc.invalidateQueries({ queryKey: ['day'] });
      void qc.invalidateQueries({ queryKey: ['admin-audit-logs'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
    },
  });

  const handleMasterSubmit = (e: FormEvent) => {
    e.preventDefault();
    masterSaveMutation.mutate();
  };

  const sections: Array<{
    key: ReportSectionKey;
    title: string;
    items: TaskLogItem[];
    icon: typeof CheckCircle2;
    headerClass: string;
    borderClass: string;
    countBg: string;
    activeRing: string;
  }> = [
    {
      key: 'done',
      title: 'تمّت',
      items: buckets.done,
      icon: CheckCircle2,
      headerClass: 'text-emerald-700 dark:text-emerald-300',
      borderClass: 'border-emerald-200/70 dark:border-emerald-500/25',
      countBg: 'bg-emerald-50/80 dark:bg-emerald-500/12 border-emerald-200/80 dark:border-emerald-500/30',
      activeRing: 'ring-2 ring-emerald-500/70 dark:ring-emerald-400/70 border-emerald-400',
    },
    {
      key: 'not_done',
      title: 'لم تتم',
      items: buckets.not_done,
      icon: XCircle,
      headerClass: 'text-red-700 dark:text-red-300',
      borderClass: 'border-red-200/70 dark:border-red-500/25',
      countBg: 'bg-red-50/80 dark:bg-red-500/12 border-red-200/80 dark:border-red-500/30',
      activeRing: 'ring-2 ring-red-500/70 dark:ring-red-400/70 border-red-400',
    },
    {
      key: 'carried_over',
      title: 'مرحّلة',
      items: buckets.carried_over,
      icon: ArrowLeftRight,
      headerClass: 'text-orange-700 dark:text-orange-300',
      borderClass: 'border-orange-200/70 dark:border-orange-500/25',
      countBg: 'bg-orange-50/80 dark:bg-orange-500/12 border-orange-200/80 dark:border-orange-500/30',
      activeRing: 'ring-2 ring-orange-500/70 dark:ring-orange-400/70 border-orange-400',
    },
    {
      key: 'cancelled',
      title: 'ملغية',
      items: buckets.cancelled,
      icon: Ban,
      headerClass: 'text-zinc-600 dark:text-zinc-400',
      borderClass: 'border-zinc-200/80 dark:border-zinc-700/70',
      countBg: 'bg-zinc-100/85 dark:bg-zinc-800/70 border-zinc-200 dark:border-zinc-700',
      activeRing: 'ring-2 ring-zinc-500/70 dark:ring-zinc-400/70 border-zinc-400',
    },
  ];

  const visibleSections = selectedSection
    ? sections.filter((s) => s.key === selectedSection)
    : sections;

  const handleSelectSection = (key: ReportSectionKey) => {
    const next = selectedSection === key ? null : key;
    setSelectedSection(next);
    if (next) {
      requestAnimationFrame(() => {
        sectionsContainerRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      });
    }
  };

  const canGoNext = selectedDate < todayDate;
  const dateTriggerLabel =
    selectedDate === yesterdayDate
      ? 'أمس'
      : selectedDate === todayDate
        ? 'اليوم'
        : formatArabicShortDate(selectedDate);

  const activeMemberObj =
    typeof personFilter === 'number'
      ? members.find((m) => m.id === personFilter) ?? null
      : null;
  const activeMemberStyle =
    typeof personFilter === 'number' ? MEMBER_STYLES[personFilter] ?? MEMBER_STYLES[1] : null;
  const memberTriggerLabel =
    personFilter === 'all'
      ? `الكل (${toArabicNumber(items.length)})`
      : personFilter === 'general'
        ? `عامة (${toArabicNumber(generalCount)})`
        : activeMemberObj?.name ?? 'الكل';

  const hasActiveFilter = personFilter !== 'all' || selectedSection !== null;

  const renderDatePickerBody = () => (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            { date: yesterdayDate, label: 'أمس' },
            { date: todayDate, label: 'اليوم' },
            { date: dayBeforeYesterdayDate, label: 'قبل أمس' },
          ] as const
        ).map((opt) => {
          const active = selectedDate === opt.date;
          return (
            <button
              key={opt.label}
              type="button"
              onClick={() => {
                setSelectedDate(opt.date);
                setDatePickerOpen(false);
              }}
              className={`min-h-[42px] px-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-blue-600 dark:bg-blue-500 text-white border-transparent'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-1 rounded-xl bg-[var(--bg-subtle)]/75 border border-[var(--border-default)] p-1">
        <button
          type="button"
          onClick={() => setSelectedDate((d) => shiftIsoDate(d, -1))}
          aria-label="اليوم السابق"
          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] active:scale-95 transition-all cursor-pointer shrink-0"
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        <span className="flex-1 min-w-0 text-center text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate tabular-nums px-1">
          {formatArabicDate(selectedDate)}
        </span>

        <button
          type="button"
          disabled={!canGoNext}
          onClick={() => {
            if (canGoNext) setSelectedDate((d) => shiftIsoDate(d, 1));
          }}
          aria-label="اليوم التالي"
          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] disabled:opacity-30 active:scale-95 transition-all cursor-pointer shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>

      <div>
        <label
          htmlFor="report-date-native"
          className="block text-[11px] font-semibold text-[var(--text-muted)] mb-1.5"
        >
          اختر تاريخاً محدداً
        </label>
        <input
          id="report-date-native"
          type="date"
          value={selectedDate}
          max={todayDate}
          onChange={(e) => {
            if (e.target.value && e.target.value <= todayDate) {
              setSelectedDate(e.target.value);
              setDatePickerOpen(false);
            }
          }}
          className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        />
      </div>
    </div>
  );

  const renderMemberPickerBody = () => (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => {
          setPersonFilter('all');
          setMemberPickerOpen(false);
        }}
        className={`w-full min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
          personFilter === 'all'
            ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200'
            : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Users className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <span className="truncate">كل الفريق</span>
        </span>
        <span className="flex items-center gap-2 shrink-0 tabular-nums text-xs text-[var(--text-muted)]">
          <span>{toArabicNumber(items.length)}</span>
          {personFilter === 'all' && <Check className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
        </span>
      </button>

      <button
        type="button"
        onClick={() => {
          setPersonFilter('general');
          setMemberPickerOpen(false);
        }}
        className={`w-full min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
          personFilter === 'general'
            ? 'bg-indigo-600/12 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200'
            : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Users className="w-4 h-4 text-indigo-500 shrink-0" />
          <span className="truncate">المهام العامة فقط</span>
        </span>
        <span className="flex items-center gap-2 shrink-0 tabular-nums text-xs text-[var(--text-muted)]">
          <span>{toArabicNumber(generalCount)}</span>
          {personFilter === 'general' && (
            <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          )}
        </span>
      </button>

      <div className="my-1.5 border-t border-[var(--border-subtle)]" />

      {members.map((member) => {
        const active = personFilter === member.id;
        const st = MEMBER_STYLES[member.id] ?? MEMBER_STYLES[1];
        const memberCount = items.filter(
          (i) => !i.is_general && i.owner_id === member.id
        ).length;
        return (
          <button
            key={member.id}
            type="button"
            onClick={() => {
              setPersonFilter(member.id);
              setMemberPickerOpen(false);
            }}
            className={`w-full min-h-[44px] px-3 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
              active
                ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200'
                : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <span
                className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-[11px] font-bold shrink-0 ${st.bg} ${st.text}`}
                aria-hidden="true"
              >
                {st.initial}
              </span>
              <span className="truncate">{member.name}</span>
            </span>
            <span className="flex items-center gap-2 shrink-0 tabular-nums text-xs text-[var(--text-muted)]">
              <span>{toArabicNumber(memberCount)}</span>
              {active && <Check className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <section aria-label="تقرير يوم العمل" className="space-y-3.5">
      {/* =====================================================================
          SLIM SINGLE-ROW FILTER BAR (Date ▾ · Member ▾ · Reset / Master cue)
         ===================================================================== */}
      <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
        {/* Date Trigger */}
        <div ref={dateDropdownRef} className="relative flex-1 sm:flex-initial min-w-0">
          <button
            type="button"
            onClick={() => {
              setMemberPickerOpen(false);
              setDatePickerOpen((o) => !o);
            }}
            aria-expanded={datePickerOpen}
            aria-label="تغيير يوم التقرير"
            className={`w-full sm:w-auto min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-between sm:justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              datePickerOpen
                ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-500/60 text-blue-700 dark:text-blue-200'
                : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="truncate tabular-nums">{dateTriggerLabel}</span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform ${
                datePickerOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {!isMobileViewport && datePickerOpen && (
            <div className="absolute start-0 top-full mt-2 z-40 w-80 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl p-3.5">
              {renderDatePickerBody()}
            </div>
          )}
        </div>

        {/* Member Trigger */}
        <div ref={memberDropdownRef} className="relative flex-1 sm:flex-initial min-w-0">
          <button
            type="button"
            onClick={() => {
              setDatePickerOpen(false);
              setMemberPickerOpen((o) => !o);
            }}
            aria-expanded={memberPickerOpen}
            aria-label="تصفية التقرير حسب العضو"
            className={`w-full sm:w-auto min-h-[44px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-between sm:justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              personFilter !== 'all' || memberPickerOpen
                ? 'bg-blue-600/12 dark:bg-blue-500/20 border-blue-500/60 text-blue-700 dark:text-blue-200'
                : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              {activeMemberStyle ? (
                <span
                  className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-bold shrink-0 ${activeMemberStyle.bg} ${activeMemberStyle.text}`}
                  aria-hidden="true"
                >
                  {activeMemberStyle.initial}
                </span>
              ) : (
                <Users className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              )}
              <span className="truncate tabular-nums">{memberTriggerLabel}</span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform ${
                memberPickerOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {!isMobileViewport && memberPickerOpen && (
            <div className="absolute start-0 top-full mt-2 z-40 w-64 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-default)] shadow-xl p-2">
              {renderMemberPickerBody()}
            </div>
          )}
        </div>

        {/* Reset Filter Button (only when filtered) */}
        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setPersonFilter('all');
              setSelectedSection(null);
            }}
            aria-label="إعادة ضبط فلاتر التقرير"
            title="إعادة ضبط الفلاتر"
            className="min-h-[44px] px-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">إعادة ضبط</span>
          </button>
        )}

        {/* Quiet Inline Context Line on Desktop (Date full label / Master edit cue) */}
        <div className="hidden sm:flex items-center gap-2 ms-auto text-xs text-[var(--text-muted)] min-w-0">
          <span className="truncate tabular-nums">{formatArabicDate(selectedDate)}</span>
          {isMaster && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300 shrink-0">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>قابل للتعديل</span>
              </span>
            </>
          )}
        </div>
      </div>

      {/* Quiet 1-line Mobile Date & Master Sub-info (unboxed, zero pills) */}
      <div className="sm:hidden flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] px-0.5">
        <span className="truncate tabular-nums">{formatArabicDate(selectedDate)}</span>
        {isMaster && (
          <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300 shrink-0">
            <ShieldCheck className="w-3 h-3 shrink-0" />
            <span>اضغط للتعديل</span>
          </span>
        )}
      </div>

      {/* =====================================================================
          COMPACT 4-COLUMN INTERACTIVE STATUS COUNTERS
         ===================================================================== */}
      <div
        className="grid grid-cols-4 gap-1.5 sm:gap-2"
        role="group"
        aria-label="الانتقال إلى قسم محدد في التقرير"
      >
        {sections.map((sec) => {
          const Icon = sec.icon;
          const isSelected = selectedSection === sec.key;
          const isDimmed = selectedSection !== null && !isSelected;
          return (
            <button
              key={sec.key}
              type="button"
              aria-pressed={isSelected}
              onClick={() => handleSelectSection(sec.key)}
              className={`min-h-[56px] rounded-xl border px-1.5 py-2 sm:px-3 sm:py-2.5 flex flex-col items-center justify-center text-center transition-all cursor-pointer active:scale-[0.97] ${sec.countBg} ${
                isSelected
                  ? sec.activeRing
                  : isDimmed
                    ? 'opacity-55 hover:opacity-100'
                    : 'hover:brightness-105'
              }`}
            >
              <div className="flex items-center gap-1">
                <Icon className={`w-3.5 h-3.5 shrink-0 ${sec.headerClass}`} aria-hidden="true" />
                <span
                  className={`text-base sm:text-lg font-extrabold tabular-nums leading-none ${sec.headerClass}`}
                >
                  {toArabicNumber(sec.items.length)}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[var(--text-secondary)] mt-1 whitespace-nowrap">
                {sec.title}
              </span>
            </button>
          );
        })}
      </div>

      {/* =====================================================================
          REPORT SECTIONS
         ===================================================================== */}
      {reportQuery.isLoading ? (
        <SkeletonCards count={4} />
      ) : items.length === 0 ? (
        <EmptyState
          variant="history"
          title={`لا توجد مهام مسجّلة ليوم ${formatArabicShortDate(selectedDate)}`}
          description="يمكنك اختيار يوم عمل آخر من زر التاريخ بالأعلى لمراجعة تفاصيله."
        />
      ) : (
        <div ref={sectionsContainerRef} className="space-y-3.5 scroll-mt-20">
          {visibleSections.map((sec) => {
            const Icon = sec.icon;
            return (
              <div
                key={sec.key}
                className={`rounded-2xl bg-[var(--bg-surface)] border ${sec.borderClass} surface-card overflow-hidden`}
              >
                <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
                  <div className={`flex items-center gap-2 font-bold text-sm ${sec.headerClass}`}>
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{sec.title}</span>
                    <span className="text-xs font-bold tabular-nums opacity-80">
                      ({toArabicNumber(sec.items.length)})
                    </span>
                  </div>
                  {selectedSection && (
                    <button
                      type="button"
                      onClick={() => setSelectedSection(null)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      عرض كل الأقسام
                    </button>
                  )}
                </div>

                {sec.items.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-[var(--text-muted)] text-center">
                    لا توجد مهام في هذا القسم
                  </div>
                ) : (
                  <ul className="divide-y divide-[var(--border-subtle)]">
                    {sec.items.map((item) => {
                      const assigneeLabel = item.is_general
                        ? 'عامة'
                        : item.owner_id
                          ? getMemberName(item.owner_id, members)
                          : 'غير محدد';
                      const completerName =
                        item.status === 'done'
                          ? resolveUserDisplayName(
                              item.completed_by,
                              profiles,
                              members,
                              item.done_by
                            )
                          : null;
                      const completedTime =
                        item.status === 'done'
                          ? formatCairoTime(item.completed_at ?? item.done_at)
                          : '';
                      const reasonAuthor = item.reason_by
                        ? resolveUserDisplayName(item.reason_by, profiles, members)
                        : null;

                      const RowTag = isMaster ? 'button' : 'div';
                      return (
                        <li key={`${item.task_id}-${item.log_date}`}>
                          <RowTag
                            {...(isMaster
                              ? {
                                  type: 'button' as const,
                                  onClick: () => openMasterEdit(item),
                                }
                              : {})}
                            className={`w-full text-start px-4 py-3 flex items-start justify-between gap-3 transition-colors ${
                              isMaster
                                ? 'hover:bg-[var(--bg-subtle)]/75 active:bg-[var(--bg-subtle)] cursor-pointer'
                                : ''
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="text-sm font-semibold text-[var(--text-primary)] leading-relaxed break-words">
                                <RichArabicText text={item.title_snapshot} />
                              </div>

                              {/* Clean unboxed inline metadata */}
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                                <span
                                  className={
                                    item.is_general
                                      ? 'font-semibold text-indigo-600 dark:text-indigo-300'
                                      : 'font-medium text-[var(--text-secondary)]'
                                  }
                                >
                                  {assigneeLabel}
                                </span>

                                <span aria-hidden="true">·</span>
                                <span>{item.list === 'dean' ? 'استقبال العميد' : 'يومية'}</span>

                                {item.task_type === 'sudden' && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-semibold text-purple-600 dark:text-purple-300">
                                      مفاجئة
                                    </span>
                                  </>
                                )}

                                {item.status === 'done' && completerName && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
                                      أنجزها {completerName}
                                      {completedTime ? ` ${completedTime}` : ''}
                                    </span>
                                  </>
                                )}
                              </div>

                              {item.reason_note && (
                                <div className="mt-1.5 rounded-xl bg-[var(--bg-subtle)]/75 dark:bg-slate-800/70 border border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] flex items-start gap-2">
                                  <MessageSquareText
                                    className="w-3.5 h-3.5 text-orange-500 shrink-0 mt-0.5"
                                    aria-hidden="true"
                                  />
                                  <div className="min-w-0 flex-1 leading-relaxed break-words">
                                    <span className="font-semibold text-[var(--text-primary)]">
                                      السبب:{' '}
                                    </span>
                                    <span>{item.reason_note}</span>
                                    {reasonAuthor && (
                                      <span className="text-[11px] text-[var(--text-muted)]">
                                        {' '}
                                        ({reasonAuthor})
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>

                            {isMaster && (
                              <span
                                className="min-h-[36px] min-w-[36px] rounded-xl text-[var(--text-muted)] inline-flex items-center justify-center shrink-0"
                                aria-hidden="true"
                              >
                                <Pencil className="w-4 h-4" />
                              </span>
                            )}
                          </RowTag>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Mobile BottomSheets for Date & Member Pickers */}
      <BottomSheet
        open={isMobileViewport && datePickerOpen}
        onClose={() => setDatePickerOpen(false)}
        title="اختر يوم التقرير"
      >
        {renderDatePickerBody()}
      </BottomSheet>

      <BottomSheet
        open={isMobileViewport && memberPickerOpen}
        onClose={() => setMemberPickerOpen(false)}
        title="تصفية التقرير حسب العضو"
      >
        {renderMemberPickerBody()}
      </BottomSheet>

      {/* Master Edit Bottom Sheet */}
      <BottomSheet
        open={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        title="تعديل مهمة في التقرير (Master)"
        subtitle={editingItem?.title_snapshot}
      >
        {editingItem && (
          <form onSubmit={handleMasterSubmit} className="space-y-4">
            {/* Status selector */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                حالة المهمة
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'done', label: 'تمّت' },
                    { id: 'todo', label: 'لم تتم' },
                    { id: 'doing', label: 'قيد التنفيذ' },
                    { id: 'cancelled', label: 'ملغية' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDraftStatus(opt.id)}
                    className={`min-h-[42px] px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      draftStatus === opt.id
                        ? 'bg-blue-600/15 dark:bg-blue-500/22 border-blue-500 text-blue-700 dark:text-blue-200'
                        : 'bg-[var(--bg-subtle)]/70 border-[var(--border-default)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Task Type */}
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                نوع المهمة
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-default)]">
                {(
                  [
                    { id: 'routine', label: 'روتينية' },
                    { id: 'sudden', label: 'مفاجئة' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDraftTaskType(opt.id)}
                    className={`min-h-[40px] rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      draftTaskType === opt.id
                        ? 'bg-blue-600 dark:bg-blue-500 text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Assignee or General */}
            <div>
              <label
                htmlFor="master-report-assignee"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                المسؤول عن المهمة
              </label>
              <select
                id="master-report-assignee"
                value={draftIsGeneral ? 'general' : String(draftOwnerId)}
                onChange={(e) => {
                  if (e.target.value === 'general') {
                    setDraftIsGeneral(true);
                  } else {
                    setDraftIsGeneral(false);
                    setDraftOwnerId(Number(e.target.value));
                  }
                }}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              >
                {editingItem.list !== 'dean' && <option value="general">عامة (للفريق كله)</option>}
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Move Work Date */}
            <div>
              <label
                htmlFor="master-report-date"
                className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
              >
                تاريخ يوم العمل (نقل المهمة ليوم آخر)
              </label>
              <input
                id="master-report-date"
                type="date"
                value={draftDate}
                onChange={(e) => setDraftDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
            </div>

            {/* Optional Reason Note */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="master-report-reason"
                  className="text-xs font-semibold text-[var(--text-secondary)]"
                >
                  سبب عدم التنفيذ (اختياري)
                </label>
                {draftReason && (
                  <button
                    type="button"
                    onClick={() => setDraftReason('')}
                    className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                  >
                    حذف السبب
                  </button>
                )}
              </div>
              <textarea
                id="master-report-reason"
                rows={2}
                maxLength={500}
                value={draftReason}
                onChange={(e) => setDraftReason(e.target.value)}
                placeholder="اكتب السبب أو اتركه فارغاً..."
                className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
              />
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={masterSaveMutation.isPending}
                className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                {masterSaveMutation.isPending ? 'جاري الحفظ...' : 'حفظ التعديلات'}
              </button>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[var(--border-default)] text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        )}
      </BottomSheet>
    </section>
  );
}
