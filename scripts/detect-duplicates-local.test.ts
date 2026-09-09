// @vitest-environment node
//
// Verifies the local duplicate detector actually runs and reports correct
// duplicate groups. Uses node:sqlite in-memory databases seeded with the exact
// production DDL from lib/db/migrations (fitness_calendar_assignments,
// health_trackers, health_events, health_tracker_items).
//
// Executed via `npm test` (vitest). The fixture DDL below mirrors the
// production journal (m0001 for fitness_calendar_assignments, m0002 for health
// tables, minus the since-dropped deleted_at columns).

import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

// Vitest's resolver does not know `node:sqlite` (recent builtin), so load it
// through createRequire with a computed specifier to bypass the transform.
const nodeRequire = createRequire(import.meta.url)
 
const { DatabaseSync } = nodeRequire('node:' + 'sqlite') as typeof import('node:sqlite')

const PROJECT_ROOT = resolve(import.meta.dirname, '..')
const SCRIPT = join(PROJECT_ROOT, 'scripts', 'detect-duplicates-local.mjs')

// The CLI hardcodes node:sqlite runtime flags in its usage string. Compute the
// flags the current runtime actually needs so the test spawns the CLI the same
// way an operator would (with the flags prefixed to the node invocation).
const CLI_RUNTIME_FLAGS = ['--experimental-sqlite', '--no-warnings']

function fixtureDdl() {
  return `
CREATE TABLE fitness_calendar_assignments (
  id text PRIMARY KEY NOT NULL,
  user_id text NOT NULL,
  day_key text NOT NULL,
  routine_id text NOT NULL,
  created_at integer NOT NULL,
  updated_at integer NOT NULL,
  synced_at integer,
  convex_id text
);
CREATE TABLE health_trackers (
  id text PRIMARY KEY NOT NULL,
  user_id text NOT NULL,
  type text NOT NULL,
  name text NOT NULL,
  enabled integer NOT NULL,
  sort_order integer NOT NULL,
  config text,
  last_event_at integer,
  archived_at integer,
  created_at integer NOT NULL,
  updated_at integer NOT NULL,
  synced_at integer,
  convex_id text
);
CREATE TABLE health_events (
  id text PRIMARY KEY NOT NULL,
  user_id text NOT NULL,
  tracker_id text NOT NULL,
  tracker_type text NOT NULL,
  occurred_at integer NOT NULL,
  day_key text NOT NULL,
  parent_event_id text,
  cycle_day integer,
  cycle_length integer,
  data text NOT NULL,
  source text,
  created_at integer NOT NULL,
  updated_at integer NOT NULL,
  synced_at integer,
  convex_id text
);
CREATE TABLE health_tracker_items (
  id text PRIMARY KEY NOT NULL,
  user_id text NOT NULL,
  tracker_id text NOT NULL,
  tracker_type text NOT NULL,
  parent_id text,
  name text NOT NULL,
  status text NOT NULL,
  attributes text,
  tags text,
  archived_at integer,
  created_at integer NOT NULL,
  updated_at integer NOT NULL,
  synced_at integer,
  convex_id text
);
`
}

function openFixture(dbPath: string) {
  // File-backed fixture: the CLI under test opens paths read-only, so the
  // seeded database must exist on disk.
  const db = new DatabaseSync(dbPath)
  db.exec(fixtureDdl())
  return db
}

function createFixtureDb(seed: (db: ReturnType<typeof openFixture>) => void): string {
  const dir = mkdtempSync(join(tmpdir(), 'dupdetect-'))
  const dbPath = join(dir, 'fixture.db')
  const db = openFixture(dbPath)
  try {
    seed(db)
  } finally {
    db.close()
  }
  return dbPath
}

function seedClean(db) {
  db.prepare(
    `INSERT INTO fitness_calendar_assignments (id, user_id, day_key, routine_id, created_at, updated_at, synced_at, convex_id)
     VALUES ('a-1', 'user-1', '2026-01-01', 'r-1', 100, 100, NULL, 'cx-a-1')`,
  ).run()
  db.prepare(
    `INSERT INTO health_trackers (id, user_id, type, name, enabled, sort_order, config, created_at, updated_at)
     VALUES ('t-1', 'user-1', 'weight', 'Weight', 1, 0, '{"unit":"kg"}', 100, 100)`,
  ).run()
  db.prepare(
    `INSERT INTO health_events (id, user_id, tracker_id, tracker_type, occurred_at, day_key, data, created_at, updated_at)
     VALUES ('e-1', 'user-1', 't-1', 'weight', 100, '2026-01-01', '{"entryType":"weight","weight":80}', 100, 100)`,
  ).run()
}

function seedDuplicates(db) {
  // Fitness: one duplicate group (user-1, 2026-02-01) — last-writer-wins survivor is a-2-late.
  const insA = db.prepare(
    `INSERT INTO fitness_calendar_assignments (id, user_id, day_key, routine_id, created_at, updated_at, synced_at, convex_id)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
  )
  insA.run('a-1', 'user-1', '2026-01-01', 'r-1', 100, 100, 'cx-a-1')
  insA.run('a-dup-old', 'user-1', '2026-02-01', 'r-old', 200, 200, 'cx-dup-old')
  insA.run('a-dup-late', 'user-1', '2026-02-01', 'r-late', 250, 500, 'cx-dup-late')
  insA.run('a-2', 'user-2', '2026-02-01', 'r-2', 300, 300, 'cx-a-2')

  // Health: two duplicate groups. (user-1, weight) — earliest createdAt survivor is t-1.
  // (user-1, medication) — a tie on createdAt, broken by smallest id per the proposal's tie rule.
  const insT = db.prepare(
    `INSERT INTO health_trackers (id, user_id, type, name, enabled, sort_order, config, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  insT.run('t-1', 'user-1', 'weight', 'Weight', 1, 0, '{"unit":"kg"}', 100, 300)
  insT.run('t-dup', 'user-1', 'weight', 'Weight (2)', 1, 1, '{"unit":"kg"}', 200, 250)
  insT.run('t-m-a', 'user-1', 'medication', 'Med A', 1, 2, '{}', 100, 100)
  insT.run('t-m-b', 'user-1', 'medication', 'Med B', 1, 3, '{}', 100, 100)
  insT.run('t-solo', 'user-2', 'weight', 'Weight', 1, 0, '{}', 100, 100)

  // Events split across the duplicate (user-1, weight) trackers.
  const insE = db.prepare(
    `INSERT INTO health_events (id, user_id, tracker_id, tracker_type, occurred_at, day_key, data, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  insE.run('e-1', 'user-1', 't-1', 'weight', 110, '2026-01-02', '{"entryType":"weight","weight":79.5}', 110, 110)
  insE.run('e-2', 'user-1', 't-1', 'weight', 120, '2026-01-03', '{"entryType":"weight","weight":79.2}', 120, 120)
  insE.run('e-3', 'user-1', 't-dup', 'weight', 130, '2026-01-04', '{"entryType":"weight","weight":79.0}', 130, 130)
  insE.run('e-4', 'user-1', 't-m-a', 'medication', 140, '2026-01-05', '{"entryType":"dose"}', 140, 140)

  const insI = db.prepare(
    `INSERT INTO health_tracker_items (id, user_id, tracker_id, tracker_type, name, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  insI.run('i-1', 'user-1', 't-1', 'measurement', 'Neck', 'active', 150, 150)
  insI.run('i-2', 'user-1', 't-dup', 'measurement', 'Waist', 'active', 150, 150)
  insI.run('i-3', 'user-1', 't-m-b', 'medication', 'Metformin', 'active', 150, 150)
}

function runCli(dbPaths) {
  return execFileSync(process.execPath, [...CLI_RUNTIME_FLAGS, SCRIPT, ...dbPaths], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  })
}

describe('detect-duplicates-local.mjs (executed via node:sqlite CLI)', () => {
  it('reports zero duplicate groups for a clean seeded database', () => {
    const dbPath = createFixtureDb(seedClean)

    const stdout = runCli([dbPath])
    const [report] = JSON.parse(stdout)

    expect(report.fitnessCalendarAssignments.duplicateGroupCount).toBe(0)
    expect(report.healthTrackers.duplicateGroupCount).toBe(0)
    expect(report.tablesRead).toEqual([
      'fitness_calendar_assignments',
      'health_trackers',
      'health_events',
      'health_tracker_items',
    ])
  })

  it('reports exact duplicate groups with all row fields and per-tracker event/item counts', () => {
    const dbPath = createFixtureDb(seedDuplicates)

    const stdout = runCli([dbPath])
    const [report] = JSON.parse(stdout)

    // ── Fitness ──
    expect(report.fitnessCalendarAssignments.duplicateGroupCount).toBe(1)
    const fit = report.fitnessCalendarAssignments.groups[0]
    expect(fit.key).toEqual({ userId: 'user-1', dayKey: '2026-02-01' })
    expect(fit.count).toBe(2)
    expect(fit.rows.map((r) => r.id).sort()).toEqual(['a-dup-late', 'a-dup-old'])
    expect(fit.rows.map((r) => r.updated_at).sort((a, b) => a - b)).toEqual([200, 500])

    // ── Health ──
    expect(report.healthTrackers.duplicateGroupCount).toBe(2)

    const weight = report.healthTrackers.groups.find((g) => g.key.type === 'weight')
    expect(weight.key).toEqual({ userId: 'user-1', type: 'weight' })
    expect(weight.count).toBe(2)
    const t1 = weight.rows.find((r) => r.id === 't-1')
    const tDup = weight.rows.find((r) => r.id === 't-dup')
    expect(t1.created_at).toBe(100)
    expect(tDup.created_at).toBe(200)
    expect(t1.healthEventsCount).toBe(2)
    expect(tDup.healthEventsCount).toBe(1)
    expect(t1.healthTrackerItemsCount).toBe(1)
    expect(tDup.healthTrackerItemsCount).toBe(1)

    const medication = report.healthTrackers.groups.find((g) => g.key.type === 'medication')
    expect(medication.count).toBe(2)
    const tMa = medication.rows.find((r) => r.id === 't-m-a')
    const tMb = medication.rows.find((r) => r.id === 't-m-b')
    expect(tMa.created_at).toBe(100)
    expect(tMb.created_at).toBe(100)
    expect(tMa.healthEventsCount).toBe(1)
    expect(tMb.healthEventsCount).toBe(0)
    expect(tMb.healthTrackerItemsCount).toBe(1)
  })

  it('aborts with usage when no database path is given', () => {
    let failed = false
    try {
      runCli([])
    } catch (err) {
      failed = true
      const execError = err as { status?: number; stderr?: string }
      expect(execError.status).not.toBe(0)
      expect(execError.stderr).toContain('Usage:')
    }
    expect(failed).toBe(true)
  })
})
