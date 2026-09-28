/**
 * Planning from the journal.
 *
 * This is the half of the feature the user is actually asking for. A diary that
 * only shows yesterday back to the user is a read-only log; what makes it
 * *memory* is that thirty entries later it can say something the user could not
 * have seen on any single screen: "you have not trained on a Tuesday since
 * August", "your spending has drifted up a fifth since the start of the
 * window", "the last four sessions were the same length".
 *
 * The rules the file obeys, in order of importance:
 *
 *  1. **No claim without a pattern, no pattern without a count.** Every pattern
 *     declares the minimum number of observations it needs, and a window that
 *     does not meet it produces no claim — `insufficient` is an answer.
 *  2. **Every figure is declared and traceable.** Each pattern and suggestion
 *     carries a `figures` map: the numbers its prose actually states. They come
 *     out of the entries' own metrics or the coaching profile, never a
 *     literature value, a goal, or an assumption. `diary.planning.test.ts`
 *     asserts every declared figure is derivable from the input.
 *  3. **Every claim carries its evidence.** `evidence` names the specific days
 *     (or the specific profile fact) the claim rests on, so the user can check
 *     it rather than take it on faith.
 *  4. **The suggestion is a proposal, the claim is a fact.** A prescription may
 *     propose a target derived from the user's own average; it never states that
 *     target as something already measured.
 *
 * The coaching profile (`lib/ai/v2/conversation/memory.ts`) is a *complement*,
 * not the source: it is recomputed live and holds no history, so it widens a
 * claim the entries support (the current baseline) without ever standing in for
 * a pattern the entries do not show.
 */
import { t as tDiary } from '@/i18n';
import type { UserId } from '@/lib/types/branded';
import { buildUserProfile, hasFact, type ProfileFactKey, type UserProfile } from '@/lib/ai/v2/conversation/memory';

import { diaryLocale, formatDiaryMoney, formatDiaryNumber, type DiaryLocale } from './format';
import { isDayKey, type DiaryEntry } from './journal';

// ── Shape ─────────────────────────────────────────────────────────────────────

/**
 * What a claim rests on. `entry` evidence points at a day key; `profile`
 * evidence points at a `ProfileFactKey`. Both are checked by the caller-visible
 * UI, so a claim can be opened up rather than believed.
 */
export type DiaryEvidence = {
  kind: 'entry' | 'profile';
  ref: string;
  label: string;
};

export type DiaryPatternKind =
  | 'spending_drift'
  | 'spending_concentration'
  | 'skipped_weekday'
  | 'training_plateau'
  | 'training_streak'
  | 'quiet_run'
  | 'consistency_streak';

export type DiaryPattern = {
  id: string;
  kind: DiaryPatternKind;
  tone: 'neutral' | 'positive' | 'warning';
  /** The observation itself. Every number in it is in `figures`. */
  claim: string;
  /** The numbers `claim` states, named. Every one is traceable to the input. */
  figures: Record<string, number>;
  /**
   * What the claim is about, when a later stage needs it without re-parsing
   * prose: a category name for a concentration, a Monday-based weekday index
   * for a skipped weekday. `null` when the claim is about the window as a whole.
   */
  subject: string | null;
  weekday: number | null;
  evidence: DiaryEvidence[];
  /** Higher wins when the suggestion has to pick one pattern. */
  priority: number;
};

export type DiarySuggestion = {
  id: string;
  /** Forward-looking, concrete, and labelled as a proposal. */
  text: string;
  /** The first day it applies to, when the claim is calendar-anchored. */
  appliesFrom: string | null;
  basis: DiaryPatternKind | 'consistency';
  figures: Record<string, number>;
  evidence: DiaryEvidence[];
};

export type DiaryPlan = {
  generatedAt: string;
  window: { from: string; to: string; days: number };
  patterns: DiaryPattern[];
  suggestion: DiarySuggestion | null;
  /** Not enough history for an honest claim; the screen says so instead. */
  insufficient: boolean;
  /** Profile facts the plan actually cited, so the UI can show the source. */
  profileUsed: ProfileFactKey[];
};

// ── Minimum evidence, per claim ───────────────────────────────────────────────

/** Below this, no pattern at all — a handful of days is not a habit. */
export const MIN_ENTRIES_FOR_PATTERNS = 6;
/** Both halves of a drift comparison need real spending days. */
const MIN_SPEND_DAYS_PER_HALF = 4;
/** Relative move that counts as a drift rather than noise. */
const DRIFT_RATIO = 0.15;
/** Share of a category that makes it a concentration rather than a large day. */
const CONCENTRATION_SHARE = 0.4;
/** Occurrences of a weekday needed before its absence is a pattern. */
const MIN_WEEKDAY_OCCURRENCES = 4;
/** Fraction of those occurrences that must be blank. */
const WEEKDAY_SKIP_SHARE = 0.6;
/** Workout days needed before two averages can be compared. */
const MIN_WORKOUT_DAYS_FOR_PLATEAU = 6;
/** Within this relative band, two averages are "the same". */
const PLATEAU_BAND = 0.1;
/** Consecutive-day runs worth naming. */
const MIN_STREAK_DAYS = 3;
const MIN_QUIET_DAYS = 5;
/** Evidence rows surfaced per claim. */
const MAX_EVIDENCE = 6;

// ── Small date helpers (UTC, day-key strings) ─────────────────────────────────

const DAY_MS = 86_400_000;

function toUtcMillis(dayKey: string): number {
  return Date.parse(`${dayKey}T00:00:00.000Z`);
}

function fromUtcMillis(millis: number): string {
  return new Date(millis).toISOString().slice(0, 10);
}

function addDays(dayKey: string, days: number): string {
  return fromUtcMillis(toUtcMillis(dayKey) + days * DAY_MS);
}

/** Whole days between two day keys; `null` when either is unusable. */
export function daysBetween(fromDayKey: string, toDayKey: string): number | null {
  if (!isDayKey(fromDayKey) || !isDayKey(toDayKey)) return null;
  return Math.round((toUtcMillis(toDayKey) - toUtcMillis(fromDayKey)) / DAY_MS);
}

/** Monday-based weekday index, matching the app's calendar conventions. */
export function weekdayIndex(dayKey: string): number | null {
  if (!isDayKey(dayKey)) return null;
  const jsDay = new Date(`${dayKey}T00:00:00.000Z`).getUTCDay();
  return (jsDay + 6) % 7;
}

/** The next date on or after `from` falling on `weekday` (Monday-based). */
export function nextWeekday(from: string, weekday: number): string {
  const current = weekdayIndex(from) ?? 0;
  const delta = (weekday - current + 7) % 7;
  return addDays(from, delta);
}

// ── Reading the entries ───────────────────────────────────────────────────────

/** Chronological, oldest first, invalid days dropped. */
function chronological(entries: DiaryEntry[]): DiaryEntry[] {
  return [...entries]
    .filter((entry) => isDayKey(entry?.dayKey))
    .sort((a, b) => (a.dayKey < b.dayKey ? -1 : a.dayKey > b.dayKey ? 1 : 0));
}

function metricOf(entry: DiaryEntry, key: string): number | null {
  const found = entry.metrics.find((metric) => metric.key === key);
  if (!found || !Number.isFinite(found.value)) return null;
  return found.value;
}

const spendOf = (entry: DiaryEntry): number | null => metricOf(entry, 'spend');
const minutesOf = (entry: DiaryEntry): number | null => metricOf(entry, 'workoutMinutes');

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((total, value) => total + value, 0) / values.length) * 100) / 100;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Longest run of consecutive day keys satisfying `hit`, with the run itself. */
function longestRun(dayKeys: string[], hit: (dayKey: string) => boolean): { length: number; days: string[] } {
  let best: string[] = [];
  let current: string[] = [];
  for (const dayKey of dayKeys) {
    if (!hit(dayKey)) {
      if (current.length > best.length) best = current;
      current = [];
      continue;
    }
    // A gap breaks the run even when both ends pass.
    if (current.length > 0) {
      const previous = current[current.length - 1]!;
      if (daysBetween(previous, dayKey) !== 1) {
        if (current.length > best.length) best = current;
        current = [];
      }
    }
    current.push(dayKey);
  }
  if (current.length > best.length) best = current;
  return { length: best.length, days: best };
}

/** Every day in the window, so "no activity" can mean "no day was missing". */
function fullWindow(from: string, to: string): string[] {
  const span = daysBetween(from, to);
  if (span === null || span <= 0) return [];
  const days: string[] = [];
  for (let offset = 0; offset <= span; offset += 1) days.push(addDays(from, offset));
  return days;
}

// ── Evidence helpers ──────────────────────────────────────────────────────────

function entryEvidence(dayKeys: string[], formatter: (dayKey: string) => string): DiaryEvidence[] {
  return dayKeys.slice(-MAX_EVIDENCE).map((dayKey) => ({
    kind: 'entry' as const,
    ref: dayKey,
    label: formatter(dayKey),
  }));
}

function profileEvidence(key: ProfileFactKey, label: string): DiaryEvidence[] {
  return [{ kind: 'profile' as const, ref: key, label }];
}

// ── Patterns ──────────────────────────────────────────────────────────────────

/**
 * Split the window in two halves and compare the halves. Used by both the spend
 * drift and the training plateau: the question in each case is "did this change
 * across the window", which two means answer better than one and a raw
 * first-to-last difference would not.
 */
function halves<T>(values: T[]): { older: T[]; recent: T[] } {
  const pivot = Math.floor(values.length / 2);
  return { older: values.slice(0, pivot), recent: values.slice(pivot) };
}

function spendingDrift(ordered: DiaryEntry[], locale: DiaryLocale): DiaryPattern | null {
  const spendDays = ordered.filter((entry) => spendOf(entry) !== null);
  if (spendDays.length < MIN_SPEND_DAYS_PER_HALF * 2) return null;

  const { older, recent } = halves(spendDays);
  if (older.length < MIN_SPEND_DAYS_PER_HALF || recent.length < MIN_SPEND_DAYS_PER_HALF) return null;

  const olderMean = mean(older.map((entry) => spendOf(entry) ?? 0));
  const recentMean = mean(recent.map((entry) => spendOf(entry) ?? 0));
  if (olderMean === null || recentMean === null || olderMean <= 0) return null;

  const change = (recentMean - olderMean) / olderMean;
  if (Math.abs(change) < DRIFT_RATIO) return null;

  const driftPct = Math.round(Math.abs(change) * 100);
  const figures = { olderMean, recentMean, driftPct };
  const up = change > 0;

  return {
    id: 'spending-drift',
    kind: 'spending_drift',
    tone: up ? 'warning' : 'positive',
    claim: tDiary('diary.pattern.spending_drift', {
      direction: tDiary(up ? 'diary.direction.up' : 'diary.direction.down'),
      drift: formatDiaryNumber(driftPct, locale),
      older: formatDiaryMoney(olderMean, locale),
      recent: formatDiaryMoney(recentMean, locale),
    }),
    figures,
    subject: null,
    weekday: null,
    evidence: entryEvidence(
      [...older.map((entry) => entry.dayKey), ...recent.map((entry) => entry.dayKey)],
      (dayKey) => tDiary('diary.evidence.day', { date: dayKey }),
    ),
    priority: 85,
  };
}

/**
 * A category eating the window. Only *categorised* expenses count: the
 * denominator has to be every euro the user filed somewhere, otherwise an
 * uncategorised expense would silently shrink the share. One category is not a
 * concentration — there is nothing to compare it against — so a single-category
 * window stays silent.
 */
function spendingConcentration(ordered: DiaryEntry[], locale: DiaryLocale): DiaryPattern | null {
  const totals = new Map<string, { total: number; days: string[] }>();
  let overall = 0;

  for (const entry of ordered) {
    for (const activity of entry.activities) {
      if (activity.kind !== 'expense' || !activity.category) continue;
      const bucket = totals.get(activity.category) ?? { total: 0, days: [] };
      bucket.total += activity.value;
      bucket.days.push(entry.dayKey);
      totals.set(activity.category, bucket);
      overall += activity.value;
    }
  }

  if (overall <= 0 || totals.size < 2) return null;

  const ranked = [...totals.entries()].sort((a, b) => b[1].total - a[1].total);
  const [topName, top] = ranked[0]!;
  const share = top.total / overall;
  if (share < CONCENTRATION_SHARE) return null;

  const sharePct = Math.round(share * 100);
  return {
    id: 'spending-concentration',
    kind: 'spending_concentration',
    tone: 'neutral',
    claim: tDiary('diary.pattern.spending_concentration', {
      category: topName,
      share: formatDiaryNumber(sharePct, locale),
      amount: formatDiaryMoney(top.total, locale),
    }),
    figures: { sharePct, categoryTotal: round1(top.total), overallTotal: round1(overall) },
    subject: topName,
    weekday: null,
    evidence: entryEvidence(top.days, (dayKey) => tDiary('diary.evidence.spent', { date: dayKey })),
    priority: 60,
  };
}

/**
 * The weekday they never train. Only Mon–Fri is considered: a weekend gap is
 * rest, not avoidance, and calling it out would be a false positive.
 */
function skippedWeekday(ordered: DiaryEntry[], locale: DiaryLocale): DiaryPattern | null {
  const window = ordered.map((entry) => entry.dayKey);
  const worked = new Set(ordered.filter((entry) => minutesOf(entry) !== null).map((entry) => entry.dayKey));

  let best: { weekday: number; occurrences: number; blanks: string[] } | null = null;

  for (let weekday = 0; weekday < 5; weekday += 1) {
    const occurrences = window.filter((dayKey) => weekdayIndex(dayKey) === weekday);
    if (occurrences.length < MIN_WEEKDAY_OCCURRENCES) continue;
    const blanks = occurrences.filter((dayKey) => !worked.has(dayKey));
    if (blanks.length / occurrences.length < WEEKDAY_SKIP_SHARE) continue;
    if (!best || blanks.length > best.blanks.length) best = { weekday, occurrences: occurrences.length, blanks };
  }

  if (!best) return null;

  return {
    id: 'skipped-weekday',
    kind: 'skipped_weekday',
    tone: 'warning',
    claim: tDiary('diary.pattern.skipped_weekday', {
      weekday: tDiary(`diary.weekday.${best.weekday}`),
      blanks: formatDiaryNumber(best.blanks.length, locale),
      occurrences: formatDiaryNumber(best.occurrences, locale),
    }),
    figures: { blanks: best.blanks.length, occurrences: best.occurrences },
    subject: null,
    weekday: best.weekday,
    evidence: entryEvidence(best.blanks, (dayKey) => tDiary('diary.evidence.no_workout', { date: dayKey })),
    priority: 90,
  };
}

/**
 * Two similar averages mean the last weeks were the same as the first ones. The
 * band is narrow on purpose: a real progression moves the mean, and a plateau is
 * the interesting claim precisely because nothing did.
 */
function trainingPlateau(ordered: DiaryEntry[], locale: DiaryLocale): DiaryPattern | null {
  const trained = ordered.filter((entry) => minutesOf(entry) !== null);
  if (trained.length < MIN_WORKOUT_DAYS_FOR_PLATEAU) return null;

  const { older, recent } = halves(trained);
  if (older.length === 0 || recent.length === 0) return null;

  const olderMean = mean(older.map((entry) => minutesOf(entry) ?? 0));
  const recentMean = mean(recent.map((entry) => minutesOf(entry) ?? 0));
  if (olderMean === null || recentMean === null || olderMean <= 0) return null;

  const change = Math.abs(recentMean - olderMean) / olderMean;
  if (change > PLATEAU_BAND) return null;

  return {
    id: 'training-plateau',
    kind: 'training_plateau',
    tone: 'warning',
    claim: tDiary('diary.pattern.training_plateau', {
      older: formatDiaryNumber(olderMean, locale),
      recent: formatDiaryNumber(recentMean, locale),
      sessions: formatDiaryNumber(trained.length, locale),
    }),
    figures: { olderMean, recentMean, sessions: trained.length },
    subject: null,
    weekday: null,
    evidence: entryEvidence(
      recent.map((entry) => entry.dayKey),
      (dayKey) => tDiary('diary.evidence.trained', { date: dayKey }),
    ),
    priority: 75,
  };
}

function streaks(ordered: DiaryEntry[], locale: DiaryLocale): DiaryPattern[] {
  const window = ordered.map((entry) => entry.dayKey);
  const trainedDays = new Set(ordered.filter((entry) => minutesOf(entry) !== null).map((entry) => entry.dayKey));
  const patterns: DiaryPattern[] = [];

  const trained = longestRun(window, (dayKey) => trainedDays.has(dayKey));
  if (trained.length >= MIN_STREAK_DAYS) {
    patterns.push({
      id: 'training-streak',
      kind: 'training_streak',
      tone: 'positive',
      claim: tDiary('diary.pattern.training_streak', {
        days: formatDiaryNumber(trained.length, locale),
        until: trained.days[trained.days.length - 1]!,
      }),
      figures: { days: trained.length },
      subject: null,
      weekday: null,
      evidence: entryEvidence(trained.days, (dayKey) => tDiary('diary.evidence.trained', { date: dayKey })),
      priority: 30,
    });
  }

  const anyActivity = new Set(
    ordered.filter((entry) => entry.activities.length > 0).map((entry) => entry.dayKey),
  );
  const full = fullWindow(window[0] ?? '', window[window.length - 1] ?? '');
  const active = longestRun(full, (dayKey) => anyActivity.has(dayKey));
  if (active.length >= MIN_STREAK_DAYS + 1) {
    patterns.push({
      id: 'consistency-streak',
      kind: 'consistency_streak',
      tone: 'positive',
      claim: tDiary('diary.pattern.consistency_streak', {
        days: formatDiaryNumber(active.length, locale),
      }),
      figures: { days: active.length },
      subject: null,
      weekday: null,
      evidence: entryEvidence(active.days, (dayKey) => tDiary('diary.evidence.active', { date: dayKey })),
      priority: 40,
    });
  }

  const quiet = longestRun(full, (dayKey) => !anyActivity.has(dayKey));
  if (quiet.length >= MIN_QUIET_DAYS) {
    patterns.push({
      id: 'quiet-run',
      kind: 'quiet_run',
      tone: 'warning',
      claim: tDiary('diary.pattern.quiet_run', {
        days: formatDiaryNumber(quiet.length, locale),
        from: quiet.days[0]!,
        to: quiet.days[quiet.days.length - 1]!,
      }),
      figures: { days: quiet.length },
      subject: null,
      weekday: null,
      evidence: entryEvidence(quiet.days, (dayKey) => tDiary('diary.evidence.quiet', { date: dayKey })),
      priority: 55,
    });
  }

  return patterns;
}

// ── Suggestion ────────────────────────────────────────────────────────────────

/**
 * Turn the strongest pattern into something to do. Each branch names a concrete
 * next step and a horizon, and the *claim's* numbers are reused rather than
 * recomputed, so the proposal can never disagree with the observation.
 */
function suggestFrom(
  pattern: DiaryPattern | null,
  ordered: DiaryEntry[],
  todayKey: string,
  locale: DiaryLocale,
): DiarySuggestion | null {
  const n = (value: number) => formatDiaryNumber(value, locale);
  const m = (value: number) => formatDiaryMoney(value, locale);

  if (pattern?.kind === 'skipped_weekday') {
    const index = pattern.weekday;
    if (index === null) return null;
    const nextDay = nextWeekday(todayKey, index);
    return {
      id: 'suggest-skipped-weekday',
      text: tDiary('diary.suggest.skipped_weekday', {
        weekday: tDiary(`diary.weekday.${index}`),
        date: nextDay,
        blanks: n(pattern.figures.blanks ?? 0),
      }),
      appliesFrom: nextDay,
      basis: pattern.kind,
      figures: { blanks: pattern.figures.blanks ?? 0 },
      evidence: pattern.evidence,
    };
  }

  if (pattern?.kind === 'spending_drift') {
    const { olderMean, recentMean } = pattern.figures;
    if (olderMean === undefined || recentMean === undefined) return null;
    const horizon = pattern.tone === 'warning' ? 7 : 14;
    return {
      id: 'suggest-spending-drift',
      text: tDiary('diary.suggest.spending_drift', {
        days: n(horizon),
        target: m(olderMean),
        recent: m(recentMean),
      }),
      appliesFrom: todayKey,
      basis: pattern.kind,
      figures: { olderMean, recentMean, horizon },
      evidence: pattern.evidence,
    };
  }

  if (pattern?.kind === 'training_plateau') {
    const { olderMean } = pattern.figures;
    if (olderMean === undefined) return null;
    // A proposal, not a measurement: the user's own earlier average, rounded up
    // to the next five-minute step, which is the smallest honest nudge.
    const target = Math.ceil(olderMean / 5) * 5;
    return {
      id: 'suggest-training-plateau',
      text: tDiary('diary.suggest.training_plateau', {
        target: n(target),
        baseline: n(olderMean),
      }),
      appliesFrom: null,
      basis: pattern.kind,
      figures: { olderMean, target },
      evidence: pattern.evidence,
    };
  }

  if (pattern?.kind === 'spending_concentration') {
    const { categoryTotal, overallTotal } = pattern.figures;
    if (categoryTotal === undefined || overallTotal === undefined || !pattern.subject) return null;
    // The category's own total spread over the days actually observed in the
    // window — a per-day figure, not an arbitrary "cut".
    const cut = round1(categoryTotal / Math.max(1, ordered.length));
    return {
      id: 'suggest-spending-concentration',
      text: tDiary('diary.suggest.spending_concentration', {
        category: pattern.subject,
        cut: m(cut),
      }),
      appliesFrom: todayKey,
      basis: pattern.kind,
      figures: { categoryTotal, overallTotal, cut },
      evidence: pattern.evidence,
    };
  }

  if (pattern?.kind === 'quiet_run') {
    const quietDays = pattern.figures.days ?? 0;
    return {
      id: 'suggest-quiet-run',
      text: tDiary('diary.suggest.quiet_run', { days: n(quietDays) }),
      appliesFrom: todayKey,
      basis: pattern.kind,
      figures: { days: quietDays },
      evidence: pattern.evidence,
    };
  }

  if (pattern && (pattern.kind === 'training_streak' || pattern.kind === 'consistency_streak')) {
    return {
      id: 'suggest-keep-streak',
      text: tDiary('diary.suggest.keep_streak', { days: n(pattern.figures.days ?? 0) }),
      appliesFrom: null,
      basis: pattern.kind,
      figures: { days: pattern.figures.days ?? 0 },
      evidence: pattern.evidence,
    };
  }

  return null;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * The plan, from the journal history and (optionally) the coaching profile.
 * Pure: the same entries and profile always produce the same plan.
 */
export function buildDiaryPlan(
  entries: DiaryEntry[],
  profile: UserProfile | null,
  now: Date = new Date(),
  locale: DiaryLocale = diaryLocale(),
): DiaryPlan {
  const ordered = chronological(entries);
  const todayKey = now.toISOString().slice(0, 10);
  const window = {
    from: ordered[0]?.dayKey ?? todayKey,
    to: ordered[ordered.length - 1]?.dayKey ?? todayKey,
    days: (daysBetween(ordered[0]?.dayKey ?? todayKey, ordered[ordered.length - 1]?.dayKey ?? todayKey) ?? 0) + 1,
  };

  const base: DiaryPlan = {
    generatedAt: now.toISOString(),
    window,
    patterns: [],
    suggestion: null,
    insufficient: ordered.length < MIN_ENTRIES_FOR_PATTERNS,
    profileUsed: [],
  };
  if (base.insufficient) return base;

  const patterns = [
    spendingDrift(ordered, locale),
    skippedWeekday(ordered, locale),
    trainingPlateau(ordered, locale),
    spendingConcentration(ordered, locale),
    ...streaks(ordered, locale),
  ].filter((pattern): pattern is DiaryPattern => pattern !== null);

  // Strongest first, so the screen leads with the most actionable observation
  // and the suggestion can simply take the head.
  patterns.sort((a, b) => b.priority - a.priority);

  return {
    ...base,
    patterns,
    suggestion: suggestFrom(patterns[0] ?? null, ordered, todayKey, locale),
  };
}

/**
 * A baseline from the live profile, used only to widen a claim the entries
 * already support — "your sessions now average X against a history average of
 * Y". It cannot create a pattern on its own, and each use is recorded in
 * `profileUsed` so the UI can name its source.
 */
export function withProfileBaseline(plan: DiaryPlan, profile: UserProfile | null, locale: DiaryLocale = diaryLocale()): DiaryPlan {
  if (!profile || plan.insufficient || plan.patterns.length === 0) return plan;

  const spend = plan.patterns.find((pattern) => pattern.kind === 'spending_drift');
  if (spend && hasFact(profile, 'avgDailySpend')) {
    const baseline = profile.facts.avgDailySpend as number;
    return {
      ...plan,
      patterns: plan.patterns.map((pattern) =>
        pattern.id === spend.id
          ? {
              ...pattern,
              claim: tDiary('diary.pattern.spending_drift_with_baseline', {
                direction: tDiary(pattern.tone === 'warning' ? 'diary.direction.up' : 'diary.direction.down'),
                drift: formatDiaryNumber(pattern.figures.driftPct ?? 0, locale),
                older: formatDiaryMoney(pattern.figures.olderMean ?? 0, locale),
                recent: formatDiaryMoney(pattern.figures.recentMean ?? 0, locale),
                baseline: formatDiaryMoney(baseline, locale),
              }),
              figures: { ...pattern.figures, profileBaseline: baseline },
              evidence: [
                ...pattern.evidence,
                ...profileEvidence('avgDailySpend', tDiary('diary.evidence.profile_baseline', {
                  value: formatDiaryMoney(baseline, locale),
                })),
              ],
            }
          : pattern,
      ),
      profileUsed: [...plan.profileUsed, 'avgDailySpend'],
    };
  }

  const plateau = plan.patterns.find((pattern) => pattern.kind === 'training_plateau');
  if (plateau && hasFact(profile, 'avgWorkoutMinutes')) {
    const baseline = profile.facts.avgWorkoutMinutes as number;
    return {
      ...plan,
      patterns: plan.patterns.map((pattern) =>
        pattern.id === plateau.id
          ? {
              ...pattern,
              figures: { ...pattern.figures, profileBaseline: baseline },
              evidence: [
                ...pattern.evidence,
                ...profileEvidence('avgWorkoutMinutes', tDiary('diary.evidence.profile_baseline', {
                  value: formatDiaryNumber(baseline, locale),
                })),
              ],
            }
          : pattern,
      ),
      profileUsed: [...plan.profileUsed, 'avgWorkoutMinutes'],
    };
  }

  return plan;
}
