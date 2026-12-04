import { supabase } from './supabase';
import type {
  VoiceDiagnosticsResponse,
  VoiceErrorCode,
  VoiceProposalResult,
  VoiceSourceContext,
} from '../shared/voiceSchema';

const CLIENT_REQUEST_TIMEOUT_MS = 45_000;

// In-memory idempotency guard (complements Postgres public.voice_idempotency_keys)
const localUsedIdempotencyKeys = new Set<string>();

export class VoiceApiError extends Error {
  code: VoiceErrorCode;
  status: number;
  retryable: boolean;

  constructor(message: string, code: VoiceErrorCode, status = 500, retryable = true) {
    super(message);
    this.name = 'VoiceApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

async function getAccessToken(): Promise<string> {
  if (!supabase) {
    throw new VoiceApiError('الاتصال غير مهيأ حالياً.', 'unauthorized', 401, false);
  }
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new VoiceApiError('يرجى تسجيل الدخول أولاً لاستخدام الإدخال الصوتي.', 'unauthorized', 401, false);
  }
  return token;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort('timeout'), CLIENT_REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort('cancelled');
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timeout);
      throw new DOMException('Aborted', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (controller.signal.aborted) {
      throw new VoiceApiError(
        'انتهت مهلة الاتصال بالخادم (٤٥ ثانية). تحقق من الإنترنت وحاول مرة أخرى.',
        'provider_timeout',
        504,
        true
      );
    }
    throw new VoiceApiError(
      navigator.onLine
        ? 'تعذر الاتصال بالخادم حالياً. حاول مرة أخرى.'
        : 'أنت غير متصل بالإنترنت حالياً. أعد الاتصال ثم اضغط إعادة المحاولة.',
      'network_error',
      0,
      true
    );
  } finally {
    window.clearTimeout(timeout);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Step 1: Sends recorded audio (base64 JSON) to `/api/voice/transcribe` (server-side Gemini).
 * Base64 JSON avoids binary body-stream incompatibilities across Vercel @vercel/node & proxies.
 */
export async function transcribeVoiceAudio(opts: {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  signal?: AbortSignal;
}): Promise<{ transcript: string; latencyMs: number }> {
  const token = await getAccessToken();
  const baseMime = (opts.mimeType || opts.blob.type || 'audio/webm').split(';')[0] || 'audio/webm';
  const audioBase64 = await blobToBase64(opts.blob);

  const res = await fetchWithTimeout(
    '/api/voice/transcribe',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        audioBase64,
        mimeType: baseMime,
        durationMs: Math.round(opts.durationMs),
      }),
    },
    opts.signal
  );

  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    transcript?: string;
    latencyMs?: number;
    error?: string;
    errorCode?: VoiceErrorCode;
  } | null;

  if (!res.ok || !data?.ok || !data.transcript) {
    const code: VoiceErrorCode =
      data?.errorCode ||
      (res.status === 429
        ? 'rate_limited_hour'
        : res.status === 413
          ? 'audio_too_large'
          : res.status === 401
            ? 'unauthorized'
            : 'transcription_failed');
    const fallbackMessage =
      res.status >= 500
        ? `تعذر تفريغ التسجيل الصوتي (خطأ خادم ${res.status}). يرجى التأكد من تفعيل خدمة التفريغ الصوتي على الخادم والمحاولة مرة أخرى.`
        : 'تعذر تفريغ التسجيل الصوتي. حاول مرة أخرى.';
    throw new VoiceApiError(
      data?.error || fallbackMessage,
      code,
      res.status,
      code !== 'rate_limited_hour' &&
        code !== 'rate_limited_day' &&
        code !== 'missing_gemini_key' &&
        code !== 'invalid_api_key' &&
        code !== 'region_or_billing_blocked'
    );
  }

  return {
    transcript: data.transcript,
    latencyMs: data.latencyMs ?? 0,
  };
}

/**
 * Step 2: Sends ONLY the transcript text to `/api/voice/understand` (server-side structured JSON).
 */
export async function understandVoiceTranscript(opts: {
  transcript: string;
  sourceContext: VoiceSourceContext;
  signal?: AbortSignal;
}): Promise<VoiceProposalResult & { latencyMs: number }> {
  const token = await getAccessToken();

  const res = await fetchWithTimeout(
    '/api/voice/understand',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        transcript: opts.transcript,
        sourceContext: opts.sourceContext,
      }),
    },
    opts.signal
  );

  const data = (await res.json().catch(() => null)) as
    | (VoiceProposalResult & { ok?: boolean; latencyMs?: number; error?: string; errorCode?: VoiceErrorCode })
    | null;

  if (!res.ok || !data?.ok || !data.proposal) {
    const code: VoiceErrorCode = data?.errorCode || 'understanding_failed';
    const fallbackMessage =
      res.status >= 500
        ? `تعذر تحليل النص الصوتي (خطأ خادم ${res.status}). حاول مرة أخرى.`
        : 'تعذر تحليل النص الصوتي حالياً.';
    throw new VoiceApiError(
      data?.error || fallbackMessage,
      code,
      res.status,
      code !== 'rate_limited_hour' &&
        code !== 'rate_limited_day' &&
        code !== 'missing_gemini_key' &&
        code !== 'invalid_api_key' &&
        code !== 'region_or_billing_blocked'
    );
  }

  return {
    proposal: data.proposal,
    transcript: data.transcript,
    usedFallback: Boolean(data.usedFallback),
    promptInjectionDetected: Boolean(data.promptInjectionDetected),
    ambiguousCandidateIds: Array.isArray(data.ambiguousCandidateIds)
      ? data.ambiguousCandidateIds
      : [],
    defaultIntentFromContext: data.defaultIntentFromContext ?? (opts.sourceContext === 'notes' ? 'note' : 'task'),
    latencyMs: data.latencyMs ?? 0,
  };
}

/**
 * Master-only Voice Diagnostics fetch (GET /api/voice/diagnostics).
 */
export async function fetchVoiceDiagnostics(): Promise<VoiceDiagnosticsResponse> {
  const token = await getAccessToken();
  const res = await fetchWithTimeout('/api/voice/diagnostics', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Cache-Control': 'no-store',
    },
  });

  const data = (await res.json().catch(() => null)) as VoiceDiagnosticsResponse & {
    error?: string;
  };
  if (!res.ok || !data?.ok) {
    throw new VoiceApiError(
      data?.error || 'تعذر تحميل تشخيص الإدخال الصوتي.',
      res.status === 403 ? 'forbidden' : 'network_error',
      res.status,
      true
    );
  }
  return data;
}

/**
 * Claims an idempotency key in `public.voice_idempotency_keys` (and local memory)
 * so double-taps or network retries can never create duplicate notes or tasks.
 */
export async function claimVoiceIdempotencyKey(opts: {
  idempotencyKey: string;
  userId: string;
  entityType: 'note' | 'task';
}): Promise<{ duplicate: boolean }> {
  if (localUsedIdempotencyKeys.has(opts.idempotencyKey)) {
    return { duplicate: true };
  }
  localUsedIdempotencyKeys.add(opts.idempotencyKey);

  if (!supabase) return { duplicate: false };

  try {
    const { error } = await supabase.from('voice_idempotency_keys').insert({
      idempotency_key: opts.idempotencyKey,
      user_id: opts.userId,
      entity_type: opts.entityType,
    });

    if (error) {
      // Postgres unique_violation (23505) means this key was already claimed
      if (error.code === '23505') {
        return { duplicate: true };
      }
      // If migration 0010 hasn't been applied yet (42P01/PGRST205), proceed cleanly with local guard
      return { duplicate: false };
    }
    return { duplicate: false };
  } catch {
    return { duplicate: false };
  }
}

export async function releaseVoiceIdempotencyKeyOnFailure(idempotencyKey: string): Promise<void> {
  localUsedIdempotencyKeys.delete(idempotencyKey);
}

export async function recordVoiceIdempotencyEntity(
  idempotencyKey: string,
  entityId: string
): Promise<void> {
  if (!supabase || !entityId) return;
  try {
    await supabase
      .from('voice_idempotency_keys')
      .update({ entity_id: entityId })
      .eq('idempotency_key', idempotencyKey);
  } catch {
    // non-fatal
  }
}

/**
 * Looks up the currently assigned Dean host for a specific ISO day (used in Review Card warning).
 */
export async function lookupDeanDayOwner(dayIso: string): Promise<number | null> {
  if (!supabase || !/^\d{4}-\d{2}-\d{2}$/.test(dayIso)) return null;
  try {
    const { data, error } = await supabase
      .from('dean_day_assignments')
      .select('member_id')
      .eq('day', dayIso)
      .maybeSingle();
    if (error || !data || data.member_id == null) return null;
    return Number(data.member_id);
  } catch {
    return null;
  }
}
