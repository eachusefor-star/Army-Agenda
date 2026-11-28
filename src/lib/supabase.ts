import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  (import.meta.env.NEXT_PUBLIC_SUPABASE_URL as string | undefined) ||
  '';

const rawAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  (import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string | undefined) ||
  '';

function isConfiguredValue(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (trimmed.includes('YOUR_PROJECT_REF') || trimmed.includes('YOUR_SUPABASE_ANON_KEY')) {
    return false;
  }
  return true;
}

export const isSupabaseEnabled =
  isConfiguredValue(rawUrl) && isConfiguredValue(rawAnonKey);

export const supabase: SupabaseClient | null = isSupabaseEnabled
  ? createClient(rawUrl.trim(), rawAnonKey.trim(), {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;
