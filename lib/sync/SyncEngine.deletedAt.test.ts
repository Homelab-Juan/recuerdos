import { describe, expect, it, vi, beforeEach } from 'vitest'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import type { SyncChange } from './SyncProvider'
import {
  fitnessExercises,
  fitnessWorkouts,
  healthEvents,
  healthTrackerItems,
  syncLogs,
  syncMeta,
} from '@/lib/db/schema'

// ─── Hoisted state: capture insert/update (table, data) pairs exactly as
// SyncEngine.applyPulledRecords passes them to the driver, plus a per-table
// "existing row" the select-before-upsert can return. ───
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const existingRows: Record<string, Record<string, unknown> | undefined> = {}
  const inserts: Array<{ table: unknown; data: Record<string, unknown> }> = []
  const updates: Array<{ table: unknown; set: Record<string, unknown> }> = []
  return { tableNameByRef, existingRows, inserts, updates }
})

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    const db: any = {
      insert: (ref: object) => ({
        values: (data: Record<string, unknown>) => {
          const name = state.tableNameByRef.get(ref as object) ?? 'unknown'
          if (name !== 'sync_logs' && name !== 'sync_meta') {
            state.inserts.push({ table: ref, data })
          }
          return Promise.resolve({ lastInsertRowid: 0, changes: 1 })
        },
      }),
      update: (ref: object) => ({
        set: (setData: Record<string, unknown>) => ({
          where: () => {
            const name = state.tableNameByRef.get(ref as object) ?? 'unknown'
            if (name !== 'sync_logs' && name !== 'sync_meta') {
              state.updates.push({ table: ref, set: setData })
            }
            return Promise.resolve({ changes: 1 })
          },
        }),
      }),
      select: () => ({
        from: (ref: object) => ({
          where: () => ({
            get: () => state.existingRows[state.tableNameByRef.get(ref) as string] ?? undefined,
          }),
        }),
      }),
    }
    return db
  }),
}))

import { SyncEngine } from './SyncEngine'

const dialect = new SQLiteSyncDialect()

function renderInsert(table: unknown, data: Record<string, unknown>): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sql = dialect.buildInsertQuery({
    table: table as any,
    values: [data as any],
    onConflict: [],
    returning: undefined,
    withList: [],
    select: undefined,
  })
  return dialect.sqlToQuery(sql).sql
}

function renderUpdate(table: unknown, set: Record<string, unknown>): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sql = dialect.buildUpdateQuery({
    table: table as any,
    set: set as any,
    where: undefined,
    returning: undefined,
    withList: [],
    joins: [],
    from: undefined,
    limit: undefined,
    orderBy: undefined,
  })
  return dialect.sqlToQuery(sql).sql
}

function change(
  tableName: string,
  operation: 'insert' | 'update',
  payload: Record<string, unknown>,
): SyncChange {
  return {
    tableName,
    recordId: payload.id as string,
    operation,
    payload,
    clientId: 'test-client',
    clientTimestamp: Date.now(),
  }
}

// Tables whose Convex schema still declares `deletedAt` (convex/schema.ts)
// but whose local Drizzle schema no longer has the column (dropped in
// 0008_living_cerise.sql for fitness_exercises, fitness_workouts,
// health_events, health_tracker_items).
const DELETED_AT_TABLES = [
  { name: 'fitness_exercises', table: fitnessExercises },
  { name: 'fitness_workouts', table: fitnessWorkouts },
  { name: 'health_events', table: healthEvents },
  { name: 'health_tracker_items', table: healthTrackerItems },
]

describe('SyncEngine.applyPulledRecords: pulled deletedAt field (Finding #6)', () => {
  beforeEach(() => {
    state.inserts.length = 0
    state.updates.length = 0
    for (const { name, table } of DELETED_AT_TABLES) {
      state.tableNameByRef.set(table, name)
      state.existingRows[name] = undefined
    }
    state.tableNameByRef.set(syncLogs as object, 'sync_logs')
    state.tableNameByRef.set(syncMeta as object, 'sync_meta')
  })

  it('silently drops deletedAt on insert — no error, no deleted_at column emitted', async () => {
    const engine = new SyncEngine({} as never)
    await (engine as any).applyPulledRecords([
      change('fitness_exercises', 'insert', {
        id: 'convex-ex-1',
        userId: 'user-1',
        routineId: 'convex-routine-1',
        name: 'Bench press',
        sets: 3,
        reps: 10,
        order: 0,
        createdAt: 100,
        updatedAt: 100,
        deletedAt: 500, // server soft-delete marker must be ignored locally
      }),
    ])

    expect(state.inserts).toHaveLength(1)
    const sql = renderInsert(state.inserts[0].table, state.inserts[0].data)
    expect(sql).toContain('"fitness_exercises"')
    expect(sql).toContain('"sets"')
    expect(sql).not.toContain('deleted_at')
  })

  it('silently drops deletedAt on update of an existing row', async () => {
    state.existingRows['fitness_exercises'] = { id: 'convex-ex-1' }
    const engine = new SyncEngine({} as never)
    await (engine as any).applyPulledRecords([
      change('fitness_exercises', 'update', {
        id: 'convex-ex-1',
        userId: 'user-1',
        routineId: 'convex-routine-1',
        name: 'Bench press',
        sets: 4,
        reps: 8,
        order: 0,
        createdAt: 100,
        updatedAt: 200,
        deletedAt: 500,
      }),
    ])

    expect(state.updates).toHaveLength(1)
    const sql = renderUpdate(state.updates[0].table, state.updates[0].set)
    expect(sql).toContain('"sets"')
    expect(sql).not.toContain('deleted_at')
  })

  it('covers all four affected tables (regression guard for the finding set)', async () => {
    const engine = new SyncEngine({} as never)
    for (const { name, table } of DELETED_AT_TABLES) {
      await (engine as any).applyPulledRecords([
        change(name, 'insert', {
          id: `convex-${name}`,
          userId: 'user-1',
          name: 'x',
          createdAt: 100,
          updatedAt: 100,
          deletedAt: 500,
        }),
      ])
      expect(state.inserts.at(-1)?.table).toBe(table)
      const sql = renderInsert(state.inserts.at(-1)!.table, state.inserts.at(-1)!.data)
      expect(sql).toContain(`"${name}"`)
      expect(sql).not.toContain('deleted_at')
    }
    expect(state.inserts).toHaveLength(DELETED_AT_TABLES.length)
  })
})
