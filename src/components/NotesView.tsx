import {
  ArrowDown,
  AtSign,
  BellOff,
  BellRing,
  Check,
  CheckSquare,
  MessageSquare,
  Mic,
  MoreHorizontal,
  Pencil,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  cairoDateOffset,
  cairoToday,
  formatArabicDate,
  formatCairoTime,
  toArabicNumber,
} from '../shared/cairoTime';
import {
  MEMBER_STYLES,
  resolveUserDisplayName,
  type Member,
  type NoteItem,
  type UserProfile,
} from '../shared/types';
import { BottomSheet } from './BottomSheet';
import { RichArabicText } from './RichArabicText';
import { CompactListSkeleton } from './SkeletonCards';

interface NotesViewProps {
  notes: NoteItem[];
  members: Member[];
  profiles: UserProfile[];
  currentUserId: string | null;
  boundMemberId: number | null;
  isMaster: boolean;
  isLoading: boolean;
  sending: boolean;
  unreadCutoffAt: string | null;
  highlightedNoteId: string | null;
  onClearHighlight: () => void;
  onSend: (payload: { body: string; notifyEveryone: boolean }) => void;
  onEdit: (noteId: string, body: string) => void;
  onDelete: (note: NoteItem) => void;
  onConvertToTask?: (note: NoteItem) => void;
  onSeenLatest: (latestCreatedAt: string) => void;
  onOpenVoice?: () => void;
}

function normalizeArabic(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

function getNoteCairoDay(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return cairoToday();
  return cairoToday(date);
}

function formatDayDividerLabel(dayIso: string, todayIso: string, yesterdayIso: string): string {
  if (dayIso === todayIso) return 'اليوم';
  if (dayIso === yesterdayIso) return 'أمس';
  return formatArabicDate(dayIso);
}

export function NotesView({
  notes,
  members,
  profiles,
  currentUserId,
  boundMemberId,
  isMaster,
  isLoading,
  sending,
  unreadCutoffAt,
  highlightedNoteId,
  onClearHighlight,
  onSend,
  onEdit,
  onDelete,
  onConvertToTask,
  onSeenLatest,
  onOpenVoice,
}: NotesViewProps) {
  const [composerText, setComposerText] = useState('');
  const [notifyEveryone, setNotifyEveryone] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Inline edit, inline delete confirmation, and note action menu state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [menuNote, setMenuNote] = useState<NoteItem | null>(null);

  // Safe long-press tracking (does not interfere with text selection or scrolling)
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  }, []);

  useEffect(() => clearLongPress, [clearLongPress]);

  const handleNotePointerDown = useCallback(
    (e: PointerEvent<HTMLElement>, note: NoteItem) => {
      if (note._optimistic || editingId === note.id) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, textarea, input')) return;

      clearLongPress();
      longPressOriginRef.current = { x: e.clientX, y: e.clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        // Respect active text selection so long-press never breaks copying text
        const selectionText = window.getSelection?.()?.toString().trim() ?? '';
        if (selectionText.length > 0) {
          clearLongPress();
          return;
        }
        setMenuNote(note);
        clearLongPress();
      }, 520);
    },
    [clearLongPress, editingId]
  );

  const handleNotePointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (!longPressOriginRef.current) return;
      const dx = Math.abs(e.clientX - longPressOriginRef.current.x);
      const dy = Math.abs(e.clientY - longPressOriginRef.current.y);
      if (dx > 8 || dy > 8) {
        clearLongPress();
      }
    },
    [clearLongPress]
  );

  // Scroll tracking & "jump to latest" button state
  const feedRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const noteElementRefs = useRef<Map<string, HTMLElement>>(new Map());
  const isNearBottomRef = useRef(true);
  const didInitialScrollRef = useRef(false);
  const prevNoteCountRef = useRef(0);
  const lastSeenSentRef = useRef<string | null>(null);

  const [showJumpButton, setShowJumpButton] = useState(false);
  const [newIncomingCount, setNewIncomingCount] = useState(0);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);

  const todayIso = cairoToday();
  const yesterdayIso = cairoDateOffset(-1);

  // Teammates list for quick @mention buttons (never self)
  const mentionableTeammates = useMemo(
    () =>
      members.filter(
        (m) =>
          (boundMemberId == null || m.id !== boundMemberId) &&
          (!currentUserId || m.auth_user_id !== currentUserId)
      ),
    [members, boundMemberId, currentUserId]
  );

  // Ensure chronological order (oldest -> newest) + optional search filter
  const visibleNotes = useMemo(() => {
    const ordered = [...notes].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const q = normalizeArabic(searchQuery);
    if (!q) return ordered;

    return ordered.filter((note) => {
      const authorName = resolveUserDisplayName(
        note.created_by_user_id ?? null,
        profiles,
        members,
        note.created_by
      );
      const haystack = normalizeArabic(`${note.body} ${authorName}`);
      return haystack.includes(q);
    });
  }, [notes, searchQuery, profiles, members]);

  // Determine the first unread note from another user to place the "ملاحظات جديدة" divider
  const firstUnreadNoteId = useMemo(() => {
    if (!unreadCutoffAt || searchQuery.trim()) return null;
    const found = visibleNotes.find((note) => {
      if (note._optimistic) return false;
      const isOwn =
        (currentUserId && note.created_by_user_id && note.created_by_user_id === currentUserId) ||
        (!note.created_by_user_id && boundMemberId != null && note.created_by === boundMemberId);
      if (isOwn) return false;
      return note.created_at > unreadCutoffAt;
    });
    return found?.id ?? null;
  }, [visibleNotes, unreadCutoffAt, searchQuery, currentUserId, boundMemberId]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    isNearBottomRef.current = true;
    setShowJumpButton(false);
    setNewIncomingCount(0);
  }, []);

  const notifySeenIfNeeded = useCallback(
    (latestIso: string) => {
      if (!latestIso || lastSeenSentRef.current === latestIso) return;
      lastSeenSentRef.current = latestIso;
      onSeenLatest(latestIso);
    },
    [onSeenLatest]
  );

  // Handle scroll position checks
  const handleFeedScroll = useCallback(() => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 96;
    isNearBottomRef.current = nearBottom;
    setShowJumpButton(!nearBottom);
    if (nearBottom) {
      setNewIncomingCount(0);
      const lastReal = [...notes].reverse().find((n) => !n._optimistic);
      if (lastReal) {
        notifySeenIfNeeded(lastReal.created_at);
      }
    }
  }, [notes, notifySeenIfNeeded]);

  // Initial scroll to latest message once notes finish loading (unless deep-linking to a specific note)
  useLayoutEffect(() => {
    if (isLoading || didInitialScrollRef.current) return;
    if (highlightedNoteId) {
      didInitialScrollRef.current = true;
      prevNoteCountRef.current = notes.length;
      return;
    }
    const el = feedRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
    }
    didInitialScrollRef.current = true;
    prevNoteCountRef.current = notes.length;
  }, [isLoading, notes.length, highlightedNoteId]);

  // Auto-scroll when new notes arrive (always on own send, or when already near bottom)
  useEffect(() => {
    if (!didInitialScrollRef.current) return;
    if (notes.length > prevNoteCountRef.current) {
      const addedCount = notes.length - prevNoteCountRef.current;
      const newest = notes[notes.length - 1];
      const isOwnNewest = Boolean(
        newest &&
          (newest._optimistic ||
            (currentUserId && newest.created_by_user_id === currentUserId))
      );

      if (isOwnNewest || isNearBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom('smooth'));
        if (newest && !newest._optimistic) {
          notifySeenIfNeeded(newest.created_at);
        }
      } else {
        setNewIncomingCount((c) => c + addedCount);
        setShowJumpButton(true);
      }
    }
    prevNoteCountRef.current = notes.length;
  }, [notes, currentUserId, scrollToBottom, notifySeenIfNeeded]);

  // Deep-link scroll & temporary highlight ring when opened from a note notification
  useEffect(() => {
    if (!highlightedNoteId || isLoading) return;
    // Clear search filter if active so target note is visible
    if (searchQuery) {
      setSearchQuery('');
    }
    const targetEl = noteElementRefs.current.get(highlightedNoteId);
    if (!targetEl) return;

    setActiveHighlightId(highlightedNoteId);
    requestAnimationFrame(() => {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    const timer = window.setTimeout(() => {
      setActiveHighlightId(null);
      onClearHighlight();
    }, 3200);

    return () => window.clearTimeout(timer);
  }, [highlightedNoteId, isLoading, visibleNotes.length, searchQuery, onClearHighlight]);

  // Auto-resize composer textarea cleanly
  const resizeComposer = useCallback(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, []);

  useEffect(() => {
    resizeComposer();
  }, [composerText, resizeComposer]);

  const handleSubmitSend = useCallback(() => {
    const trimmed = composerText.trim();
    if (!trimmed) return;
    onSend({ body: trimmed, notifyEveryone });
    setComposerText('');
    if (composerRef.current) {
      composerRef.current.style.height = 'auto';
    }
  }, [composerText, notifyEveryone, onSend]);

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      // Allow Shift+Enter for multiline; plain Enter sends on desktop keyboards
      const isCoarsePointer =
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(pointer: coarse)').matches;
      if (!isCoarsePointer) {
        e.preventDefault();
        handleSubmitSend();
      }
    }
  };

  const insertMention = (memberName: string) => {
    const token = `@${memberName} `;
    setComposerText((prev) => {
      if (!prev) return token;
      const needsSpace = !/\s$/.test(prev);
      return `${prev}${needsSpace ? ' ' : ''}${token}`;
    });
    composerRef.current?.focus();
  };

  const startEditing = (note: NoteItem) => {
    setConfirmDeleteId(null);
    setEditingId(note.id);
    setEditingDraft(note.body);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditingDraft('');
  };

  const submitEdit = (noteId: string, originalBody: string) => {
    const trimmed = editingDraft.trim();
    if (!trimmed) return;
    if (trimmed === originalBody.trim()) {
      cancelEditing();
      return;
    }
    onEdit(noteId, trimmed);
    cancelEditing();
  };

  // Resolve author avatar metadata (style + initial + display name)
  const getAuthorMeta = (note: NoteItem) => {
    const displayName = resolveUserDisplayName(
      note.created_by_user_id ?? null,
      profiles,
      members,
      note.created_by
    );
    const linkedMember =
      (note.created_by_user_id
        ? members.find((m) => m.auth_user_id === note.created_by_user_id)
        : null) ??
      (note.created_by != null ? members.find((m) => m.id === note.created_by) : null) ??
      null;
    const style = linkedMember ? MEMBER_STYLES[linkedMember.id] : null;
    const initial = style?.initial || displayName.trim().charAt(0) || '؟';
    return { displayName, style, initial };
  };

  return (
    <section
      aria-label="ملاحظات الفريق"
      className="flex flex-col h-[calc(100dvh-3.5rem-4rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] lg:h-[calc(100dvh-3rem)] bg-[var(--bg-surface)] lg:rounded-2xl lg:border lg:border-[var(--border-default)] lg:surface-card overflow-hidden"
    >
      {/* ===================================================================
          CHAT HEADER BAR
         =================================================================== */}
      <header className="shrink-0 px-4 sm:px-5 py-3 border-b border-[var(--border-default)] bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <MessageSquare className="w-[18px] h-[18px]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-[var(--text-primary)] tracking-tight leading-tight truncate">
                ملاحظات الفريق
              </h1>
              <p className="text-[11px] sm:text-xs text-[var(--text-muted)] tabular-nums truncate mt-0.5">
                {toArabicNumber(notes.length)} ملاحظة • محادثة مشتركة لجميع الأعضاء
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setSearchOpen((prev) => {
                if (prev) setSearchQuery('');
                return !prev;
              });
            }}
            aria-label={searchOpen ? 'إغلاق البحث' : 'البحث في الملاحظات'}
            aria-pressed={searchOpen}
            className={`min-h-[42px] min-w-[42px] rounded-xl inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              searchOpen || searchQuery
                ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            {searchOpen ? <X className="w-4 h-4" /> : <Search className="w-4 h-4" />}
          </button>
        </div>

        {searchOpen && (
          <div className="relative mt-2.5">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث بنص الملاحظة أو اسم الكاتب..."
              aria-label="البحث في الملاحظات"
              className="w-full min-h-[42px] ps-9 pe-9 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/35 focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="مسح البحث"
                className="absolute end-1 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </header>

      {/* ===================================================================
          SCROLLABLE CHAT FEED (Oldest at top -> Newest at bottom)
         =================================================================== */}
      <div className="relative flex-1 min-h-0 flex flex-col bg-[var(--bg-canvas)]/55">
        <div
          ref={feedRef}
          onScroll={handleFeedScroll}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 sm:px-5 py-4 space-y-3"
        >
          {isLoading ? (
            <div className="py-4">
              <CompactListSkeleton count={5} />
            </div>
          ) : notes.length === 0 ? (
            <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center px-6 py-10">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3">
                <MessageSquare className="w-6 h-6" />
              </div>
              <p className="text-base font-bold text-[var(--text-primary)]">
                ابدأ أول ملاحظة للفريق
              </p>
              <p className="text-xs sm:text-sm text-[var(--text-muted)] max-w-sm mt-1 leading-relaxed">
                كل الملاحظات تظهر هنا بترتيب المحادثة للجميع، ويمكنك اختيار إشعار الكل أو الإشارة إلى عضو محدد باستخدام @الاسم.
              </p>
            </div>
          ) : visibleNotes.length === 0 ? (
            <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center px-6 py-10 space-y-2">
              <p className="text-sm font-bold text-[var(--text-primary)]">
                لا توجد ملاحظات مطابقة للبحث «{searchQuery.trim()}»
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="min-h-[40px] px-4 rounded-xl text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/15 cursor-pointer"
              >
                مسح البحث
              </button>
            </div>
          ) : (
            visibleNotes.map((note, index) => {
              const currentDay = getNoteCairoDay(note.created_at);
              const prevDay =
                index > 0 ? getNoteCairoDay(visibleNotes[index - 1].created_at) : null;
              const showDayDivider = currentDay !== prevDay;
              const showUnreadDivider = firstUnreadNoteId === note.id;

              const isAuthor = Boolean(
                currentUserId &&
                  note.created_by_user_id &&
                  note.created_by_user_id === currentUserId
              );
              const isMasterDeletingOther = !isAuthor && isMaster;

              const isEditingThis = editingId === note.id;
              const isConfirmingDelete = confirmDeleteId === note.id;
              const isHighlighted = activeHighlightId === note.id;

              const author = getAuthorMeta(note);
              const timeLabel = formatCairoTime(note.created_at);

              return (
                <div key={note.id} className="space-y-3">
                  {/* Cairo Calendar Day Divider */}
                  {showDayDivider && (
                    <div
                      className="flex items-center gap-3 py-1.5 select-none"
                      role="separator"
                      aria-label={formatDayDividerLabel(currentDay, todayIso, yesterdayIso)}
                    >
                      <span className="h-px flex-1 bg-[var(--border-default)]" />
                      <span className="text-[11px] font-bold text-[var(--text-muted)] px-2.5 py-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] tabular-nums">
                        {formatDayDividerLabel(currentDay, todayIso, yesterdayIso)}
                      </span>
                      <span className="h-px flex-1 bg-[var(--border-default)]" />
                    </div>
                  )}

                  {/* Unread "New Notes" Divider */}
                  {showUnreadDivider && (
                    <div
                      className="flex items-center gap-2.5 py-1 select-none"
                      role="separator"
                      aria-label="ملاحظات جديدة"
                    >
                      <span className="h-px flex-1 bg-blue-500/45" />
                      <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 px-2">
                        ملاحظات جديدة
                      </span>
                      <span className="h-px flex-1 bg-blue-500/45" />
                    </div>
                  )}

                  {/* Chat Message Row */}
                  <article
                    ref={(el) => {
                      if (el) noteElementRefs.current.set(note.id, el);
                      else noteElementRefs.current.delete(note.id);
                    }}
                    data-note-id={note.id}
                    onPointerDown={(e) => handleNotePointerDown(e, note)}
                    onPointerMove={handleNotePointerMove}
                    onPointerUp={clearLongPress}
                    onPointerCancel={clearLongPress}
                    className={`group flex items-start gap-2.5 sm:gap-3 rounded-2xl p-3 sm:p-3.5 border transition-all ${
                      note._optimistic ? 'opacity-70' : ''
                    } ${
                      isHighlighted
                        ? 'ring-2 ring-blue-500 border-blue-400 bg-blue-50/90 dark:bg-blue-500/20'
                        : isAuthor
                          ? 'bg-blue-50/55 dark:bg-blue-500/10 border-blue-200/75 dark:border-blue-500/25'
                          : 'bg-[var(--bg-surface)] border-[var(--border-default)]'
                    }`}
                  >
                    {/* Author Avatar */}
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold ring-1 shrink-0 mt-0.5 ${
                        author.style
                          ? `${author.style.bg} ${author.style.text} ${author.style.ring}`
                          : 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 ring-blue-500/25'
                      }`}
                      aria-hidden="true"
                    >
                      {author.initial}
                    </div>

                    {/* Message Content Column */}
                    <div className="flex-1 min-w-0">
                      {/* Header Row: Author Name, Time, Edited/Converted tags, Visible ⋯ Menu */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center flex-wrap gap-x-2 gap-y-1 min-w-0">
                          <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate">
                            {author.displayName}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">
                            {note._optimistic ? 'جاري الإرسال...' : timeLabel}
                          </span>
                          {note.edited_at && !note._optimistic && (
                            <span className="text-[11px] text-[var(--text-muted)] italic shrink-0">
                              • معدّلة
                            </span>
                          )}
                          {note.converted_task_id && !note._optimistic && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/35 shrink-0">
                              <CheckSquare className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>تحولت لمهمة</span>
                            </span>
                          )}
                        </div>

                        {/* Visible ⋯ Action Menu Button (>=40px touch target) */}
                        {!note._optimistic && !isEditingThis && !isConfirmingDelete && (
                          <button
                            type="button"
                            onClick={() => setMenuNote(note)}
                            aria-label="خيارات الملاحظة"
                            title="خيارات الملاحظة"
                            className="min-h-[40px] min-w-[40px] -my-1 -me-1 inline-flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] active:scale-95 transition-all cursor-pointer shrink-0"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Body OR Inline Edit Form */}
                      {isEditingThis ? (
                        <div className="mt-2 space-y-2">
                          <textarea
                            autoFocus
                            rows={2}
                            maxLength={1500}
                            value={editingDraft}
                            onChange={(e) => setEditingDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                cancelEditing();
                              } else if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                submitEdit(note.id, note.body);
                              }
                            }}
                            aria-label="تعديل نص الملاحظة"
                            className="w-full rounded-xl border border-blue-400 dark:border-blue-500 bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/35 resize-none"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!editingDraft.trim()}
                              onClick={() => submitEdit(note.id, note.body)}
                              className="min-h-[36px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>حفظ</span>
                            </button>
                            <button
                              type="button"
                              onClick={cancelEditing}
                              className="min-h-[36px] px-3 rounded-lg border border-[var(--border-default)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="mt-1 text-sm sm:text-[15px] leading-relaxed whitespace-pre-line break-words text-[var(--text-primary)]">
                          <RichArabicText text={note.body} />
                        </p>
                      )}

                      {/* Inline Delete Confirmation Bar (No window.confirm) */}
                      {isConfirmingDelete && (
                        <div className="mt-2.5 pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-red-700 dark:text-red-300 inline-flex items-center gap-1.5">
                            {isMasterDeletingOther && (
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {isMasterDeletingOther
                                ? 'حذف ملاحظة عضو آخر بصلاحية الإدارة؟'
                                : 'حذف هذه الملاحظة نهائياً؟'}
                            </span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                onDelete(note);
                              }}
                              className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
                            >
                              تأكيد الحذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[36px] px-3 rounded-lg border border-[var(--border-default)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                </div>
              );
            })
          )}
        </div>

        {/* Floating "Jump to latest" / "New notes" pill when scrolled up */}
        {showJumpButton && (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 min-h-[38px] px-3.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md inline-flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            <span>
              {newIncomingCount > 0
                ? `${toArabicNumber(newIncomingCount)} ملاحظة جديدة`
                : 'الانتقال للأحدث'}
            </span>
          </button>
        )}
      </div>

      {/* ===================================================================
          FIXED BOTTOM CHAT COMPOSER BAR
         =================================================================== */}
      <div className="shrink-0 border-t border-[var(--border-default)] bg-[var(--bg-surface)] px-3 sm:px-4 pt-2.5 pb-3 space-y-2">
        {/* Top Row: "Notify everyone" Toggle (ON by default) + Optional @mention shortcuts */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            role="switch"
            aria-checked={notifyEveryone}
            onClick={() => setNotifyEveryone((v) => !v)}
            className="min-h-[34px] inline-flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <span
              className={`w-9 h-5 rounded-full p-0.5 transition-colors inline-flex items-center shrink-0 ${
                notifyEveryone
                  ? 'bg-blue-600 dark:bg-blue-500 justify-start'
                  : 'bg-slate-300 dark:bg-slate-700 justify-end'
              }`}
            >
              <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
            </span>
            {notifyEveryone ? (
              <BellRing className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            ) : (
              <BellOff className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            )}
            <span className={notifyEveryone ? 'text-[var(--text-primary)] font-bold' : ''}>
              إشعار الجميع
            </span>
            <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">
              {notifyEveryone ? '• سيصل إشعار لكل الفريق' : '• بدون إشعار جماعي'}
            </span>
          </button>

          {mentionableTeammates.length > 0 && (
            <div
              className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full"
              aria-label="إشارة سريعة إلى عضو"
            >
              <AtSign
                className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                aria-hidden="true"
              />
              {mentionableTeammates.map((member) => (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => insertMention(member.name)}
                  className="min-h-[28px] px-2 rounded-lg text-[11px] font-semibold text-[var(--text-secondary)] bg-[var(--bg-subtle)] hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-500/15 dark:hover:text-blue-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {member.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Bottom Row: Auto-expanding Input + Send Button */}
        <div className="flex items-end gap-2">
          <textarea
            ref={composerRef}
            rows={1}
            maxLength={1500}
            value={composerText}
            onChange={(e) => setComposerText(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="اكتب ملاحظة للفريق... (أو استخدم @الاسم للإشارة)"
            aria-label="كتابة ملاحظة جديدة للفريق"
            className="flex-1 min-h-[44px] max-h-[128px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-slate-400 dark:placeholder:text-slate-500 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/35 focus:border-blue-500 resize-none"
          />

          {onOpenVoice && (
            <button
              type="button"
              onClick={onOpenVoice}
              aria-label="إدخال ملاحظة بالصوت"
              title="تسجيل صوتي"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/80 hover:bg-blue-50 dark:hover:bg-blue-500/15 text-[var(--text-secondary)] hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center justify-center active:scale-95 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
            >
              <Mic className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            disabled={!composerText.trim() || sending}
            onClick={handleSubmitSend}
            aria-label="إرسال الملاحظة"
            className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-bold text-sm inline-flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer disabled:opacity-45 disabled:pointer-events-none shrink-0"
          >
            <Send className="w-4 h-4 rtl:-scale-x-100" />
            <span className="hidden sm:inline">إرسال</span>
          </button>
        </div>
      </div>

      {/* Note Action Menu Sheet (triggered by visible ⋯ button or safe long-press) */}
      <BottomSheet
        open={Boolean(menuNote)}
        onClose={() => setMenuNote(null)}
        title="خيارات الملاحظة"
        subtitle={menuNote?.body.slice(0, 80)}
      >
        {menuNote && (() => {
          const isMenuAuthor = Boolean(
            currentUserId &&
              menuNote.created_by_user_id &&
              menuNote.created_by_user_id === currentUserId
          );
          const canEditMenuNote = isMenuAuthor || isMaster;
          const canDeleteMenuNote = isMenuAuthor || isMaster;
          const alreadyConverted = Boolean(menuNote.converted_task_id);

          return (
            <div className="space-y-2">
              {onConvertToTask && (
                <button
                  type="button"
                  disabled={alreadyConverted}
                  onClick={() => {
                    const target = menuNote;
                    setMenuNote(null);
                    onConvertToTask(target);
                  }}
                  className={`w-full min-h-[48px] px-4 rounded-2xl border text-sm font-bold flex items-center justify-between gap-3 transition-all ${
                    alreadyConverted
                      ? 'bg-emerald-50/60 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 opacity-75 cursor-not-allowed'
                      : 'bg-blue-50/75 dark:bg-blue-500/15 border-blue-200 dark:border-blue-500/35 text-blue-700 dark:text-blue-200 hover:bg-blue-100/80 dark:hover:bg-blue-500/25 active:scale-[0.99] cursor-pointer'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <CheckSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {alreadyConverted ? 'تحولت لمهمة بالفعل' : 'تحويل إلى مهمة'}
                    </span>
                  </span>
                  {alreadyConverted && (
                    <span className="text-[11px] font-semibold">تم</span>
                  )}
                </button>
              )}

              {canEditMenuNote && (
                <button
                  type="button"
                  onClick={() => {
                    const target = menuNote;
                    setMenuNote(null);
                    startEditing(target);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/70 hover:bg-[var(--bg-subtle)] text-sm font-bold text-[var(--text-primary)] flex items-center gap-2.5 active:scale-[0.99] transition-all cursor-pointer"
                >
                  <Pencil className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <span>تعديل الملاحظة</span>
                </button>
              )}

              {canDeleteMenuNote && (
                <button
                  type="button"
                  onClick={() => {
                    const target = menuNote;
                    setMenuNote(null);
                    setEditingId(null);
                    setConfirmDeleteId(target.id);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-2xl border border-red-200/80 dark:border-red-500/30 bg-red-50/60 dark:bg-red-500/10 hover:bg-red-100/80 dark:hover:bg-red-500/20 text-sm font-bold text-red-700 dark:text-red-300 flex items-center gap-2.5 active:scale-[0.99] transition-all cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span>
                    {!isMenuAuthor && isMaster ? 'حذف الملاحظة (صلاحية Master)' : 'حذف الملاحظة'}
                  </span>
                </button>
              )}
            </div>
          );
        })()}
      </BottomSheet>
    </section>
  );
}
