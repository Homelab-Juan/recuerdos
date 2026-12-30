/**
 * ADR 0026 S3 — the typed facade over openGym's state document.
 *
 * The engine owns the document verbatim (S2); the vendored lib takes it in
 * its own permissive `State` shape. Consumer-side strictness lives HERE:
 * these types are ours, the lib's are theirs, and every screen goes through
 * this module instead of importing document keys directly.
 */

import type { State } from '../vendor/opengym/types/model';
import type { CoachChange } from './coach';

/** The vendored lib's own State type, for the calls that demand it: the
 *  document IS that shape at runtime; the cast lives here so the page never
 *  repeats it (ADR 0026 D2 — consumer-side strictness, lib-side permissiveness). */
// The lib's State requires workouts/routines and its call sites read the
// weekday plan with non-null assertions (S.week![d], S.workouts.filter): a
// fresh profile whose document is null must still hand the lib a shaped
// state, or the dashboard and the week editor answer raw JS errors until the
// first set lands. This mirrors the engine's shapedState (server's
// internal/opengym/docutil.go, itself mcp-state.js shaped()): the same
// defaults under the stored fields, so one document reads the same on both
// sides of the API.
const LIB_DEFAULTS: Record<string, unknown> = {
  unit: 'kg', restSec: 90, sound: true, lang: 'en', theme: 'dark', accent: 'lime',
  body: 'male', targetW: null, bodyweight: [], routines: [], week: {}, dayPlan: {},
  exWeights: {}, workouts: [], customEx: [], gifSize: 'full',
  reminder: { on: false, time: '08:00', tz: null },
};

export function asLibState(state: DocState | null | undefined): State {
  const stored = (state ?? {}) as Record<string, unknown>;
  const shaped: Record<string, unknown> = { ...LIB_DEFAULTS };
  for (const [k, v] of Object.entries(stored)) {
    if (v !== undefined && v !== null) shaped[k] = v;
  }
  return shaped as State;
}

/** A routine slot in the document (their RoutineSlot shape, minimally typed). */
export interface DocRoutineSlot {
  id: string;
  sets?: number;
  reps?: number;
  [key: string]: unknown;
}

export interface DocRoutine {
  id: string;
  name: string;
  emoji?: string | null;
  ex?: DocRoutineSlot[];
  [key: string]: unknown;
}

export function routineOf(state: DocState | null | undefined, id: string): DocRoutine | null {
  const list = (state?.routines ?? []) as DocRoutine[];
  return list.find((r) => r.id === id) ?? null;
}

function cloneRoutines(state: DocState): DocRoutine[] {
  return ((state.routines ?? []) as DocRoutine[]).map((r) => ({
    ...r,
    ex: (r.ex ?? []).map((e) => ({ ...e })),
  }));
}

/** Rename a routine in the document, immutably; the caller PUTs over a rev. */
export function renameRoutine(state: DocState, id: string, name: string): DocState {
  const routines = cloneRoutines(state);
  const target = routines.find((r) => r.id === id);
  if (target) target.name = name;
  return { ...state, routines };
}

/** Append one exercise slot to a routine, immutably. */
export function appendRoutineEx(
  state: DocState,
  id: string,
  slot: DocRoutineSlot,
): { state: DocState; found: boolean } {
  const routines = cloneRoutines(state);
  const target = routines.find((r) => r.id === id);
  if (!target) return { state, found: false };
  target.ex = [...(target.ex ?? []), { ...slot }];
  return { state: { ...state, routines }, found: true };
}

export interface DocSet {
  w?: number;
  r?: number;
  sec?: number;
  min?: number;
  speed?: number;
  done?: boolean;
  note?: string;
}

export interface DocEntry {
  id: string;
  sets?: DocSet[];
  topW?: unknown;
  sg?: string;
  /** The coach's mid-workout rest change (adapt's `rest` type, seconds;
   *  0 = no rest). The vendor model does not type it — the document is
   *  JSON and stays permissive at runtime; the log modal honours it. */
  rest?: number;
}

export interface DocWorkout {
  id: string;
  d: string;
  start?: number;
  end?: number;
  routineId?: string | null;
  name?: string;
  entries?: DocEntry[];
  prs?: unknown[];
  note?: string;
  vol?: number;
}

export interface DocCustomEx {
  id: string;
  n: string;
  custom?: boolean;
  eq?: string;
  bp?: string;
  tg?: string;
  desc?: string;
}

export interface DocState {
  workouts?: DocWorkout[];
  routines?: DocRoutine[];
  customEx?: DocCustomEx[];
  [key: string]: unknown;
}

/** Where a document workout came from: the machine (M13 provenance note),
 *  a human (no note), or anything else the coach or a mirror wrote. */
export type Provenance = 'speediance' | 'manual' | 'external';

/** Local calendar day as YYYY-MM-DD (the document's `d` basis; toISOString
 *  would shift the day west of UTC at night). */
export function localISO(date: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** Pure shaping over the lib's weeklyMuscleSets rows: the counts and the
 *  ready-muscle list the dashboard paints. */
export function coverageCounts(rows: Array<{ status: string }>): { below: number; in: number; above: number } {
  const counts = { below: 0, in: 0, above: 0 };
  for (const r of rows) {
    if (r.status === 'below') counts.below += 1;
    else if (r.status === 'above') counts.above += 1;
    else counts.in += 1;
  }
  return counts;
}

export function readySlugs(fatigue: Record<string, number>, threshold: number): string[] {
  return Object.keys(fatigue).filter((slug) => fatigue[slug] < threshold);
}

/** The document's weigh-in entries, newest last (their `bodyweight` shape:
 *  { d, w, t }); the dashboard card and its trend read through this. */
export function recentWeighIns(
  state: DocState | null | undefined,
  limit = 7,
): Array<{ d: string; w: number; t?: number }> {
  const list = (state?.bodyweight ?? []) as Array<{ d: string; w: number; t?: number }>;
  return [...list].sort((a, b) => a.d.localeCompare(b.d)).slice(-limit);
}

export function docWorkouts(state: DocState | null | undefined): DocWorkout[] {
  const list = state?.workouts;
  const arr = Array.isArray(list)
    ? list.filter((w): w is DocWorkout => !!w && typeof w === 'object')
    : [];
  // Newest first, mirroring the engine's list_workouts contract (reads.go:
  // stable sort on `d` descending). The document stores workouts in
  // insertion order; the UI list must not expose that.
  return [...arr].sort((a, b) => {
    const ad = a.d ?? '';
    const bd = b.d ?? '';
    return ad < bd ? 1 : ad > bd ? -1 : 0;
  });
}

export function provenanceOf(w: DocWorkout): Provenance {
  const note = w.note ?? '';
  if (note.startsWith('speediance:')) return 'speediance';
  if (note === '') return 'manual';
  return 'external';
}

/** The Speediance training id behind a provenance note, for the sidecar join
 *  (calories/volume live in the M13 session, not in openGym's model). */
export function speedianceIdOf(w: DocWorkout): string | null {
  const m = /^speediance:(\d+)$/.exec(w.note ?? '');
  return m ? m[1] : null;
}

export function setsDone(w: DocWorkout): number {
  let n = 0;
  for (const e of w.entries ?? []) {
    for (const s of e.sets ?? []) {
      if (s.done !== false) n += 1;
    }
  }
  return n;
}

export function durationSecs(w: DocWorkout): number {
  if (w.start && w.end && w.end > w.start) return Math.round((w.end - w.start) / 1000);
  return 0;
}

export function volumeOf(w: DocWorkout): number {
  if (typeof w.vol === 'number') return w.vol;
  let v = 0;
  for (const e of w.entries ?? []) {
    for (const s of e.sets ?? []) {
      // Only counted sets earn volume: a not-done set is a target, not work.
      if (s.r && s.done !== false) v += (s.w ?? 0) * s.r;
    }
  }
  return v;
}

export interface DocWorkoutRow {
  id: string;
  d: string;
  name: string;
  note: string;
  provenance: Provenance;
  speedianceId: string | null;
  setsDone: number;
  durationSecs: number;
  volume: number;
  raw: DocWorkout;
}

export function rowOf(w: DocWorkout): DocWorkoutRow {
  return {
    id: w.id,
    d: w.d,
    name: w.name ?? 'Workout',
    note: w.note ?? '',
    provenance: provenanceOf(w),
    speedianceId: speedianceIdOf(w),
    setsDone: setsDone(w),
    durationSecs: durationSecs(w),
    volume: volumeOf(w),
    raw: w,
  };
}

/** Calories sidecar: the M13 session joined by external_id (ADR 0025 E5's
 *  join key, now pointing at the document instead of a mirror table). */
export function joinCalories(
  caloriesByExternal: Record<string, number>,
  w: DocWorkout,
): number | null {
  const id = speedianceIdOf(w);
  if (!id) return null;
  const c = caloriesByExternal[id];
  return typeof c === 'number' ? c : null;
}

/**
 * The log flow's whole write path, pure: append one set to today's (or a
 * named) workout, creating the workout — or its entry — when absent.
 * Immutable: the caller PUTs the returned state over a baseRev, so a lost
 * race re-reads and re-appends. Exercise ids are catalogue ids; unmapped
 * names stay the picker's problem (customs arrive with the coach or the
 * push, not the log form in v1).
 */
export function appendSet(
  state: DocState,
  opts: { date: string; name: string; entryId: string; set: DocSet },
): { state: DocState; newWorkout: boolean; newEntry: boolean } {
  const workouts = (state.workouts ?? []).map((w) => ({ ...w, entries: (w.entries ?? []).map((e) => ({ ...e, sets: [...(e.sets ?? [])] })) }));
  let target = workouts.find((w) => w.d === opts.date && (w.name ?? '') === opts.name);
  let newWorkout = false;
  if (!target) {
    target = {
      id: `w${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
      d: opts.date,
      name: opts.name,
      entries: [],
      start: Date.now(),
    };
    workouts.push(target);
    newWorkout = true;
  }
  let entry = (target.entries ?? []).find((e) => e.id === opts.entryId);
  let newEntry = false;
  if (!entry) {
    entry = { id: opts.entryId, sets: [] };
    target.entries = [...(target.entries ?? []), entry];
    newEntry = true;
  }
  entry.sets = [...(entry.sets ?? []), { ...opts.set, done: true }];
  return { state: { ...state, workouts }, newWorkout, newEntry };
}

// ---------- the coach's writes (ADR 0026 S4) ----------
//
// What the proposal card applies client-side: ask-actions' writes
// (note, custom exercise, a built session) and the adapt changes to
// today's session. The porting rules are coach-adapt.js's, simplified to
// the document's simpler model: no warm-up rows, no side sets, no plate
// grids and no `cur` marker to preserve — a deviation noted at each site.
// Every mutator is immutable; the caller PUTs over a rev like the rest.

const newDocId = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

/** The coach's note about the person (their coach.profile.notes):
 *  appended, newest last, capped at 600 characters. */
const COACH_NOTE_MAX = 600;

export function appendCoachNote(state: DocState, text: string): DocState {
  const note = text.trim();
  if (!note) return state;
  const coach = (state.coach ?? {}) as Record<string, unknown>;
  const profile = (coach.profile ?? {}) as Record<string, unknown>;
  const cur = String(profile.notes ?? '').trim();
  const notes = (cur ? `${cur}\n${note}` : note).slice(-COACH_NOTE_MAX);
  return { ...state, coach: { ...coach, profile: { ...profile, notes } } };
}

/** A custom exercise from an ask-action (their customExSheet, name-only
 *  in this slice): added once, case-insensitively, marked custom. */
export function appendCustomEx(
  state: DocState,
  ex: { n: string; bp?: string; eq?: string; desc?: string },
): { state: DocState; added: boolean } {
  const list = (state.customEx ?? []) as DocCustomEx[];
  const name = ex.n.trim();
  if (!name) return { state, added: false };
  if (list.some((e) => (e.n ?? '').toLowerCase() === name.toLowerCase())) return { state, added: false };
  const added: DocCustomEx = {
    id: newDocId('cx'),
    n: name,
    custom: true,
    ...(ex.bp ? { bp: ex.bp } : {}),
    ...(ex.eq ? { eq: ex.eq } : {}),
    ...(ex.desc ? { desc: ex.desc } : {}),
  };
  return { state: { ...state, customEx: [...list, added] }, added: true };
}

/** One exercise of a built session (an ask-action's items). */
export interface BuiltSessionItem {
  id: string;
  sets: number;
  mode: string;
  reps?: number;
  sec?: number;
  weight?: number;
}

/** "Start X now" (a workout/start ask-action): the day's workout with
 *  the coach's items as planned entries. Finds the workout by date+name
 *  exactly like appendSet does, and is idempotent — items already in the
 *  session are left alone, so a second confirm changes nothing. */
export function startBuiltSession(
  state: DocState,
  opts: { date: string; name: string; items: BuiltSessionItem[] },
): { state: DocState; newWorkout: boolean } {
  const workouts = (state.workouts ?? []).map((w) => ({
    ...w,
    entries: (w.entries ?? []).map((e) => ({ ...e, sets: [...(e.sets ?? [])] })),
  }));
  let target = workouts.find((w) => w.d === opts.date && (w.name ?? '') === opts.name);
  let newWorkout = false;
  if (!target) {
    target = { id: newDocId('w'), d: opts.date, name: opts.name, entries: [], start: Date.now() };
    workouts.push(target);
    newWorkout = true;
  }
  const have = new Set((target.entries ?? []).map((e) => e.id));
  for (const item of opts.items) {
    if (have.has(item.id)) continue;
    const n = Math.max(1, Math.min(12, item.sets || 3));
    const timed = item.mode === 'time' || (item.sec != null && item.reps == null);
    const sets: DocSet[] = Array.from({ length: n }, () =>
      timed
        ? { sec: item.sec ?? 30, done: false }
        : { r: item.reps ?? 10, ...(item.weight ? { w: item.weight } : {}), done: false },
    );
    target.entries = [...(target.entries ?? []), { id: item.id, sets }];
    have.add(item.id);
  }
  return { state: { ...state, workouts }, newWorkout };
}

/** The most recent workout in the document (latest `d`, ties → the last
 *  written): what "Debrief my last workout" aims at. */
export function latestWorkout(state: DocState | null | undefined): DocWorkout | null {
  const list = state?.workouts ?? [];
  if (!list.length) return null;
  let best = list[0];
  for (const w of list) {
    if (w.d >= best.d) best = w; // >= keeps the later-written of equal dates
  }
  return best;
}

// ---------- adapt: the mid-workout changes (coach-adapt.js port) ----------

/** The entry a change is about, now: the one at its index when that is
 *  still the same exercise, else the only one of that exercise in the
 *  session. -1 when neither holds (their resolveEntry). */
export function adaptResolveEntry(workout: DocWorkout, c: CoachChange): number {
  const list = workout.entries ?? [];
  if (!Number.isInteger(c.entry) || !c.exId) return -1;
  if (list[c.entry as number]?.id === c.exId) return c.entry as number;
  const same = list.map((e, i) => (e.id === c.exId ? i : -1)).filter((i) => i >= 0);
  return same.length === 1 ? same[0] : -1;
}

/** Whether an entry still has work to do (an open, logged set). */
export function adaptOpenCount(entry: DocEntry | undefined): number {
  return (entry?.sets ?? []).filter((s) => !s.done).length;
}

const hasLoggedSet = (entry: DocEntry | undefined): boolean =>
  (entry?.sets ?? []).some((s) => s.done);

/** Each change with `stale` set when it can no longer be applied to the
 *  session as it is (their markAdaptStale, over the document model). */
export function markAdaptStale(
  workout: DocWorkout | null | undefined,
  changes: CoachChange[],
): Array<CoachChange & { stale: boolean }> {
  return (changes ?? []).map((c) => {
    if (!workout) return { ...c, stale: true };
    if (c.type === 'add') {
      return { ...c, stale: !c.to || (Number.isInteger(c.entry) && adaptResolveEntry(workout, c) < 0) };
    }
    const at = adaptResolveEntry(workout, c);
    if (at < 0) return { ...c, stale: true };
    const entry = workout.entries?.[at];
    if (!adaptOpenCount(entry)) return { ...c, stale: true };
    if (c.type === 'move' && (hasLoggedSet(entry) || entry?.sg)) return { ...c, stale: true };
    if (c.type === 'swap' && !c.to) return { ...c, stale: true };
    return { ...c, stale: false };
  });
}

/** Apply the accepted adapt changes to one workout, immutably. The port
 *  rules (coach-adapt.js applyAdapt): every entry is found BEFORE any is
 *  changed, so a skip or a move cannot shift a later change onto the
 *  wrong exercise; logged sets are never touched; a change that went
 *  stale is reported, not applied. Deviations from their session model,
 *  noted once here: no warm-up/side rows to preserve, weight moves are
 *  multiplicative without a plate grid (ex-unit's snap lives with the log
 *  modal), and "next" means after the last started entry — the document
 *  holds no `cur` marker. */
export function applyAdaptChanges(
  state: DocState,
  workoutId: string,
  changes: Array<CoachChange & { accepted: boolean }>,
): { state: DocState; applied: string[]; stale: string[] } {
  const workouts = (state.workouts ?? []).map((w) =>
    w.id === workoutId
      ? { ...w, entries: (w.entries ?? []).map((e) => ({ ...e, sets: (e.sets ?? []).map((s) => ({ ...s })) })) }
      : w,
  );
  const workout = workouts.find((w) => w.id === workoutId);
  if (!workout) return { state, applied: [], stale: changes.map((c) => c.id) };
  const staleById = new Map(markAdaptStale(workout, changes).map((c) => [c.id, c.stale]));
  const stale = changes.filter((c) => staleById.get(c.id)).map((c) => c.id);
  // Resolve every entry before mutating any (object references, like
  // their jobs list — structural changes must not re-target later ones).
  const jobs = changes
    .filter((c) => c.accepted && !staleById.get(c.id))
    .map((c) => ({ c, entry: c.type === 'add' ? undefined : workout.entries?.[adaptResolveEntry(workout, c)] }));
  const applied: string[] = [];
  for (const { c, entry } of jobs) {
    const entries = workout.entries ?? [];
    const at = entry ? entries.indexOf(entry) : -1;
    switch (c.type) {
      case 'swap': {
        if (at < 0 || !entry) break;
        const openRows = (entry.sets ?? []).filter((s) => !s.done).length || 1;
        if (hasLoggedSet(entry)) {
          // Under way: the logged rows stay, the replacement goes in beside.
          entry.sets = (entry.sets ?? []).filter((s) => s.done);
          const replacement: DocEntry = {
            id: c.to as string,
            sets: Array.from({ length: openRows }, () => ({ r: c.reps ?? 10, done: false })),
          };
          entries.splice(at + 1, 0, replacement);
        } else {
          entries[at] = {
            ...entry,
            id: c.to as string,
            sets: (entry.sets ?? []).map((s) => (s.done ? s : { ...s, r: c.reps ?? s.r, w: c.weight ?? s.w })),
          };
        }
        break;
      }
      case 'sets': {
        if (at < 0 || !entry) break;
        const want = Math.max(0, Math.min(10, c.sets ?? 0));
        const openIdx = (entry.sets ?? []).map((s, i) => (!s.done ? i : -1)).filter((i) => i >= 0);
        if (want < openIdx.length) {
          const drop = new Set(openIdx.slice(want));
          entry.sets = (entry.sets ?? []).filter((_, i) => !drop.has(i));
        } else {
          const rows = entry.sets ?? [];
          const last = rows[rows.length - 1];
          for (let n = openIdx.length; n < want && last; n++) {
            rows.push({ ...last, done: false });
          }
          entry.sets = rows;
        }
        break;
      }
      case 'reps': {
        if (at < 0 || !entry) break;
        entry.sets = (entry.sets ?? []).map((s) => (!s.done && s.r != null ? { ...s, r: c.reps ?? s.r } : s));
        break;
      }
      case 'weight': {
        if (at < 0 || !entry) break;
        const factor = c.pct != null ? 1 + c.pct / 100 : null;
        entry.sets = (entry.sets ?? []).map((s) => {
          if (s.done) return s;
          if (c.weight != null) return { ...s, w: c.weight };
          if (factor != null && s.w != null && s.w > 0) return { ...s, w: Math.round(s.w * factor * 100) / 100 };
          return s;
        });
        break;
      }
      case 'sec': {
        if (at < 0 || !entry) break;
        entry.sets = (entry.sets ?? []).map((s) => (!s.done ? { ...s, sec: c.sec ?? s.sec, r: undefined } : s));
        break;
      }
      case 'add': {
        const n = Math.max(1, Math.min(12, c.sets ?? 3));
        const timed = c.sec != null && c.reps == null;
        const sets: DocSet[] = Array.from({ length: n }, () =>
          timed ? { sec: c.sec ?? 30, done: false } : { r: c.reps ?? 10, ...(c.weight ? { w: c.weight } : {}), done: false },
        );
        const built: DocEntry = { id: c.to as string, sets };
        const anchorAt = Number.isInteger(c.entry) ? adaptResolveEntry(workout, c) : -1;
        if (anchorAt >= 0) entries.splice(anchorAt + 1, 0, built);
        else entries.push(built);
        break;
      }
      case 'skip': {
        if (at < 0 || !entry) break;
        const logged = (entry.sets ?? []).filter((s) => s.done);
        if (logged.length) entry.sets = logged;
        else entries.splice(at, 1);
        break;
      }
      case 'move': {
        if (at < 0 || !entry) break;
        entries.splice(at, 1);
        if (c.place === 'last') {
          entries.push(entry);
        } else {
          // "next": after the last started entry, or first when none is.
          let after = -1;
          entries.forEach((e, i) => { if (hasLoggedSet(e)) after = i; });
          entries.splice(after + 1, 0, entry);
        }
        break;
      }
      case 'rest': {
        if (at < 0 || !entry) break;
        entry.rest = c.rest ?? 0;
        break;
      }
      default:
        break;
    }
    applied.push(c.id);
  }
  return { state: { ...state, workouts }, applied, stale };
}