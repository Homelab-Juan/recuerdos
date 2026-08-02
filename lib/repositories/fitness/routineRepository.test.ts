import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted state: table registration + in-memory stores ───
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const stores: Record<string, Map<string, any>> = {}
  const enqueued: Array<{
    tableName: string
    recordId: string
    operation: string
    payload: unknown
  }> = []
  let idCounter = 0
  return { tableNameByRef, stores, enqueued, idCounter }
})

function registerTable(name: string, ref: object): void {
  state.tableNameByRef.set(ref, name)
  state.stores[name] = new Map()
}

// ─── Mocks ───

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    const db: any = {
      // Raw SQLite client used by SyncEngine.doPush to rewrite convex_id
      // after a successful push: `UPDATE <table> SET convex_id = ? WHERE convex_id = ?`.
      $client: {
        runAsync: async (sql: string, params: any[]) => {
          const m = sql.match(/^UPDATE\s+(\w+)/)
          const tableName = m?.[1]
          if (!tableName || !state.stores[tableName]) return { rowsAffected: 0 }
          const [convexId, clientUuid] = params
          const store = state.stores[tableName]
          for (const [key, row] of store.entries()) {
            if (row.convexId === clientUuid) store.set(key, { ...row, convexId })
          }
          return { rowsAffected: 1 }
        },
      },
      insert: (ref: object) => ({
        values: (v: Record<string, unknown> | Record<string, unknown>[]) => {
          const name = state.tableNameByRef.get(ref) as string
          const store = state.stores[name]
          const rows = Array.isArray(v) ? v : [v]
          for (const row of rows) {
            store.set((row.id ?? row.convexId) as string, { ...row })
          }
          return Promise.resolve({ lastInsertRowid: 0, changes: rows.length })
        },
      }),
    }
    return db
  }),
}))

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => {
    state.idCounter += 1
    return `test-uuid-${state.idCounter}`
  }),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts)
  }),
}))

// ─── Module under test ───
import { routineRepository } from './routineRepository'
import { fitnessRoutines, fitnessExercises } from '@/lib/db/schema'
import type { UserId, ExerciseId } from '@/lib/types/branded'

const USER = 'user-1' as UserId

function exRef(exerciseId: string, name: string, sets: number, reps: number, extra?: Partial<{ order: number; trackSides: boolean; notes: string }>) {
  return {
    exerciseId: exerciseId as ExerciseId,
    name,
    sets,
    reps,
    order: extra?.order ?? 0,
    ...(extra?.trackSides !== undefined ? { trackSides: extra.trackSides } : {}),
    ...(extra?.notes !== undefined ? { notes: extra.notes } : {}),
  }
}

describe('routineRepository.create: exercises sync with the routine (Finding #17)', () => {
  beforeEach(() => {
    registerTable('fitness_routines', fitnessRoutines)
    registerTable('fitness_exercises', fitnessExercises)
    state.enqueued.length = 0
    state.idCounter = 0
  })

  it('enqueues an insert for every exercise created with the routine', async () => {
    await routineRepository.create({
      userId: USER,
      name: 'Push day',
      exercises: [
        exRef('ex-1', 'Bench press', 3, 10, { order: 0 }),
        exRef('ex-2', 'OHP', 3, 8, { order: 1 }),
        exRef('ex-3', 'Lateral raise', 4, 12, { order: 2, trackSides: true, notes: 'slow' }),
      ],
    })

    const routineEnqueues = state.enqueued.filter((e) => e.tableName === 'fitness_routines')
    const exerciseEnqueues = state.enqueued.filter((e) => e.tableName === 'fitness_exercises')

    expect(routineEnqueues).toHaveLength(1)
    // Pre-fix code enqueues only the routine — the exercises are locally
    // inserted but never pushed, so they are invisible to other devices.
    expect(exerciseEnqueues).toHaveLength(3)

    // Payload shape matches the Phase 2e `addExercise` enqueue exactly
    // (the shape `applyChanges` expects for a `fitness_exercises` insert).
    const routineRecordId = routineEnqueues[0].recordId
    for (let i = 0; i < exerciseEnqueues.length; i++) {
      const q = exerciseEnqueues[i]
      expect(q.operation).toBe('insert')
      expect(q.recordId).toBe(state.stores['fitness_exercises'].get(q.recordId)?.convexId)
      const payload = q.payload as Record<string, unknown>
      expect(payload.id).toBe(q.recordId)
      expect(payload.routineId).toBe(routineRecordId)
      expect(typeof payload.createdAt).toBe('number')
      expect(typeof payload.updatedAt).toBe('number')
    }

    const first = exerciseEnqueues[0].payload as Record<string, unknown>
    expect(first.name).toBe('Bench press')
    expect(first.sets).toBe(3)
    expect(first.reps).toBe(10)
    expect(first.order).toBe(0)

    const third = exerciseEnqueues[2].payload as Record<string, unknown>
    expect(third.name).toBe('Lateral raise')
    expect(third.trackSides).toBe(true)
    expect(third.notes).toBe('slow')
  })

  it('enqueues the routine before its exercises and survives a push round-trip remap', async () => {
    await routineRepository.create({
      userId: USER,
      name: 'Push day',
      exercises: [
        exRef('ex-1', 'Bench press', 3, 10),
        exRef('ex-2', 'OHP', 3, 8),
      ],
    })

    // Parent-first ordering: `applyChanges` populates `insertIdMap` as each
    // insert succeeds, so the routine insert must precede its exercises in the
    // same push batch for the FK remap to resolve.
    expect(state.enqueued.map((e) => e.tableName)).toEqual([
      'fitness_routines',
      'fitness_exercises',
      'fitness_exercises',
    ])

    // Simulate the server accepting every queued insert and returning a real
    // Convex _id via insertIdMap, then run the exact SQL SyncEngine.doPush
    // executes to rewrite the local convex_id (lib/sync/SyncEngine.ts:367-394).
    const { getDb } = await import('@/lib/db/driver')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db: any = await getDb()
    let serverCounter = 0
    for (const q of state.enqueued) {
      const serverId = `convex-${++serverCounter}`
      await db.$client.runAsync(
        `UPDATE ${q.tableName} SET convex_id = ? WHERE convex_id = ?`,
        [serverId, q.recordId],
      )
    }

    // The routine and both exercises carry real Convex _ids after the round-trip,
    // proving their enqueued recordIds matched the locally inserted rows.
    expect(state.stores['fitness_routines'].get('test-uuid-1').convexId).toBe('convex-1')
    expect(state.stores['fitness_exercises'].get('test-uuid-2').convexId).toBe('convex-2')
    expect(state.stores['fitness_exercises'].get('test-uuid-3').convexId).toBe('convex-3')
  })
})
