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

// Pinned by tag (not position): later migrations may follow 0021.
function constraintEntryIdx(): number {
  const entry = migrationConfig.journal.entries.find(
    (e) => e.tag === '0021_health_trackers_user_type',
  )
  if (!entry) throw new Error('migration 0021 not registered')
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

const TRACKER_INSERT = `
  INSERT INTO health_trackers
    (id, user_id, type, name, enabled, sort_order, config, created_at, updated_at, convex_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`

describe('Proposal 2 — UNIQUE(user_id, type) on health_trackers', () => {
  it('registers the 0021 entry with the expected DDL', () => {
    const idx = constraintEntryIdx()
    const key = 'm' + String(idx).padStart(4, '0')
    expect((migrationConfig.migrations as Record<string, string>)[key]).toContain(
      'CREATE UNIQUE INDEX `health_trackers_user_type`',
    )
  })

  it('applies cleanly on a fresh DB and creates a unique (user_id, type) index', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const idx of orderedIdx()) applyEntry(db, idx)
      const index = uniqueIndexOn(db, 'health_trackers', 'health_trackers_user_type')
      expect(index).not.toBeNull()
      expect(index!.unique).toBe(1)
      // origin 'c': created explicitly by CREATE UNIQUE INDEX.
      expect(index!.origin).toBe('c')
      const cols = db
        .prepare('PRAGMA index_info(health_trackers_user_type)')
        .all() as { seqno: number; cid: number; name: string }[]
      expect(cols.map((c) => c.name).sort()).toEqual(['type', 'user_id'])
      // The Proposal 1 index from the same chain is still in place.
      expect(uniqueIndexOn(db, 'fitness_calendar_assignments', 'fitness_calendar_assignments_user_day_key')).not.toBeNull()
    } finally {
      db.close()
    }
  })

  it('applies cleanly on a populated DB with existing non-duplicate rows (safe for real bitacora.db)', () => {
    const db = new DatabaseSync(':memory:')
    try {
      const constraintIdx = constraintEntryIdx()
      // Simulate Juan's real DB: every migration before the new constraint,
      // then one tracker per type plus the same type for a different user
      // (which must NOT count as a duplicate).
      for (const idx of orderedIdx().filter((i) => i < constraintIdx)) applyEntry(db, idx)
      expect(uniqueIndexOn(db, 'health_trackers', 'health_trackers_user_type')).toBeNull()

      const insert = db.prepare(TRACKER_INSERT)
      const now = Date.now()
      insert.run('t-weight', 'user-juan', 'weight', 'Weight', 1, 0, '{"unit":"kg"}', now - 3000, now - 3000, 't-weight')
      insert.run('t-steps', 'user-juan', 'steps', 'Steps', 1, 1, '{"unit":"steps"}', now - 2000, now - 2000, 't-steps')
      insert.run('t-cal', 'user-juan', 'calories', 'Calories', 1, 2, '{}', now - 1000, now - 1000, 't-cal')
      insert.run('t-w2', 'user-partner', 'weight', 'Weight', 1, 0, '{"unit":"kg"}', now - 1000, now - 1000, 't-w2')

      // Landing the constraint on top of real data must succeed.
      applyEntry(db, constraintIdx)

      const count = (db.prepare('SELECT COUNT(*) AS n FROM health_trackers').get() as { n: number }).n
      expect(count).toBe(4)
      expect(uniqueIndexOn(db, 'health_trackers', 'health_trackers_user_type')).not.toBeNull()

      // The constraint is enforced from here on: a duplicate plain insert fails.
      expect(() =>
        insert.run('t-dup', 'user-juan', 'weight', 'Weight', 1, 0, '{}', now, now, 't-dup'),
      ).toThrow(/UNIQUE constraint failed/i)
    } finally {
      db.close()
    }
  })

  it('converges a concurrent cross-device setup race to one tracker (conflict + re-read)', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const idx of orderedIdx()) applyEntry(db, idx)
      const insert = db.prepare(TRACKER_INSERT)
      const now = Date.now()

      // Device A sets up first.
      insert.run('dev-a', 'user-juan', 'medication', 'Medication', 1, 3, '{}', now, now, 'dev-a')
      // Device B's find-then-create lost the race: its insert hits the
      // unique violation, so setup re-reads the winner instead of forking.
      let winner: Record<string, unknown> | undefined
      try {
        insert.run('dev-b', 'user-juan', 'medication', 'Medication', 1, 3, '{}', now + 1, now + 1, 'dev-b')
      } catch (err) {
        expect(String((err as Error)?.message ?? err)).toMatch(/UNIQUE constraint failed/i)
        winner = db
          .prepare('SELECT * FROM health_trackers WHERE user_id = ? AND type = ?')
          .get('user-juan', 'medication') as Record<string, unknown> | undefined
      }
      expect(winner?.id).toBe('dev-a')

      const rows = db
        .prepare('SELECT * FROM health_trackers WHERE user_id = ? AND type = ?')
        .all('user-juan', 'medication') as Record<string, unknown>[]
      expect(rows).toHaveLength(1)

      // Other types are unaffected.
      insert.run('dev-c', 'user-juan', 'measurement', 'Measurements', 1, 4, '{}', now, now, 'dev-c')
      const total = (db.prepare('SELECT COUNT(*) AS n FROM health_trackers').get() as { n: number }).n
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
      expect(uniqueIndexOn(db, 'health_trackers', 'health_trackers_user_type')).not.toBeNull()
    } finally {
      db.close()
    }
  })
})
