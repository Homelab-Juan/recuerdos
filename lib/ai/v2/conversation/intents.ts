/**
 * Conversational intents — the coaching layer's detector.
 *
 * `planner/` answers "how much / how many / by category". This file answers
 * everything else a person says to an assistant: greetings, "I want to work out
 * today", "I feel tired", "how was my day". Two rules keep the layers from
 * fighting over the same turn:
 *
 *  - a *hard* analytical marker ("cuánto", "top", "saldo", "pasos") always hands
 *    the turn back to the data planner, greeting or not;
 *  - a planning marker ("quiero", "help me", "qué debería") wins over a *soft*
 *    domain noun ("workout", "peso"), so "help me plan my workout week" coaches
 *    while "how many workouts this month" still charts.
 *
 * Pure, clock-injected (`ctx.now` decides whether "how was your day" is an
 * end-of-day review) and free of database access: a reply can only be as
 * specific as the profile that is handed to it later.
 */
import { t } from '@/i18n';
import { parseRangeIntent, resolveRange } from '../planner/timeWindow';
import { looksLikeFollowUp, type ConversationTurn } from './followUps';

export type { ConversationTurn } from './followUps';

export type ConversationalIntentKind =
  | 'greeting'
  | 'smallTalk'
  | 'planRequest'
  | 'motivation'
  | 'reflection'
  | 'howAreYou'
  | 'capabilities'
  | 'affirmation'
  | 'followUp';

export type ActivitySlot =
  | 'run'
  | 'walk'
  | 'gym'
  | 'strength'
  | 'bike'
  | 'swim'
  | 'yoga'
  | 'hiit'
  | 'stretch'
  | 'sport'
  | 'other';

export type ConversationalDomain = 'fitness' | 'finance' | 'health';

export type ConversationalSlots = {
  activity?: ActivitySlot;
  /** The planner's own range label ("this week"), or "tomorrow". */
  timeframe?: string;
  mood?: string;
  domain?: ConversationalDomain;
  bodyPart?: string;
  /** Attached by the caller after `resolveFollowUp`, echoed back in the reply. */
  resolvedQuestion?: string;
};

export type ConversationalIntent = {
  kind: ConversationalIntentKind;
  /** 0–1, derived from the rule weight; used to order against the planner. */
  confidence: number;
  slots: ConversationalSlots;
  /** The rule that won, for debugging and tests. */
  matched: string;
};

export type ConversationalContext = {
  now: Date;
  locale?: string;
  /** Previous turns, oldest first. Gates follow-up detection. */
  history?: ConversationTurn[];
};

export type NoteSeed = {
  text: string;
  kind: 'health' | 'constraint';
  tags: string[];
};

// ── Phrase tables ─────────────────────────────────────────────────────────────

/**
 * Aggregations and numbers the data planner owns outright. Any of these hands
 * the turn over, whatever else the text says.
 */
const HARD_ANALYTICAL: RegExp[] = [
  /\b(spend|spending|spent|gast\w*|cu[aá]nto|cu[aá]ntos|how\s+much|how\s+many)\b/,
  /\b(top|biggest|largest|worst|peores|mayor\w*|qu[eé]\s+gast[eé])\b/,
  /\b(income|ingreso\w*|neto|net|balance\w*|saldo\w*|earnings)\b/,
  /\b(trend|tendenc\w*|evoluci[oó]n|over\s+time|gr[aá]fic\w*|chart)\b/,
  /\b(compar\w*|previous\s+(?:period|month|week|year)|mes\s+anterior|acumulad\w*|total)\b/,
  /\b(duraci[oó]n|duration|minutes|minutos|how\s+long|media|average|promedio|por\s+d[ií]a)\b/,
  /\b(show|list|see|table|rows|datos|data|records|registros)\b/,
  /\b(account|cuenta|cuentas|presupuesto|budget|recurrent\w*|suscripci\w*|subscription)\b/,
  /\b(pr[eé]stamos?|loans?|hipotecas?|deuda|cuotas?|metas?|goals?|ahorro|progress)\b/,
  /\b(hora\w*|hours?|stores?|tiendas?|average\s+daily)\b/,
];

/**
 * Domain nouns that a planning request is allowed to contain. On their own
 * they are the data planner's, but "help me plan my workout week" is coaching.
 */
const SOFT_ANALYTICAL: RegExp[] = [
  /\b(workout|workouts|entrenamiento\w*|exercise|ejercicio|training|sesiones|sessions?|fitness)\b/,
  /\b(weight|peso|weigh|steps|pasos|zancadas)\b/,
  /\b(salud|health|tracker|trackers|medical|symptoms|s[íi]ntomas)\b/,
];

/**
 * Giving up is the one planning-shaped phrase that is *not* a plan. Checked
 * before the planning markers so "I want to quit" coaches instead of answering
 * with a workout suggestion.
 */
const DECLINE: RegExp[] = [
  /\b(want\s+to\s+(?:quit|give\s+up|stop)|i'?d\s+rather\s+not|can'?t\s+be\s+bothered)\b/,
  /\b(quiero\s+(?:dejarlo|abandonar|renunciar)|me\s+apetecer[ií]a\s+dejarlo|no\s+me\s+apetece)\b/,
];

const PLANNING: RegExp[] = [
  /\b(want|wanna|would\s+like|i'?d\s+like|need)\s+to\b/,
  /\b(i\s+want|i'?d\s+like|me\s+gustar[ií]a|quiero|querr[ií]a|necesito|me\s+apetece)\b/,
  /\b(help\s+me|ay[uú]dame|orienta[me]|ases[oó]ra|coach|entrena\w*)\b/,
  /\b(plan|planea|plane[ar]|organi[sz]e|organiza|programa|agenda|rutina)\b/,
  /\b(what\s+should\s+i|what\s+do\s+i|qu[eé]\s+deber[ií]a|qu[eé]\s+hago|c[oó]mo\s+me\s+organizo)\b/,
  /\b(what\s+can\s+i\s+(?:eat|do)|qu[eé]\s+(?:puedo|me\s+puedo)\s+(?:comer|hacer))\b/,
];

type Rule = {
  kind: ConversationalIntentKind;
  weight: number;
  match: RegExp;
  /** Extra conditions the pattern alone cannot express. */
  when?: (normalized: string, ctx: ConversationalContext) => boolean;
};

/** Hour of day that makes "how was today" a review rather than small talk. */
const EVENING_HOURS = new Set([17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3]);

const RULES: Rule[] = [
  {
    kind: 'howAreYou',
    weight: 11,
    match: /\b(how\s+are\s+you|how'?s\s+it\s+going|how\s+have\s+you\s+been|you\s+ok(?:ay)?|c[oó]mo\s+est[aá]s|c[oó]mo\s+vas|qu[eé]\s+tal|todo\s+bien)\b/,
  },
  {
    kind: 'capabilities',
    weight: 11,
    match: /\b(what\s+can\s+(?:you|i)\s+(?:do|ask|say)|what\s+do\s+you\s+know|help\s+me\s+use|how\s+do\s+i\s+use|qu[eé]\s+(?:puedes|sabes|se)\s+(?:hacer|preguntar)|para\s+qu[eé]\s+sirves|c[oó]mo\s+funcionas|qu[eé]\s+sabes\s+leer)\b/,
  },
  {
    kind: 'greeting',
    weight: 10,
    match: /^\s*(hi|hey|hello|good\s+(?:morning|afternoon|evening)|morning|buenas|hola|hey\s+there|qu[eé]\s+tal|buenos\s+d[ií]as|buenas\s+tardes)\b/,
    // "hi" at the end of a long sentence is a filler, not an opener.
    when: (normalized) => normalized.split(' ').length <= 8,
  },
  {
    kind: 'motivation',
    weight: 10,
    match: /\b(i\s+(?:feel|am|'m)\s+(?:tired|exhausted|burnt\s*out|lazy|low|motivated|great|awful|terrible)|me\s+siento\s+(?:cansad\w*|agotad\w*|masaclad\w*|sin\s+fuerzas|con\s+fuerzas|sin\s+energ[ií]a|bien|mal)|estoy\s+(?:cansad\w*|agotad\w*|sin\s+ganas|desmotivad\w*|bien|mal))\b/,
  },
  {
    kind: 'motivation',
    weight: 9,
    match: /\b(my\s+(?:knee|back|shoulder|leg|foot|neck|hip|ankle|elbow|wrist|hand)s?\s+(?:hurts?|ache|aches)|me\s+duele\s+(?:la|el)\s+\w+|tengo\s+dolor|motivation|ganas\s+de\s+empezar|no\s+me\s+motiv\w+)\b/,
  },
  {
    kind: 'reflection',
    weight: 9,
    match: /\b(how\s+was\s+my\s+day|how\s+did\s+(?:i|today)\s+do|review\s+my\s+(?:day|week)|end\s+of\s+day|c[oó]mo\s+(?:ha|me)\s+ido\s+(?:el\s+d[ií]a|mi\s+d[ií]a)|qu[eé]\s+tal\s+(?:mi\s+d[ií]a|el\s+d[ií]a)|c[oó]mo\s+ha\s+ido\s+mi\s+d[ií]a|resumen\s+del\s+d[ií]a|cierre\s+del\s+d[ií]a|repaso\s+del\s+d[ií]a|qu[eé]\s+he\s+hecho\s+hoy)\b/,
  },
  {
    // A bare mention of the day is only a review late in it; at 09:00 it is a
    // question about the data, and the analytical veto above already answered
    // that case. The injected clock is what makes the two differ.
    kind: 'reflection',
    weight: 6,
    match: /\b(today|this\s+day|el\s+d[ií]a|hoy)\b/,
    when: (normalized, ctx) =>
      EVENING_HOURS.has(ctx.now.getUTCHours()) && normalized.split(' ').length <= 6,
  },
  {
    kind: 'affirmation',
    weight: 7,
    // Tolerates a leading inverted mark, so the Spanish "¿…?" / "¡…!" phrasing
    // the chips actually advertise reaches the keywords.
    match: /^\s*[¡¿!\s]*(thanks?|thank\s+you|ty|cheers|gracias|muchas\s+gracias|perfect|perfecto|genial|excelente|awesome|great|nice|ok|okay|vale|de\s+acuerdo|hecho|done|listo|entendido|got\s+it)\b/,
  },
];

/** A self-disclosure with no question and no data signal is small talk. */
const SELF_DISCLOSURE =
  /\b(i\s+(?:am|'m|was|have|had|just|did|ate|drank|feel|felt|think|got)\b|me\s+siento|estoy|acabo\s+de|ayer\s+\w+|he\s+\w+|ya\s+\w+)\b/;

// ── Slot extraction ───────────────────────────────────────────────────────────

/**
 * Order matters: the more specific activity wins, so "lift weights at the gym"
 * resolves to strength and not to a generic gym session.
 */
const ACTIVITY_PATTERNS: Record<ActivitySlot, RegExp> = {
  strength: /\b(strength|weights?|lifting|powerlifting|pesas|fuerza|musculaci[oó]n)\b/,
  gym: /\b(gym|gimnasio|health\s+club)\b/,
  run: /\b(run|running|jog|jogging|trotar|correr|carrera|runners?)\b/,
  walk: /\b(walk|walking|stroll|caminar|caminata|paseo|pasear)\b/,
  bike: /\b(bike|biking|cycling|cycle|bici|bicicleta|ciclismo)\b/,
  swim: /\b(swim|swimming|pool|nataci[oó]n|nadar)\b/,
  yoga: /\b(yoga|pilates)\b/,
  hiit: /\b(hiit|high\s+intensity|cardio|intervalos)\b/,
  stretch: /\b(stretch|stretching|mobility|estirar|flexibilidad|calistenia)\b/,
  sport: /\b(sport|sports|f[uú]tbol|football|soccer|tenis|padel|basket|baloncesto|tennis|deporte)\b/,
  other: /\b(work\s?outs?|workout|workouts|entrenamiento\w*|entrenar|training|exercise|ejercicio|fitness)\b/,
};

const ACTIVITY_ORDER: (ActivitySlot | 'other')[] = [
  'strength',
  'gym',
  'run',
  'walk',
  'bike',
  'swim',
  'yoga',
  'hiit',
  'stretch',
  'sport',
  'other',
];

const MOOD_PATTERNS: [string, RegExp][] = [
  ['quit', /\b(quit|give\s+up|dejarlo|abandonar|renunciar)\b/],
  ['pain', /\b(hurts?|ache|aching|pain|dolor|duele|muele|mejilla)\b/],
  ['tired', /\b(tired|exhausted|burnt\s*out|cansad\w*|agotad\w*|sin\s+energ[ií]a|wrecked)\b/],
  ['low', /\b(no\s+motivation|desmotivad\w*|sin\s+ganas|low|faded|ap[aá]tico\w*|underwhelmed)\b/],
  ['stressed', /\b(stressed|stress|anxious|anxiety|preocupad\w*|worried|agobiad\w*|nervios\w*)\b/],
  ['good', /\b(motivated|motivad\w*|energized|great|fantastic|awesome|incre[ií]ble|animad\w*|genial)\b/],
];

const DOMAIN_PATTERNS: [ConversationalDomain, RegExp][] = [
  ['fitness', /\b(work\s?outs?|workout|workouts|entrenamiento\w*|entrenar|exercise|ejercicio|training|sesiones|sessions?|gym|gimnasio|fuerza|pesas|cardio|run|walk|bike|swim|yoga|hiit|correr|caminar|deporte)\b/],  ['finance', /\b(money|spend|spending|budget|save|saving|eats?|food|meal|meals|grocery|groceries|dinner|lunch|breakfast|comprar|comida|comer|desayuno|comida|cena|almuerzo|gasto|ahorrar|presupuesto|dinero|tienda)\b/],
  ['health', /\b(sleep|sleeping|weight|steps|rest|recovery|health|water|dolor|peso|pasos|dormir|descanso|salud)\b/],
];

const BODY_PART_PATTERNS: [string, RegExp][] = [
  ['knee', /\b(knee|rodilla)\b/],
  ['shoulder', /\b(shoulder|hombro)\b/],
  ['back', /\b(back|espalda|lumbar)\b/],
  ['neck', /\b(neck|cuello)\b/],
  ['ankle', /\b(ankle|tortilla|tobillo)\b/],
  ['wrist', /\b(wrist|mu[nñ]eca)\b/],
  ['elbow', /\b(elbow|codo)\b/],
  ['hip', /\b(hip|cadera)\b/],
  ['hand', /\b(hand|mano)\b/],
  ['foot', /\b(foot|pie)\b/],
  ['leg', /\b(leg|pierna)\b/],
];

// ── Public API ────────────────────────────────────────────────────────────────

function extractActivity(normalized: string): ActivitySlot | undefined {
  for (const activity of ACTIVITY_ORDER) {
    if (ACTIVITY_PATTERNS[activity].test(normalized)) return activity;
  }
  return undefined;
}

function extractMood(normalized: string): string | undefined {
  for (const [mood, pattern] of MOOD_PATTERNS) {
    if (pattern.test(normalized)) return mood;
  }
  return undefined;
}

function extractDomain(normalized: string, activity?: ActivitySlot): ConversationalDomain | undefined {
  if (activity && activity !== 'other') return 'fitness';
  for (const [domain, pattern] of DOMAIN_PATTERNS) {
    if (pattern.test(normalized)) return domain;
  }
  return undefined;
}

function extractBodyPart(normalized: string): string | undefined {
  for (const [part, pattern] of BODY_PART_PATTERNS) {
    if (pattern.test(normalized)) return part;
  }
  return undefined;
}

function extractSlots(text: string, ctx: ConversationalContext): ConversationalSlots {
  const normalized = text.toLowerCase();
  const activity = extractActivity(normalized);
  const mood = extractMood(normalized);
  const bodyPart = extractBodyPart(normalized);
  const slots: ConversationalSlots = {};

  if (activity) slots.activity = activity;
  if (mood) slots.mood = mood;
  if (bodyPart) slots.bodyPart = bodyPart;
  const domain = extractDomain(normalized, activity);
  if (domain) slots.domain = domain;

  const tomorrow = /\b(tomorrow|ma[nñ]ana)\b/.test(normalized);
  if (tomorrow) {
    slots.timeframe = 'tomorrow';
  } else {
    // The planner owns window parsing, so reuse it rather than a second parser.
    const intent = parseRangeIntent(normalized);
    if (intent) slots.timeframe = resolveRange(intent, ctx.now).label;
  }
  return slots;
}

function scoreOf(weight: number): number {
  return Math.round(Math.min(1, weight / 11) * 100) / 100;
}

/**
 * Classify a turn as conversational, or return `null` to hand it to the data
 * planner. Never throws and never touches storage.
 */
export function detectConversationalIntent(
  text: string,
  ctx: ConversationalContext,
): ConversationalIntent | null {
  const raw = typeof text === 'string' ? text : '';
  const normalized = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) return null;

  const history = ctx.history ?? [];
  const slots = extractSlots(raw, ctx);
  const isHard = HARD_ANALYTICAL.some((pattern) => pattern.test(normalized));
  const isSoft = SOFT_ANALYTICAL.some((pattern) => pattern.test(normalized));
  const isPlanning = PLANNING.some((pattern) => pattern.test(normalized));

  // A follow-up is a continuation of a shared subject, so it is decided before
  // the analytical veto: "and by category?" only makes sense as a refinement.
  if (looksLikeFollowUp(normalized, history)) {
    return { kind: 'followUp', confidence: scoreOf(10), slots, matched: 'followUp' };
  }

  const isDecline = DECLINE.some((pattern) => pattern.test(normalized));
  if (isDecline) {
    return { kind: 'motivation', confidence: scoreOf(10), slots, matched: 'motivation' };
  }

  // Planning wins over a soft domain noun but never over a number.
  if (isPlanning && !isHard) {
    return { kind: 'planRequest', confidence: scoreOf(8), slots, matched: 'planRequest' };
  }

  if (isHard) return null;
  if (isSoft) return null;

  let best: { rule: Rule; weight: number } | null = null;
  for (const rule of RULES) {
    if (!rule.match.test(normalized)) continue;
    if (rule.when && !rule.when(normalized, ctx)) continue;
    // Strictly greater weight wins, so a later rule of equal weight — the table
    // runs generic → specific — beats the one before it.
    if (best && rule.weight < best.weight) continue;
    best = { rule, weight: rule.weight };
  }

  if (best) {
    return {
      kind: best.rule.kind,
      confidence: scoreOf(best.weight),
      slots,
      matched: best.rule.kind,
    };
  }

  // A self-disclosure with no question and no data signal has nothing to chart,
  // so talk rather than guess.
  if (!normalized.includes('?') && SELF_DISCLOSURE.test(normalized)) {
    return { kind: 'smallTalk', confidence: scoreOf(4), slots, matched: 'selfDisclosure' };
  }

  return null;
}

/**
 * Canonical tag for a body part mentioned in either language, so a note tagged
 * `knee` is found by a turn that says "rodilla". Returns `null` for words that
 * are not body parts.
 */
export function bodyPartTag(word: string): string | null {
  const normalized = word.toLowerCase().trim();
  return BODY_PART_PATTERNS.find(([, pattern]) => pattern.test(normalized))?.[0] ?? null;
}

/**
 * A note worth keeping from this turn, or `null`.
 *
 * Only things the user volunteered about their body or their state are stored:
 * health facts and constraints ("my knee hurts"). Everything else is
 * reconstructible from the data, and storing it would only risk going stale.
 * The text is the user's own words, truncated by the store, never a paraphrase.
 */
export function noteFromIntent(text: string, intent: ConversationalIntent): NoteSeed | null {
  const { bodyPart, mood, activity } = intent.slots;
  if (!bodyPart && !mood) return null;

  const tags = [bodyPart, mood, activity].filter((tag): tag is string => !!tag);
  return {
    text,
    kind: bodyPart || mood === 'pain' ? 'health' : 'constraint',
    tags,
  };
}

/** Exposed for suggestion chips and for tests. */
export function listConversationalIntents(): { kind: ConversationalIntentKind; example: string }[] {
  return [
    { kind: 'greeting', example: t('ai_gen.example.greeting') },
    { kind: 'planRequest', example: t('ai_gen.example.planRequest') },
    { kind: 'motivation', example: t('ai_gen.example.motivation') },
    { kind: 'reflection', example: t('ai_gen.example.reflection') },
    { kind: 'howAreYou', example: t('ai_gen.example.howAreYou') },
    { kind: 'capabilities', example: t('ai_gen.example.capabilities') },
    { kind: 'affirmation', example: t('ai_gen.example.affirmation') },
    { kind: 'followUp', example: t('ai_gen.example.followUp') },
  ];
}
