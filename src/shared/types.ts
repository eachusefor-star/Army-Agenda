export type TaskListType = 'dean' | 'daily';
export type TaskStatus = 'todo' | 'doing' | 'done' | 'cancelled';
export type TaskType = 'routine' | 'sudden';
export type NoteType = 'general' | 'important';
export type NotificationType = 'reminder' | 'mention' | 'assignment' | 'note' | 'general';

export type UserRole = 'master' | 'member';

export interface Member {
  id: number;
  name: string;
  auth_user_id?: string | null;
}

export interface UserProfile {
  user_id: string;
  display_name: string;
  email?: string | null;
  avatar_initial?: string | null;
  member_id?: number | null;
}

export interface TaskLogItem {
  task_id: string;
  log_date: string;
  list: TaskListType;
  title_snapshot: string;
  owner_id: number | null;
  status: TaskStatus;
  task_type?: TaskType;
  is_general?: boolean;
  work_date?: string | null;
  repeat_days?: number[] | null;
  carried_from?: string | null;
  due_at?: string | null;
  notified_assignee_at?: string | null;
  notified_team_at?: string | null;
  reason_note?: string | null;
  reason_by?: string | null;
  reason_at?: string | null;
  done_by: number | null;
  done_at: string | null;
  completed_by?: string | null;
  completed_at?: string | null;
  reopened_by_admin_at?: string | null;
  reopened_by_admin_user_id?: string | null;
  position: number;
  is_active: boolean;
  remind_at?: string | null;
  reminder_sent_at?: string | null;
}

export interface DeanDayAssignment {
  day: string;
  member_id: number | null;
  set_by: string | null;
  updated_at: string;
}

export interface DeanDayMeta {
  day: string;
  member_id: number | null;
  set_by: string | null;
  updated_at: string | null;
  /** True when the row was automatically carried over from the latest previous assigned day */
  isAutoCarried: boolean;
  /** Most recent prior day with a non-null assignment (powers "Repeat previous day's person") */
  previousAssignment: {
    day: string;
    member_id: number;
  } | null;
}

export type AdminActionType =
  | 'reopen_done_task'
  | 'edit_done_task'
  | 'reassign_done_task'
  | 'delete_done_task'
  | 'set_dean_day_assignment'
  | 'edit_yesterday_report'
  | 'cancel_task'
  | 'edit_reason'
  | 'move_task_date';

export interface AdminActionRecord {
  id: string;
  master_user_id: string;
  task_id: string | null;
  task_ref_id: string | null;
  action: AdminActionType;
  old_values: Record<string, unknown>;
  new_values: Record<string, unknown>;
  created_at: string;
}

export interface TaskStatusLogRecord {
  id: string;
  task_id: string;
  log_date: string | null;
  user_id: string | null;
  old_status: TaskStatus | null;
  new_status: TaskStatus;
  is_admin_override: boolean;
  created_at: string;
}

export interface NoteItem {
  id: string;
  body: string;
  type: NoteType | null;
  note_date: string | null;
  is_done: boolean;
  done_at: string | null;
  created_by: number | null;
  created_by_user_id?: string | null;
  created_at: string;
  edited_at?: string | null;
  archived_at: string | null;
  remind_at?: string | null;
  reminder_sent_at?: string | null;
  converted_task_id?: string | null;
  /** Client-only optimistic placeholder marker */
  _optimistic?: boolean;
}

export interface NotificationRecord {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string;
  url: string;
  entity_type: string | null;
  entity_id: string | null;
  created_by: string | null;
  read_at: string | null;
  push_sent_at: string | null;
  created_at: string;
}

export interface NotificationPreferences {
  user_id?: string;
  reminders_enabled: boolean;
  mentions_enabled: boolean;
  assignments_enabled: boolean;
  notes_enabled: boolean;
  quiet_hours_start: string | null; // "HH:MM"
  quiet_hours_end: string | null; // "HH:MM"
}

export interface PushDeliveryResult {
  endpointHost: string;
  success: boolean;
  statusCode: number | null;
  error?: string;
  pruned?: boolean;
}

export interface DayDataResponse {
  date: string;
  isToday: boolean;
  members: Member[];
  profiles?: UserProfile[];
  deanAssignment?: DeanDayMeta;
  dean: TaskLogItem[];
  daily: TaskLogItem[];
  /** True per section when today's work day has started but server rollover hasn't created instances yet */
  rolloverPending?: {
    dean: boolean;
    daily: boolean;
  };
}

export interface HistoryResponse {
  date: string;
  availableDates: string[];
  dean: TaskLogItem[];
  daily: TaskLogItem[];
}

export interface YesterdayReportResponse {
  date: string;
  members: Member[];
  profiles: UserProfile[];
  items: TaskLogItem[];
  carriedOverTaskIds: string[];
}

export interface ExportDataResponse {
  from: string;
  to: string;
  members: Member[];
  logs: TaskLogItem[];
  notes: NoteItem[];
}

export interface WeeklyCommitment {
  id: string;
  commitment_date: string; // YYYY-MM-DD (real calendar date)
  commitment_time: string | null; // HH:MM:SS or HH:MM or null
  title: string;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
}

export interface RealtimeEvent {
  eventId?: string;
  type: 'tasks:changed' | 'logs:changed' | 'notes:changed' | 'notifications:changed';
  action?: 'created' | 'updated' | 'deleted' | 'restored' | 'reordered';
  clientId?: string;
  date?: string;
  list?: TaskListType;
  userId?: string;
}

export const TEAM_MEMBERS: readonly Member[] = [
  { id: 1, name: 'مازن' },
  { id: 2, name: 'عبدالرحمن' },
  { id: 3, name: 'عمرو' },
  { id: 4, name: 'لبيب' },
] as const;

export const MEMBER_STYLES: Record<
  number,
  { initial: string; bg: string; text: string; ring: string }
> = {
  1: {
    initial: 'م',
    bg: 'bg-blue-50 dark:bg-blue-500/15',
    text: 'text-blue-700 dark:text-blue-300',
    ring: 'ring-blue-600/20 dark:ring-blue-400/25',
  },
  2: {
    initial: 'ع',
    bg: 'bg-indigo-50 dark:bg-indigo-500/15',
    text: 'text-indigo-700 dark:text-indigo-300',
    ring: 'ring-indigo-600/20 dark:ring-indigo-400/25',
  },
  3: {
    initial: 'عـ',
    bg: 'bg-amber-50 dark:bg-amber-500/15',
    text: 'text-amber-700 dark:text-amber-300',
    ring: 'ring-amber-600/20 dark:ring-amber-400/25',
  },
  4: {
    initial: 'ل',
    bg: 'bg-teal-50 dark:bg-teal-500/15',
    text: 'text-teal-700 dark:text-teal-300',
    ring: 'ring-teal-600/20 dark:ring-teal-400/25',
  },
};

export const STATUS_META: Record<
  TaskStatus,
  {
    label: string;
    short: string;
    bg: string;
    text: string;
    border: string;
    dot: string;
  }
> = {
  todo: {
    label: 'لسه',
    short: 'لسه',
    bg: 'bg-slate-100 dark:bg-slate-800/90',
    text: 'text-slate-700 dark:text-slate-200',
    border: 'border-slate-200 dark:border-slate-700',
    dot: '#64748B',
  },
  doing: {
    label: 'شغال',
    short: 'شغال',
    bg: 'bg-blue-50 dark:bg-blue-500/15',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-200 dark:border-blue-500/35',
    dot: '#2563EB',
  },
  done: {
    label: 'خلص',
    short: 'خلص',
    bg: 'bg-emerald-50 dark:bg-emerald-500/15',
    text: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-200 dark:border-emerald-500/35',
    dot: '#10B981',
  },
  cancelled: {
    label: 'ملغية',
    short: 'ملغية',
    bg: 'bg-zinc-100 dark:bg-zinc-800/80',
    text: 'text-zinc-600 dark:text-zinc-400',
    border: 'border-zinc-200 dark:border-zinc-700',
    dot: '#71717A',
  },
};

export const NOTE_TYPE_META: Record<
  NoteType,
  { label: string; bg: string; text: string; border: string }
> = {
  important: {
    label: 'هام',
    bg: 'bg-orange-50 dark:bg-orange-500/15',
    text: 'text-orange-700 dark:text-orange-300',
    border: 'border-orange-200 dark:border-orange-500/35',
  },
  general: {
    label: 'عامة',
    bg: 'bg-blue-50 dark:bg-blue-500/15',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-200 dark:border-blue-500/35',
  },
};

export function getMemberName(
  id: number | null | undefined,
  members: readonly Member[] = TEAM_MEMBERS
): string {
  if (!id) return '—';
  return members.find((m) => m.id === id)?.name ?? '—';
}

/**
 * Resolves a human-friendly display name for a Supabase auth.users(id) UUID:
 * 1. Linked team member name (via members.auth_user_id or profiles.member_id)
 * 2. Profile display_name
 * 3. Email prefix fallback (before '@')
 * 4. Optional fallback member ID (for legacy rows predating completion ownership)
 */
export function resolveUserDisplayName(
  userId: string | null | undefined,
  profiles: readonly UserProfile[] = [],
  members: readonly Member[] = TEAM_MEMBERS,
  fallbackMemberId?: number | null
): string {
  if (userId) {
    const linkedMember = members.find((m) => m.auth_user_id === userId);
    if (linkedMember?.name) return linkedMember.name;

    const profile = profiles.find((p) => p.user_id === userId);
    if (profile) {
      if (profile.member_id) {
        const m = members.find((x) => x.id === profile.member_id);
        if (m?.name) return m.name;
      }
      if (profile.display_name && profile.display_name.trim()) {
        return profile.display_name.trim();
      }
      if (profile.email && profile.email.includes('@')) {
        return profile.email.split('@')[0];
      }
    }
  }
  if (fallbackMemberId) {
    const m = members.find((x) => x.id === fallbackMemberId);
    if (m?.name) return m.name;
  }
  return 'عضو بالفريق';
}

/**
 * Extracts mentioned team member IDs from Arabic text.
 * Matches explicit `@الاسم` mentions and returns member IDs (resolved server-side to user_id UUIDs).
 */
export function extractMentionedMemberIds(
  text: string,
  members: readonly Member[] = TEAM_MEMBERS
): number[] {
  if (!text) return [];
  const found = new Set<number>();
  for (const member of members) {
    const escaped = member.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const atRegex = new RegExp(`@${escaped}(?=$|[\\s،,.:؛!؟()\\-])`, 'u');
    if (atRegex.test(text)) {
      found.add(member.id);
    }
  }
  return Array.from(found);
}

/**
 * Extracts mentioned team member names from Arabic text.
 */
export function extractMentions(text: string): string[] {
  const ids = extractMentionedMemberIds(text);
  return ids.map((id) => getMemberName(id)).filter((name) => name !== '—');
}
