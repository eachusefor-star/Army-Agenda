import type { IncomingMessage } from 'http';
import { sendJson, verifySupabaseBearer, type VercelResponse } from '../_pushUtils.js';
import {
  VOICE_MAX_AUDIO_BYTES,
  VOICE_MAX_DURATION_MS,
  VOICE_MIN_AUDIO_BYTES,
  checkVoiceRateLimit,
  getGeminiServerClient,
  loadTeamMembersServer,
  logVoiceUsage,
  normalizeAudioMimeType,
  readBoundedJsonBody,
  readRawAudioBuffer,
  withServerTimeout,
} from '../_voiceUtils.js';
import { buildCustomVocabulary } from '../../src/shared/voiceSchema.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

function isNoiseOrEmptyTranscript(text: string): boolean {
  const cleaned = text
    .replace(/\[(?:music|silence|noise|inaudible|موسيقى|صمت|ضوضاء)\]/giu, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
  return cleaned.length < 2;
}

/**
 * Step 1 (Server-Only): Audio Transcription via `gemini-3.5-transcribe`.
 * - Verifies live Supabase session (/auth/v1/user)
 * - Enforces per-user hourly/daily rate limits
 * - Enforces max audio size (4MB) and duration (60s)
 * - Uses `languageCodes: ['ar-EG']` (auto-detect fallback for English words) + dynamic `customVocabulary` (<100 terms)
 * - Does NOT enable wordTimestamp or diarization (incompatible with customVocabulary)
 * - Discards audio buffer immediately from memory; logs ONLY metadata (never audio or transcript)
 */
export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: VercelResponse
): Promise<void> {
  const startedAt = Date.now();
  let userId = '';
  let durationMs: number | null = null;
  let audioBuffer: Buffer | null = null;
  let base64Audio = '';

  try {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, errorCode: 'transcription_failed', error: 'Method Not Allowed' });
      return;
    }

    const auth = await verifySupabaseBearer(req);
    if (!auth) {
      sendJson(res, 401, {
        ok: false,
        errorCode: 'unauthorized',
        error: 'يرجى تسجيل الدخول أولاً لاستخدام الإدخال الصوتي.',
      });
      return;
    }
    userId = auth.userId;

    const rateCheck = await checkVoiceRateLimit(userId);
    if (!rateCheck.allowed) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        latencyMs: Date.now() - startedAt,
        errorCode: rateCheck.code,
      });
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        errorCode: rateCheck.code,
        error:
          rateCheck.code === 'rate_limited_hour'
            ? 'وصلت للحد الأقصى للتسجيل الصوتي في الساعة (٢٠ طلباً). حاول مرة أخرى بعد قليل.'
            : 'وصلت للحد اليومي للتسجيل الصوتي (١٠٠ طلب). يمكنك المتابعة بالكتابة اليدوية.',
      });
      return;
    }

    const ai = getGeminiServerClient();
    if (!ai) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        latencyMs: Date.now() - startedAt,
        errorCode: 'missing_gemini_key',
      });
      sendJson(res, 503, {
        ok: false,
        errorCode: 'missing_gemini_key',
        error: 'خدمة التفريغ الصوتي غير مفعّلة على الخادم حالياً (مفتاح Gemini غير مضبوط).',
      });
      return;
    }

    // Parse audio either as raw binary (`audio/*`) or JSON `{ audioBase64, mimeType, durationMs }`
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    let mimeType: string | null = null;

    if (contentType.startsWith('application/json')) {
      const jsonLimit = Math.ceil(VOICE_MAX_AUDIO_BYTES * 1.45);
      const parsed = await readBoundedJsonBody(req, jsonLimit);
      if (!parsed.ok) {
        const code = parsed.code === 'audio_too_large' ? 'audio_too_large' : 'audio_missing';
        await logVoiceUsage({
          userId,
          step: 'transcribe',
          success: false,
          latencyMs: Date.now() - startedAt,
          errorCode: code,
        });
        sendJson(res, code === 'audio_too_large' ? 413 : 400, {
          ok: false,
          errorCode: code,
          error:
            code === 'audio_too_large'
              ? 'حجم التسجيل الصوتي أكبر من الحد المسموح (٤ ميجابايت).'
              : 'تعذر قراءة ملف الصوت المرسل.',
        });
        return;
      }

      const body = parsed.data as {
        audioBase64?: unknown;
        mimeType?: unknown;
        durationMs?: unknown;
      };
      if (typeof body?.durationMs === 'number' && Number.isFinite(body.durationMs)) {
        durationMs = Math.round(body.durationMs);
      }
      mimeType = normalizeAudioMimeType(typeof body?.mimeType === 'string' ? body.mimeType : '');
      if (typeof body?.audioBase64 === 'string' && body.audioBase64.length > 0) {
        audioBuffer = Buffer.from(body.audioBase64, 'base64');
      }
    } else {
      const rawDurationHeader = req.headers['x-audio-duration-ms'];
      if (typeof rawDurationHeader === 'string' && rawDurationHeader.trim()) {
        const parsedDur = Number(rawDurationHeader);
        if (Number.isFinite(parsedDur)) durationMs = Math.round(parsedDur);
      }
      mimeType = normalizeAudioMimeType(contentType);
      const raw = await readRawAudioBuffer(req, VOICE_MAX_AUDIO_BYTES);
      if (!raw.ok) {
        await logVoiceUsage({
          userId,
          step: 'transcribe',
          success: false,
          durationMs,
          latencyMs: Date.now() - startedAt,
          errorCode: raw.code,
        });
        sendJson(res, raw.code === 'audio_too_large' ? 413 : 400, {
          ok: false,
          errorCode: raw.code,
          error:
            raw.code === 'audio_too_large'
              ? 'حجم التسجيل الصوتي أكبر من الحد المسموح (٤ ميجابايت).'
              : 'لم يتم استلام تسجيل صوتي صالح.',
        });
        return;
      }
      audioBuffer = raw.buffer;
    }

    if (!mimeType) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        durationMs,
        latencyMs: Date.now() - startedAt,
        errorCode: 'unsupported_mime',
      });
      sendJson(res, 415, {
        ok: false,
        errorCode: 'unsupported_mime',
        error: 'صيغة التسجيل الصوتي غير مدعومة.',
      });
      return;
    }

    if (!audioBuffer || audioBuffer.length < VOICE_MIN_AUDIO_BYTES) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        durationMs,
        latencyMs: Date.now() - startedAt,
        errorCode: 'audio_too_short',
      });
      sendJson(res, 400, {
        ok: false,
        errorCode: 'audio_too_short',
        error: 'التسجيل قصير جداً أو صامت. حاول التحدث بوضوح لثانية على الأقل.',
      });
      return;
    }

    if (audioBuffer.length > VOICE_MAX_AUDIO_BYTES) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        durationMs,
        latencyMs: Date.now() - startedAt,
        errorCode: 'audio_too_large',
      });
      sendJson(res, 413, {
        ok: false,
        errorCode: 'audio_too_large',
        error: 'حجم التسجيل الصوتي يتجاوز الحد الأقصى المسموح (٤ ميجابايت).',
      });
      return;
    }

    if (durationMs !== null && durationMs > VOICE_MAX_DURATION_MS) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        durationMs,
        latencyMs: Date.now() - startedAt,
        errorCode: 'audio_too_long',
      });
      sendJson(res, 400, {
        ok: false,
        errorCode: 'audio_too_long',
        error: 'الحد الأقصى لمدة التسجيل هو ٦٠ ثانية فقط.',
      });
      return;
    }

    // Build dynamic custom vocabulary (<100 terms) from public.members + domain terms
    const members = await loadTeamMembersServer(auth.token);
    const customVocabulary = buildCustomVocabulary(members);

    base64Audio = audioBuffer.toString('base64');
    // Release raw binary buffer immediately once encoded
    audioBuffer.fill(0);
    audioBuffer = null;

    const audioPart = {
      inlineData: {
        mimeType,
        data: base64Audio,
      },
    };

    const transcriptionPrompt =
      'فرّغ هذا التسجيل الصوتي بدقة إلى نص مكتوب فقط دون أي إضافات أو شرح. اللهجة الأساسية مصرية عربية (ar-EG) مع الحفاظ على الكلمات الإنجليزية كما نُطقت.';

    let response;
    try {
      // Call gemini-3.5-transcribe with languageCodes ["ar-EG"] and dynamic customVocabulary.
      // Intentionally omit wordTimestamp and diarization (incompatible with customVocabulary).
      response = await withServerTimeout(
        ai.models.generateContent({
          model: TRANSCRIBE_MODEL,
          contents: {
            parts: [audioPart, { text: transcriptionPrompt }],
          },
          config: {
            audioTranscriptionConfig: {
              languageCodes: ['ar-EG'],
              customVocabulary,
            },
          },
        })
      );
    } catch (primaryErr) {
      const errMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      if (errMsg === 'VOICE_PROVIDER_TIMEOUT') {
        throw primaryErr;
      }
      // If an upstream endpoint rejects customVocabulary/audioTranscriptionConfig fields with 400,
      // retry cleanly with vocabulary hints in the transcription prompt (still no timestamps/diarization)
      const isBadRequest = /\b400\b|INVALID_ARGUMENT|audioTranscriptionConfig|custom_vocabulary/i.test(
        errMsg
      );
      if (!isBadRequest) {
        throw primaryErr;
      }
      response = await withServerTimeout(
        ai.models.generateContent({
          model: TRANSCRIBE_MODEL,
          contents: {
            parts: [
              audioPart,
              {
                text: `${transcriptionPrompt}\nأسماء ومصطلحات متوقعة: ${customVocabulary.slice(0, 40).join('، ')}`,
              },
            ],
          },
        })
      );
    } finally {
      // Clear base64 audio string from memory immediately after provider call
      base64Audio = '';
    }

    const transcript = (response.text || '').trim();
    const latencyMs = Date.now() - startedAt;

    if (!transcript || isNoiseOrEmptyTranscript(transcript)) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        durationMs,
        latencyMs,
        errorCode: 'empty_transcript',
      });
      sendJson(res, 422, {
        ok: false,
        errorCode: 'empty_transcript',
        error: 'لم يتم التقاط كلام واضح في التسجيل. حاول التحدث بصوت أوضح بالقرب من الميكروفون.',
      });
      return;
    }

    await logVoiceUsage({
      userId,
      step: 'transcribe',
      success: true,
      durationMs,
      latencyMs,
      errorCode: null,
    });

    sendJson(res, 200, {
      ok: true,
      transcript,
      latencyMs,
    });
  } catch (err) {
    // Always scrub audio buffers on error path as well
    if (audioBuffer) {
      audioBuffer.fill(0);
      audioBuffer = null;
    }
    base64Audio = '';

    const isTimeout = err instanceof Error && err.message === 'VOICE_PROVIDER_TIMEOUT';
    const errorCode = isTimeout ? 'provider_timeout' : 'transcription_failed';
    const latencyMs = Date.now() - startedAt;

    console.error('[voice/transcribe] failed:', errorCode);
    if (userId) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        durationMs,
        latencyMs,
        errorCode,
      });
    }

    sendJson(res, isTimeout ? 504 : 502, {
      ok: false,
      errorCode,
      error: isTimeout
        ? 'استغرق تفريغ الصوت وقتاً أطول من المعتاد. يرجى المحاولة مرة أخرى.'
        : 'تعذر تفريغ التسجيل الصوتي حالياً. حاول مرة أخرى بعد قليل.',
    });
  }
}
