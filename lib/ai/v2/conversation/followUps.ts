/**
 * Multi-turn context resolution.
 *
 * A conversation rarely restates the subject: "and by category?", "what about
 * last month?". Answering those from scratch throws away a query that already
 * worked, so this module resolves a short turn *against the previous one* and,
 * where that is safe, returns the previous SQL with the change applied. Where it
 * is not safe (the previous query has no `finance_categories` join and the user
 * asked for a category breakdown) it returns no SQL at all rather than inventing
 * one — the caller then re-plans from `resolvedQuestion`.
 *
 * Every transform is a text substitution on SQL the guard already accepted and
 * that is re-checked by the guard on the way out, so a wrong substitution
 * surfaces as a guard refusal, never as a leak.
 *
 * Pure, and the only imports are the planner's own time-window parser.
 */
import { parseRangeIntent, resolveRange, type RangeIntent } from '../planner/timeWindow';

export type ConversationTurn = {
  question: string;
  answer?: string;
  /** The guarded SQL that produced the answer, when the turn had a view. */
  sql?: string;
  /** The planner intent that matched, e.g. `spendByCategory`. */
  intentKind?: string;
};

export type FollowUpResolution = {
  /** The question the caller should plan from, with the new clause applied. */
  resolvedQuestion: string;
  /** The previous SQL, transformed. Absent when no safe reuse exists. */
  reusedSql?: string;
  /** Names of the transforms that were actually applied to SQL, in order. */
  appliedTransforms: string[];
  /**
   * Names of the changes the turn asked for, whether or not they could be
   * expressed in the previous SQL. Empty for a fresh question. Kept apart from
   * `appliedTransforms` because "and by category?" on a query with no categories
   * join *is* a regrouping — it just has to be re-planned rather than rewritten.
   */
  requestedTransforms: string[];
  /** False when the turn is a fresh question that happens to sit in a conversation. */
  isFollowUp: boolean;
  /** Index into `history` of the turn the SQL came from, or -1. */
  sourceTurnIndex: number;
};

// ── Phrase tables ─────────────────────────────────────────────────────────────

/** Words that point back at something already on screen. */
const ANAPHORA: RegExp[] = [
  /\b(that|those|them|it)\b/,
  /\b(esto|eso|ese|esa|aquello|lo)\b/,
];

/** A turn that opens with a conjunction is a continuation, not a question. */
const CONTINUATION_START: RegExp[] = [
  /^\s*(and|also|and\s+also|but)\b/,
  /^\s*(y|pero|tambi[eé]n|adem[aá]s)\b/,
  /^\s*(what\s+about|qu[eé]\s+(?:pasa\s+con|hay\s+de|tal\s+y\s+como))\b/,
];

/**
 * Phrases that only make sense once a subject exists. Listed separately from
 * the dimension table because they are what *makes* a turn a follow-up rather
 * than a refinement of a shared subject.
 */
const FOLLOW_UP_OPENERS: RegExp[] = [
  ...CONTINUATION_START,
  /\b(and\s+by|and\s+for|and\s+in|and\s+with)\b/,
  /\b(y\s+por|y\s+para|y\s+en|y\s+con)\b/,
  /\bwhat\s+about\b/,
  /\bwhy\b/,
  // No trailing `\\b`: `\b` after an accented vowel never matches in JS.
  /\bpor\s+qu[eé](?![a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1])/,
  /\bqu[eé]\s+(?:hay\s+de|pasa\s+con)\b/,
];

/**
 * Everything a refinement carries that is *not* new subject matter: continuation
 * words, anaphors and function words. Stripped from a turn to find out whether
 * it says anything the transforms have not already said.
 */
const CONTENT_NOISE = [
  /\b(?:and|also|but|y|pero|tambi[eé]n|adem[aá]s|now|ahora|ok|okay|well|pues|then|luego|what\s+about)\b/gi,
  /\b(?:and\s+by|and\s+for|and\s+in|and\s+with|y\s+por|y\s+para|y\s+en|y\s+con)\b/gi,
  /\b(?:that|those|them|it|esto|eso|ese|esa|aquello|lo|this|these)\b/gi,
  /\b(?:is|are|was|were|be|been|do|does|did|so|he|she|hay|est[aá]|est[aá]n|qu[eé])\b/gi,
  /\b(?:the|this|that|these|those|my|your|mis|tus|el|la|los|las|un|una|de|of|a|an)\b/gi,
];

/**
 * Dimensions a previous query can be regrouped by, with the SQL they need. A
 * dimension is only applied when the previous SQL already has that column or
 * join, because a breakdown needs a join the earlier query may never have made.
 */
type DimensionRule = {
  name: string;
  match: RegExp;
  /** Column the previous query must already mention for the swap to be legal. */
  requiresColumn?: string;
  /** Join the previous query must already have, for name-based dimensions. */
  requiresTable?: string;
  /** The grouping this rule installs. */
  to: string;
  /** What that grouping looks like in SQL; when present the swap is a no-op. */
  already: RegExp;
  /** Any `GROUP BY <expr>`. */
  from: RegExp;
  /** Label used in `resolvedQuestion`. */
  phrase: string;
};

const ANY_GROUPING = /\bGROUP\s+BY\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*\([^()]*\))?/gi;
const ANY_GROUPING_NOT_DAY = /\bGROUP\s+BY\s+(?!day_key\b)[A-Za-z_][A-Za-z0-9_]*(?:\s*\([^()]*\))?/gi;

const DIMENSION_RULES: DimensionRule[] = [
  {
    name: 'byCategory',
    match: /\b(?:by\s+category|por\s+categor[ií]a|categor[ií]a\s+a\s+categor[ií]a)\b/,
    requiresTable: 'finance_categories',
    to: 'GROUP BY category',
    already: /\bGROUP\s+BY\s+category\b/i,
    from: ANY_GROUPING,
    phrase: 'by category',
  },
  {
    name: 'byStore',
    match: /\b(?:by\s+store|por\s+tienda|en\s+qu[eé]\s+tienda|supermercad\w*)\b/,
    requiresTable: 'finance_stores',
    to: 'GROUP BY store',
    already: /\bGROUP\s+BY\s+store\b/i,
    from: ANY_GROUPING,
    phrase: 'by store',
  },
  {
    name: 'byDay',
    match: /\b(?:by\s+day|por\s+d[ií]a|diar\w+|daily)\b/,
    requiresColumn: 'day_key',
    to: 'GROUP BY day_key',
    already: /\bGROUP\s+BY\s+day_key\b/i,
    from: ANY_GROUPING_NOT_DAY,
    phrase: 'by day',
  },
  {
    name: 'byMonth',
    match: /\b(?:by\s+month|por\s+mes|mensual\w*)\b/,
    requiresColumn: 'day_key',
    to: 'GROUP BY substr(day_key, 1, 7)',
    already: /\bGROUP\s+BY\s+substr\(\s*day_key\s*,\s*1\s*,\s*7\s*\)/i,
    from: ANY_GROUPING,
    phrase: 'by month',
  },
];

/**
 * A bare regrouping is a continuation on its own. After a spending trend,
 * "by category" or "por mes" can only mean "regroup that", and dropping the
 * connective is how people actually type it. The subject-word veto in
 * `looksLikeFollowUp` still refuses a turn that names new subject matter
 * ("show my spending by category"), so this only fires on its own.
 */
const DIMENSION_OPENERS: RegExp[] = DIMENSION_RULES.map((rule) => rule.match);

/**
 * Every range phrase the planner understands, as a removable span. Mirrors
 * `parseRangeIntent` so a resolved question is never left with two windows.
 */
const RANGE_PHRASE =
  /\b(?:last|past|previous|ultimos?|ultimas?)\s+(?:\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:dias?|days?)\b|\b(?:last|past|previous)\s+(?:week|semana|month|mes|year|ano|a[nñ]o|quarter|trimestre)\b|\b(?:this|este|esta|ultimo|ultima|pasado|pasada)\s+(?:week|semana|month|mes|year|ano|a[nñ]o|quarter|trimestre)\b|\btoday\b|\bhoy\b|\byesterday\b|\bayer\b|\b(?:this|esta)\s+year\b|\bthis\s+day\b|\ball\s+time\b|\bhist[oó]rico\b/gi;

const TOP_N_PHRASE =
  /\b(?:top|first|los|las)\s+(\d{1,2})\b|\bprimeros?\s+(\d{1,2})\b/i;

/** Clause the follow-up contributes, with pronouns and connectives removed. */
const CLAUSE_NOISE =
  /^\s*(?:and|also|but|but\s+also|y|pero|tambi[eé]n|adem[aá]s|now|ahora|ok|okay|well|pues|then|luego|qu[eé]|que)\b\s*/i;

// ── Pure helpers ──────────────────────────────────────────────────────────────

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Drop the punctuation a removed clause leaves orphaned.
 *
 * Stripping "this week" out of "how much did I spend this week?" leaves the
 * question mark behind, so the composed question reads "how much did I spend ?
 * by category" — and it is quoted back to the user in the follow-up ack. A real
 * question mark is never followed by whitespace, so only orphaned ones go.
 */
function tidyQuestion(text: string): string {
  return clean(
    text
      .replace(/\s+([?!,;:])(?=\s|$)/g, '')
      .replace(/[?!,;:\s]+$/, ''),
  );
}

/** The planner's range for a text, or `null` when it carries no window. */
function rangeIntentOf(text: string): RangeIntent | null {
  return parseRangeIntent(text);
}

function stripRangePhrase(text: string): string {
  return clean(text.replace(RANGE_PHRASE, ' '));
}

function stripClauseNoise(text: string): string {
  let out = text;
  // Repeat: "and what about that" stacks more than one connective.
  for (let i = 0; i < 4; i += 1) {
    const next = out.replace(CLAUSE_NOISE, '').replace(/^\s*(?:and|and\s+also|y)\b\s*/i, '');
    if (next === out) break;
    out = next;
  }
  return clean(out).replace(/[?!,]+$/, '').trim();
}

/**
 * The part of a turn that is genuinely new subject matter once the window,
 * dimension and count have been taken out. Empty means "the transforms already
 * said everything", so nothing is appended to the previous question.
 */
function leftoverClause(text: string): string {
  let out = stripRangePhrase(text).replace(TOP_N_PHRASE, ' ');
  for (const pattern of CONTENT_NOISE) out = out.replace(pattern, ' ');
  out = stripClauseNoise(out);
  out = out.replace(/[0-9]+/g, ' ');
  return clean(out).replace(/[?!,;:]+\s*$/, '').trim();
}

function topNOf(text: string): number | null {
  const match = TOP_N_PHRASE.exec(text);
  if (!match) return null;
  const raw = match[1] ?? match[2];
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 && value <= 50 ? value : null;
}

function dimensionOf(text: string): DimensionRule | null {
  for (const rule of DIMENSION_RULES) {
    if (rule.match.test(text)) return rule;
  }
  return null;
}

function lastTurnWithQuestion(history: ConversationTurn[]): number {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const question = history[i]?.question;
    if (question && question.trim().length > 0) return i;
  }
  return -1;
}

// ── SQL transforms ────────────────────────────────────────────────────────────

/**
 * Swap the date window. Both the planner's shape and a bare pair of day-key
 * literals are handled; a query with neither is left untouched, so the caller
 * re-plans rather than running something half-rewritten.
 */
function applyTimeframe(sql: string, from: string, to: string): string | null {
  const paired =
    /(\bday_key\s*>=\s*')(\d{4}-\d{2}-\d{2})('\s*(?:AND|and)\s*day_key\s*<\s*')(\d{4}-\d{2}-\d{2})(')/i.exec(
      sql,
    );
  if (paired) {
    return sql.replace(paired[0], `${paired[1]}${from}${paired[3]}${to}${paired[5]}`);
  }

  const bounds = [...sql.matchAll(/'(\d{4}-\d{2}-\d{2})'/g)];
  if (bounds.length >= 2) {
    const start = bounds[0];
    const end = bounds[1];
    return `${sql.slice(0, start.index)}'${from}'${sql.slice(
      start.index! + start[0].length,
      end.index,
    )}'${to}'${sql.slice(end.index! + end[0].length)}`;
  }
  return null;
}

function applyDimension(sql: string, rule: DimensionRule): string | null {
  if (rule.requiresTable && !new RegExp(`\\b${rule.requiresTable}\\b`, 'i').test(sql)) return null;
  if (rule.requiresColumn && !new RegExp(`\\b${rule.requiresColumn}\\b`, 'i').test(sql)) return null;
  if (!/\bGROUP\s+BY\b/i.test(sql)) return null;
  // Already grouped the requested way: reusing the query unchanged is correct.
  if (rule.already.test(sql)) return sql;
  rule.from.lastIndex = 0;
  if (!rule.from.test(sql)) return null;
  rule.from.lastIndex = 0;
  return sql.replace(rule.from, rule.to);
}

/**
 * Tighten a ranked query. `LIMIT n` on a query with no `ORDER BY … DESC` would
 * answer "the first n rows", not "the top n", so that case is refused instead.
 */
function applyTopN(sql: string, n: number): string | null {
  if (!/\bORDER\s+BY\b[\s\S]*?\bDESC\b/i.test(sql)) return null;
  if (/\bLIMIT\s+\d+\b/i.test(sql)) return sql.replace(/\bLIMIT\s+\d+\b/i, `LIMIT ${n}`);
  return `${sql.replace(/;+\s*$/, '')} LIMIT ${n}`;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Cheap shape test: does this turn read as a continuation?
 *
 * Used by the conversational detector to route the turn, and by
 * `resolveFollowUp` to decide whether a transform is even warranted. A turn with
 * a fresh analytical subject is never a follow-up, so "why did my spending go
 * up" is re-planned instead of quietly inheriting the previous window.
 */
/** Longest turn read as a refinement of the previous one. */
export const FOLLOW_UP_MAX_WORDS = 12;

export function looksLikeFollowUp(text: string, history: ConversationTurn[]): boolean {
  if (!Array.isArray(history) || history.length === 0) return false;
  const normalized = clean(text.toLowerCase());
  if (normalized.length === 0) return false;
  // A long turn is a new question, whatever else it contains.
  if (normalized.split(' ').length > FOLLOW_UP_MAX_WORDS) return false;

  const opener =
    FOLLOW_UP_OPENERS.some((pattern) => pattern.test(normalized)) ||
    DIMENSION_OPENERS.some((pattern) => pattern.test(normalized));
  const anaphor = ANAPHORA.some((pattern) => pattern.test(normalized));
  if (!opener && !anaphor) return false;

  // Refinements and windows are expected in a follow-up; a *subject* is not.
  const residual = stripRangePhrase(normalized)
    .replace(TOP_N_PHRASE, ' ')
    .replace(/\b(?:por\s+d[ií]a|by\s+day|por\s+mes|by\s+month|por\s+semana|by\s+week|por\s+categor[ií]a|by\s+category|por\s+tienda|by\s+store|por\s+cuenta|by\s+account)\b/g, ' ')
    .replace(/\b(?:el|la|los|las|my|of|de|the)\b/g, ' ');

  const SUBJECT_WORDS =
    /\b(spend|spending|spent|steps|weight|peso|gasto|gastar|ingresos?|income|saldo|balance|cuenta|account|presupuesto|budget|recurrente|subscription|debt|loans?|metas?|goals?|workouts?|entrenamientos?|sesiones?|sessions?|salud|health|salaries|salario)\b/;

  return !SUBJECT_WORDS.test(residual);
}

/**
 * Resolve a short turn against the conversation.
 *
 * Always returns something the caller can plan from: with history, the subject
 * is inherited from the previous question and only the new clause is added, so
 * the deterministic planner sees a question it already knows how to answer.
 */
export function resolveFollowUp(
  text: string,
  history: ConversationTurn[] = [],
  now: Date = new Date(),
): FollowUpResolution {
  const turns = Array.isArray(history) ? history : [];
  // The subject is the newest question. Its SQL — and only its SQL — is
  // reusable: an older query would answer a different question.
  const sourceIndex = lastTurnWithQuestion(turns);

  if (sourceIndex < 0) {
    return {
      resolvedQuestion: clean(text),
      isFollowUp: false,
      sourceTurnIndex: -1,
      appliedTransforms: [],
      requestedTransforms: [],
    };
  }

  const previousQuestion = clean(turns[sourceIndex]?.question ?? '');
  // Kept verbatim: whitespace in the SQL is the caller's, and the guard
  // re-validates it on the way out.
  const previousSql = (turns[sourceIndex]?.sql ?? '').trim();

  const isFollowUp = looksLikeFollowUp(text, turns);
  const dimension = dimensionOf(text);
  // "and by month?" is a regrouping, not a window: the dimension phrase has to
  // go before the window is parsed, or "month" would read as "this month".
  const withoutDimension = dimension ? clean(text.replace(dimension.match, ' ')) : text;
  const rangeIntent = rangeIntentOf(withoutDimension);
  const topN = topNOf(text);

  // Standalone analytical turn: nothing to inherit, hand it back untouched.
  if (!isFollowUp && !rangeIntent && !dimension && topN === null) {
    return {
      resolvedQuestion: clean(text),
      isFollowUp: false,
      sourceTurnIndex: -1,
      appliedTransforms: [],
      requestedTransforms: [],
    };
  }

  let base = stripRangePhrase(previousQuestion);
  const appliedTransforms: string[] = [];
  const requested: string[] = [];

  if (rangeIntent) {
    base = clean(`${stripRangePhrase(base)} ${resolveRange(rangeIntent, now).label}`);
    appliedTransforms.push('timeframe');
    requested.push('timeframe');
  }
  if (dimension) {
    base = clean(`${base} ${dimension.phrase}`);
    appliedTransforms.push(dimension.name);
    requested.push(dimension.name);
  }
  if (topN !== null) {
    base = clean(`${base} top ${topN}`);
    appliedTransforms.push('topN');
    requested.push('topN');
  }

  // What the turn adds beyond the transforms is the only part worth keeping.
  const leftover = leftoverClause(withoutDimension);
  const resolvedQuestion = tidyQuestion(
    leftover.length === 0 || base.toLowerCase().includes(leftover.toLowerCase())
      ? base
      : `${base} ${leftover}`,
  );

  // Reuse the previous SQL only when every requested transform is expressible in
  // it. A partial rewrite would answer a different question than the one asked.
  if (previousSql) {
    let sql = previousSql;
    let reusable = true;

    if (rangeIntent) {
      const range = resolveRange(rangeIntent, now);
      const swapped = applyTimeframe(sql, range.from, range.to);
      if (!swapped) reusable = false;
      else sql = swapped;
    }

    if (reusable && dimension) {
      const regrouped = applyDimension(sql, dimension);
      if (!regrouped) reusable = false;
      else sql = regrouped;
    }

    if (reusable && topN !== null) {
      const limited = applyTopN(sql, topN);
      if (!limited) reusable = false;
      else sql = limited;
    }

    if (reusable) {
      return {
        resolvedQuestion,
        reusedSql: sql,
        appliedTransforms: appliedTransforms.length > 0 ? appliedTransforms : ['reuseQuery'],
        requestedTransforms: requested.length > 0 ? requested : ['reuseQuery'],
        isFollowUp,
        sourceTurnIndex: sourceIndex,
      };
    }
  }

  return {
    resolvedQuestion,
    isFollowUp,
    sourceTurnIndex: -1,
    appliedTransforms: [],
    requestedTransforms: requested,
  };
}
