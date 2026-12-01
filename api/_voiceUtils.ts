import { GoogleGenAI } from '@google/genai';
import type { IncomingMessage } from 'http';
import { getSupabaseConfig } from './_pushUtils.js';
import type { Member } from '../src/shared/types.js';
import type { VoiceErrorCode, VoiceStep } from '../src/shared/voiceSchema.js';

export const VOICE_MAX_AUDIO_BYTES = 4 * 1024 * 1024; // 4 MB (safely under Vercel 4.5 MB limit)
export const VOICE_MAX_DURATION_MS = 62_000; // 60s user cap + 2s encoder rounding buffer
export const VOICE_MIN_AUDIO_BYTES = 256;
export const VOICE_HOURLY_LIMIT = 20;
export const VOICE_DAILY_LIMIT = 100;
export const VOICE_SERVER_TIMEOUT_MS = 40_000;

const ALLOWED_AUDIO_MIME_PREFIXES = [
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'video/webm', // Some Chromium builds label MediaRecorder webm blobs as video/webm
];

// In-memory rate-limit fallback (used if voice_usage_logs migration hasn't been run yet)
const memoryRateBuckets = new Map<string, number[]>();

export function normalizeAudioMimeType(rawMime: string | null | undefined): string | null {
  if (!rawMime) return null;
  const base = rawMime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!ALLOWED_AUDIO_MIME_PREFIXES.includes(base)) return null;
  // Normalize aliases that Gemini expects
  if (base === 'audio/m4a' || base === 'audio/x-m4a') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'video/webm') return 'audio/webm';
  return base;
}

/**
 * Returns a server-only GoogleGenAI client.
 * GEMINI_API_KEY is NEVER logged, serialized, or sent to the client.
 */
export function getGeminiServerClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function withServerTimeout<T>(
  promise: Promise<T>,
  timeoutMs = VOICE_SERVER_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('VOICE_PROVIDER_TIMEOUT'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function getServiceRoleHeaders(): { origin: string; headers: Record<string, string> } | null {
  const cfg = getSupabaseConfig();
  if (!cfg || !cfg.serviceRoleKey) return null;
  return {
    origin: cfg.origin,
    headers: {
      apikey: cfg.serviceRoleKey,
      Authorization: `Bearer ${cfg.serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
  };
}

/**
 * Enforces per-user rate limits (20/hour, 100/day) backed by `public.voice_usage_logs`
 * with an automatic in-memory fallback when the table is not yet provisioned.
 */
export async function checkVoiceRateLimit(
  userId: string
): Promise<{ allowed: true } | { allowed: false; code: 'rate_limited_hour' | 'rate_limited_day'; retryAfterSec: number }> {
  const now = Date.now();
  const oneHourAgoIso = new Date(now - 60 * 60 * 1000).toISOString();
  const oneDayAgoIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();

  const sr = getServiceRoleHeaders();
  if (sr) {
    try {
      const [hourRes, dayRes] = await Promise.all([
        fetch(
          `${sr.origin}/rest/v1/voice_usage_logs?user_id=eq.${encodeURIComponent(userId)}&created_at=gte.${encodeURIComponent(oneHourAgoIso)}&select=id`,
          {
            method: 'HEAD',
            headers: { ...sr.headers, Prefer: 'count=exact' },
          }
        ),
        fetch(
          `${sr.origin}/rest/v1/voice_usage_logs?user_id=eq.${encodeURIComponent(userId)}&created_at=gte.${encodeURIComponent(oneDayAgoIso)}&select=id`,
          {
            method: 'HEAD',
            headers: { ...sr.headers, Prefer: 'count=exact' },
          }
        ),
      ]);

      if (hourRes.ok && dayRes.ok) {
        const parseCount = (h: string | null) => {
          if (!h) return 0;
          const total = h.split('/')[1];
          const n = Number(total);
          return Number.isFinite(n) ? n : 0;
        };
        const hourCount = parseCount(hourRes.headers.get('content-range'));
        const dayCount = parseCount(dayRes.headers.get('content-range'));

        if (hourCount >= VOICE_HOURLY_LIMIT) {
          return { allowed: false, code: 'rate_limited_hour', retryAfterSec: 900 };
        }
        if (dayCount >= VOICE_DAILY_LIMIT) {
          return { allowed: false, code: 'rate_limited_day', retryAfterSec: 3600 };
        }
        return { allowed: true };
      }
    } catch {
      // Fall through to in-memory bucket
    }
  }

  // In-memory sliding window fallback
  const existing = (memoryRateBuckets.get(userId) ?? []).filter((ts) => now - ts < 24 * 60 * 60 * 1000);
  const hourHits = existing.filter((ts) => now - ts < 60 * 60 * 1000).length;
  if (hourHits >= VOICE_HOURLY_LIMIT) {
    return { allowed: false, code: 'rate_limited_hour', retryAfterSec: 900 };
  }
  if (existing.length >= VOICE_DAILY_LIMIT) {
    return { allowed: false, code: 'rate_limited_day', retryAfterSec: 3600 };
  }
  existing.push(now);
  memoryRateBuckets.set(userId, existing);
  return { allowed: true };
}

/**
 * Records a metadata-only operational log row in `public.voice_usage_logs`.
 * NEVER stores audio bytes or transcript text.
 */
export async function logVoiceUsage(entry: {
  userId: string;
  step: VoiceStep;
  success: boolean;
  durationMs?: number | null;
  latencyMs?: number | null;
  errorCode?: VoiceErrorCode | string | null;
}): Promise<void> {
  const sr = getServiceRoleHeaders();
  if (!sr) return;

  try {
    const safeDuration =
      typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs)
        ? Math.max(0, Math.min(120_000, Math.round(entry.durationMs)))
        : null;
    const safeLatency =
      typeof entry.latencyMs === 'number' && Number.isFinite(entry.latencyMs)
        ? Math.max(0, Math.round(entry.latencyMs))
        : null;
    const safeCode = entry.errorCode ? String(entry.errorCode).slice(0, 80) : null;

    await fetch(`${sr.origin}/rest/v1/voice_usage_logs`, {
      method: 'POST',
      headers: sr.headers,
      body: JSON.stringify({
        user_id: entry.userId,
        step: entry.step,
        success: entry.success,
        duration_ms: safeDuration,
        latency_ms: safeLatency,
        error_code: safeCode,
      }),
    });
  } catch {
    // Non-fatal observability log failure
  }
}

/**
 * Loads the authoritative team member directory from `public.members`.
 */
export async function loadTeamMembersServer(userToken: string): Promise<Member[]> {
  const cfg = getSupabaseConfig();
  if (!cfg) return [];

  const authKey = cfg.serviceRoleKey || userToken;
  const apiKey = cfg.serviceRoleKey || cfg.anonKey;

  try {
    const res = await fetch(`${cfg.origin}/rest/v1/members?select=id,name,auth_user_id&order=id.asc`, {
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${authKey}`,
      },
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{
      id: number;
      name: string;
      auth_user_id?: string | null;
    }>;
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      auth_user_id: r.auth_user_id ?? null,
    }));
  } catch {
    return [];
  }
}

/**
 * Verifies server-side whether a Supabase user holds the `master` role.
 */
export async function verifyMasterRoleServer(userId: string): Promise<boolean> {
  const sr = getServiceRoleHeaders();
  if (!sr) return false;
  try {
    const res = await fetch(
      `${sr.origin}/rest/v1/user_roles?user_id=eq.${encodeURIComponent(userId)}&role=eq.master&select=role&limit=1`,
      { headers: sr.headers }
    );
    if (!res.ok) return false;
    const rows = (await res.json()) as Array<{ role?: string }>;
    return rows.length > 0 && rows[0]?.role === 'master';
  } catch {
    return false;
  }
}

/**
 * Reads a bounded request body (up to maxBytes) for binary or larger JSON uploads
 * safely across both Vercel Serverless and Express dev server.
 */
export async function readBoundedJsonBody(
  req: IncomingMessage & { body?: unknown },
  maxBytes: number
): Promise<{ ok: true; data: unknown } | { ok: false; code: 'audio_too_large' | 'invalid_json' }> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf-8') > maxBytes) {
        return { ok: false, code: 'audio_too_large' };
      }
      try {
        return { ok: true, data: JSON.parse(req.body) };
      } catch {
        return { ok: false, code: 'invalid_json' };
      }
    }
    return { ok: true, data: req.body };
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let exceeded = false;

    req.on('data', (chunk: Buffer) => {
      if (exceeded) return;
      total += chunk.length;
      if (total > maxBytes) {
        exceeded = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (exceeded) {
        resolve({ ok: false, code: 'audio_too_large' });
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        resolve({ ok: true, data: raw ? JSON.parse(raw) : {} });
      } catch {
        resolve({ ok: false, code: 'invalid_json' });
      }
    });

    req.on('error', () => resolve({ ok: false, code: 'invalid_json' }));
  });
}

/**
 * Reads raw audio binary body (when sent as `Content-Type: audio/*`) with strict byte cap.
 */
export async function readRawAudioBuffer(
  req: IncomingMessage & { body?: unknown },
  maxBytes = VOICE_MAX_AUDIO_BYTES
): Promise<{ ok: true; buffer: Buffer } | { ok: false; code: 'audio_too_large' | 'audio_missing' }> {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) return { ok: false, code: 'audio_too_large' };
    if (req.body.length === 0) return { ok: false, code: 'audio_missing' };
    return { ok: true, buffer: req.body };
  }

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let exceeded = false;

    req.on('data', (chunk: Buffer) => {
      if (exceeded) return;
      total += chunk.length;
      if (total > maxBytes) {
        exceeded = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (exceeded) {
        resolve({ ok: false, code: 'audio_too_large' });
        return;
      }
      if (total === 0) {
        resolve({ ok: false, code: 'audio_missing' });
        return;
      }
      resolve({ ok: true, buffer: Buffer.concat(chunks) });
    });

    req.on('error', () => resolve({ ok: false, code: 'audio_missing' }));
  });
}
