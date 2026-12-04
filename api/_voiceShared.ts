import { z } from 'zod';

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

export interface ServerMemberRow {
  id: number;
  name: string;
  auth_user_id?: string | null;
}

export interface ServerProfileRow {
  user_id: string;
  display_name?: string | null;
  email?: string | null;
  member_id?: number | null;
}

const CAIRO_TIMEZONE = 'Africa/Cairo';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;

export function serverCairoToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function serverCairoClock(now = new Date()): {
  dateStr: string;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: CAIRO_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === t)?.value ?? '0');
  const rawHour = get('hour');
  return {
    dateStr: `${get('year')}-${String(get('month')).padStart(2, '0')}-${String(get('day')).padStart(2, '0')}`,
    hour: rawHour === 24 ? 0 : rawHour,
    minute: get('minute'),
  };
}

export function serverFormatArabicFullDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

export function serverShiftIsoDate(isoDate: string, daysDelta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const utc = new Date(Date.UTC(y, m - 1, d + daysDelta));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`;
}

export function resolveServerUserDisplayName(
  userId: string | null | undefined,
  profiles: readonly ServerProfileRow[],
  members: readonly ServerMemberRow[]
): string {
  if (userId) {
    const linked = members.find((m) => m.auth_user_id === userId);
    if (linked?.name) return linked.name;
    const profile = profiles.find((p) => p.user_id === userId);
    if (profile) {
      if (profile.member_id) {
        const m = members.find((x) => x.id === profile.member_id);
        if (m?.name) return m.name;
      }
      if (profile.display_name && profile.display_name.trim()) {
        return profile.display_name.trim();
      }
      if (profile.email && profile.email.includes('@')) {
        return profile.email.split('@')[0];
      }
    }
  }
  return 'عضو بالفريق';
}

export const ServerVoiceExtractionSchema = z
  .object({
    intent: z.enum(['note', 'task', 'unknown']),
    title: z.string().trim().max(240),
    body: z
      .string()
      .trim()
      .max(1500)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    assignee_member_id: z
      .number()
      .int()
      .positive()
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    assignee_spoken_name: z
      .string()
      .trim()
      .max(80)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    section: z
      .enum(['daily', 'dean'])
      .nullable()
      .optional()
      .transform((v) => v ?? null),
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

export type ServerVoiceProposal = z.infer<typeof ServerVoiceExtractionSchema>;

export interface ServerVoiceProposalResult {
  proposal: ServerVoiceProposal;
  transcript: string;
  usedFallback: boolean;
  promptInjectionDetected: boolean;
  ambiguousCandidateIds: number[];
  defaultIntentFromContext: 'note' | 'task';
}

function normalizeArabicText(input: string): string {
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

function collapseSpaces(input: string): string {
  return input.replace(/\s+/g, '');
}

function levenshteinDistance(a: string, b: string): number {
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

function matchMemberFromSpokenName(
  spokenName: string | null | undefined,
  members: readonly ServerMemberRow[]
): { memberId: number | null; candidates: ServerMemberRow[]; ambiguity: string | null } {
  if (!spokenName || !spokenName.trim() || members.length === 0) {
    return { memberId: null, candidates: [], ambiguity: null };
  }

  const cleaned = normalizeArabicText(spokenName)
    .replace(/^(يا|ل|الاستاذ|استاذ|دكتور|باشمهندس|المهندس|مهندس)\s+/u, '')
    .trim();
  if (!cleaned) return { memberId: null, candidates: [], ambiguity: null };

  const queryForms = new Set<string>([cleaned, collapseSpaces(cleaned)]);
  if (cleaned.startsWith('ل') && cleaned.length >= 4) {
    const withoutLam = cleaned.slice(1);
    queryForms.add(withoutLam);
    queryForms.add(collapseSpaces(withoutLam));
  }

  const exactMatches = members.filter((member) => {
    const mNorm = normalizeArabicText(member.name);
    return queryForms.has(mNorm) || queryForms.has(collapseSpaces(mNorm));
  });
  if (exactMatches.length === 1) {
    return { memberId: exactMatches[0].id, candidates: exactMatches, ambiguity: null };
  }
  if (exactMatches.length > 1) {
    return {
      memberId: null,
      candidates: exactMatches,
      ambiguity: `الاسم «${spokenName.trim()}» يطابق أكثر من عضو: ${exactMatches.map((m) => m.name).join('، ')}`,
    };
  }

  const variantMatches = members.filter((member) =>
    expandMemberVariants(member.name).some((v) => queryForms.has(v))
  );
  if (variantMatches.length === 1) {
    return { memberId: variantMatches[0].id, candidates: variantMatches, ambiguity: null };
  }
  if (variantMatches.length > 1) {
    return {
      memberId: null,
      candidates: variantMatches,
      ambiguity: `الاسم «${spokenName.trim()}» غامض بين: ${variantMatches.map((m) => m.name).join('، ')}`,
    };
  }

  const compactQuery = collapseSpaces(cleaned);
  const fuzzyMatches = members.filter((member) => {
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
    return tokenPrefixHit || editDistanceHit;
  });

  if (fuzzyMatches.length === 1) {
    if (compactQuery.length <= 2) {
      return {
        memberId: null,
        candidates: fuzzyMatches,
        ambiguity: `هل تقصد ${fuzzyMatches[0].name} للاسم «${spokenName.trim()}»؟ يرجى التأكيد.`,
      };
    }
    return { memberId: fuzzyMatches[0].id, candidates: fuzzyMatches, ambiguity: null };
  }
  if (fuzzyMatches.length > 1) {
    return {
      memberId: null,
      candidates: fuzzyMatches,
      ambiguity: `الاسم «${spokenName.trim()}» قد يشير إلى: ${fuzzyMatches.map((m) => m.name).join(' أو ')}`,
    };
  }

  return {
    memberId: null,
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

function resolveArabicRelativeDate(transcript: string, todayCairoIso: string): string | null {
  if (!transcript || !ISO_DATE_RE.test(todayCairoIso)) return null;
  const norm = normalizeArabicText(transcript);

  if (/(?:^|\s)(?:بعد\s+بكره|بعد\s+غد|بعد\s+بكرا)(?=$|\s)/u.test(norm)) {
    return serverShiftIsoDate(todayCairoIso, 2);
  }
  if (/(?:^|\s)(?:بكره|بكرا|غدا|غد)(?=$|\s)/u.test(norm)) {
    return serverShiftIsoDate(todayCairoIso, 1);
  }
  if (/(?:^|\s)(?:النهارده|النهاردا|نهارده|اليوم)(?=$|\s)/u.test(norm)) {
    return todayCairoIso;
  }

  const [y, m, d] = todayCairoIso.split('-').map(Number);
  if (!y || !m || !d) return null;
  const todayDow = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();

  for (const entry of ARABIC_WEEKDAY_PATTERNS) {
    if (entry.patterns.some((re) => re.test(norm))) {
      let delta = (entry.dayOfWeek - todayDow + 7) % 7;
      if (delta === 0) delta = 7;
      return serverShiftIsoDate(todayCairoIso, delta);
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

function detectPromptInjection(transcript: string): boolean {
  const norm = normalizeArabicText(transcript);
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(transcript) || re.test(norm));
}

const LEADING_FILLER_RE =
  /^(?:يا\s+جماعه|يا\s+شباب|بصوا?|يعني|لو\s+سمحت(?:وا)?|معلش|عايز(?:ين)?\s+(?:اضيف|اسجل|اعمل|اكتب)|سجل(?:لي)?|ضيف(?:لي)?|اكتب(?:لي)?|حط(?:لي)?|اعمل(?:لي)?|في\s+ملاحظه|ملاحظه\s+جديده|مهمه\s+جديده|تذكير)\s*[:،,-]?\s*/iu;

function cleanVoiceTitle(raw: string): string {
  let cleaned = raw.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 2; i += 1) {
    const next = cleaned.replace(LEADING_FILLER_RE, '').trim();
    if (!next || next === cleaned) break;
    cleaned = next;
  }
  return cleaned.slice(0, 220);
}

export function buildServerCustomVocabulary(members: readonly ServerMemberRow[]): string[] {
  const terms = new Set<string>();
  for (const member of members) {
    const trimmed = member.name.trim();
    if (!trimmed) continue;
    terms.add(trimmed);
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

export function buildServerFallbackNoteProposal(
  transcript: string,
  sourceContext: VoiceSourceContext = 'notes',
  reason = 'تعذر تحليل النص تلقائياً بدقة — تم تجهيزه كملاحظة نصية للمراجعة اليدوية.'
): ServerVoiceProposalResult {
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

export function validateAndSanitizeServerProposal(
  rawJson: unknown,
  opts: {
    transcript: string;
    members: readonly ServerMemberRow[];
    todayCairoIso: string;
    sourceContext: VoiceSourceContext;
  }
): { ok: true; result: ServerVoiceProposalResult } | { ok: false; error: string } {
  const parsed = ServerVoiceExtractionSchema.safeParse(rawJson);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join('; ') };
  }

  const data = { ...parsed.data };
  const ambiguities = new Set<string>(data.ambiguities);
  const transcript = opts.transcript.trim();
  const injection = detectPromptInjection(transcript);
  let ambiguousCandidateIds: number[] = [];

  if (injection) {
    data.confidence = Math.min(data.confidence, 0.45);
    ambiguities.add(
      'الإدخال الصوتي للإنشاء فقط ولا يمكنه تعديل أو حذف بيانات موجودة — راجع النص قبل الحفظ.'
    );
  }

  if (!data.title) {
    data.title = cleanVoiceTitle(transcript);
  }
  if (!data.title) {
    return { ok: false, error: 'Empty extracted title' };
  }

  const normTranscript = normalizeArabicText(transcript);
  if (
    data.intent === 'task' &&
    !data.section &&
    /(?:استقبال\s+العميد|العميد)/u.test(normTranscript)
  ) {
    data.section = 'dean';
  }

  const validIds = new Set(opts.members.map((m) => m.id));
  if (data.assignee_member_id !== null && !validIds.has(data.assignee_member_id)) {
    data.assignee_member_id = null;
    ambiguities.add('المسؤول المقترح غير موجود ضمن أعضاء الفريق — يرجى اختياره يدوياً.');
  }

  if (data.assignee_spoken_name) {
    const match = matchMemberFromSpokenName(data.assignee_spoken_name, opts.members);
    if (match.candidates.length > 1) {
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

  if (data.intent === 'note') {
    data.assignee_member_id = null;
    data.section = null;
  }

  const inferredDate = resolveArabicRelativeDate(transcript, opts.todayCairoIso);
  if (!data.due_date && inferredDate && data.intent === 'task') {
    data.due_date = inferredDate;
  }

  if (
    data.intent === 'note' &&
    /(?:متبعتش\s+اشعار|بدون\s+اشعار|من\s+غير\s+اشعار|لا\s+ترسل\s+اشعار|ماتبلغش\s+الكل)/u.test(
      normTranscript
    )
  ) {
    data.notify_everyone = false;
  }

  const defaultIntentFromContext: 'note' | 'task' =
    opts.sourceContext === 'notes' ? 'note' : 'task';

  if (data.intent === 'unknown') {
    data.confidence = Math.min(data.confidence, 0.55);
    ambiguities.add(
      'لم يتضح إن كان التسجيل ملاحظة أم مهمة — اختر النوع المناسب من بطاقة المراجعة.'
    );
  }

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
