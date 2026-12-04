import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { isSupabaseEnabled, supabase } from '../lib/supabase';
import { invalidateMetadataCache } from '../lib/supabaseApi';

interface UseRealtimeSyncOptions {
  enabled: boolean;
  userId?: string | null;
}

/**
 * Pure Supabase Realtime synchronization hook with trailing debounce coalescing.
 * - Scoped per authenticated userId so account switches tear down the old channel cleanly.
 * - Coalesces multi-row transaction bursts (e.g. assigning a Dean day person updating
 *   all open Dean task_logs) into a single background invalidation per query group.
 */
export function useRealtimeSync({ enabled, userId }: UseRealtimeSyncOptions) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || !userId || !isSupabaseEnabled || !supabase) return;

    const sb = supabase;
    const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

    const scheduleInvalidate = (groupKey: string, queryKeys: ReadonlyArray<readonly unknown[]>) => {
      const existing = pendingTimers.get(groupKey);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        pendingTimers.delete(groupKey);
        for (const qk of queryKeys) {
          void queryClient.invalidateQueries({ queryKey: qk });
        }
      }, 250);
      pendingTimers.set(groupKey, timer);
    };

    const channel = sb
      .channel(`agenda-data-sync-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_logs' },
        () => {
          scheduleInvalidate('day-and-history', [
            ['day', userId],
            ['yesterday-report', userId],
            ['history', userId],
          ]);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks' },
        () => {
          scheduleInvalidate('day-and-history', [
            ['day', userId],
            ['yesterday-report', userId],
            ['history', userId],
          ]);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notes' },
        () => {
          scheduleInvalidate('notes', [['notes', userId]]);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'members' },
        () => {
          invalidateMetadataCache();
          scheduleInvalidate('members', [
            ['day', userId],
            ['auth-status'],
          ]);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => {
          invalidateMetadataCache();
          scheduleInvalidate('profiles', [
            ['day', userId],
            ['auth-status'],
            ['admin-audit-logs', userId],
          ]);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dean_day_assignments' },
        () => {
          scheduleInvalidate('dean-day', [
            ['day', userId],
            ['admin-audit-logs', userId],
          ]);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'admin_actions' },
        () => {
          scheduleInvalidate('admin-audit', [['admin-audit-logs', userId]]);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          scheduleInvalidate('notifications', [['notifications', userId]]);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'note_read_state',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          scheduleInvalidate('note-read-state', [['note-read-state', userId]]);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'weekly_commitments' },
        () => {
          scheduleInvalidate('weekly-commitments', [['weekly-commitments', userId]]);
        }
      )
      .subscribe();

    return () => {
      for (const timer of pendingTimers.values()) {
        clearTimeout(timer);
      }
      pendingTimers.clear();
      void sb.removeChannel(channel);
    };
  }, [enabled, userId, queryClient]);
}
