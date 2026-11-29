import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { isSupabaseEnabled, supabase } from '../lib/supabase';

interface UseRealtimeSyncOptions {
  enabled: boolean;
  userId?: string | null;
}

/**
 * Pure Supabase Realtime synchronization hook (NO browser timers, NO legacy WebSocket fallback).
 * Scoped per authenticated userId so account switches tear down the old channel cleanly.
 */
export function useRealtimeSync({ enabled, userId }: UseRealtimeSyncOptions) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || !userId || !isSupabaseEnabled || !supabase) return;

    const sb = supabase;
    const channel = sb
      .channel(`agenda-data-sync-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_logs' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['day', userId] });
          void queryClient.invalidateQueries({ queryKey: ['history', userId] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['day', userId] });
          void queryClient.invalidateQueries({ queryKey: ['history', userId] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notes' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['notes', userId] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'members' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['day', userId] });
          void queryClient.invalidateQueries({ queryKey: ['auth-status'] });
          void queryClient.invalidateQueries({ queryKey: ['bound-member-id', userId] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['day', userId] });
          void queryClient.invalidateQueries({ queryKey: ['auth-status'] });
          void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs', userId] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dean_day_assignments' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['day', userId] });
          void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs', userId] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'admin_actions' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs', userId] });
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
          void queryClient.invalidateQueries({ queryKey: ['notifications', userId] });
        }
      )
      .subscribe();

    return () => {
      void sb.removeChannel(channel);
    };
  }, [enabled, userId, queryClient]);
}
