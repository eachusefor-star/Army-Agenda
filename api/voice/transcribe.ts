import type { IncomingMessage } from 'http';
import { sendJson, verifySupabaseBearer, type VercelResponse } from '../_pushUtils.js';
import { buildServerCustomVocabulary } from '../_voiceShared.js';
import {
  VOICE_MAX_AUDIO_BYTES,
  VOICE_MAX_DURATION_MS,
  VOICE_MIN_AUDIO_BYTES,
  checkVoiceRateLimit,
  classifyGeminiError,
  discoverCompatibleGeminiModels,
  extractGeminiErrorInfo,
  getGeminiServerClient,
  isAuthOrQuotaOrTimeoutError,
  isModelNotFoundError,
  loadTeamMembersServer,
  logVoiceUsage,
  normalizeAudioMimeType,
  readBoundedJsonBody,
  readRawAudioBuffer,
  withServerTimeout,
} from '../_voiceUtils.js';

const PRIMARY_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const STATIC_FALLBACK_TRANSCRIBE_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
] as const;

function isNoiseOrEmptyTranscript(text: string): boolean {
  const cleaned = text
    .replace(/\[(?:music|silence|noise|inaudible|موسيقى|صمت|ضوضاء)\]/giu, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .trim();
  return cleaned.length < 2;
}

/**
 * Step 1 (Server-Only): Audio Transcription via `gemini-3.5-transcribe`.
 * - Self-contained inside `/api` for 100% Vercel `@vercel/node` + Express compatibility
 * - Verifies live Supabase session (/auth/v1/user)
 * - Enforces per-user rate limits (20/hr, 100/day), max size (4MB), max length (60s)
 * - Sends `languageCodes: ['ar-EG']` + dynamic `customVocabulary` (<100 terms), NO wordTimestamp/diarization
 * - Falls back safely if an upstream API key does not expose `audioTranscriptionConfig` or `gemini-3.5-transcribe`
 * - Immediately zeros and releases audio buffers from memory; logs ONLY metadata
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
        error: 'خدمة التفريغ الصوتي غير مفعّلة على الخادم حالياً (مفتاح GEMINI_API_KEY غير مضبوط).',
      });
      return;
    }

    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    let mimeType: string | null = null;

    if (contentType.includes('application/json')) {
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

    const members = await loadTeamMembersServer(auth.token);
    const customVocabulary = buildServerCustomVocabulary(members);

    base64Audio = audioBuffer.toString('base64');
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
    const promptWithHints = `${transcriptionPrompt}\nأسماء ومصطلحات متوقعة (استخدمها عند السماع فقط): ${customVocabulary.slice(0, 45).join('، ')}`;

    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
    const envOverride = (process.env.GEMINI_TRANSCRIBE_MODEL || '').trim();
    const staticCandidates = Array.from(
      new Set<string>([
        ...(envOverride ? [envOverride] : []),
        PRIMARY_TRANSCRIBE_MODEL,
        ...STATIC_FALLBACK_TRANSCRIBE_MODELS,
      ])
    );
    const triedModels: string[] = [];
    let lastError: unknown = null;

    const tryTranscribeModel = async (
      model: string
    ): Promise<Awaited<ReturnType<typeof ai.models.generateContent>>> => {
      const isTranscribeSpecialist = model.toLowerCase().includes('transcribe');
      if (isTranscribeSpecialist) {
        try {
          // Primary spec: `gemini-3.5-transcribe` with `audioTranscriptionConfig` (ar-EG + customVocabulary, NO timestamps/diarization)
          return await withServerTimeout(
            ai.models.generateContent({
              model,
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
          if (isAuthOrQuotaOrTimeoutError(primaryErr) || isModelNotFoundError(primaryErr)) {
            throw primaryErr;
          }
          const { message, status } = extractGeminiErrorInfo(primaryErr);
          const isConfigRejected =
            status === 400 ||
            /INVALID_ARGUMENT|audioTranscriptionConfig|custom_vocabulary|customVocabulary|language_codes/i.test(
              message
            );
          if (!isConfigRejected) {
            throw primaryErr;
          }
          // Retry specialist model without audioTranscriptionConfig using vocabulary hints in prompt
          return await withServerTimeout(
            ai.models.generateContent({
              model,
              contents: {
                parts: [audioPart, { text: promptWithHints }],
              },
            })
          );
        }
      }

      // Multimodal Gemini fallback models accept inline audio + prompt hints directly
      return await withServerTimeout(
        ai.models.generateContent({
          model,
          contents: {
            parts: [audioPart, { text: promptWithHints }],
          },
        })
      );
    };

    try {
      const tryCandidateList = async (
        models: readonly string[]
      ): Promise<Awaited<ReturnType<typeof ai.models.generateContent>> | null> => {
        for (const model of models) {
          triedModels.push(model);
          try {
            return await tryTranscribeModel(model);
          } catch (err) {
            lastError = err;
            if (isAuthOrQuotaOrTimeoutError(err)) {
              throw err;
            }
            const { message, status } = extractGeminiErrorInfo(err);
            const canCascade =
              isModelNotFoundError(err) ||
              (model.toLowerCase().includes('transcribe') &&
                (status === 400 || /INVALID_ARGUMENT/i.test(message)));
            if (!canCascade) {
              throw err;
            }
          }
        }
        return null;
      };

      response = await tryCandidateList(staticCandidates);
      if (!response) {
        const discovered = await discoverCompatibleGeminiModels(ai, 'transcribe', triedModels);
        if (discovered.length > 0) {
          response = await tryCandidateList(discovered);
        }
      }

      if (!response) {
        console.error('[voice/transcribe] no compatible model found after trying:', triedModels.join(', '));
        throw lastError ?? new Error('NOT_FOUND: no compatible Gemini transcription model available');
      }
    } finally {
      base64Audio = '';
      audioPart.inlineData.data = '';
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
    if (audioBuffer) {
      audioBuffer.fill(0);
      audioBuffer = null;
    }
    base64Audio = '';

    const classified = classifyGeminiError(err, 'transcription_failed');
    const latencyMs = Date.now() - startedAt;

    console.error('[voice/transcribe] failed:', classified.safeSummary);
    if (userId) {
      await logVoiceUsage({
        userId,
        step: 'transcribe',
        success: false,
        durationMs,
        latencyMs,
        errorCode: classified.code,
      });
    }

    sendJson(res, classified.status, {
      ok: false,
      errorCode: classified.code,
      error: classified.userMessage,
    });
  }
}
