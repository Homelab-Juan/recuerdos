/**
 * Rolling memory of the user — what their data says, and what they said.
 *
 * Two halves, deliberately kept apart:
 *
 *  - `buildUserProfile` derives facts from SQLite with ONE guarded query per
 *    fact. It goes through `runAssistantQuery` like every other read path, so
 *    the allowlist, the LIMIT and the row-level user filter all apply, and it is
 *    recomputed per conversation rather than cached: a stale cached number in a
 *    coaching reply is worse than a slightly slower one.
 *  - `rememberNote` / `recallNotes` keep what cannot be derived — the user's own
 *    words ("my knee hurts"). Bounded in count, in length and in total size, and
 *    stored in the app's own kv store under a namespaced key.
 *
 * Nothing here throws: an absent table, a guard refusal or corrupt storage all
 * degrade to a missing fact, because a coaching layer that crashes the assistant
 * is worse than one that says "I don't have that yet".
 */
import { getItem, setItem } from '@/lib/kvStore';
import type { UserId } from '@/lib/types/branded';
import { runAssistantQuery, type QueryResultRow } from '../sql/execute';

export type { ConversationTurn } from './followUps';

// ── Profile shape ─────────────────────────────────────────────────────────────

/** Every fact is nullable: null means "not known", never "zero". */
export type ProfileFacts = {
  workoutsLast30Days: number | null;
  avgWorkoutMinutes: number | null;
  daysSinceLastWorkout: number | null;
  weekendSessions: number | null;
  strengthGapDays: number | null;
  todayWorkouts: number | null;
  avgDailySpend: number | null;
  topCategory: string | null;
  topCategoryShare: number | null;
  weightKg: number | null;
  weightDeltaKg: number | null;
  todaySpend: number | null;
  avgSteps: number | null;
  todaySteps: number | null;
};

export type ProfileFactKey = keyof ProfileFacts;

export type UserProfile = {
  userId: string;
  builtAt: string;
  facts: ProfileFacts;
  /** Facts with no data to derive them from. */
  missing: ProfileFactKey[];
  /** Facts whose query did not run (guard refusal, SQL error, timeout). */
  failed: ProfileFactKey[];
};

export const EMPTY_FACTS: ProfileFacts = {
  workoutsLast30Days: null,
  avgWorkoutMinutes: null,
  daysSinceLastWorkout: null,
  weekendSessions: null,
  strengthGapDays: null,
  todayWorkouts: null,
  avgDailySpend: null,
  topCategory: null,
  topCategoryShare: null,
  weightKg: null,
  weightDeltaKg: null,
  todaySpend: null,
  avgSteps: null,
  todaySteps: null,
};

export function emptyProfile(userId: string, now: Date = new Date()): UserProfile {
  return {
    userId,
    builtAt: now.toISOString(),
    facts: { ...EMPTY_FACTS },
    missing: Object.keys(EMPTY_FACTS) as ProfileFactKey[],
    failed: [],
  };
}

/** True when nothing at all could be derived — the reply must say so, not guess. */
export function isEmptyProfile(profile: UserProfile): boolean {
  return Object.values(profile.facts).every((value) => value === null);
}

/** True when `key` holds a usable value, so a reply may cite it. */
export function hasFact(profile: UserProfile, key: ProfileFactKey): boolean {
  const value = profile.facts[key];
  if (value === null || value === undefined) return false;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.trim().length > 0;
  return false;
}

// ── Notes ─────────────────────────────────────────────────────────────────────

export type NoteKind = 'health' | 'constraint' | 'preference' | 'goal' | 'free';

export type Note = {
  id: string;
  text: string;
  kind: NoteKind;
  tags: string[];
  /** ISO timestamp. */
  createdAt: string;
};

export type NoteInput = {
  text: string;
  kind?: NoteKind;
  tags?: string[];
};

/** Hard bounds. The store is a small JSON blob; an unbounded list would grow it. */
export const MAX_NOTES = 40;
export const MAX_NOTE_CHARS = 240;
export const MAX_STORED_NOTE_CHARS = 8_000;
export const DEFAULT_RECALL_LIMIT = 5;

const NOTES_KEY_PREFIX = 'ai.coach.notes.v1:';

function notesKey(userId: string): string {
  return `${NOTES_KEY_PREFIX}${userId}`;
}

let noteCounter = 0;

function nextNoteId(now: Date): string {
  noteCounter += 1;
  return `note-${now.getTime().toString(36)}-${noteCounter.toString(36)}`;
}

function sanitize(text: string): string {
  return String(text ?? '')
    // Control characters would corrupt the stored JSON's readability in a diff.
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NOTE_CHARS);
}

function readNotes(userId: string): Note[] {
  const raw = getItem<unknown>(notesKey(userId));
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Note => {
      if (!entry || typeof entry !== 'object') return false;
      const note = entry as Partial<Note>;
      return typeof note.id === 'string' && typeof note.text === 'string';
    })
    .map((note) => ({
      id: note.id as string,
      text: sanitize(note.text as string),
      kind: (note.kind ?? 'free') as NoteKind,
      tags: Array.isArray(note.tags) ? note.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      createdAt: typeof note.createdAt === 'string' ? note.createdAt : new Date(0).toISOString(),
    }));
}

/** Newest first, then capped by count and by total characters. */
function boundNotes(notes: Note[]): Note[] {
  const ordered = [...notes].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const kept: Note[] = [];
  let chars = 0;
  for (const note of ordered) {
    if (kept.length >= MAX_NOTES) break;
    if (chars + note.text.length > MAX_STORED_NOTE_CHARS) continue;
    kept.push(note);
    chars += note.text.length;
  }
  return kept;
}

function writeNotes(userId: string, notes: Note[]): boolean {
  return setItem(notesKey(userId), boundNotes(notes));
}

// ── Notes API ─────────────────────────────────────────────────────────────────

/**
 * Store one thing the user said. Idempotent on identical text, so a repeated
 * disclosure does not fill the list. Returns the stored note, or `null` when
 * there was nothing worth keeping.
 */
export async function rememberNote(
  userId: UserId | string,
  note: NoteInput,
  now: Date = new Date(),
): Promise<Note | null> {
  const text = sanitize(note?.text ?? '');
  if (!userId || text.length === 0) return null;

  const existing = readNotes(String(userId));
  const duplicate = existing.find((candidate) => candidate.text.toLowerCase() === text.toLowerCase());
  if (duplicate) return duplicate;

  const stored: Note = {
    id: nextNoteId(now),
    text,
    kind: note.kind ?? 'free',
    tags: Array.isArray(note.tags) ? note.tags.map((tag) => String(tag).slice(0, 24)).slice(0, 8) : [],
    createdAt: now.toISOString(),
  };

  if (!writeNotes(String(userId), [...existing, stored])) return null;
  return stored;
}

/** Most recent notes first. Never throws, never returns malformed entries. */
export async function recallNotes(
  userId: UserId | string,
  limit: number = DEFAULT_RECALL_LIMIT,
): Promise<Note[]> {
  if (!userId) return [];
  const capped = Math.max(0, Math.min(Math.floor(limit) || 0, MAX_NOTES));
  if (capped === 0) return [];
  return boundNotes(readNotes(String(userId))).slice(0, capped);
}

/** Drop one note. Returns whether it was there. */
export async function forgetNote(userId: UserId | string, id: string): Promise<boolean> {
  if (!userId || !id) return false;
  const existing = readNotes(String(userId));
  const remaining = existing.filter((note) => note.id !== id);
  if (remaining.length === existing.length) return false;
  return writeNotes(String(userId), remaining);
}

/** True when a note carries any of `tags`. The single tag-matching predicate. */
export function noteMatchesTags(note: Note, tags: string[]): boolean {
  if (tags.length === 0) return false;
  return note.tags.some((tag) => tags.includes(tag));
}

/** Notes that mention a tag the current turn is about, most recent first. */
export async function recallNotesByTag(
  userId: UserId | string,
  tags: string[],
  limit: number = 3,
): Promise<Note[]> {
  const wanted = tags.filter((tag): tag is string => typeof tag === 'string' && tag.length > 0);
  if (wanted.length === 0) return [];
  const notes = await recallNotes(userId, MAX_NOTES);
  const capped = Math.max(0, Math.min(Math.floor(limit) || 0, MAX_NOTES));
  return notes.filter((note) => noteMatchesTags(note, wanted)).slice(0, capped);
}

// ── Profile queries ───────────────────────────────────────────────────────────

/**
 * The user id is interpolated, as the planner does: the guard requires a
 * `user_id` predicate to be *present in the text*, and the executor re-filters
 * every row by user afterwards, so a malformed predicate still cannot leak.
 */
function bound(from: string, to: string): string {
  return `day_key >= '${from}' AND day_key < '${to}'`;
}

/** Half-open `[from, to)` in the app's canonical `YYYY-MM-DD` day-key form. */
function windowOf(now: Date, days: number): { from: string; to: string } {
  const today = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const from = new Date(today.getTime());
  from.setUTCDate(from.getUTCDate() - (days - 1));
  return { from: from.toISOString().slice(0, 10), to: today.toISOString().slice(0, 10) };
}

function workoutsSql(userId: string, from: string, to: string): string {
  return `SELECT day_key AS day, name AS name, duration_seconds AS seconds
FROM fitness_workouts
WHERE user_id = '${userId}' AND ${bound(from, to)}
ORDER BY day_key DESC`;
}

const STRENGTH_NAMES =
  "LOWER(name) LIKE '%gym%' OR LOWER(name) LIKE '%strength%' OR LOWER(name) LIKE '%weight%' OR LOWER(name) LIKE '%lift%' OR LOWER(name) LIKE '%fuerza%' OR LOWER(name) LIKE '%pesas%' OR LOWER(name) LIKE '%muscul%'";

function strengthSql(userId: string, from: string, to: string): string {
  return `SELECT day_key AS day
FROM fitness_workouts
WHERE user_id = '${userId}' AND ${bound(from, to)}
  AND (${STRENGTH_NAMES})
ORDER BY day_key DESC`;
}

function spendByDaySql(userId: string, from: string, to: string): string {
  return `SELECT day_key AS day, COALESCE(SUM(ABS(amount)), 0) AS total
FROM finance_transactions
WHERE user_id = '${userId}' AND kind = 'expense' AND ${bound(from, to)}
GROUP BY day_key
ORDER BY day_key`;
}

function spendByCategorySql(userId: string, from: string, to: string): string {
  return `SELECT COALESCE(c.name, 'Uncategorised') AS category,
       COALESCE(SUM(ABS(t.amount)), 0) AS total
FROM finance_transactions t
LEFT JOIN finance_categories c
  ON COALESCE(c.convex_id, CAST(c.id AS TEXT)) = t.category_id AND c.user_id = t.user_id
WHERE t.user_id = '${userId}' AND t.kind = 'expense' AND ${bound(from, to)}
GROUP BY category
ORDER BY total DESC`;
}

function weightSql(userId: string, from: string, to: string): string {
  return `SELECT e.day_key AS day, CAST(json_extract(e.data, '$.value') AS REAL) AS value
FROM health_events e
JOIN health_trackers t ON t.id = e.tracker_id AND t.user_id = e.user_id
WHERE e.user_id = '${userId}' AND t.type = 'weight' AND ${bound(from, to)}
  AND json_extract(e.data, '$.value') IS NOT NULL
ORDER BY day_key`;
}

function stepsSql(userId: string, from: string, to: string): string {
  return `SELECT e.day_key AS day, COALESCE(SUM(CAST(json_extract(e.data, '$.value') AS REAL)), 0) AS total
FROM health_events e
JOIN health_trackers t ON t.id = e.tracker_id AND t.user_id = e.user_id
WHERE e.user_id = '${userId}' AND t.type = 'steps' AND ${bound(from, to)}
GROUP BY day_key
ORDER BY day_key`;
}

// ── Row reducers (pure) ───────────────────────────────────────────────────────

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

/** Whole days between two day-keys; `null` when either is unusable. */
function daysBetween(fromDayKey: string, toDayKey: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDayKey) || !/^\d{4}-\d{2}-\d{2}$/.test(toDayKey)) return null;
  const from = Date.parse(`${fromDayKey}T00:00:00.000Z`);
  const to = Date.parse(`${toDayKey}T00:00:00.000Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

function isWeekend(dayKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return false;
  const weekday = new Date(`${dayKey}T00:00:00.000Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function reduceWorkouts(
  rows: QueryResultRow[],
  todayKey: string,
): Pick<ProfileFacts, 'workoutsLast30Days' | 'avgWorkoutMinutes' | 'daysSinceLastWorkout' | 'weekendSessions' | 'todayWorkouts'> {
  if (rows.length === 0) {
    return {
      workoutsLast30Days: null,
      avgWorkoutMinutes: null,
      daysSinceLastWorkout: null,
      weekendSessions: null,
      todayWorkouts: null,
    };
  }

  const durations: number[] = [];
  let weekend = 0;
  let today = 0;
  let latest: string | null = null;

  for (const row of rows) {
    const day = toText(row.day);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      if (latest === null || day > latest) latest = day;
      if (isWeekend(day)) weekend += 1;
      if (day === todayKey) today += 1;
    }
    const seconds = toNumber(row.seconds);
    if (seconds !== null && seconds > 0) durations.push(seconds);
  }

  const avgSeconds = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : null;

  return {
    workoutsLast30Days: rows.length,
    avgWorkoutMinutes: avgSeconds === null ? null : Math.round((avgSeconds / 60) * 10) / 10,
    daysSinceLastWorkout: latest === null ? null : daysBetween(latest, todayKey),
    weekendSessions: weekend,
    todayWorkouts: today > 0 ? today : 0,
  };
}

function reduceStrength(rows: QueryResultRow[], todayKey: string): number | null {
  const latest = rows
    .map((row) => toText(row.day))
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
    .sort()
    .pop();
  if (!latest) return null;
  return daysBetween(latest, todayKey);
}

function reduceSpend(
  rows: QueryResultRow[],
  days: number,
  todayKey: string,
): Pick<ProfileFacts, 'avgDailySpend' | 'todaySpend'> {
  if (rows.length === 0) return { avgDailySpend: null, todaySpend: null };
  let total = 0;
  let today = 0;
  let counted = 0;
  for (const row of rows) {
    const value = toNumber(row.total);
    if (value === null) continue;
    total += value;
    counted += 1;
    if (toText(row.day) === todayKey) today += value;
  }
  if (counted === 0) return { avgDailySpend: null, todaySpend: null };
  // Averaged over the whole window, not over the days that had an expense:
  // a day without a transaction is information, not a missing sample.
  return {
    avgDailySpend: Math.round((total / Math.max(1, days)) * 100) / 100,
    todaySpend: Math.round(today * 100) / 100,
  };
}

function reduceCategory(
  rows: QueryResultRow[],
): Pick<ProfileFacts, 'topCategory' | 'topCategoryShare'> {
  if (rows.length === 0) return { topCategory: null, topCategoryShare: null };
  const totals = rows
    .map((row) => ({ name: toText(row.category), total: toNumber(row.total) }))
    .filter((entry) => entry.name.length > 0 && entry.total !== null);
  if (totals.length === 0) return { topCategory: null, topCategoryShare: null };
  const sum = totals.reduce((accumulator, entry) => accumulator + (entry.total ?? 0), 0);
  const top = totals.reduce((best, entry) => ((entry.total ?? 0) > (best.total ?? 0) ? entry : best));
  return {
    topCategory: top.name,
    topCategoryShare: sum > 0 ? Math.round(((top.total ?? 0) / sum) * 100) / 100 : null,
  };
}

function reduceWeight(rows: QueryResultRow[]): Pick<ProfileFacts, 'weightKg' | 'weightDeltaKg'> {
  const values = rows
    .map((row) => toNumber(row.value))
    .filter((value): value is number => value !== null);
  if (values.length === 0) return { weightKg: null, weightDeltaKg: null };
  const first = values[0]!;
  const last = values[values.length - 1]!;
  return {
    weightKg: Math.round(last * 10) / 10,
    weightDeltaKg: Math.round((last - first) * 10) / 10,
  };
}

function reduceSteps(
  rows: QueryResultRow[],
  days: number,
  todayKey: string,
): Pick<ProfileFacts, 'avgSteps' | 'todaySteps'> {
  if (rows.length === 0) return { avgSteps: null, todaySteps: null };
  let total = 0;
  let today = 0;
  let counted = 0;
  for (const row of rows) {
    const value = toNumber(row.total);
    if (value === null) continue;
    total += value;
    counted += 1;
    if (toText(row.day) === todayKey) today = value;
  }
  if (counted === 0) return { avgSteps: null, todaySteps: null };
  return {
    avgSteps: Math.round(total / Math.max(1, days)),
    todaySteps: Math.round(today),
  };
}

// ── Profile API ───────────────────────────────────────────────────────────────

type QueryResult = { ok: true; rows: QueryResultRow[] } | { ok: false };

async function run(sql: string, userId: UserId): Promise<QueryResult> {
  const outcome = await runAssistantQuery(sql, userId).catch(() => null);
  if (!outcome) return { ok: false };
  if (!outcome.ok) return { ok: false };
  return { ok: true, rows: outcome.rows };
}

/**
 * Derive the coaching profile: one guarded query per fact, all in parallel,
 * each failure isolated. `now` is injected so every window and every "days
 * since" is deterministic in tests.
 */
export async function buildUserProfile(
  userId: UserId | string,
  now: Date = new Date(),
): Promise<UserProfile> {
  const id = String(userId);
  const profile = emptyProfile(id, now);
  if (!id) return profile;

  const scoped = userId as UserId;
  const todayKey = now.toISOString().slice(0, 10);
  const month = windowOf(now, 30);
  const quarter = windowOf(now, 90);
  const fortnight = windowOf(now, 14);

  const [workouts, strength, spend, categories, weight, steps] = await Promise.all([
    run(workoutsSql(id, month.from, month.to), scoped),
    run(strengthSql(id, quarter.from, quarter.to), scoped),
    run(spendByDaySql(id, month.from, month.to), scoped),
    run(spendByCategorySql(id, quarter.from, quarter.to), scoped),
    run(weightSql(id, quarter.from, quarter.to), scoped),
    run(stepsSql(id, fortnight.from, fortnight.to), scoped),
  ]);

  const groups: {
    keys: ProfileFactKey[];
    result: QueryResult;
    apply: (rows: QueryResultRow[]) => void;
  }[] = [
    {
      keys: ['workoutsLast30Days', 'avgWorkoutMinutes', 'daysSinceLastWorkout', 'weekendSessions', 'todayWorkouts'],
      result: workouts,
      apply: (rows) => Object.assign(profile.facts, reduceWorkouts(rows, todayKey)),
    },
    {
      keys: ['strengthGapDays'],
      result: strength,
      apply: (rows) => Object.assign(profile.facts, { strengthGapDays: reduceStrength(rows, todayKey) }),
    },
    {
      keys: ['avgDailySpend', 'todaySpend'],
      result: spend,
      apply: (rows) => Object.assign(profile.facts, reduceSpend(rows, 30, todayKey)),
    },
    {
      keys: ['topCategory', 'topCategoryShare'],
      result: categories,
      apply: (rows) => Object.assign(profile.facts, reduceCategory(rows)),
    },
    {
      keys: ['weightKg', 'weightDeltaKg'],
      result: weight,
      apply: (rows) => Object.assign(profile.facts, reduceWeight(rows)),
    },
    {
      keys: ['avgSteps', 'todaySteps'],
      result: steps,
      apply: (rows) => Object.assign(profile.facts, reduceSteps(rows, 14, todayKey)),
    },
  ];

  for (const { keys, result, apply } of groups) {
    if (!result.ok) {
      profile.failed.push(...keys);
      continue;
    }
    apply(result.rows);
    for (const key of keys) {
      if (profile.facts[key] === null) profile.missing.push(key);
    }
  }

  return profile;
}
