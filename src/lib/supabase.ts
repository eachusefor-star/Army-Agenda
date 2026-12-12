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

function initSupabaseClient(): SupabaseClient | null {
  if (!isConfiguredValue(rawUrl) || !isConfiguredValue(rawAnonKey)) {
    return null;
  }
  try {
    const cleanedUrl = rawUrl.trim();
    // Validate URL syntax before passing to Supabase so malformed env vars never crash module boot
    new URL(cleanedUrl);
    return createClient(cleanedUrl, rawAnonKey.trim(), {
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
    });
  } catch {
    return null;
  }
}

export const supabase: SupabaseClient | null = initSupabaseClient();
export const isSupabaseEnabled = Boolean(supabase);
