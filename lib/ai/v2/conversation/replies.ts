/**
 * Coach replies.
 *
 * The rule that shapes this file: a number may only appear in a reply if it is in
 * the profile. There is no fallback arithmetic and no "typical adult" constants
 * — if the profile is empty the reply says so and asks instead of guessing. The
 * only suggested figure is the session length in a *plan*, and it is seeded from
 * the user's own average whenever one exists.
 *
 * A provider may rephrase a finished draft, but it may not introduce a figure the
 * draft did not already contain, and it never sees the user's stored notes: those
 * stay on the device even when a remote endpoint is configured. Any provider
 * failure falls back to the deterministic text, which is the same path the app
 * takes with no model installed at all.
 */
import { getLocale, t } from '@/i18n';
import type {
  ConversationalIntent,
  ConversationalSlots,
} from './intents';
import type { Note, ProfileFactKey, UserProfile } from './memory';
import { hasFact, isEmptyProfile, noteMatchesTags } from './memory';

export type CoachReply = {
  /** 1–3 sentences, ready to render. */
  text: string;
  source: 'rules' | 'model';
  /** Fact keys whose values are actually cited in `text`. */
  facts: ProfileFactKey[];
  /** Carried through for follow-ups: the question the caller should plan from. */
  resolvedQuestion?: string;
};

export type ReplyProvider = {
  id?: string;
  available?: boolean;
  /**
   * Rephrase a finished draft. Receives the draft and the already-formatted fact
   * sentences — never the raw note text.
   */
  phrase?: (input: { draft: string; facts: string[] }) => Promise<string | null>;
};

/**
 * Suggested session length when the user has no logged session to average.
 * It is a proposal in a plan, not a claim about their training, and it is the
 * only number in this module that is not read from the profile.
 */
export const FALLBACK_SESSION_MINUTES = 30;

// ── Formatting ────────────────────────────────────────────────────────────────

const numberLocale = (): string => (getLocale() === 'en' ? 'en-GB' : 'es-ES');

/**
 * `t()` has no plural support and both locales agree on the singular, so a
 * `key_one` sibling is the whole mechanism. Count-carrying copy must go through
 * here or "1 sessions" reaches the user.
 */
function tCount(key: string, count: number, vars: Record<string, string | number> = {}): string {
  return t(count === 1 ? `${key}_one` : key, { ...vars, count });
}

function fmtInt(value: number): string {
  return new Intl.NumberFormat(numberLocale(), { maximumFractionDigits: 0 }).format(value);
}

function fmtMoney(value: number): string {
  return new Intl.NumberFormat(numberLocale(), {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
}

function fmtDecimal(value: number): string {
  return new Intl.NumberFormat(numberLocale(), { maximumFractionDigits: 1 }).format(value);
}

function fmtPercent(ratio: number): string {
  return `${new Intl.NumberFormat(numberLocale(), { maximumFractionDigits: 0 }).format(ratio * 100)}%`;
}

function fmtSigned(value: number): string {
  const magnitude = fmtDecimal(Math.abs(value));
  return value < 0 ? `-${magnitude}` : `+${magnitude}`;
}

function sentence(...parts: (string | null | undefined)[]): string {
  return parts
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map((part) => part.trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}

// ── Notes ─────────────────────────────────────────────────────────────────────

/**
 * The note this turn is actually about: a tag match on the body part, the mood
 * or the activity, newest first. Tag matching keeps the lookup language-neutral
 * ("rodilla" is tagged `knee`).
 */
function relevantNote(intent: ConversationalIntent, notes: Note[]): Note | null {
  const { bodyPart, mood, activity } = intent.slots;
  const wanted = [bodyPart, mood, activity].filter((tag): tag is string => !!tag);
  if (wanted.length === 0) return null;
  return notes.find((note) => noteMatchesTags(note, wanted)) ?? null;
}

/** Quoted back to the user, trimmed to a readable clause. */
function quoteNote(note: Note): string {
  const text = note.text.replace(/[.!?]+$/, '').trim();
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
}

// ── Number guard for the model path ───────────────────────────────────────────

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, hundred: 100,
};

const NUMBER_WORD_PATTERN =
  /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|hundred)\b/g;

/**
 * Every figure in `text`, normalised to a comparable form: group separators and
 * spaces dropped, decimals kept, and spelled-out numbers counted as figures — a
 * model must not get away with "forty" where the draft said "37".
 */
function figuresIn(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(/\d[\d.,\s\u00a0]*/g)) {
    // Trailing separators come from the end of the sentence, not the number.
    const figure = match[0].replace(/[,\s\u00a0]/g, '').replace(/[.,]+$/, '');
    if (figure.length > 0) found.add(figure);
  }
  for (const match of text.toLowerCase().matchAll(NUMBER_WORD_PATTERN)) {
    found.add(String(NUMBER_WORDS[match[1]] ?? match[1]));
  }
  return found;
}

/** True when `candidate` states a figure the draft never had. */
export function introducesNewFigures(draft: string, candidate: string): boolean {
  const allowed = figuresIn(draft);
  for (const figure of figuresIn(candidate)) {
    if (figure.length === 0) continue;
    if (!allowed.has(figure)) return true;
  }
  return false;
}

// ── Deterministic drafts ──────────────────────────────────────────────────────

type Draft = { text: string; facts: ProfileFactKey[]; resolvedQuestion?: string; usesNote: boolean };

function activityWord(slots: ConversationalSlots): string {
  const key = slots.activity ?? 'other';
  return t(`ai.coach.activity_${key}`);
}

function fitnessPlan(intent: ConversationalIntent, profile: UserProfile, note: Note | null): Draft {
  const facts: ProfileFactKey[] = [];
  const { slots } = intent;

  // Seeded from the user's own average whenever they have logged one.
  let minutes = FALLBACK_SESSION_MINUTES;
  if (hasFact(profile, 'avgWorkoutMinutes')) {
    minutes = Math.round(profile.facts.avgWorkoutMinutes ?? FALLBACK_SESSION_MINUTES);
    facts.push('avgWorkoutMinutes');
  }

  const clauses: (string | null)[] = [
    t('ai.coach.plan_fitness', { activity: activityWord(slots), minutes: fmtInt(minutes) }),
  ];

  if (hasFact(profile, 'workoutsLast30Days') && hasFact(profile, 'weekendSessions')) {
    const total = profile.facts.workoutsLast30Days ?? 0;
    const weekend = profile.facts.weekendSessions ?? 0;
    if (total > 0 && weekend > total - weekend) {
      clauses.push(t('ai.coach.plan_weekend', { weekend: fmtInt(weekend), total: fmtInt(total) }));
      facts.push('weekendSessions', 'workoutsLast30Days');
    }
  }

  const wantsStrength = slots.activity === 'strength' || slots.activity === 'gym' || slots.activity === 'other';
  if (wantsStrength && hasFact(profile, 'strengthGapDays')) {
    clauses.push(
      tCount('ai.coach.plan_strength_gap', profile.facts.strengthGapDays ?? 0, {
        days: fmtInt(profile.facts.strengthGapDays ?? 0),
      }),
    );
    facts.push('strengthGapDays');
  }

  if (note) {
    clauses.push(t('ai.coach.plan_with_note', { note: quoteNote(note) }));
  }

  return { text: sentence(...clauses), facts, usesNote: !!note };
}

function financePlan(profile: UserProfile): Draft {
  if (hasFact(profile, 'topCategory') && hasFact(profile, 'topCategoryShare')) {
    return {
      text: t('ai.coach.plan_finance', {
        category: profile.facts.topCategory ?? '',
        share: fmtPercent(profile.facts.topCategoryShare ?? 0),
      }),
      facts: ['topCategory', 'topCategoryShare'],
      usesNote: false,
    };
  }
  return { text: t('ai.coach.plan_finance_cold'), facts: [], usesNote: false };
}

function healthPlan(profile: UserProfile): Draft {
  if (hasFact(profile, 'avgSteps')) {
    return {
      text: t('ai.coach.plan_health_steps', { steps: fmtInt(profile.facts.avgSteps ?? 0) }),
      facts: ['avgSteps'],
      usesNote: false,
    };
  }
  if (hasFact(profile, 'weightKg') && hasFact(profile, 'weightDeltaKg')) {
    return {
      text: t('ai.coach.plan_health_weight', {
        weight: fmtDecimal(profile.facts.weightKg ?? 0),
        delta: fmtSigned(profile.facts.weightDeltaKg ?? 0),
      }),
      facts: ['weightKg', 'weightDeltaKg'],
      usesNote: false,
    };
  }
  return { text: t('ai.coach.plan_health_cold'), facts: [], usesNote: false };
}

function planDraft(intent: ConversationalIntent, profile: UserProfile, note: Note | null): Draft {
  // The honesty floor: with no data at all, a plan would be invention.
  if (isEmptyProfile(profile)) {
    return { text: t('ai.coach.no_data'), facts: [], usesNote: !!note };
  }

  const { domain, activity } = intent.slots;
  if (domain === 'fitness' || activity) return fitnessPlan(intent, profile, note);
  if (domain === 'finance') return financePlan(profile);
  if (domain === 'health') return healthPlan(profile);
  return { text: t('ai.coach.plan_generic'), facts: [], usesNote: !!note };
}

function motivationDraft(intent: ConversationalIntent, profile: UserProfile, note: Note | null): Draft {
  if (note) {
    return {
      text: t('ai.coach.motivation_with_note', { note: quoteNote(note) }),
      facts: [],
      usesNote: true,
    };
  }

  if (isEmptyProfile(profile)) {
    return { text: t('ai.coach.no_data'), facts: [], usesNote: false };
  }

  if (hasFact(profile, 'workoutsLast30Days') && (profile.facts.workoutsLast30Days ?? 0) === 0) {
    if (hasFact(profile, 'daysSinceLastWorkout')) {
      return {
        text: t('ai.coach.motivation_rest', { days: fmtInt(profile.facts.daysSinceLastWorkout ?? 0) }),
        facts: ['workoutsLast30Days', 'daysSinceLastWorkout'],
        usesNote: false,
      };
    }
  }

  if (hasFact(profile, 'workoutsLast30Days') && (profile.facts.workoutsLast30Days ?? 0) > 0) {
    return {
      text: tCount('ai.coach.motivation_sessions', profile.facts.workoutsLast30Days ?? 0, {
        count: fmtInt(profile.facts.workoutsLast30Days ?? 0),
      }),
      facts: ['workoutsLast30Days'],
      usesNote: false,
    };
  }

  return { text: t('ai.coach.motivation_generic'), facts: [], usesNote: false };
}

function reflectionDraft(profile: UserProfile): Draft {
  const parts: string[] = [];
  const facts: ProfileFactKey[] = [];

  if (hasFact(profile, 'todayWorkouts') && (profile.facts.todayWorkouts ?? 0) > 0) {
    parts.push(
      tCount('ai.coach.reflection_workouts_today', profile.facts.todayWorkouts ?? 0, {
        count: fmtInt(profile.facts.todayWorkouts ?? 0),
      }),
    );
    facts.push('todayWorkouts');
  }
  if (hasFact(profile, 'todaySteps') && (profile.facts.todaySteps ?? 0) > 0) {
    parts.push(t('ai.coach.reflection_steps_today', { steps: fmtInt(profile.facts.todaySteps ?? 0) }));
    facts.push('todaySteps');
  }
  if (hasFact(profile, 'todaySpend') && (profile.facts.todaySpend ?? 0) > 0) {
    parts.push(t('ai.coach.reflection_spend_today', { spend: fmtMoney(profile.facts.todaySpend ?? 0) }));
    facts.push('todaySpend');
  }

  if (parts.length === 0) {
    const encouragement =
      hasFact(profile, 'workoutsLast30Days') && (profile.facts.workoutsLast30Days ?? 0) > 0
        ? tCount('ai.coach.reflection_encouragement', profile.facts.workoutsLast30Days ?? 0, {
            count: fmtInt(profile.facts.workoutsLast30Days ?? 0),
          })
        : null;
    return {
      text: encouragement ?? t('ai.coach.reflection_empty'),
      facts: encouragement ? ['workoutsLast30Days'] : [],
      usesNote: false,
    };
  }

  return {
    text: t('ai.coach.reflection_lead', { summary: parts.join(', ') }),
    facts,
    usesNote: false,
  };
}

/** The deterministic reply, before any model touches it. */
function buildDraft(
  intent: ConversationalIntent,
  profile: UserProfile,
  notes: Note[],
): Draft {
  const note = relevantNote(intent, notes);

  switch (intent.kind) {
    case 'greeting': {
      if (hasFact(profile, 'daysSinceLastWorkout') && (profile.facts.daysSinceLastWorkout ?? 0) > 0) {
        return {
          text: tCount('ai.coach.greeting_gap', profile.facts.daysSinceLastWorkout ?? 0, {
            days: fmtInt(profile.facts.daysSinceLastWorkout ?? 0),
          }),
          facts: ['daysSinceLastWorkout'],
          usesNote: false,
        };
      }
      if (hasFact(profile, 'workoutsLast30Days') && (profile.facts.workoutsLast30Days ?? 0) > 0) {
        return {
          text: tCount('ai.coach.greeting_active', profile.facts.workoutsLast30Days ?? 0, {
            count: fmtInt(profile.facts.workoutsLast30Days ?? 0),
          }),
          facts: ['workoutsLast30Days'],
          usesNote: false,
        };
      }
      return { text: t('ai.coach.greeting_cold'), facts: [], usesNote: false };
    }

    case 'howAreYou': {
      if (hasFact(profile, 'workoutsLast30Days') && (profile.facts.workoutsLast30Days ?? 0) > 0) {
        return {
          text: tCount('ai.coach.how_are_you_with_sessions', profile.facts.workoutsLast30Days ?? 0, {
            count: fmtInt(profile.facts.workoutsLast30Days ?? 0),
          }),
          facts: ['workoutsLast30Days'],
          usesNote: false,
        };
      }
      return { text: t('ai.coach.how_are_you'), facts: [], usesNote: false };
    }

    case 'capabilities':
      return { text: t('ai.coach.capabilities'), facts: [], usesNote: false };

    case 'affirmation':
      return { text: t('ai.coach.affirmation'), facts: [], usesNote: false };

    case 'smallTalk':
      // A disclosure is a coaching turn; a bare pleasantry is not.
      if (note || intent.slots.bodyPart || intent.slots.mood) {
        return motivationDraft(intent, profile, note);
      }
      return { text: t('ai.coach.small_talk'), facts: [], usesNote: false };

    case 'planRequest':
      return planDraft(intent, profile, note);

    case 'motivation':
      return motivationDraft(intent, profile, note);

    case 'reflection':
      return reflectionDraft(profile);

    case 'followUp': {
      const resolvedQuestion = intent.slots.resolvedQuestion;
      return {
        text: resolvedQuestion
          ? t('ai.coach.follow_up_ack', { question: resolvedQuestion })
          : t('ai.coach.follow_up'),
        facts: [],
        usesNote: false,
        ...(resolvedQuestion ? { resolvedQuestion } : {}),
      };
    }

    default:
      return { text: t('ai.coach.small_talk'), facts: [], usesNote: false };
  }
}

/** Longest reply the coach gives, or accepts from a provider. */
export const MAX_REPLY_SENTENCES = 3;

/**
 * Sentences in `text`. A decimal point inside a figure is not a sentence end,
 * which is why the split requires whitespace and a following character.
 */
export function countSentences(text: string): number {
  return text
    .split(/(?<=[.!?])\s+(?=\S)/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0).length;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Compose the coach's reply.
 *
 * Deterministic by default. When a provider is available it may rephrase the
 * finished draft, and its output is accepted only if it introduces no figure the
 * draft did not already have and stays within three sentences; otherwise the
 * draft is returned as-is.
 */
export async function composeReply(
  intent: ConversationalIntent,
  profile: UserProfile,
  notes: Note[] = [],
  provider?: ReplyProvider,
): Promise<CoachReply> {
  const draft = buildDraft(intent, profile, notes);
  const base: CoachReply = {
    text: draft.text,
    source: 'rules',
    facts: draft.facts,
    ...(draft.resolvedQuestion ? { resolvedQuestion: draft.resolvedQuestion } : {}),
  };

  const phrase = provider?.phrase;
  if (typeof phrase !== 'function' || provider?.available === false) return base;
  // A note quote is the user's own words; it never leaves the device.
  if (draft.usesNote) return base;

  let phrased: string | null = null;
  try {
    phrased = await phrase({ draft: draft.text, facts: [...draft.facts] });
  } catch {
    return base;
  }

  const candidate = typeof phrased === 'string' ? phrased.trim() : '';
  if (candidate.length === 0) return base;
  if (countSentences(candidate) > MAX_REPLY_SENTENCES) return base;
  if (introducesNewFigures(draft.text, candidate)) return base;

  return { ...base, text: candidate, source: 'model' };
}
