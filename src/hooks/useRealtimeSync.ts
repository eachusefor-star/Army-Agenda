import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { getAuthToken } from '../lib/api';
import { isSupabaseEnabled, supabase } from '../lib/supabase';
import type { RealtimeEvent } from '../shared/types';

interface UseRealtimeSyncOptions {
  enabled: boolean;
  userId?: string | null;
}

/**
 * Pure live data synchronization hook (NO browser timers, NO client-side push sending).
 * Keeps agenda views and the in-app Notification Center synced in real time via
 * Supabase Realtime postgres_changes (or local Express WebSocket fallback).
 */
export function useRealtimeSync({ enabled, userId }: UseRealtimeSyncOptions) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;

    // -------------------------------------------------------------------------
    // Mode A: Supabase Realtime (postgres_changes on agenda + notifications)
    // -------------------------------------------------------------------------
    if (isSupabaseEnabled && supabase) {
      const sb = supabase;
      const channel = sb
        .channel('agenda-data-sync')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'task_logs' },
          () => {
            void queryClient.invalidateQueries({ queryKey: ['day'] });
            void queryClient.invalidateQueries({ queryKey: ['history'] });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'tasks' },
          () => {
            void queryClient.invalidateQueries({ queryKey: ['day'] });
            void queryClient.invalidateQueries({ queryKey: ['history'] });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'notes' },
          () => {
            void queryClient.invalidateQueries({ queryKey: ['notes'] });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'profiles' },
          () => {
            void queryClient.invalidateQueries({ queryKey: ['day'] });
            void queryClient.invalidateQueries({ queryKey: ['auth-status'] });
            void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'admin_actions' },
          () => {
            void queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] });
          }
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'notifications',
            ...(userId ? { filter: `user_id=eq.${userId}` } : {}),
          },
          () => {
            void queryClient.invalidateQueries({ queryKey: ['notifications'] });
          }
        )
        .subscribe();

      return () => {
        void sb.removeChannel(channel);
      };
    }

    // -------------------------------------------------------------------------
    // Mode B: Local Express WebSocket fallback
    // -------------------------------------------------------------------------
    let ws: WebSocket | null = null;
    let reconnectTimer: number | undefined;
    let closedByUnmount = false;
    let attempt = 0;

    const connect = () => {
      if (closedByUnmount) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getAuthToken();
      const query = token ? `?token=${encodeURIComponent(token)}` : '';
      const wsUrl = `${protocol}//${window.location.host}/ws${query}`;

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        void queryClient.invalidateQueries({ queryKey: ['day'] });
        void queryClient.invalidateQueries({ queryKey: ['notes'] });
        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      };

      ws.onmessage = (msgEvent) => {
        try {
          const event = JSON.parse(msgEvent.data as string) as RealtimeEvent;
          if (event.type === 'tasks:changed' || event.type === 'logs:changed') {
            void queryClient.invalidateQueries({ queryKey: ['day'] });
            void queryClient.invalidateQueries({ queryKey: ['history'] });
          } else if (event.type === 'notes:changed') {
            void queryClient.invalidateQueries({ queryKey: ['notes'] });
          } else if (event.type === 'notifications:changed') {
            void queryClient.invalidateQueries({ queryKey: ['notifications'] });
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (!closedByUnmount) scheduleReconnect();
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const scheduleReconnect = () => {
      if (closedByUnmount) return;
      const delay = Math.min(15000, 1000 * Math.pow(1.6, attempt));
      attempt += 1;
      reconnectTimer = window.setTimeout(connect, delay);
    };

    connect();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [enabled, userId, queryClient]);
}
