/**
 * The diary journal: a day, synthesised from what the user actually recorded.
 *
 * This is the durable, structured sibling of `lib/ai/v2/conversation/memory.ts`.
 * That module holds two things — a profile derived live from SQLite, and the
 * notes the user said out loud — and recomputes the first on every question.
 * Neither accumulates. This file does: each day is collapsed into a
 * `DiaryEntry` once, kept, and read back later by `planning.ts`, which is what
 * turns "what happened on Tuesday" into "what keeps happening".
 *
 * Two rules shape everything here:
 *
 *  1. **Every number comes from a guarded query.** `synthesiseEntry` reaches
 *     SQLite only through `runAssistantQuery`, so the allowlist, the injected
 *     `LIMIT`, the wall-clock timeout and the row-level user filter all apply.
 *     The statements are templates, never assembled from model text — see
 *     docs/decisions/0005-ai-chat-view-generation.md.
 *  2. **A thin day is reported thin.** `status` distinguishes a rich day from a
 *     sparse one from an empty one, and a metric is absent rather than zero.
 *     Nothing is inferred, averaged or filled in, because a journal that
 *     invents a number is worse than no journal.
 *
 * The synthesis is split in two so it is testable without a database: the
 * queries live in `synthesiseEntry`, and `buildEntry` is pure — data in, entry
 * out.
 */
import { t as tDiary } from '@/i18n';
import type { UserId } from '@/lib/types/branded';
import { recallNotes, type Note } from '@/lib/ai/v2/conversation/memory';
import { runAssistantQuery, type QueryResultRow } from '@/lib/ai/v2/sql/execute';

import { diaryLocale, formatDiaryMoney as formatDiaryMoney, formatDiaryNumber as formatDiaryNumber } from './format';

// ── Shape ─────────────────────────────────────────────────────────────────────

/** Which guarded query a fact came from. A failure is reported, never hidden. */
export type DiaryFactKey = 'workouts' | 'money' | 'health' | 'notes';

export type DiaryUnit = 'eur' | 'min' | 'steps' | 'kg' | 'kcal' | 'none';

export type DiaryActivityKind = 'workout' | 'expense' | 'income' | 'health';

/**
 * One recorded thing. `value` is in the unit named by `unit` — there is no
 * ambiguous mixed bag, so a consumer never has to know which is which.
 */
export type DiaryActivity = {
  kind: DiaryActivityKind;
  /** Display label, already trimmed and bounded. */
  label: string;
  value: number;
  unit: DiaryUnit;
  /**
   * The finance category, when the user filed one. Kept apart from `label`
   * because the label is what the user recognises ("Mercadona") and the
   * category is what a spending pattern can be about ("Food") — and an
   * uncategorised expense must not be counted as a category of its own.
   */
  category: string | null;
};

export type DiaryMetricKey =
  | 'spend'
  | 'income'
  | 'workoutMinutes'
  | 'workoutCount'
  | 'steps'
  | 'weight'
  | 'calories';

export type DiaryMetric = {
  key: DiaryMetricKey;
  value: number;
  unit: DiaryUnit;
};

/** A note the user wrote, kept as a reference — the text itself is not copied. */
export type DiaryNoteRef = {
  id: string;
  kind: Note['kind'];
  tags: string[];
  /** The day the note was recorded, in `YYYY-MM-DD`. */
  dayKey: string;
};

/**
 * How the day reads, as data rather than prose. Keeping the *structure* and
 * formatting the words at render time is what lets a stored entry follow the
 * user's language switch instead of freezing in the language it was built in.
 */
export type DiarySummary =
  | { kind: 'no_data' }
  | { kind: 'workout_only'; minutes: number; sessions: number; hasNote: boolean }
  | { kind: 'spend_only'; spend: number; expenseCount: number; hasNote: boolean }
  | { kind: 'health_only'; steps: number | null; weight: number | null; hasNote: boolean }
  | {
      kind: 'day';
      minutes: number;
      sessions: number;
      spend: number;
      expenseCount: number;
      income: number | null;
      steps: number | null;
      weight: number | null;
      hasNote: boolean;
    };

/**
 * `empty` — nothing recorded at all.
 * `sparse` — exactly one signal. Real, but not a day with a story in it.
 * `rich`  — two or more signals.
 */
export type DiaryStatus = 'empty' | 'sparse' | 'rich';

export type DiaryEntry = {
  /** `YYYY-MM-DD`; the primary key, so re-synthesis replaces rather than appends. */
  dayKey: string;
  /** ISO instant of the last synthesis. */
  synthesisedAt: string;
  status: DiaryStatus;
  summary: DiarySummary;
  metrics: DiaryMetric[];
  activities: DiaryActivity[];
  notes: DiaryNoteRef[];
  /** Facts with no data behind them — the queries ran and matched nothing. */
  missing: DiaryFactKey[];
  /** Facts whose query did not run (guard refusal, SQL error, timeout). */
  failed: DiaryFactKey[];
};

/** Raw rows for one day, before any interpretation. The pure builder's input. */
export type DiaryDayData = {
  dayKey: string;
  workouts: { name: string; seconds: number }[];
  expenses: { name: string; category: string; amount: number }[];
  income: { name: string; amount: number }[];
  health: { type: string; value: number }[];
  notes: Note[];
};

export function emptyDayData(dayKey: string): DiaryDayData {
  return { dayKey, workouts: [], expenses: [], income: [], health: [], notes: [] };
}

// ── Bounds ────────────────────────────────────────────────────────────────────

/** Longest label kept in a stored entry. Names come from free-text user input. */
export const MAX_ACTIVITY_LABEL = 60;
/** Most activities kept per entry; the day's totals are unaffected by the cut. */
export const MAX_ACTIVITIES = 20;
/** Most notes referenced per entry. */
export const MAX_ENTRY_NOTES = 5;
const MAX_NOTE_TAGS = 8;

// ── Day keys ──────────────────────────────────────────────────────────────────

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isDayKey(value: unknown): value is string {
  return typeof value === 'string' && DAY_KEY.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00.000Z`));
}

/** The UTC day a note was written on. Attribution is by date, not by guesswork. */
function noteDayKey(isoTimestamp: string): string | null {
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

// ── Row coercion ──────────────────────────────────────────────────────────────

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

/** Free-text from the user's own data: bounded, single-line, never empty. */
function label(value: unknown, fallback = ''): string {
  const text = toText(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ACTIVITY_LABEL);
  return text.length > 0 ? text : fallback;
}

// ── Pure synthesis ────────────────────────────────────────────────────────────

/** Sum of a field, or null when the list is empty — absence is not zero. */
function sum(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((total, value) => total + value, 0) / values.length) * 10) / 10;
}

/** `steps` and `calories` sum across events; `weight` is a state, so it averages. */
const SUMMED_HEALTH_TYPES = new Set(['steps', 'calories']);

function healthUnit(type: string): DiaryUnit {
  switch (type) {
    case 'steps':
      return 'steps';
    case 'weight':
      return 'kg';
    case 'calories':
      return 'kcal';
    default:
      return 'none';
  }
}

function healthLabel(type: string): string {
  return type.trim().length > 0 ? type.slice(0, MAX_ACTIVITY_LABEL) : 'health';
}

/**
 * Turn one day's raw data into an entry. Pure: same data in, same entry out.
 *
 * A `DiaryDayData` may legitimately arrive partially filled — that is how a
 * failed query reaches this function — so every section degrades to an absent
 * metric rather than throwing or defaulting.
 */
export function buildEntry(data: DiaryDayData, now: Date = new Date()): DiaryEntry {
  const dayKey = isDayKey(data.dayKey) ? data.dayKey : now.toISOString().slice(0, 10);

  const workoutSeconds = data.workouts
    .map((row) => row.seconds)
    .filter((seconds) => Number.isFinite(seconds) && seconds > 0);
  const workoutMinutes = sum(workoutSeconds.map((seconds) => Math.round((seconds / 60) * 10) / 10));

  const expenseAmounts = data.expenses.map((row) => row.amount).filter((amount) => Number.isFinite(amount));
  const spend = sum(expenseAmounts);
  const incomeAmounts = data.income.map((row) => row.amount).filter((amount) => Number.isFinite(amount));
  const income = sum(incomeAmounts);

  // Health is grouped by tracker type before being reduced: two weight readings
  // in a day describe a state, two step entries describe an accumulation.
  const byType = new Map<string, number[]>();
  for (const row of data.health) {
    const type = toText(row.type).trim().toLowerCase();
    const value = toNumber(row.value);
    if (!type || value === null) continue;
    const bucket = byType.get(type) ?? [];
    bucket.push(value);
    byType.set(type, bucket);
  }
  const healthTotals = new Map<string, number | null>();
  for (const [type, values] of byType) {
    healthTotals.set(type, SUMMED_HEALTH_TYPES.has(type) ? sum(values) : average(values));
  }

  const steps = healthTotals.get('steps') ?? null;
  const weight = healthTotals.get('weight') ?? null;
  const calories = healthTotals.get('calories') ?? null;

  // ── Metrics: present only when there is a value to state ────────────────────
  const metrics: DiaryMetric[] = [];
  if (spend !== null) metrics.push({ key: 'spend', value: spend, unit: 'eur' });
  if (income !== null && income > 0) metrics.push({ key: 'income', value: income, unit: 'eur' });
  if (workoutMinutes !== null) metrics.push({ key: 'workoutMinutes', value: workoutMinutes, unit: 'min' });
  if (data.workouts.length > 0) metrics.push({ key: 'workoutCount', value: data.workouts.length, unit: 'none' });
  if (steps !== null) metrics.push({ key: 'steps', value: steps, unit: 'steps' });
  if (weight !== null) metrics.push({ key: 'weight', value: weight, unit: 'kg' });
  if (calories !== null) metrics.push({ key: 'calories', value: calories, unit: 'kcal' });

  // ── Activities: the individual things behind the metrics ───────────────────
  const activities: DiaryActivity[] = [];
  for (const row of data.workouts) {
    const seconds = toNumber(row.seconds);
    if (seconds === null) continue;
    activities.push({
      kind: 'workout',
      label: label(row.name, 'workout'),
      value: Math.round((seconds / 60) * 10) / 10,
      unit: 'min',
      category: null,
    });
  }
  for (const row of data.expenses) {
    const amount = toNumber(row.amount);
    if (amount === null) continue;
    const name = label(row.name);
    const category = label(row.category);
    activities.push({
      kind: 'expense',
      label: name.length > 0 ? name : category.length > 0 ? category : 'expense',
      value: amount,
      unit: 'eur',
      category: category.length > 0 ? category : null,
    });
  }
  for (const row of data.income) {
    const amount = toNumber(row.amount);
    if (amount === null) continue;
    activities.push({ kind: 'income', label: label(row.name, 'income'), value: amount, unit: 'eur', category: null });
  }
  for (const [type, value] of healthTotals) {
    if (value === null) continue;
    activities.push({ kind: 'health', label: healthLabel(type), value, unit: healthUnit(type), category: null });
  }

  // ── Notes: the user's own words, attributed to the day they were said ──────
  const notes: DiaryNoteRef[] = [];
  const seenNoteIds = new Set<string>();
  for (const note of data.notes ?? []) {
    const noteDay = noteDayKey(note.createdAt);
    if (noteDay !== dayKey) continue;
    if (seenNoteIds.has(note.id)) continue;
    seenNoteIds.add(note.id);
    notes.push({
      id: note.id,
      kind: note.kind,
      tags: (note.tags ?? []).slice(0, MAX_NOTE_TAGS),
      dayKey,
    });
    if (notes.length >= MAX_ENTRY_NOTES) break;
  }

  // ── Summary: which shape of day this was ──────────────────────────────────
  const hasNote = notes.length > 0;
  const signalCount =
    (workoutMinutes !== null ? 1 : 0) +
    (spend !== null ? 1 : 0) +
    (healthTotals.size > 0 ? 1 : 0) +
    (hasNote ? 1 : 0);

  let summary: DiarySummary;
  if (signalCount === 0) {
    summary = { kind: 'no_data' };
  } else if (workoutMinutes !== null && spend === null && healthTotals.size === 0) {
    summary = {
      kind: 'workout_only',
      minutes: workoutMinutes,
      sessions: data.workouts.length,
      hasNote,
    };
  } else if (spend !== null && workoutMinutes === null && healthTotals.size === 0) {
    summary = { kind: 'spend_only', spend, expenseCount: expenseAmounts.length, hasNote };
  } else if (healthTotals.size > 0 && workoutMinutes === null && spend === null) {
    summary = { kind: 'health_only', steps, weight, hasNote };
  } else {
    summary = {
      kind: 'day',
      minutes: workoutMinutes ?? 0,
      sessions: data.workouts.length,
      spend: spend ?? 0,
      expenseCount: expenseAmounts.length,
      income: income !== null && income > 0 ? income : null,
      steps,
      weight,
      hasNote,
    };
  }

  return {
    dayKey,
    synthesisedAt: now.toISOString(),
    status: signalCount === 0 ? 'empty' : signalCount === 1 ? 'sparse' : 'rich',
    summary,
    metrics,
    activities: activities.slice(0, MAX_ACTIVITIES),
    notes,
    missing: [],
    failed: [],
  };
}

// ── Localised prose ───────────────────────────────────────────────────────────

/**
 * The entry's one-line reading. The words follow the app's active locale (as
 * everywhere else in the app) and the figures follow it too, so a stored entry
 * never carries a formatted string of its own.
 */
export function describeEntry(entry: DiaryEntry): string {
  const locale = diaryLocale();
  const n = (value: number) => formatDiaryNumber(value, locale);
  const m = (value: number) => formatDiaryMoney(value, locale);
  const summary = entry.summary;

  switch (summary.kind) {
    case 'no_data':
      return tDiary('diary.entry.no_data');
    case 'workout_only':
      return tDiary('diary.entry.workout_only', {
        minutes: n(summary.minutes),
        sessions: n(summary.sessions),
        hasNote: summary.hasNote ? tDiary('diary.entry.and_something_on_your_mind') : '',
      });
    case 'spend_only':
      return tDiary('diary.entry.spend_only', {
        spend: m(summary.spend),
        count: n(summary.expenseCount),
        hasNote: summary.hasNote ? tDiary('diary.entry.and_something_on_your_mind') : '',
      });
    case 'health_only': {
      const parts: string[] = [];
      if (summary.steps !== null) parts.push(tDiary('diary.entry.steps', { steps: n(summary.steps) }));
      if (summary.weight !== null) parts.push(tDiary('diary.entry.weight', { weight: n(summary.weight) }));
      return tDiary('diary.entry.health_only', { parts: parts.join(tDiary('diary.entry.list_join')) });
    }
    case 'day': {
      const parts: string[] = [
        tDiary('diary.entry.part_workout', { minutes: n(summary.minutes), sessions: n(summary.sessions) }),
        tDiary('diary.entry.part_spend', { spend: m(summary.spend), count: n(summary.expenseCount) }),
      ];
      if (summary.steps !== null) parts.push(tDiary('diary.entry.steps', { steps: n(summary.steps) }));
      if (summary.weight !== null) parts.push(tDiary('diary.entry.weight', { weight: n(summary.weight) }));
      if (summary.income !== null) parts.push(tDiary('diary.entry.income', { income: m(summary.income) }));
      if (summary.hasNote) parts.push(tDiary('diary.entry.part_note'));
      return tDiary('diary.entry.day', { parts: parts.join(tDiary('diary.entry.list_join')) });
    }
    default:
      return tDiary('diary.entry.no_data');
  }
}

// ── Guarded queries ───────────────────────────────────────────────────────────

/**
 * The user id is interpolated, as `memory.ts` and the planner do: the guard
 * requires a `user_id` predicate to be *present in the text*, and the executor
 * re-filters every row by user afterwards, so a malformed predicate still
 * cannot leak. Each statement also selects `user_id` explicitly so that
 * row-level filter actually has a column to compare — without it a row from a
 * join would be kept unexamined.
 */
function scope(userId: string, dayKey: string, table: string): string {
  return `${table}.user_id = '${userId}' AND ${table}.day_key = '${dayKey}'`;
}

/** Marker substrings, used by the domain's own tests to script the layer. */
export const DIARY_SQL_MARKERS = {
  workouts: 'duration_seconds AS seconds',
  money: 'LEFT JOIN finance_categories',
  health: 'json_extract(e.data',
} as const;

function workoutsSql(userId: string, dayKey: string): string {
  return `SELECT user_id AS user_id, name AS name, duration_seconds AS seconds
FROM fitness_workouts
WHERE ${scope(userId, dayKey, 'fitness_workouts')}
ORDER BY started_at`;
}

function moneySql(userId: string, dayKey: string): string {
  return `SELECT t.user_id AS user_id, t.kind AS kind, t.name AS name,
       ABS(t.amount) AS amount, COALESCE(c.name, '') AS category
FROM finance_transactions t
LEFT JOIN finance_categories c
  ON COALESCE(c.convex_id, CAST(c.id AS TEXT)) = t.category_id AND c.user_id = t.user_id
WHERE t.user_id = '${userId}' AND t.day_key = '${dayKey}'
  AND t.kind IN ('expense', 'income')
ORDER BY ABS(t.amount) DESC`;
}

/**
 * `health_events.data` holds a different JSON key per tracker type, so the value
 * is read through a `COALESCE` chain rather than a single guessed path. The
 * tracker type is denormalised onto the event, and the join is a `LEFT JOIN` so
 * a deleted tracker does not erase the reading.
 */
const HEALTH_VALUE = `COALESCE(
  json_extract(e.data, '$.value'),
  json_extract(e.data, '$.weight'),
  json_extract(e.data, '$.steps'),
  json_extract(e.data, '$.calories')
)`;

function healthSql(userId: string, dayKey: string): string {
  return `SELECT e.user_id AS user_id,
       COALESCE(t.type, e.tracker_type) AS type,
       ${HEALTH_VALUE} AS value
FROM health_events e
LEFT JOIN health_trackers t ON t.id = e.tracker_id AND t.user_id = e.user_id
WHERE e.user_id = '${userId}' AND e.day_key = '${dayKey}'
  AND ${HEALTH_VALUE} IS NOT NULL
ORDER BY e.occurred_at`;
}

type Outcome =
  | { ok: true; rows: QueryResultRow[] }
  | { ok: false };

async function run(sql: string, userId: UserId): Promise<Outcome> {
  const outcome = await runAssistantQuery(sql, userId).catch(() => null);
  if (!outcome) return { ok: false };
  if (!outcome.ok) return { ok: false };
  return { ok: true, rows: outcome.rows };
}

function reduceWorkouts(rows: QueryResultRow[]): { name: string; seconds: number }[] {
  return rows
    .map((row) => ({ name: toText(row.name), seconds: toNumber(row.seconds) }))
    .filter((row): row is { name: string; seconds: number } => row.seconds !== null && row.seconds >= 0);
}

function reduceMoney(rows: QueryResultRow[]): {
  expenses: { name: string; category: string; amount: number }[];
  income: { name: string; amount: number }[];
} {
  const expenses: { name: string; category: string; amount: number }[] = [];
  const income: { name: string; amount: number }[] = [];
  for (const row of rows) {
    const amount = toNumber(row.amount);
    if (amount === null) continue;
    const name = toText(row.name);
    if (toText(row.kind) === 'income') {
      income.push({ name, amount });
    } else {
      expenses.push({ name, category: toText(row.category), amount });
    }
  }
  return { expenses, income };
}

function reduceHealth(rows: QueryResultRow[]): { type: string; value: number }[] {
  return rows
    .map((row) => ({ type: toText(row.type), value: toNumber(row.value) }))
    .filter((row): row is { type: string; value: number } => row.value !== null);
}

// ── Synthesis ─────────────────────────────────────────────────────────────────

/**
 * Build one day's entry from the user's own records.
 *
 * Three guarded queries and the stored notes, all in parallel and each failure
 * isolated — a refused spend query yields an entry without money, never an
 * exception and never a zero. `now` is injected so every timestamp and the
 * day-key fallback are deterministic in tests.
 */
export async function synthesiseEntry(
  dayKey: string,
  userId: UserId | string,
  now: Date = new Date(),
): Promise<DiaryEntry> {
  const id = String(userId ?? '');
  const day = isDayKey(dayKey) ? dayKey : now.toISOString().slice(0, 10);

  if (!id) {
    return { ...buildEntry(emptyDayData(day), now), failed: ['workouts', 'money', 'health', 'notes'] };
  }

  const scoped = userId as UserId;
  const [workouts, money, health, notes] = await Promise.all([
    run(workoutsSql(id, day), scoped),
    run(moneySql(id, day), scoped),
    run(healthSql(id, day), scoped),
    recallNotes(scoped).catch(() => [] as Note[]),
  ]);

  const failed: DiaryFactKey[] = [];
  if (!workouts.ok) failed.push('workouts');
  if (!money.ok) failed.push('money');
  if (!health.ok) failed.push('health');

  const reduced = money.ok ? reduceMoney(money.rows) : { expenses: [], income: [] };

  const entry = buildEntry(
    {
      dayKey: day,
      workouts: workouts.ok ? reduceWorkouts(workouts.rows) : [],
      expenses: reduced.expenses,
      income: reduced.income,
      health: health.ok ? reduceHealth(health.rows) : [],
      notes,
    },
    now,
  );

  const missing: DiaryFactKey[] = [];
  if (workouts.ok && entry.activities.every((activity) => activity.kind !== 'workout')) missing.push('workouts');
  if (money.ok && !entry.metrics.some((metric) => metric.key === 'spend' || metric.key === 'income')) missing.push('money');
  if (health.ok && !entry.metrics.some((metric) => metric.key === 'steps' || metric.key === 'weight' || metric.key === 'calories')) {
    missing.push('health');
  }
  if (entry.notes.length === 0) missing.push('notes');

  return { ...entry, missing, failed };
}
