import type { RealtimeChannel } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { getAuthToken } from '../lib/api';
import { getDeviceId } from '../lib/pushClient';
import { isSupabaseEnabled, supabase } from '../lib/supabase';
import { isRecentLocalMutation } from '../lib/supabaseApi';
import {
  extractMentions,
  getMemberName,
  type NoteItem,
  type RealtimeEvent,
  type TaskListType,
  type TaskStatus,
} from '../shared/types';

// Keep a reference to the live Supabase Realtime channel so mutations can
// broadcast sub-second alerts to all connected team devices (even if postgres_changes lags)
let activeSupabaseChannel: RealtimeChannel | null = null;

export function broadcastSupabaseEvent(event: RealtimeEvent): void {
  if (!activeSupabaseChannel) return;
  try {
    void activeSupabaseChannel.send({
      type: 'broadcast',
      event: 'agenda-alert',
      payload: {
        ...event,
        clientId: event.clientId || getDeviceId(),
      },
    });
  } catch {
    // non-fatal; postgres_changes and Web Push still deliver
  }
}

interface UseRealtimeSyncOptions {
  enabled: boolean;
  onEvent?: (event: RealtimeEvent) => void;
}

export function useRealtimeSync({ enabled, onEvent }: UseRealtimeSyncOptions) {
  const queryClient = useQueryClient();
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled) return;

    // -------------------------------------------------------------------------
    // Mode A: Supabase Realtime (Broadcast + postgres_changes)
    // -------------------------------------------------------------------------
    if (isSupabaseEnabled && supabase) {
      const sb = supabase;
      const myDeviceId = getDeviceId();

      const channel = sb
        .channel('agenda-realtime-sync', {
          config: {
            broadcast: { self: false },
          },
        })
        // 1. Sub-second team broadcast channel (works immediately across all open browsers)
        .on('broadcast', { event: 'agenda-alert' }, ({ payload }) => {
          const event = payload as RealtimeEvent | null;
          if (!event || (event.clientId && event.clientId === myDeviceId)) return;

          if (event.type === 'tasks:changed' || event.type === 'logs:changed') {
            void queryClient.invalidateQueries({ queryKey: ['day'] });
            void queryClient.invalidateQueries({ queryKey: ['history'] });
          } else if (event.type === 'notes:changed') {
            void queryClient.invalidateQueries({ queryKey: ['notes'] });
          }

          onEventRef.current?.(event);
        })
        // 2. Database WAL postgres_changes fallback (syncs external DB updates too)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'task_logs' },
          (payload) => {
            void queryClient.invalidateQueries({ queryKey: ['day'] });
            void queryClient.invalidateQueries({ queryKey: ['history'] });

            const record = payload.new as {
              task_id?: string;
              list?: TaskListType;
              title_snapshot?: string;
              owner_id?: number;
              status?: TaskStatus;
              done_by?: number | null;
            } | null;

            if (
              payload.eventType === 'UPDATE' &&
              record?.task_id &&
              !isRecentLocalMutation(record.task_id)
            ) {
              onEventRef.current?.({
                eventId: `pg-log-${record.task_id}-${record.status ?? 'upd'}`,
                type: 'logs:changed',
                action: 'updated',
                list: record.list,
                taskTitle: record.title_snapshot,
                taskStatus: record.status,
                ownerId: record.owner_id,
                ownerName: record.owner_id ? getMemberName(record.owner_id) : undefined,
                actorName: record.done_by ? getMemberName(record.done_by) : undefined,
              });
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'tasks' },
          (payload) => {
            void queryClient.invalidateQueries({ queryKey: ['day'] });
            void queryClient.invalidateQueries({ queryKey: ['history'] });

            const record = payload.new as {
              id?: string;
              title?: string;
              list?: TaskListType;
              owner_id?: number;
            } | null;
            if (
              record?.id &&
              record.title &&
              (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') &&
              !isRecentLocalMutation(record.id)
            ) {
              const mentions = extractMentions(record.title);
              onEventRef.current?.({
                eventId: `pg-task-${record.id}-${payload.eventType}`,
                type: 'tasks:changed',
                action: payload.eventType === 'INSERT' ? 'created' : 'updated',
                list: record.list,
                taskTitle: record.title,
                ownerId: record.owner_id,
                ownerName: record.owner_id ? getMemberName(record.owner_id) : undefined,
                mentions,
              });
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'notes' },
          (payload) => {
            void queryClient.invalidateQueries({ queryKey: ['notes'] });

            const record = payload.new as NoteItem | null;
            if (record?.id && !isRecentLocalMutation(record.id)) {
              const mentions = extractMentions(record.body || '');
              if (payload.eventType === 'INSERT') {
                onEventRef.current?.({
                  eventId: `pg-note-${record.id}-created`,
                  type: 'notes:changed',
                  action: 'created',
                  note: record,
                  mentions,
                });
              } else if (payload.eventType === 'UPDATE' && mentions.length > 0) {
                onEventRef.current?.({
                  eventId: `pg-note-${record.id}-updated`,
                  type: 'notes:changed',
                  action: 'updated',
                  note: record,
                  mentions,
                });
              }
            }
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            activeSupabaseChannel = channel;
          }
        });

      activeSupabaseChannel = channel;

      return () => {
        if (activeSupabaseChannel === channel) {
          activeSupabaseChannel = null;
        }
        void sb.removeChannel(channel);
      };
    }

    // -------------------------------------------------------------------------
    // Mode B: Local Express WebSocket Hub fallback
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
      };

      ws.onmessage = (msgEvent) => {
        try {
          const event = JSON.parse(msgEvent.data as string) as RealtimeEvent;
          if (event.type === 'tasks:changed' || event.type === 'logs:changed') {
            void queryClient.invalidateQueries({ queryKey: ['day'] });
            void queryClient.invalidateQueries({ queryKey: ['history'] });
          } else if (event.type === 'notes:changed') {
            void queryClient.invalidateQueries({ queryKey: ['notes'] });
          }
          onEventRef.current?.(event);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (!closedByUnmount) {
          scheduleReconnect();
        }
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
  }, [enabled, queryClient]);
}
