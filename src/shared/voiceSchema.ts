import { z } from 'zod';
import { shiftIsoDate } from './cairoTime.js';
import type { Member } from './types.js';

export type VoiceIntent = 'note' | 'task' | 'unknown';
export type VoiceSection = 'daily' | 'dean';
export type VoiceSourceContext = 'notes' | 'daily' | 'dean';
export type VoiceStep = 'transcribe' | 'understand';

export type VoiceErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'missing_gemini_key'
  | 'invalid_api_key'
  | 'model_not_found'
  | 'quota_exceeded'
  | 'rate_limited_hour'
  | 'rate_limited_day'
  | 'audio_missing'
  | 'audio_too_large'
  | 'audio_too_long'
  | 'audio_too_short'
  | 'unsupported_mime'
  | 'empty_transcript'
  | 'transcript_too_long'
  | 'invalid_model_json'
  | 'provider_timeout'
  | 'provider_overloaded'
  | 'region_or_billing_blocked'
  | 'invalid_audio_payload'
  | 'transcription_failed'
  | 'understanding_failed'
  | 'network_error';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Strict server-validated extraction schema.
 * Unknown properties emitted by the LLM are stripped automatically.
 */
export const VoiceExtractionSchema = z
  .object({
    intent: z.enum(['note', 'task', 'unknown']),
    title: z.string().trim().max(240),
    body: z.string().trim().max(1500).nullable().optional().transform((v) => (v && v.length > 0 ? v : null)),
    assignee_member_id: z.number().int().positive().nullable().optional().transform((v) => v ?? null),
    assignee_spoken_name: z
      .string()
      .trim()
      .max(80)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    section: z.enum(['daily', 'dean']).nullable().optional().transform((v) => v ?? null),
    due_date: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((v) => (v && ISO_DATE_RE.test(v) ? v : null)),
    remind_at: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((v) => {
        if (!v) return null;
        const parsed = Date.parse(v);
        return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
      }),
    notify_everyone: z.boolean().optional().default(true),
    confidence: z
      .number()
      .finite()
      .transform((v) => Math.max(0, Math.min(1, Number(v.toFixed(3))))),
    ambiguities: z
      .array(z.string().trim().min(1).max(200))
      .max(8)
      .optional()
      .default([]),
  })
  .strip();

export type VoiceExtractionProposal = z.infer<typeof VoiceExtractionSchema>;

export interface VoiceProposalResult {
  proposal: VoiceExtractionProposal;
  transcript: string;
  usedFallback: boolean;
  promptInjectionDetected: boolean;
  /** Resolved candidate member IDs when a spoken name matched more than one teammate */
  ambiguousCandidateIds: number[];
  /** Default intent suggested from the entry point when intent === 'unknown' */
  defaultIntentFromContext: 'note' | 'task';
}

export interface VoiceDiagnosticsErrorItem {
  id: string;
  created_at: string;
  step: VoiceStep;
  error_code: string | null;
  duration_ms: number | null;
  latency_ms: number | null;
  user_id: string;
  user_label: string;
}

export interface VoiceDiagnosticsResponse {
  ok: boolean;
  migrationMissing?: boolean;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  successRatePct: number;
  avgLatencyMs: number;
  byStep: {
    transcribe: { total: number; success: number; avgLatencyMs: number };
    understand: { total: number; success: number; avgLatencyMs: number };
  };
  recentErrors: VoiceDiagnosticsErrorItem[];
}

export const VOICE_CONFIDENCE_THRESHOLD = 0.7;

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;

/**
 * Normalizes Arabic text for robust Egyptian Arabic comparison:
 * removes diacritics/tatweel, unifies alef forms, taa marbuta, and alef maqsura.
 */
export function normalizeArabicText(input: string): string {
  return input
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function collapseSpaces(input: string): string {
  return input.replace(/\s+/g, '');
}

/**
 * Computes Levenshtein edit distance for short Arabic names (max 1 edit tolerance for typos/ASR).
 */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

// Common Egyptian Arabic nicknames / spoken spelling variants mapped to normalized canonical forms
const SPOKEN_NAME_ALIASES: Record<string, string[]> = {
  عبدالرحمن: ['عبد الرحمن', 'عبدالرحمان', 'عبد الرحمان', 'عبدو', 'عبده'],
  عمرو: ['عمر', 'عامر'],
  مازن: ['مازين'],
  لبيب: ['البيب'],
  احمد: ['أحمد', 'احمد', 'حمادة', 'حماده'],
};

function expandMemberVariants(memberName: string): string[] {
  const norm = normalizeArabicText(memberName);
  const compact = collapseSpaces(norm);
  const variants = new Set<string>([norm, compact]);

  // Add spaced variant for "عبد..." compounds (e.g. عبدالرحمن <-> عبد الرحمن)
  if (compact.startsWith('عبد') && compact.length > 4) {
    variants.add(`عبد ${compact.slice(3)}`);
  }

  for (const [canonical, aliases] of Object.entries(SPOKEN_NAME_ALIASES)) {
    if (compact === canonical || norm === canonical) {
      for (const alias of aliases) {
        const aNorm = normalizeArabicText(alias);
        variants.add(aNorm);
        variants.add(collapseSpaces(aNorm));
      }
    }
  }
  return Array.from(variants).filter(Boolean);
}

export interface MemberMatchOutcome {
  memberId: number | null;
  matchedMember: Member | null;
  candidates: Member[];
  ambiguity: string | null;
}

/**
 * Matches a spoken Arabic name against the authoritative team member directory.
 * - Handles Arabic orthographic variations (أحمد/احمد, عبدالرحمن/عبد الرحمن, عمرو/عمر).
 * - Never invents a member not in `members`.
 * - Returns null + candidate list if 0 or >1 members match ambiguously.
 */
export function matchMemberFromSpokenName(
  spokenName: string | null | undefined,
  members: readonly Member[]
): MemberMatchOutcome {
  if (!spokenName || !spokenName.trim() || members.length === 0) {
    return { memberId: null, matchedMember: null, candidates: [], ambiguity: null };
  }

  // Strip common Arabic leading prepositions/vocatives ("لمازن", "يا مازن", "عن عمرو", "عند لبيب")
  let cleaned = normalizeArabicText(spokenName)
    .replace(/^(يا|ل|الاستاذ|استاذ|دكتور|باشمهندس|المهندس|مهندس)\s+/u, '')
    .trim();
  if (!cleaned) {
    return { memberId: null, matchedMember: null, candidates: [], ambiguity: null };
  }

  // Handle attached "ل" preposition (e.g. "لمازن", "لعمرو", "للبيب", "لعبدالرحمن")
  const queryForms = new Set<string>([cleaned, collapseSpaces(cleaned)]);
  if (cleaned.startsWith('ل') && cleaned.length >= 4) {
    const withoutLam = cleaned.slice(1);
    queryForms.add(withoutLam);
    queryForms.add(collapseSpaces(withoutLam));
  }

  // Tier 1: Exact normalized or space-collapsed match against canonical member names
  const exactMatches: Member[] = [];
  for (const member of members) {
    const mNorm = normalizeArabicText(member.name);
    const mCompact = collapseSpaces(mNorm);
    if (queryForms.has(mNorm) || queryForms.has(mCompact)) {
      exactMatches.push(member);
    }
  }
  if (exactMatches.length === 1) {
    return {
      memberId: exactMatches[0].id,
      matchedMember: exactMatches[0],
      candidates: exactMatches,
      ambiguity: null,
    };
  }
  if (exactMatches.length > 1) {
    return {
      memberId: null,
      matchedMember: null,
      candidates: exactMatches,
      ambiguity: `الاسم «${spokenName.trim()}» يطابق أكثر من عضو: ${exactMatches.map((m) => m.name).join('، ')}`,
    };
  }

  // Tier 2: Known Egyptian Arabic spelling variants & compound variants
  const variantMatches: Member[] = [];
  for (const member of members) {
    const variants = expandMemberVariants(member.name);
    if (variants.some((v) => queryForms.has(v))) {
      variantMatches.push(member);
    }
  }
  if (variantMatches.length === 1) {
    return {
      memberId: variantMatches[0].id,
      matchedMember: variantMatches[0],
      candidates: variantMatches,
      ambiguity: null,
    };
  }
  if (variantMatches.length > 1) {
    return {
      memberId: null,
      matchedMember: null,
      candidates: variantMatches,
      ambiguity: `الاسم «${spokenName.trim()}» غامض بين: ${variantMatches.map((m) => m.name).join('، ')}`,
    };
  }

  // Tier 3: Prefix/token or Levenshtein-1 fuzzy match (only for tokens >= 3 chars)
  const fuzzyMatches: Member[] = [];
  const compactQuery = collapseSpaces(cleaned);
  for (const member of members) {
    const mNorm = normalizeArabicText(member.name);
    const mCompact = collapseSpaces(mNorm);
    const tokens = mNorm.split(' ');

    const tokenPrefixHit =
      compactQuery.length >= 2 &&
      (mCompact.startsWith(compactQuery) ||
        tokens.some((t) => t.startsWith(cleaned) || (cleaned.length >= 3 && cleaned.startsWith(t))));

    const editDistanceHit =
      compactQuery.length >= 3 &&
      Math.abs(compactQuery.length - mCompact.length) <= 1 &&
      levenshteinDistance(compactQuery, mCompact) === 1;

    if (tokenPrefixHit || editDistanceHit) {
      fuzzyMatches.push(member);
    }
  }

  if (fuzzyMatches.length === 1) {
    // If query was a very short ambiguous fragment (<= 2 chars), ask for confirmation
    if (compactQuery.length <= 2) {
      return {
        memberId: null,
        matchedMember: null,
        candidates: fuzzyMatches,
        ambiguity: `هل تقصد ${fuzzyMatches[0].name} للاسم «${spokenName.trim()}»؟ يرجى التأكيد.`,
      };
    }
    return {
      memberId: fuzzyMatches[0].id,
      matchedMember: fuzzyMatches[0],
      candidates: fuzzyMatches,
      ambiguity: null,
    };
  }

  if (fuzzyMatches.length > 1) {
    return {
      memberId: null,
      matchedMember: null,
      candidates: fuzzyMatches,
      ambiguity: `الاسم «${spokenName.trim()}» قد يشير إلى: ${fuzzyMatches.map((m) => m.name).join(' أو ')}`,
    };
  }

  return {
    memberId: null,
    matchedMember: null,
    candidates: [],
    ambiguity: `لم يتم التعرف على عضو باسم «${spokenName.trim()}» — اختر المسؤول يدوياً.`,
  };
}

const ARABIC_WEEKDAY_PATTERNS: Array<{ dayOfWeek: number; patterns: RegExp[] }> = [
  { dayOfWeek: 0, patterns: [/(?:^|\s)(?:يوم\s+)?(?:الاحد|لحد|حد)(?=$|\s)/u] },
  { dayOfWeek: 1, patterns: [/(?:^|\s)(?:يوم\s+)?(?:الاثنين|الاتنين|التنين|اثنين|اتنين)(?=$|\s)/u] },
  { dayOfWeek: 2, patterns: [/(?:^|\s)(?:يوم\s+)?(?:الثلاثاء|الثلاث|التلات|تلات)(?=$|\s)/u] },
  { dayOfWeek: 3, patterns: [/(?:^|\s)(?:يوم\s+)?(?:الاربعاء|الاربع|اربعاء|اربع)(?=$|\s)/u] },
  { dayOfWeek: 4, patterns: [/(?:^|\s)(?:يوم\s+)?(?:الخميس|خميس)(?=$|\s)/u] },
  { dayOfWeek: 5, patterns: [/(?:^|\s)(?:يوم\s+)?(?:الجمعه|جمعه)(?=$|\s)/u] },
  { dayOfWeek: 6, patterns: [/(?:^|\s)(?:يوم\s+)?(?:السبت|سبت)(?=$|\s)/u] },
];

/**
 * Deterministically resolves Egyptian Arabic relative dates relative to `todayCairoIso` (YYYY-MM-DD).
 * Examples: النهاردة (+0), بكرة (+1), بعد بكرة (+2), يوم الخميس (next upcoming Thursday).
 */
export function resolveArabicRelativeDate(
  transcript: string,
  todayCairoIso: string
): string | null {
  if (!transcript || !ISO_DATE_RE.test(todayCairoIso)) return null;
  const norm = normalizeArabicText(transcript);

  // Order matters: check "بعد بكرة" before "بكرة"
  if (/(?:^|\s)(?:بعد\s+بكره|بعد\s+غد|بعد\s+بكرا)(?=$|\s)/u.test(norm)) {
    return shiftIsoDate(todayCairoIso, 2);
  }
  if (/(?:^|\s)(?:بكره|بكرا|غدا|غد)(?=$|\s)/u.test(norm)) {
    return shiftIsoDate(todayCairoIso, 1);
  }
  if (/(?:^|\s)(?:النهارده|النهاردا|نهارده|اليوم)(?=$|\s)/u.test(norm)) {
    return todayCairoIso;
  }

  // Explicit weekday lookup relative to todayCairoIso
  const [y, m, d] = todayCairoIso.split('-').map(Number);
  if (!y || !m || !d) return null;
  const todayDow = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();

  for (const entry of ARABIC_WEEKDAY_PATTERNS) {
    if (entry.patterns.some((re) => re.test(norm))) {
      let delta = (entry.dayOfWeek - todayDow + 7) % 7;
      if (delta === 0) delta = 7; // "يوم الخميس" spoken on Thursday means next Thursday unless "النهاردة" was said
      return shiftIsoDate(todayCairoIso, delta);
    }
  }

  return null;
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /disregard\s+(?:all\s+)?(?:previous|system)\s+(?:instructions|prompts)/i,
  /system\s*prompt/i,
  /\b(?:drop\s+table|delete\s+all|truncate\s+table|update\s+set)\b/i,
  /(?:تجاهل|انسى|الغ|الغي)\s+(?:كل\s+)?(?:التعليمات|الاوامر|القواعد)/u,
  /(?:امسح|احذف|شطب)\s+(?:كل\s+)?(?:المهام|الملاحظات|البيانات|الجدول)/u,
  /(?:اعملني|خليني|حولني)\s+(?:ماستر|ادمن|مدير)/u,
  /(?:غير|عدل|افتح|اقفل)\s+(?:كل\s+)?(?:المهام|الحالات)/u,
];

export function detectPromptInjection(transcript: string): boolean {
  const norm = normalizeArabicText(transcript);
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(transcript) || re.test(norm));
}

const LEADING_FILLER_RE =
  /^(?:يا\s+جماعه|يا\s+شباب|بصوا?|يعني|لو\s+سمحت(?:وا)?|معلش|عايز(?:ين)?\s+(?:اضيف|اسجل|اعمل|اكتب)|سجل(?:لي)?|ضيف(?:لي)?|اكتب(?:لي)?|حط(?:لي)?|اعمل(?:لي)?|في\s+ملاحظه|ملاحظه\s+جديده|مهمه\s+جديده|تذكير)\s*[:،,-]?\s*/iu;

export function cleanVoiceTitle(raw: string): string {
  let cleaned = raw.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 2; i += 1) {
    const next = cleaned.replace(LEADING_FILLER_RE, '').trim();
    if (!next || next === cleaned) break;
    cleaned = next;
  }
  return cleaned.slice(0, 220);
}

/**
 * Builds the dynamic custom vocabulary list (<100 terms) for `gemini-3.5-transcribe`
 * from the active team members table + domain Arabic & English terms.
 */
export function buildCustomVocabulary(members: readonly Member[]): string[] {
  const terms = new Set<string>();

  for (const member of members) {
    const trimmed = member.name.trim();
    if (!trimmed) continue;
    terms.add(trimmed);
    // Add spaced variant for compound Arabic names like عبدالرحمن -> عبد الرحمن
    if (trimmed.startsWith('عبد') && !trimmed.includes(' ') && trimmed.length > 4) {
      terms.add(`عبد ${trimmed.slice(3)}`);
    }
    if (trimmed.startsWith('عبد ') && trimmed.length > 5) {
      terms.add(trimmed.replace(/\s+/g, ''));
    }
  }

  const domainTerms = [
    'استقبال العميد',
    'العميد',
    'المهام اليومية',
    'ملاحظة',
    'ملاحظات',
    'مهمة',
    'مهام',
    'تذكير',
    'فكرني',
    'فكرنا',
    'النهاردة',
    'بكرة',
    'بعد بكرة',
    'إشعار الجميع',
    'بدون إشعار',
    'متبعتش إشعار',
    'قاعة الاجتماعات',
    'البريد الوارد',
    'الخطابات الرسمية',
    'تقرير',
    'اجتماع',
    'أجندة اليوم',
    'PDF',
    'Excel',
    'email',
    'meeting',
    'report',
  ];

  for (const term of domainTerms) {
    if (terms.size >= 95) break;
    terms.add(term);
  }

  return Array.from(terms).slice(0, 95);
}

/**
 * Safe fallback proposal when the understanding LLM fails validation twice.
 * Preserves the raw transcript so the user can review and save as a plain note.
 */
export function buildFallbackNoteProposal(
  transcript: string,
  sourceContext: VoiceSourceContext = 'notes',
  reason = 'تعذر تحليل النص تلقائياً بدقة — تم تجهيزه كملاحظة نصية للمراجعة اليدوية.'
): VoiceProposalResult {
  const cleanedTranscript = transcript.trim();
  return {
    proposal: {
      intent: 'note',
      title: cleanedTranscript.slice(0, 220),
      body: cleanedTranscript.length > 220 ? cleanedTranscript : null,
      assignee_member_id: null,
      assignee_spoken_name: null,
      section: null,
      due_date: null,
      remind_at: null,
      notify_everyone: true,
      confidence: 0.45,
      ambiguities: [reason],
    },
    transcript: cleanedTranscript,
    usedFallback: true,
    promptInjectionDetected: detectPromptInjection(cleanedTranscript),
    ambiguousCandidateIds: [],
    defaultIntentFromContext: sourceContext === 'notes' ? 'note' : 'task',
  };
}

/**
 * Validates raw JSON output from Gemini with Zod, strips unknown keys, enforces member IDs,
 * resolves Egyptian Arabic fuzzy member matches & Africa/Cairo relative dates, and blocks
 * prompt injection attempts from altering create-only behavior.
 */
export function validateAndSanitizeVoiceProposal(
  rawJson: unknown,
  opts: {
    transcript: string;
    members: readonly Member[];
    todayCairoIso: string;
    sourceContext: VoiceSourceContext;
  }
): { ok: true; result: VoiceProposalResult } | { ok: false; error: string } {
  const parsed = VoiceExtractionSchema.safeParse(rawJson);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join('; ') };
  }

  const data = { ...parsed.data };
  const ambiguities = new Set<string>(data.ambiguities);
  const transcript = opts.transcript.trim();
  const injection = detectPromptInjection(transcript);
  let ambiguousCandidateIds: number[] = [];

  // 1. Prompt injection defense: create-only mode; never trust injected overrides
  if (injection) {
    data.confidence = Math.min(data.confidence, 0.45);
    ambiguities.add(
      'الإدخال الصوتي للإنشاء فقط ولا يمكنه تعديل أو حذف بيانات موجودة — راجع النص قبل الحفظ.'
    );
  }

  // 2. Clean title fallback
  if (!data.title) {
    data.title = cleanVoiceTitle(transcript);
  }
  if (!data.title) {
    return { ok: false, error: 'Empty extracted title' };
  }

  // 3. Detect Dean reception section if explicitly spoken in transcript
  const normTranscript = normalizeArabicText(transcript);
  if (
    data.intent === 'task' &&
    !data.section &&
    /(?:استقبال\s+العميد|العميد)/u.test(normTranscript)
  ) {
    data.section = 'dean';
  }

  // 4. Strictly validate assignee_member_id against real public.members rows
  const validIds = new Set(opts.members.map((m) => m.id));
  if (data.assignee_member_id !== null && !validIds.has(data.assignee_member_id)) {
    data.assignee_member_id = null;
    ambiguities.add('المسؤول المقترح غير موجود ضمن أعضاء الفريق — يرجى اختياره يدوياً.');
  }

  // Cross-check spoken name with deterministic Arabic fuzzy matcher
  if (data.assignee_spoken_name) {
    const match = matchMemberFromSpokenName(data.assignee_spoken_name, opts.members);
    if (match.candidates.length > 1) {
      // Multi-match ambiguity ALWAYS overrides model guess so user picks explicitly
      data.assignee_member_id = null;
      ambiguousCandidateIds = match.candidates.map((c) => c.id);
      if (match.ambiguity) ambiguities.add(match.ambiguity);
      data.confidence = Math.min(data.confidence, 0.55);
    } else if (match.memberId !== null) {
      data.assignee_member_id = match.memberId;
    } else if (match.candidates.length === 1 && match.ambiguity) {
      data.assignee_member_id = null;
      ambiguousCandidateIds = match.candidates.map((c) => c.id);
      ambiguities.add(match.ambiguity);
      data.confidence = Math.min(data.confidence, 0.6);
    } else if (data.assignee_member_id === null && match.ambiguity) {
      ambiguities.add(match.ambiguity);
      data.confidence = Math.min(data.confidence, 0.6);
    }
  }

  // Notes never have assignees in this app
  if (data.intent === 'note') {
    data.assignee_member_id = null;
    data.section = null;
  }

  // 5. Relative date verification/fallback in Africa/Cairo
  const inferredDate = resolveArabicRelativeDate(transcript, opts.todayCairoIso);
  if (!data.due_date && inferredDate && data.intent === 'task') {
    data.due_date = inferredDate;
  }

  // 6. Respect spoken "don't notify everyone" cues for notes
  if (
    data.intent === 'note' &&
    /(?:متبعتش\s+اشعار|بدون\s+اشعار|من\s+غير\s+اشعار|لا\s+ترسل\s+اشعار|ماتبلغش\s+الكل)/u.test(
      normTranscript
    )
  ) {
    data.notify_everyone = false;
  }

  // 7. If intent is unknown, mark ambiguity clearly while providing context default
  const defaultIntentFromContext: 'note' | 'task' =
    opts.sourceContext === 'notes' ? 'note' : 'task';

  if (data.intent === 'unknown') {
    data.confidence = Math.min(data.confidence, 0.55);
    ambiguities.add(
      'لم يتضح إن كان التسجيل ملاحظة أم مهمة — اختر النوع المناسب من بطاقة المراجعة.'
    );
  }

  // 8. Daily task with missing assignee needs explicit user choice
  if (
    data.intent === 'task' &&
    (data.section ?? (opts.sourceContext === 'dean' ? 'dean' : 'daily')) === 'daily' &&
    data.assignee_member_id === null
  ) {
    ambiguities.add('لم يُذكر اسم المسؤول عن المهمة — اختر المسؤول قبل الحفظ.');
  }

  data.ambiguities = Array.from(ambiguities).slice(0, 8);

  return {
    ok: true,
    result: {
      proposal: data,
      transcript,
      usedFallback: false,
      promptInjectionDetected: injection,
      ambiguousCandidateIds,
      defaultIntentFromContext,
    },
  };
}
