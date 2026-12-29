/**
 * ADR 0026 S3 — the typed facade over openGym's state document.
 *
 * The engine owns the document verbatim (S2); the vendored lib takes it in
 * its own permissive `State` shape. Consumer-side strictness lives HERE:
 * these types are ours, the lib's are theirs, and every screen goes through
 * this module instead of importing document keys directly.
 */

import type { State } from '../vendor/opengym/types/model';

/** The vendored lib's own State type, for the calls that demand it: the
 *  document IS that shape at runtime; the cast lives here so the page never
 *  repeats it (ADR 0026 D2 — consumer-side strictness, lib-side permissiveness). */
export function asLibState(state: DocState | null | undefined): State {
  return (state ?? {}) as State;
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
  return Array.isArray(list) ? list.filter((w): w is DocWorkout => !!w && typeof w === 'object') : [];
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