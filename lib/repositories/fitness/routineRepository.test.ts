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

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c))
  if (cond?.type === 'eq') return getRowValue(row, cond.colName) === cond.val
  return true
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowsFor(ref: object): any[] {
  const name = state.tableNameByRef.get(ref)
  if (!name || !state.stores[name]) return []
  return [...state.stores[name].values()]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildDb(): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api: any = {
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
    select: () => ({
      from: (ref: object) => ({
        where: (cond: unknown) => {
          const conds = Array.isArray(cond) ? cond : [cond]
          const match = () => rowsFor(ref).filter((row) => evaluateCondition(row, conds))
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const res: any = {
            all: async () => match(),
            get: async () => match()[0],
          }
          res.orderBy = () => ({ all: res.all, get: res.get })
          return res
        },
      }),
    }),
    update: (ref: object) => ({
      set: (v: Record<string, unknown>) => ({
        where: async (cond: unknown) => {
          const conds = Array.isArray(cond) ? cond : [cond]
          let changes = 0
          for (const row of rowsFor(ref)) {
            if (evaluateCondition(row, conds)) {
              Object.assign(row, { ...v })
              changes++
            }
          }
          return { changes }
        },
      }),
    }),
    delete: (ref: object) => ({
      where: async (cond: unknown) => {
        const name = state.tableNameByRef.get(ref)
        const conds = Array.isArray(cond) ? cond : [cond]
        const store = name ? state.stores[name] : undefined
        if (!store) return { changes: 0 }
        let changes = 0
        for (const [key, row] of [...store.entries()]) {
          if (evaluateCondition(row, conds)) {
            store.delete(key)
            changes++
          }
        }
        return { changes }
      },
    }),
  }
  api.transaction = async (cb: (tx: unknown) => Promise<unknown>) => cb(api)
  return api
}

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => buildDb()),
}))

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  return {
    ...actual,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    eq: (col: any, val: any) => ({
      type: 'eq',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      colName: col && typeof col === 'object' && 'name' in col ? (col as any).name : String(col),
      val,
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    and: (...conds: any[]) => conds,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    asc: (col: any) => col,
  }
})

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
import {
  fitnessRoutines,
  fitnessExercises,
  fitnessCalendarAssignments,
  fitnessWorkoutLogs,
  fitnessExerciseNotes,
} from '@/lib/db/schema'
import type { UserId, RoutineId, ExerciseId } from '@/lib/types/branded'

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

function seedRoutine(id: string, convexId: string) {
  state.stores['fitness_routines'].set(id, {
    id, userId: USER, name: 'Legs', exercises: [],
    createdAt: 1, updatedAt: 1, convexId,
  })
}

function seedExercise(id: string, routineId: string, convexId: string, order = 0) {
  state.stores['fitness_exercises'].set(id, {
    id, userId: USER, routineId, name: 'Squat', sets: 3, reps: 10, order,
    trackSides: null, notes: null, createdAt: 1, updatedAt: 1, convexId,
  })
}

function seedLog(id: string, exerciseId: string, convexId: string) {
  state.stores['fitness_workout_logs'].set(id, {
    id, userId: USER, exerciseId, dayKey: '2026-01-10', setNumber: 1,
    reps: 10, weight: 100, side: null, createdAt: 1, updatedAt: 1, convexId,
  })
}

function seedNote(id: string, exerciseId: string, convexId: string) {
  state.stores['fitness_exercise_notes'].set(id, {
    id, userId: USER, exerciseId, dayKey: '2026-01-10', notes: 'felt good',
    createdAt: 1, updatedAt: 1, convexId,
  })
}

function registerAllFitnessTables() {
  registerTable('fitness_routines', fitnessRoutines)
  registerTable('fitness_exercises', fitnessExercises)
  registerTable('fitness_calendar_assignments', fitnessCalendarAssignments)
  registerTable('fitness_workout_logs', fitnessWorkoutLogs)
  registerTable('fitness_exercise_notes', fitnessExerciseNotes)
}

describe('routineRepository.delete: cascades to workout logs and exercise notes (Bug A)', () => {
  beforeEach(() => {
    registerAllFitnessTables()
    state.enqueued.length = 0
    state.idCounter = 0
  })

  it('deletes the routine exercises logs/notes locally and enqueues their deletes', async () => {
    seedRoutine('r-1', 'convex-r-1')
    seedExercise('ex-1', 'r-1', 'convex-ex-1', 0)
    seedExercise('ex-2', 'r-1', 'convex-ex-2', 1)
    seedLog('log-1', 'ex-1', 'convex-log-1')
    seedLog('log-2', 'ex-2', 'convex-log-2')
    seedNote('note-1', 'ex-1', 'convex-note-1')
    // Logs for another routine's exercise must survive the cascade.
    seedExercise('ex-other', 'r-other', 'convex-ex-other', 0)
    seedLog('log-other', 'ex-other', 'convex-log-other')

    await routineRepository.delete('r-1' as RoutineId)

    expect(state.stores['fitness_routines'].size).toBe(0)
    expect(state.stores['fitness_exercises'].size).toBe(1)
    expect(state.stores['fitness_workout_logs'].size).toBe(1)
    expect([...state.stores['fitness_workout_logs'].keys()]).toEqual(['log-other'])
    expect(state.stores['fitness_exercise_notes'].size).toBe(0)

    const logDeletes = state.enqueued.filter((e) => e.tableName === 'fitness_workout_logs')
    const noteDeletes = state.enqueued.filter((e) => e.tableName === 'fitness_exercise_notes')
    expect(logDeletes).toHaveLength(2)
    expect(logDeletes.every((e) => e.operation === 'delete')).toBe(true)
    expect(logDeletes.map((e) => e.recordId).sort()).toEqual(['convex-log-1', 'convex-log-2'])
    expect(noteDeletes).toHaveLength(1)
    expect(noteDeletes[0].operation).toBe('delete')
    expect(noteDeletes[0].recordId).toBe('convex-note-1')
  })
})

describe('routineRepository.reorderExercises resolves convexIds (Bug B)', () => {
  beforeEach(() => {
    registerAllFitnessTables()
    state.enqueued.length = 0
    state.idCounter = 0
  })

  it('enqueues updates keyed by convexId after a sync writeback', async () => {
    seedRoutine('r-1', 'convex-r-1')
    seedExercise('ex-1', 'r-1', 'convex-ex-1', 0)
    seedExercise('ex-2', 'r-1', 'convex-ex-2', 1)

    await routineRepository.reorderExercises([
      { id: 'ex-2' as ExerciseId, order: 0 },
      { id: 'ex-1' as ExerciseId, order: 1 },
    ])

    const updates = state.enqueued.filter((e) => e.tableName === 'fitness_exercises')
    expect(updates).toHaveLength(2)
    expect(updates.every((e) => e.operation === 'update')).toBe(true)
    // The server resolves updates by Convex _id, so a raw local id would reject.
    expect(updates.map((e) => e.recordId).sort()).toEqual(['convex-ex-1', 'convex-ex-2'])
    for (const u of updates) {
      expect((u.payload as Record<string, unknown>).id).toBe(u.recordId)
    }
    const byId = Object.fromEntries(updates.map((u) => [u.recordId, u.payload as Record<string, unknown>]))
    expect(byId['convex-ex-2'].order).toBe(0)
    expect(byId['convex-ex-1'].order).toBe(1)
  })
})
