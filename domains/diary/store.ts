/**
 * Persistence for diary entries.
 *
 * kv-backed, namespaced per user, and a **rolling window**: the store keeps the
 * most recent `MAX_DIARY_ENTRIES` days and drops the rest. A journal that never
 * forgets is a liability — the blob is read on every screen mount, it grows
 * without limit, and the planning layer's "recent window" would quietly become
 * "all time". At the cap the oldest day is evicted on write, so the window
 * advances rather than failing.
 *
 * Three properties the rest of the domain depends on:
 *
 *  - **Idempotent by day.** `upsertEntry` replaces the entry whose `dayKey`
 *    matches, so re-synthesising today after new data lands corrects the entry
 *    instead of appending a second one.
 *  - **Safe when empty or corrupt.** Anything unrecognisable reads as no
 *    entries. A bad blob must never take the screen down with it.
 *  - **No query, no secret.** An entry holds day keys, aggregates, labels the
 *    user typed and note *references* — never the SQL that produced it and never
 *    note text. Storing the statement would put a row-scoped query next to the
 *    user's own history in one plaintext file for no benefit.
 */
import { getItem, setItem } from '@/lib/kvStore';
import type { UserId } from '@/lib/types/branded';

import {
  isDayKey,
  MAX_ACTIVITY_LABEL,
  type DiaryActivity,
  type DiaryActivityKind,
  type DiaryEntry,
  type DiaryFactKey,
  type DiaryMetric,
  type DiaryMetricKey,
  type DiaryNoteRef,
  type DiaryStatus,
  type DiarySummary,
  type DiaryUnit,
} from './journal';

// ── Bounds ────────────────────────────────────────────────────────────────────

/** Bumping this invalidates every stored blob; readers reject a mismatch. */
export const DIARY_STORE_VERSION = 1;
/** Rolling window: the most recent N days are kept, older ones are evicted. */
export const MAX_DIARY_ENTRIES = 30;
/**
 * Total size ceiling for the blob, in characters. `MAX_DIARY_ENTRIES` is the
 * policy limit; this is the safety valve for pathological input. Oldest first
 * out, and the newest day is always kept, so the bound can never hide recent
 * data — it only makes the window shorter.
 */
export const MAX_TOTAL_ENTRY_CHARS = 40_000;

const STORE_PREFIX = 'diary.entries.v1:';

function storeKey(userId: string): string {
  return `${STORE_PREFIX}${userId}`;
}

// ── Read ──────────────────────────────────────────────────────────────────────

type StoreBlob = { v: number; entries: DiaryEntry[] };

function text(value: unknown, max: number): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function num(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

const UNITS: DiaryUnit[] = ['eur', 'min', 'steps', 'kg', 'kcal', 'none'];
const ACTIVITY_KINDS: DiaryActivityKind[] = ['workout', 'expense', 'income', 'health'];
const STATUSES: DiaryStatus[] = ['empty', 'sparse', 'rich'];
const METRIC_KEYS: DiaryMetricKey[] = [
  'spend',
  'income',
  'workoutMinutes',
  'workoutCount',
  'steps',
  'weight',
  'calories',
];
const FACT_KEYS: DiaryFactKey[] = ['workouts', 'money', 'health', 'notes'];

/** A nullable field: a corrupt value reads as "not known", never as zero. */
function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function oneOf<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  return typeof value === 'string' && (allowed as string[]).includes(value) ? (value as T) : fallback;
}

function reviveSummary(raw: unknown): DiarySummary {
  const value = (raw ?? {}) as Record<string, unknown>;
  switch (value.kind) {
    case 'workout_only':
      return {
        kind: 'workout_only',
        minutes: num(value.minutes),
        sessions: num(value.sessions),
        hasNote: value.hasNote === true,
      };
    case 'spend_only':
      return {
        kind: 'spend_only',
        spend: num(value.spend),
        expenseCount: num(value.expenseCount),
        hasNote: value.hasNote === true,
      };
    case 'health_only':
      return {
        kind: 'health_only',
        steps: numOrNull(value.steps),
        weight: numOrNull(value.weight),
        hasNote: value.hasNote === true,
      };
    case 'day':
      return {
        kind: 'day',
        minutes: num(value.minutes),
        sessions: num(value.sessions),
        spend: num(value.spend),
        expenseCount: num(value.expenseCount),
        income: numOrNull(value.income),
        steps: numOrNull(value.steps),
        weight: numOrNull(value.weight),
        hasNote: value.hasNote === true,
      };
    default:
      return { kind: 'no_data' };
  }
}

/**
 * Coerce one persisted record back into a `DiaryEntry`, or `null` when it is not
 * one. Every field is re-validated rather than trusted: the blob is plain JSON
 * in a file the OS may restore from a backup written by an older build.
 */
function reviveEntry(raw: unknown): DiaryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (!isDayKey(value.dayKey)) return null;

  const metrics: DiaryMetric[] = Array.isArray(value.metrics)
    ? value.metrics
        .filter((metric): metric is Record<string, unknown> => !!metric && typeof metric === 'object')
        .map((metric) => ({
          key: oneOf(metric.key, METRIC_KEYS, 'spend'),
          value: num(metric.value),
          unit: oneOf(metric.unit, UNITS, 'none'),
        }))
        .slice(0, 12)
    : [];

  const activities: DiaryActivity[] = Array.isArray(value.activities)
    ? value.activities
        .filter((activity): activity is Record<string, unknown> => !!activity && typeof activity === 'object')
        .map((activity) => ({
          kind: oneOf(activity.kind, ACTIVITY_KINDS, 'health'),
          label: text(activity.label, MAX_ACTIVITY_LABEL),
          value: num(activity.value),
          unit: oneOf(activity.unit, UNITS, 'none'),
          category: text(activity.category, MAX_ACTIVITY_LABEL) || null,
        }))
        .filter((activity) => activity.label.length > 0)
        .slice(0, 24)
    : [];

  const notes: DiaryNoteRef[] = Array.isArray(value.notes)
    ? value.notes
        .filter((note): note is Record<string, unknown> => !!note && typeof note === 'object')
        .map((note) => ({
          id: text(note.id, 64),
          kind: oneOf(note.kind, ['health', 'constraint', 'preference', 'goal', 'free'], 'free'),
          tags: Array.isArray(note.tags)
            ? note.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 8)
            : [],
          dayKey: isDayKey(note.dayKey) ? note.dayKey : value.dayKey as string,
        }))
        .filter((note) => note.id.length > 0)
        .slice(0, 6)
    : [];

  const list = (input: unknown): DiaryFactKey[] =>
    Array.isArray(input) ? input.map((item) => oneOf(item, FACT_KEYS, 'notes')) : [];

  return {
    dayKey: value.dayKey,
    synthesisedAt: text(value.synthesisedAt, 40) || new Date(0).toISOString(),
    status: oneOf(value.status, STATUSES, 'empty'),
    summary: reviveSummary(value.summary),
    metrics,
    activities,
    notes,
    missing: list(value.missing),
    failed: list(value.failed),
  };
}

function newestFirst(entries: DiaryEntry[]): DiaryEntry[] {
  return [...entries].sort((a, b) => (a.dayKey < b.dayKey ? 1 : a.dayKey > b.dayKey ? -1 : 0));
}

/** Newest day first. Never throws; anything unreadable reads as no entries. */
export function readDiaryEntries(userId: UserId | string | null | undefined): DiaryEntry[] {
  const id = String(userId ?? '');
  if (!id) return [];
  const raw = getItem<unknown>(storeKey(id));
  if (!raw || typeof raw !== 'object') return [];
  const blob = raw as Partial<StoreBlob>;
  if (blob.v !== DIARY_STORE_VERSION) return [];
  if (!Array.isArray(blob.entries)) return [];
  return newestFirst(blob.entries.map(reviveEntry).filter((entry): entry is DiaryEntry => entry !== null));
}

/** One day, or `null` when it has never been synthesised. */
export function readDiaryEntry(dayKey: string, userId: UserId | string | null | undefined): DiaryEntry | null {
  if (!isDayKey(dayKey)) return null;
  return readDiaryEntries(userId).find((entry) => entry.dayKey === dayKey) ?? null;
}

// ── Bound ─────────────────────────────────────────────────────────────────────

function sizeOf(entry: DiaryEntry): number {
  return JSON.stringify(entry).length;
}

/**
 * Apply the rolling window. Count first, then bytes — so the cap is a policy
 * ("the last N days") and the byte ceiling is only ever reached by genuinely
 * oversized days.
 *
 * Both passes walk from the newest day backwards and stop at the first day that
 * does not fit, which is what keeps the window *recent* rather than merely
 * bounded: the days that are dropped are always the oldest ones, and the newest
 * day survives however large it is.
 */
function boundEntries(entries: DiaryEntry[]): DiaryEntry[] {
  const ascending = [...entries].sort((a, b) => (a.dayKey < b.dayKey ? -1 : a.dayKey > b.dayKey ? 1 : 0));
  const window = ascending.slice(-MAX_DIARY_ENTRIES);
  const keptNewestFirst: DiaryEntry[] = [];
  let chars = 0;
  for (let index = window.length - 1; index >= 0; index -= 1) {
    const entry = window[index]!;
    const size = sizeOf(entry);
    if (keptNewestFirst.length > 0 && chars + size > MAX_TOTAL_ENTRY_CHARS) break;
    keptNewestFirst.push(entry);
    chars += size;
  }
  return keptNewestFirst.reverse();
}

// ── Write ─────────────────────────────────────────────────────────────────────

/**
 * Insert or replace one day, then re-apply the window. Returns the stored
 * entries, newest first, or an empty list when the write failed (quota,
 * private mode) so a caller can render the empty state instead of a lie.
 */
export function upsertDiaryEntry(entry: DiaryEntry, userId: UserId | string | null | undefined): DiaryEntry[] {
  const id = String(userId ?? '');
  if (!id || !isDayKey(entry?.dayKey)) return [];

  const existing = readDiaryEntries(id);
  const next = [...existing.filter((candidate) => candidate.dayKey !== entry.dayKey), entry];
  const bounded = boundEntries(next);
  if (!setItem(storeKey(id), { v: DIARY_STORE_VERSION, entries: bounded } satisfies StoreBlob)) return [];
  return newestFirst(bounded);
}

/** Replace several days at once, e.g. a backfill. Idempotent per day. */
export function upsertDiaryEntries(
  entries: DiaryEntry[],
  userId: UserId | string | null | undefined,
): DiaryEntry[] {
  const id = String(userId ?? '');
  if (!id) return [];
  if (entries.length === 0) return readDiaryEntries(id);

  const dayKeys = new Set(entries.map((entry) => entry.dayKey).filter(isDayKey));
  if (dayKeys.size === 0) return readDiaryEntries(id);

  const existing = readDiaryEntries(id).filter((entry) => !dayKeys.has(entry.dayKey));
  const bounded = boundEntries([...existing, ...entries]);
  if (!setItem(storeKey(id), { v: DIARY_STORE_VERSION, entries: bounded } satisfies StoreBlob)) return [];
  return newestFirst(bounded);
}

/** Forget everything. Used by sign-out and by a "start over" affordance. */
export function clearDiaryEntries(userId: UserId | string | null | undefined): boolean {
  const id = String(userId ?? '');
  if (!id) return false;
  return setItem(storeKey(id), { v: DIARY_STORE_VERSION, entries: [] } satisfies StoreBlob);
}
