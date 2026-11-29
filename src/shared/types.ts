export type TaskListType = 'dean' | 'daily';
export type TaskStatus = 'todo' | 'doing' | 'done';
export type NoteType = 'general' | 'important';
export type NotificationType = 'reminder' | 'mention' | 'assignment' | 'general';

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
  owner_id: number;
  status: TaskStatus;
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

export type AdminActionType =
  | 'reopen_done_task'
  | 'edit_done_task'
  | 'reassign_done_task'
  | 'delete_done_task';

export interface AdminActionRecord {
  id: string;
  master_user_id: string;
  task_id: string | null;
  task_ref_id: string;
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
  created_at: string;
  archived_at: string | null;
  remind_at?: string | null;
  reminder_sent_at?: string | null;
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
  dean: TaskLogItem[];
  daily: TaskLogItem[];
}

export interface HistoryResponse {
  date: string;
  availableDates: string[];
  dean: TaskLogItem[];
  daily: TaskLogItem[];
}

export interface ExportDataResponse {
  from: string;
  to: string;
  members: Member[];
  logs: TaskLogItem[];
  notes: NoteItem[];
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
    bg: 'bg-[#E5F2EF] dark:bg-[#173A36]',
    text: 'text-[#0F6B63] dark:text-[#6EE0D2]',
    ring: 'ring-[#0F6B63]/20 dark:ring-[#3CC1B1]/25',
  },
  2: {
    initial: 'ع',
    bg: 'bg-[#E8F0FA] dark:bg-[#1A2F4A]',
    text: 'text-[#2563A8] dark:text-[#86B8F2]',
    ring: 'ring-[#2563A8]/20 dark:ring-[#86B8F2]/25',
  },
  3: {
    initial: 'عـ',
    bg: 'bg-[#F8EFE2] dark:bg-[#3B2D17]',
    text: 'text-[#9A6315] dark:text-[#EBB96B]',
    ring: 'ring-[#B7791F]/25 dark:ring-[#EBB96B]/25',
  },
  4: {
    initial: 'ل',
    bg: 'bg-[#F5E9E6] dark:bg-[#3E221A]',
    text: 'text-[#A83C12] dark:text-[#F29C79]',
    ring: 'ring-[#C2410C]/20 dark:ring-[#F29C79]/25',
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
    bg: 'bg-[#B7791F]/12 dark:bg-[#D69E2E]/18',
    text: 'text-[#966114] dark:text-[#ECC06D]',
    border: 'border-[#B7791F]/30 dark:border-[#D69E2E]/35',
    dot: '#B7791F',
  },
  doing: {
    label: 'شغال',
    short: 'شغال',
    bg: 'bg-[#2563A8]/12 dark:bg-[#3B82F6]/18',
    text: 'text-[#1E508A] dark:text-[#82B8FA]',
    border: 'border-[#2563A8]/30 dark:border-[#3B82F6]/35',
    dot: '#2563A8',
  },
  done: {
    label: 'خلص',
    short: 'خلص',
    bg: 'bg-[#1E8E5A]/12 dark:bg-[#22C55E]/18',
    text: 'text-[#177046] dark:text-[#6EE7A8]',
    border: 'border-[#1E8E5A]/30 dark:border-[#22C55E]/35',
    dot: '#1E8E5A',
  },
};

export const NOTE_TYPE_META: Record<
  NoteType,
  { label: string; bg: string; text: string; border: string }
> = {
  important: {
    label: 'هام',
    bg: 'bg-[#C2410C]/12 dark:bg-[#EA580C]/20',
    text: 'text-[#A53508] dark:text-[#FDBA8C]',
    border: 'border-[#C2410C]/30 dark:border-[#EA580C]/35',
  },
  general: {
    label: 'عامة',
    bg: 'bg-[#0F6B63]/10 dark:bg-[#3CC1B1]/15',
    text: 'text-[#0F6B63] dark:text-[#6EE0D2]',
    border: 'border-[#0F6B63]/25 dark:border-[#3CC1B1]/30',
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
