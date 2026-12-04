import { useCallback, useEffect, useRef, useState } from 'react';
import {
  VoiceApiError,
  transcribeVoiceAudio,
  understandVoiceTranscript,
} from '../lib/voiceClient';
import {
  buildFallbackNoteProposal,
  type VoiceErrorCode,
  type VoiceProposalResult,
  type VoiceSourceContext,
} from '../shared/voiceSchema';

export type VoiceFlowState =
  | 'idle'
  | 'recording'
  | 'uploading'
  | 'transcribing'
  | 'reviewing'
  | 'saving'
  | 'error';

export interface VoiceRecorderError {
  code: VoiceErrorCode | 'mic_unsupported' | 'mic_permission_denied' | 'mic_not_found' | 'silent_audio';
  message: string;
  hint?: string;
  canRetryUpload: boolean;
  canFallbackAsNote: boolean;
}

const MAX_RECORDING_MS = 60_000;
const MIN_RECORDING_MS = 600;
const BAR_COUNT = 16;

function detectBestAudioMimeType(): string {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // continue checking next candidate
    }
  }
  return '';
}

const TARGET_WAV_SAMPLE_RATE = 16_000;
const MAX_NORMALIZED_WAV_BYTES = 3 * 1024 * 1024;

function encodeMonoPcm16Wav(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function resampleLinearMono(audioBuffer: AudioBuffer, targetRate: number): Float32Array {
  const channels = audioBuffer.numberOfChannels;
  const srcLen = audioBuffer.length;
  const mono = new Float32Array(srcLen);
  for (let ch = 0; ch < channels; ch += 1) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < srcLen; i += 1) {
      mono[i] += data[i] / channels;
    }
  }
  if (audioBuffer.sampleRate === targetRate) {
    return mono;
  }
  const ratio = audioBuffer.sampleRate / targetRate;
  const outLen = Math.max(1, Math.round(srcLen / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = mono[idx] ?? 0;
    const s1 = mono[Math.min(idx + 1, srcLen - 1)] ?? s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

/**
 * Transcodes browser-recorded audio (WebM/Opus, Safari MP4/AAC, OGG) into a clean
 * 16 kHz mono 16-bit PCM WAV so every Gemini model decodes it with 100% compatibility.
 * Falls back gracefully to the original blob if Web Audio decoding is unavailable.
 */
async function normalizeAudioBlobForUpload(
  blob: Blob,
  fallbackMime: string
): Promise<{ blob: Blob; mimeType: string }> {
  if (typeof window === 'undefined') {
    return { blob, mimeType: fallbackMime };
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return { blob, mimeType: fallbackMime };
  }

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const arrayBuf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    if (!decoded || decoded.length === 0) {
      return { blob, mimeType: fallbackMime };
    }

    let mono16k: Float32Array;
    const OfflineCtx =
      window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
        .webkitOfflineAudioContext;

    if (OfflineCtx && decoded.sampleRate !== TARGET_WAV_SAMPLE_RATE) {
      try {
        const targetLength = Math.max(1, Math.ceil(decoded.duration * TARGET_WAV_SAMPLE_RATE));
        const offline = new OfflineCtx(1, targetLength, TARGET_WAV_SAMPLE_RATE);
        const src = offline.createBufferSource();
        src.buffer = decoded;
        src.connect(offline.destination);
        src.start(0);
        const rendered = await offline.startRendering();
        mono16k = rendered.getChannelData(0);
      } catch {
        mono16k = resampleLinearMono(decoded, TARGET_WAV_SAMPLE_RATE);
      }
    } else {
      mono16k = resampleLinearMono(decoded, TARGET_WAV_SAMPLE_RATE);
    }

    const wavBlob = encodeMonoPcm16Wav(mono16k, TARGET_WAV_SAMPLE_RATE);
    if (wavBlob.size >= 300 && wavBlob.size <= MAX_NORMALIZED_WAV_BYTES) {
      return { blob: wavBlob, mimeType: 'audio/wav' };
    }
    return { blob, mimeType: fallbackMime };
  } catch {
    return { blob, mimeType: fallbackMime };
  } finally {
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }
}

export function isVoiceRecordingSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    typeof MediaRecorder !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

export function useVoiceRecorder(sourceContext: VoiceSourceContext) {
  const [state, setState] = useState<VoiceFlowState>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => new Array(BAR_COUNT).fill(0.12));
  const [transcript, setTranscript] = useState<string | null>(null);
  const [result, setResult] = useState<VoiceProposalResult | null>(null);
  const [error, setError] = useState<VoiceRecorderError | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<number | null>(null);
  const autoStopTimeoutRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const peakLevelRef = useRef<number>(0);
  const hadAnalyserRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef<boolean>(false);

  // Kept in memory strictly for retry on transient offline/network error; scrubbed on reset/close
  const lastRecordingRef = useRef<{ blob: Blob; mimeType: string; durationMs: number } | null>(null);
  const sourceContextRef = useRef<VoiceSourceContext>(sourceContext);
  sourceContextRef.current = sourceContext;

  const stopHardwareResources = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (autoStopTimeoutRef.current !== null) {
      window.clearTimeout(autoStopTimeoutRef.current);
      autoStopTimeoutRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    mediaRecorderRef.current = null;
  }, []);

  const runServerPipeline = useCallback(
    async (recording: { blob: Blob; mimeType: string; durationMs: number }) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setError({
          code: 'network_error',
          message: 'أنت غير متصل بالإنترنت حالياً.',
          hint: 'تم حفظ التسجيل مؤقتاً في هذه الجلسة — أعد الاتصال بالإنترنت ثم اضغط «إعادة المحاولة».',
          canRetryUpload: true,
          canFallbackAsNote: false,
        });
        setState('error');
        return;
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setError(null);
      setState('uploading');

      let rawTranscript = '';
      try {
        // Normalize mobile/desktop container quirks (Safari MP4, fragmented WebM) into clean 16kHz mono WAV
        const normalized = await normalizeAudioBlobForUpload(recording.blob, recording.mimeType);
        if (controller.signal.aborted) {
          return;
        }

        // Step 1: Server-side Gemini 3.5 Transcribe
        setState('transcribing');
        const tr = await transcribeVoiceAudio({
          blob: normalized.blob,
          mimeType: normalized.mimeType,
          durationMs: recording.durationMs,
          signal: controller.signal,
        });
        rawTranscript = tr.transcript;
        setTranscript(rawTranscript);

        // Step 2: Server-side Gemini structured understanding (transcript ONLY)
        const understood = await understandVoiceTranscript({
          transcript: rawTranscript,
          sourceContext: sourceContextRef.current,
          signal: controller.signal,
        });

        // Generate fresh idempotency key for this review card
        const freshKey =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        setIdempotencyKey(freshKey);
        setResult(understood);
        // Clear audio blob from memory once successfully transcribed & understood
        lastRecordingRef.current = null;
        setState('reviewing');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (err instanceof VoiceApiError) {
          setError({
            code: err.code,
            message: err.message,
            canRetryUpload: err.retryable,
            canFallbackAsNote: Boolean(rawTranscript.trim()),
          });
        } else {
          setError({
            code: 'transcription_failed',
            message: 'حدث خطأ غير متوقع أثناء معالجة التسجيل الصوتي.',
            canRetryUpload: true,
            canFallbackAsNote: Boolean(rawTranscript.trim()),
          });
        }
        setState('error');
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    []
  );

  const startRecording = useCallback(async () => {
    stopHardwareResources();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    cancelledRef.current = false;
    chunksRef.current = [];
    peakLevelRef.current = 0;
    hadAnalyserRef.current = false;
    lastRecordingRef.current = null;
    setError(null);
    setResult(null);
    setTranscript(null);
    setElapsedMs(0);
    setLevels(new Array(BAR_COUNT).fill(0.12));

    if (!isVoiceRecordingSupported()) {
      setError({
        code: 'mic_unsupported',
        message: 'متصفحك الحالي لا يدعم تسجيل الصوت المباشر.',
        hint: 'جرّب فتح التطبيق من متصفح Chrome أو Safari المحدّث أو استخدم الكتابة اليدوية.',
        canRetryUpload: false,
        canFallbackAsNote: false,
      });
      setState('error');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const domErr = err as { name?: string };
      if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
        setError({
          code: 'mic_permission_denied',
          message: 'تم رفض إذن الميكروفون.',
          hint: 'للسماح بالتسجيل: افتح إعدادات المتصفح أو أيقونة القفل بجانب رابط الموقع، وفعّل إذن «الميكروفون» ثم أعد المحاولة.',
          canRetryUpload: false,
          canFallbackAsNote: false,
        });
      } else if (domErr?.name === 'NotFoundError' || domErr?.name === 'DevicesNotFoundError') {
        setError({
          code: 'mic_not_found',
          message: 'لم يتم العثور على ميكروفون متصل بهذا الجهاز.',
          hint: 'تأكد من توصيل الميكروفون أو استخدام جهاز يدعم التسجيل الصوتي.',
          canRetryUpload: false,
          canFallbackAsNote: false,
        });
      } else {
        setError({
          code: 'mic_permission_denied',
          message: 'تعذر الوصول إلى الميكروفون حالياً.',
          hint: 'تأكد من عدم استخدام الميكروفون في تطبيق آخر وحاول مجدداً.',
          canRetryUpload: false,
          canFallbackAsNote: false,
        });
      }
      setState('error');
      return;
    }

    streamRef.current = stream;

    // Optional live waveform analyser (respects prefers-reduced-motion)
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
        hadAnalyserRef.current = true;

        const timeData = new Uint8Array(analyser.fftSize);
        const freqData = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          if (!analyserRef.current) return;
          analyserRef.current.getByteTimeDomainData(timeData);
          let maxAmp = 0;
          for (let i = 0; i < timeData.length; i += 1) {
            const dev = Math.abs(timeData[i] - 128) / 128;
            if (dev > maxAmp) maxAmp = dev;
          }
          if (maxAmp > peakLevelRef.current) peakLevelRef.current = maxAmp;

          if (!prefersReducedMotion) {
            analyserRef.current.getByteFrequencyData(freqData);
            const nextBars: number[] = [];
            const step = Math.max(1, Math.floor(freqData.length / BAR_COUNT));
            for (let b = 0; b < BAR_COUNT; b += 1) {
              const val = (freqData[b * step] ?? 0) / 255;
              nextBars.push(Math.max(0.12, Math.min(1, val * 1.35 + 0.1)));
            }
            setLevels(nextBars);
          }

          rafRef.current = window.requestAnimationFrame(tick);
        };
        rafRef.current = window.requestAnimationFrame(tick);
      }
    } catch {
      // Waveform is progressive enhancement; recording still works without AudioContext
    }

    const chosenMime = detectBestAudioMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
    } catch {
      recorder = new MediaRecorder(stream);
    }

    mediaRecorderRef.current = recorder;
    startTimeRef.current = Date.now();

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunksRef.current.push(ev.data);
      }
    };

    recorder.onerror = () => {
      stopHardwareResources();
      setError({
        code: 'transcription_failed',
        message: 'انقطع التسجيل الصوتي بشكل غير متوقع. حاول مرة أخرى.',
        canRetryUpload: false,
        canFallbackAsNote: false,
      });
      setState('error');
    };

    recorder.onstop = () => {
      const durationMs = Math.max(0, Date.now() - startTimeRef.current);
      const effectiveMime = recorder.mimeType || chosenMime || 'audio/webm';
      const chunks = chunksRef.current;
      chunksRef.current = [];
      const peak = peakLevelRef.current;
      const hadAnalyser = hadAnalyserRef.current;
      stopHardwareResources();

      if (cancelledRef.current) {
        setState('idle');
        return;
      }

      const blob = new Blob(chunks, { type: effectiveMime });
      if (durationMs < MIN_RECORDING_MS || blob.size < 300) {
        setError({
          code: 'audio_too_short',
          message: 'التسجيل قصير جداً.',
          hint: 'اضغط للتسجيل وتحدث بوضوح لمدة ثانية على الأقل ثم اضغط إيقاف.',
          canRetryUpload: false,
          canFallbackAsNote: false,
        });
        setState('error');
        return;
      }

      // Guard against completely silent clips when AudioContext measured audio levels
      if (hadAnalyser && durationMs >= 1000 && peak < 0.006) {
        setError({
          code: 'silent_audio',
          message: 'التسجيل يبدو صامتاً تماماً.',
          hint: 'تأكد من أن الميكروفون غير مكتوم وتحدث بصوت واضح.',
          canRetryUpload: false,
          canFallbackAsNote: false,
        });
        setState('error');
        return;
      }

      const recording = { blob, mimeType: effectiveMime, durationMs };
      lastRecordingRef.current = recording;
      void runServerPipeline(recording);
    };

    // Start without a tiny timeslice so iOS Safari / Android browsers emit a single intact container header
    recorder.start();
    setState('recording');

    timerIntervalRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startTimeRef.current;
      setElapsedMs(Math.min(elapsed, MAX_RECORDING_MS));
    }, 150);

    // Hard 60-second recording cap
    autoStopTimeoutRef.current = window.setTimeout(() => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
    }, MAX_RECORDING_MS);
  }, [runServerPipeline, stopHardwareResources]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        stopHardwareResources();
      }
    }
  }, [stopHardwareResources]);

  const cancelAll = useCallback(() => {
    cancelledRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    stopHardwareResources();
    lastRecordingRef.current = null;
    chunksRef.current = [];
    setState('idle');
    setElapsedMs(0);
    setError(null);
    setResult(null);
    setTranscript(null);
    setIdempotencyKey('');
  }, [stopHardwareResources]);

  const retryLastUpload = useCallback(() => {
    if (lastRecordingRef.current) {
      void runServerPipeline(lastRecordingRef.current);
    } else {
      void startRecording();
    }
  }, [runServerPipeline, startRecording]);

  const fallbackToPlainNote = useCallback(() => {
    const raw = (transcript || '').trim();
    if (!raw) return;
    const freshKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setIdempotencyKey(freshKey);
    setResult(buildFallbackNoteProposal(raw, sourceContextRef.current));
    setError(null);
    lastRecordingRef.current = null;
    setState('reviewing');
  }, [transcript]);

  const setSavingState = useCallback((saving: boolean) => {
    setState((curr) => (saving ? 'saving' : curr === 'saving' ? 'reviewing' : curr));
  }, []);

  // Ensure mic tracks & AudioContext are always cleaned up on unmount
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      abortControllerRef.current?.abort();
      stopHardwareResources();
      lastRecordingRef.current = null;
    };
  }, [stopHardwareResources]);

  return {
    state,
    elapsedMs,
    maxMs: MAX_RECORDING_MS,
    levels,
    transcript,
    result,
    error,
    idempotencyKey,
    startRecording,
    stopRecording,
    cancelAll,
    retryLastUpload,
    fallbackToPlainNote,
    setSavingState,
  };
}
