// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

import migrationConfig from '@/lib/db/migrations/index'

const require = createRequire(import.meta.url)
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite')

type SqliteDb = InstanceType<typeof DatabaseSync>

// Mirrors runMigrations() in lib/db/drivers/expo-sqlite.ts: split on the
// Drizzle statement breakpoint and tolerate already-applied DDL so the
// suite exercises the exact semantics (and idempotency) the app runs.
function applyEntry(db: SqliteDb, idx: number): void {
  const key = 'm' + String(idx).padStart(4, '0')
  const sql = (migrationConfig.migrations as Record<string, string>)[key]
  if (!sql) throw new Error(`missing migration: ${key}`)
  const statements = sql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)
  for (const stmt of statements) {
    try {
      db.exec(stmt)
    } catch (e) {
      const msg = (e as Error)?.message ?? String(e)
      if (
        msg.includes('already exists') ||
        msg.includes('duplicate column name') ||
        msg.includes('no such column') ||
        msg.includes('no such index')
      ) {
        continue
      }
      throw e
    }
  }
}

function orderedIdx(): number[] {
  return [...migrationConfig.journal.entries].map((e) => e.idx).sort((a, b) => a - b)
}

// Pinned by tag (not position): later migrations may follow 0020.
function constraintEntryIdx(): number {
  const entry = migrationConfig.journal.entries.find(
    (e) => e.tag === '0020_fitness_calendar_assignments_user_day_key',
  )
  if (!entry) throw new Error('migration 0020 not registered')
  return entry.idx
}

function uniqueIndexOn(db: SqliteDb, table: string, name: string) {
  const list = db.prepare(`PRAGMA index_list(${table})`).all() as {
    name: string
    unique: number
    origin: string
  }[]
  return list.find((i) => i.name === name) ?? null
}

const ASSIGNMENT_UPSERT = `
  INSERT INTO fitness_calendar_assignments
    (id, user_id, day_key, routine_id, created_at, updated_at, convex_id)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(user_id, day_key) DO UPDATE SET
    routine_id = excluded.routine_id,
    updated_at = excluded.updated_at
`

describe('Proposal 1 — UNIQUE(user_id, day_key) on fitness_calendar_assignments', () => {
  it('registers the 0020 entry with the expected DDL', () => {
    const idx = constraintEntryIdx()
    const key = 'm' + String(idx).padStart(4, '0')
    expect((migrationConfig.migrations as Record<string, string>)[key]).toContain(
      'CREATE UNIQUE INDEX `fitness_calendar_assignments_user_day_key`',
    )
  })

  it('applies cleanly on a fresh DB and creates a unique (user_id, day_key) index', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const idx of orderedIdx()) applyEntry(db, idx)
      const index = uniqueIndexOn(db, 'fitness_calendar_assignments', 'fitness_calendar_assignments_user_day_key')
      expect(index).not.toBeNull()
      expect(index!.unique).toBe(1)
      // origin 'c': created explicitly by CREATE UNIQUE INDEX (a table-level
      // UNIQUE constraint would report 'u'; both enforce uniqueness).
      expect(index!.origin).toBe('c')
      const cols = db
        .prepare(`PRAGMA index_info(fitness_calendar_assignments_user_day_key)`)
        .all() as { seqno: number; cid: number; name: string }[]
      expect(cols.map((c) => c.name).sort()).toEqual(['day_key', 'user_id'])
    } finally {
      db.close()
    }
  })

  it('applies cleanly on a populated DB with existing non-duplicate rows (safe for real bitacora.db)', () => {
    const db = new DatabaseSync(':memory:')
    try {
      const constraintIdx = constraintEntryIdx()
      // Simulate Juan's real DB: every migration before the new constraint,
      // then rows accumulated across users and days.
      for (const idx of orderedIdx().filter((i) => i < constraintIdx)) applyEntry(db, idx)
      expect(
        uniqueIndexOn(db, 'fitness_calendar_assignments', 'fitness_calendar_assignments_user_day_key'),
      ).toBeNull()

      const insert = db.prepare(
        `INSERT INTO fitness_calendar_assignments
           (id, user_id, day_key, routine_id, created_at, updated_at, convex_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      const now = Date.now()
      insert.run('a1', 'user-juan', '2026-09-01', 'routine-a', now - 3000, now - 3000, 'a1')
      insert.run('a2', 'user-juan', '2026-09-02', 'routine-b', now - 2000, now - 2000, 'a2')
      insert.run('a3', 'user-juan', '2026-09-03', 'routine-a', now - 1000, now - 1000, 'a3')
      // Same day_key for a different user must NOT count as a duplicate.
      insert.run('a4', 'user-partner', '2026-09-01', 'routine-c', now - 1000, now - 1000, 'a4')

      // Landing the constraint on top of real data must succeed.
      applyEntry(db, constraintIdx)

      const count = (db.prepare('SELECT COUNT(*) AS n FROM fitness_calendar_assignments').get() as { n: number }).n
      expect(count).toBe(4)
      const index = uniqueIndexOn(db, 'fitness_calendar_assignments', 'fitness_calendar_assignments_user_day_key')
      expect(index).not.toBeNull()
      expect(index!.unique).toBe(1)

      // The constraint is enforced from here on: a duplicate plain insert fails.
      expect(() =>
        insert.run('a5', 'user-juan', '2026-09-01', 'routine-z', now, now, 'a5'),
      ).toThrow(/UNIQUE constraint failed.*fitness_calendar_assignments\.user_id.*day_key|UNIQUE constraint failed/i)
    } finally {
      db.close()
    }
  })

  it('converges concurrent assigns for the same (user_id, day_key) to one row (last-writer-wins)', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const idx of orderedIdx()) applyEntry(db, idx)
      const upsert = db.prepare(ASSIGNMENT_UPSERT)
      const now = Date.now()
      // Two devices assigning different routines to the same day.
      upsert.run('device-1-uuid', 'user-juan', '2026-09-10', 'routine-morning', now, now, 'device-1-uuid')
      upsert.run('device-2-uuid', 'user-juan', '2026-09-10', 'routine-evening', now + 1, now + 1, 'device-2-uuid')

      const rows = db
        .prepare(`SELECT * FROM fitness_calendar_assignments WHERE user_id = ? AND day_key = ?`)
        .all('user-juan', '2026-09-10') as Record<string, unknown>[]
      expect(rows).toHaveLength(1)
      expect(rows[0].routine_id).toBe('routine-evening')
      // Survivor keeps the first writer's durable identity.
      expect(rows[0].id).toBe('device-1-uuid')

      // A different day is unaffected.
      upsert.run('device-3-uuid', 'user-juan', '2026-09-11', 'routine-morning', now, now, 'device-3-uuid')
      const total = (db.prepare('SELECT COUNT(*) AS n FROM fitness_calendar_assignments').get() as { n: number }).n
      expect(total).toBe(2)
    } finally {
      db.close()
    }
  })

  it('is idempotent: re-running every migration (app restart) does not throw', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const idx of orderedIdx()) applyEntry(db, idx)
      for (const idx of orderedIdx()) applyEntry(db, idx)
      const index = uniqueIndexOn(db, 'fitness_calendar_assignments', 'fitness_calendar_assignments_user_day_key')
      expect(index).not.toBeNull()
    } finally {
      db.close()
    }
  })
})
