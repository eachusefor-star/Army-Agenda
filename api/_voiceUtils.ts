import { GoogleGenAI } from '@google/genai';
import type { IncomingMessage } from 'http';
import { getSupabaseConfig } from './_pushUtils.js';
import type { ServerMemberRow, VoiceErrorCode, VoiceStep } from './_voiceShared.js';

export const VOICE_MAX_AUDIO_BYTES = 4 * 1024 * 1024; // 4 MB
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
  'video/webm',
  'video/mp4',
];

const memoryRateBuckets = new Map<string, number[]>();

export function normalizeAudioMimeType(rawMime: string | null | undefined): string | null {
  if (!rawMime) return null;
  const base = rawMime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!ALLOWED_AUDIO_MIME_PREFIXES.includes(base)) return null;
  if (base === 'audio/m4a' || base === 'audio/x-m4a' || base === 'video/mp4') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'video/webm') return 'audio/webm';
  return base;
}

function redactSafeDiagnostic(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]')
    .replace(/key=[0-9A-Za-z_-]+/gi, 'key=[REDACTED]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

/**
 * Classifies Gemini SDK/HTTP errors into safe, actionable error codes & Arabic messages.
 * Never exposes API keys or raw internal stack traces.
 */
export function classifyGeminiError(
  err: unknown,
  defaultCode: 'transcription_failed' | 'understanding_failed'
): { code: VoiceErrorCode; status: number; userMessage: string; safeSummary: string } {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const httpStatus =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  const safeSnippet = redactSafeDiagnostic(msg);

  if (msg === 'VOICE_PROVIDER_TIMEOUT' || /timeout|ETIMEDOUT|AbortError/i.test(msg)) {
    return {
      code: 'provider_timeout',
      status: 504,
      userMessage: 'استغرق الاتصال بخدمة Gemini وقتاً أطول من المعتاد. يرجى المحاولة مرة أخرى.',
      safeSummary: 'timeout',
    };
  }

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED/i.test(msg)
  ) {
    return {
      code: 'invalid_api_key',
      status: 503,
      userMessage:
        'مفتاح Gemini API على الخادم غير صالح أو لا يملك صلاحية الوصول. يرجى مراجعة GEMINI_API_KEY في إعدادات الاستضافة.',
      safeSummary: `auth_${Number.isFinite(httpStatus) ? httpStatus : '403'}: ${safeSnippet}`,
    };
  }

  if (
    /FAILED_PRECONDITION|User location is not supported|billing|free tier is not available/i.test(msg)
  ) {
    return {
      code: 'region_or_billing_blocked',
      status: 503,
      userMessage:
        'خدمة Gemini غير متاحة حالياً لهذا الحساب أو المنطقة الجغرافية. راجع إعدادات مفتاح GEMINI_API_KEY أو تفعيل الفوترة.',
      safeSummary: `precondition_${Number.isFinite(httpStatus) ? httpStatus : '400'}: ${safeSnippet}`,
    };
  }

  if (httpStatus === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    return {
      code: 'quota_exceeded',
      status: 429,
      userMessage: 'تم تجاوز حصة Gemini API المؤقتة. حاول مرة أخرى بعد دقيقة.',
      safeSummary: `quota_429: ${safeSnippet}`,
    };
  }

  if (
    httpStatus === 503 ||
    /UNAVAILABLE|overloaded|high demand|temporarily unavailable/i.test(msg)
  ) {
    return {
      code: 'provider_overloaded',
      status: 503,
      userMessage: 'خادم التفريغ الصوتي مزدحم مؤقتاً. اضغط إعادة المحاولة بعد لحظات.',
      safeSummary: `overloaded_${Number.isFinite(httpStatus) ? httpStatus : '503'}: ${safeSnippet}`,
    };
  }

  if (httpStatus === 404 || /NOT_FOUND|is not found for API version|not supported for generateContent/i.test(msg)) {
    return {
      code: 'model_not_found',
      status: 502,
      userMessage:
        defaultCode === 'transcription_failed'
          ? 'نموذج التفريغ الصوتي غير متاح حالياً لهذا المفتاح. يرجى التحقق من صلاحيات مفتاح Gemini API والمحاولة مجدداً.'
          : 'نموذج تحليل النص غير متاح حالياً لهذا المفتاح. يرجى التحقق من صلاحيات مفتاح Gemini API والمحاولة مجدداً.',
      safeSummary: `model_404: ${safeSnippet}`,
    };
  }

  if (
    defaultCode === 'transcription_failed' &&
    (httpStatus === 400 || /INVALID_ARGUMENT|unable to decode|unsupported mime|invalid audio/i.test(msg))
  ) {
    return {
      code: 'invalid_audio_payload',
      status: 400,
      userMessage:
        'تعذر قراءة التسجيل الصوتي الحالي. جرّب التسجيل مرة أخرى وتحدث بوضوح لثانيتين على الأقل.',
      safeSummary: `invalid_audio_${Number.isFinite(httpStatus) ? httpStatus : '400'}: ${safeSnippet}`,
    };
  }

  return {
    code: defaultCode,
    status: 502,
    userMessage:
      defaultCode === 'transcription_failed'
        ? 'تعذر تفريغ التسجيل الصوتي حالياً. حاول مرة أخرى بعد قليل.'
        : 'تعذر تحليل النص الصوتي حالياً. يمكنك إعادة المحاولة أو الحفظ كملاحظة عادية.',
    safeSummary: `${defaultCode}_${Number.isFinite(httpStatus) ? httpStatus : 'err'}: ${safeSnippet}`,
  };
}

export function extractGeminiErrorInfo(err: unknown): { message: string; status: number } {
  const message = err instanceof Error ? err.message : String(err ?? '');
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  return { message, status };
}

export function isAuthOrQuotaOrTimeoutError(err: unknown): boolean {
  const { message, status } = extractGeminiErrorInfo(err);
  if (message === 'VOICE_PROVIDER_TIMEOUT' || /timeout|ETIMEDOUT|AbortError/i.test(message)) {
    return true;
  }
  if (
    status === 401 ||
    status === 403 ||
    status === 429 ||
    /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED|RESOURCE_EXHAUSTED|quota|FAILED_PRECONDITION|User location is not supported/i.test(
      message
    )
  ) {
    return true;
  }
  return false;
}

export function isModelNotFoundError(err: unknown): boolean {
  if (isAuthOrQuotaOrTimeoutError(err)) return false;
  const { message, status } = extractGeminiErrorInfo(err);
  return (
    status === 404 ||
    /NOT_FOUND|is not found for API version|does not exist|not supported for generateContent|model .* not available/i.test(
      message
    )
  );
}

/**
 * Returns true when an upstream Gemini failure should cascade to another compatible model
 * or API version (e.g., 404 model not found, 400 invalid argument/schema mismatch, 500/503 transient overload).
 */
export function isCascadeableGeminiError(err: unknown): boolean {
  if (isAuthOrQuotaOrTimeoutError(err)) return false;
  if (isModelNotFoundError(err)) return true;
  const { message, status } = extractGeminiErrorInfo(err);
  return (
    status === 400 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /INVALID_ARGUMENT|UNAVAILABLE|INTERNAL|overloaded|high demand|Unknown name|not supported/i.test(
      message
    )
  );
}

const DEPRECATED_MODEL_RE = /^(?:gemini-1\.0|gemini-1\.5|gemini-2\.0|gemini-pro(?:$|[-_]))/i;
const SPECIALIZED_EXCLUDED_RE =
  /(?:embedding|imagen|image|tts|veo|lyria|live|aqa|bisection|robotics|computer-use|decision|translate|genie|gemma|learnlm)/i;

const cachedDiscoveredModelsByVersion = new Map<string, { expiresAt: number; models: string[] }>();

function scoreDiscoveredModel(modelName: string, purpose: 'transcribe' | 'understand'): number {
  const lower = modelName.toLowerCase();
  if (purpose === 'transcribe' && lower.includes('transcribe')) return 120;
  if (lower.includes('4-hydrogen')) return 100;
  if (lower.includes('3.1-flash-lite')) return 92;
  if (lower.includes('3.5-flash') || lower.includes('3.1-flash') || lower.includes('3-flash')) return 88;
  if (lower.includes('2.5-flash')) return 82;
  if (lower.includes('flash-lite')) return 74;
  if (lower.includes('flash')) return 70;
  if (lower.includes('4-neon') || lower.includes('3.1-pro') || lower.includes('2.5-pro')) return 50;
  return 30;
}

/**
 * Dynamically inspects models available on the configured GEMINI_API_KEY when static model aliases return 404.
 * Cached in memory for 10 minutes per server instance & API version; excludes all deprecated and non-multimodal models.
 */
export async function discoverCompatibleGeminiModels(
  ai: GoogleGenAI,
  purpose: 'transcribe' | 'understand',
  exclude: readonly string[] = [],
  cacheKey = 'v1'
): Promise<string[]> {
  const excludedSet = new Set(exclude.map((m) => m.toLowerCase()));
  let allModels: string[] = [];

  const cached = cachedDiscoveredModelsByVersion.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    allModels = cached.models;
  } else {
    try {
      const pager = await withServerTimeout(ai.models.list({ config: { pageSize: 100 } }), 6_000);
      const discovered: string[] = [];
      for await (const m of pager) {
        const rawName = (m.name || '').replace(/^models\//, '').trim();
        if (!rawName || !rawName.toLowerCase().startsWith('gemini-')) continue;
        if (DEPRECATED_MODEL_RE.test(rawName)) continue;
        if (SPECIALIZED_EXCLUDED_RE.test(rawName)) continue;
        if (
          Array.isArray(m.supportedActions) &&
          m.supportedActions.length > 0 &&
          !m.supportedActions.includes('generateContent')
        ) {
          continue;
        }
        discovered.push(rawName);
        if (discovered.length >= 60) break;
      }
      cachedDiscoveredModelsByVersion.set(cacheKey, {
        expiresAt: Date.now() + 10 * 60 * 1000,
        models: discovered,
      });
      allModels = discovered;
    } catch {
      return [];
    }
  }

  return allModels
    .filter((name) => {
      const lower = name.toLowerCase();
      if (excludedSet.has(lower)) return false;
      if (purpose === 'understand' && lower.includes('transcribe')) return false;
      return true;
    })
    .sort((a, b) => scoreDiscoveredModel(b, purpose) - scoreDiscoveredModel(a, purpose))
    .slice(0, 3);
}

/**
 * Returns a server-only GoogleGenAI client.
 * GEMINI_API_KEY is NEVER logged, serialized, or sent to the client.
 * Defaults to SDK v1; pass `'v1beta'` when preview models or beta schema fields require v1beta.
 */
export function getGeminiServerClient(apiVersion?: 'v1' | 'v1beta'): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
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

export async function checkVoiceRateLimit(
  userId: string
): Promise<
  | { allowed: true }
  | { allowed: false; code: 'rate_limited_hour' | 'rate_limited_day'; retryAfterSec: number }
> {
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

export async function loadTeamMembersServer(userToken: string): Promise<ServerMemberRow[]> {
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

export async function readBoundedJsonBody(
  req: IncomingMessage & { body?: unknown },
  maxBytes: number
): Promise<{ ok: true; data: unknown } | { ok: false; code: 'audio_too_large' | 'invalid_json' }> {
  if (req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > maxBytes) return { ok: false, code: 'audio_too_large' };
      try {
        return { ok: true, data: JSON.parse(req.body.toString('utf-8')) };
      } catch {
        return { ok: false, code: 'invalid_json' };
      }
    }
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
    if (typeof req.body === 'object' && req.body !== null) {
      return { ok: true, data: req.body };
    }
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

export async function readRawAudioBuffer(
  req: IncomingMessage & { body?: unknown },
  maxBytes = VOICE_MAX_AUDIO_BYTES
): Promise<{ ok: true; buffer: Buffer } | { ok: false; code: 'audio_too_large' | 'audio_missing' }> {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) return { ok: false, code: 'audio_too_large' };
    if (req.body.length === 0) return { ok: false, code: 'audio_missing' };
    return { ok: true, buffer: req.body };
  }
  if (typeof req.body === 'string' && req.body.length > 0) {
    const buf = Buffer.from(req.body, 'binary');
    if (buf.length > maxBytes) return { ok: false, code: 'audio_too_large' };
    return { ok: true, buffer: buf };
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
