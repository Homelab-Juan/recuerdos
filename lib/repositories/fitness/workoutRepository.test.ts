import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── In-memory Drizzle-ish DB (extended from repositorySharing/cycleTrigger tests) ───
const TABLES = new Map<any, any[]>()

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c))
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val
  if (cond.type === 'or') return cond.conds.some((c: any) => evaluateCondition(row, c))
  return true
}

function createFakeDb(): any {
  const buildQueryResult = (table: any, conditions: any[]) => ({
    all: async () => {
      const rows = TABLES.get(table) ?? []
      return rows.filter((row) => evaluateCondition(row, conditions))
    },
    get: async () => {
      const rows = TABLES.get(table) ?? []
      return rows.find((row) => evaluateCondition(row, conditions))
    },
  })

  return {
    select: () => ({
      from: (table: any) => ({
        where: (cond: any) =>
          buildQueryResult(table, Array.isArray(cond) ? cond : [cond]),
      }),
    }),
    update: (table: any) => ({
      set: (v: Record<string, unknown>) => ({
        where: async (cond: any) => {
          const rows = TABLES.get(table) ?? []
          const conditions = Array.isArray(cond) ? cond : [cond]
          let changes = 0
          for (const row of rows) {
            if (evaluateCondition(row, conditions)) {
              Object.assign(row, { ...v })
              changes++
            }
          }
          return { changes }
        },
      }),
    }),
    delete: (table: any) => ({
      where: async (cond: any) => {
        const rows = TABLES.get(table) ?? []
        const conditions = Array.isArray(cond) ? cond : [cond]
        const remaining = rows.filter((row) => !evaluateCondition(row, conditions))
        TABLES.set(table, remaining)
        return { changes: rows.length - remaining.length }
      },
    }),
  }
}

const state = vi.hoisted(() => ({
  enqueued: [] as Array<{
    tableName: string
    recordId: string
    operation: string
    payload: unknown
  }>,
}))

// ─── Mocks ───

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  return {
    ...actual,
    eq: (col: any, val: any) => ({
      type: 'eq',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      val,
    }),
    and: (...conds: any[]) => conds,
    desc: (col: any) => col,
  }
})

vi.mock('@/lib/sync/idGenerator', () => ({ generateId: vi.fn(() => 'test-gen-id') }))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts)
  }),
}))

// ─── Module under test ───
import { workoutRepository } from './workoutRepository'
import { fitnessWorkouts } from '@/lib/db/schema'

const USER = 'user-1'

function seedWorkout(overrides: Record<string, unknown> = {}) {
  const row = {
    id: 'w-1',
    userId: USER,
    externalId: 'hk-1',
    dayKey: '2026-01-15',
    startedAt: Date.parse('2026-01-15T08:00:00Z'),
    endedAt: Date.parse('2026-01-15T09:00:00Z'),
    durationSeconds: 3600,
    name: 'Morning run',
    healthKitData: {
      activeEnergyBurnedKJ: 1200,
      avgHeartRate: 150,
      maxHeartRate: 172,
      minHeartRate: 98,
    },
    userMeta: { url: 'https://youtu.be/abc', lugar: 'Parque' },
    source: 'healthkit',
    createdAt: 1000,
    updatedAt: 1000,
    syncedAt: 1000,
    convexId: 'w-1',
    ...overrides,
  }
  TABLES.set(fitnessWorkouts, [row])
  return row
}

describe('workoutRepository.getById', () => {
  beforeEach(() => {
    TABLES.clear()
    state.enqueued.length = 0
  })

  it('returns the flat WorkoutDetail shape for a seeded row', async () => {
    seedWorkout()

    const detail = await workoutRepository.getById(USER, 'w-1')

    expect(detail).not.toBeNull()
    expect(detail?.id).toBe('w-1')
    expect(detail?.name).toBe('Morning run')
    expect(detail?.startedAt).toBe(Date.parse('2026-01-15T08:00:00Z'))
    expect(detail?.durationSeconds).toBe(3600)
    // healthKitData -> flat heart/energy fields
    expect(detail?.activeEnergyKJ).toBe(1200)
    expect(detail?.avgHeartRate).toBe(150)
    expect(detail?.maxHeartRate).toBe(172)
    expect(detail?.minHeartRate).toBe(98)
    // userMeta -> flat url/lugar fields
    expect(detail?.userMetaUrl).toBe('https://youtu.be/abc')
    expect(detail?.userMetaLugar).toBe('Parque')
  })

  it('returns null for an unknown workoutId (no enqueueWrite)', async () => {
    seedWorkout()

    const detail = await workoutRepository.getById(USER, 'missing')

    expect(detail).toBeNull()
    expect(state.enqueued).toHaveLength(0)
  })

  it('does not return a workout owned by another user', async () => {
    seedWorkout()

    const detail = await workoutRepository.getById('user-2', 'w-1')

    expect(detail).toBeNull()
  })
})

describe('workoutRepository.updateUserMetadata', () => {
  beforeEach(() => {
    TABLES.clear()
    state.enqueued.length = 0
  })

  it('patches userMeta and enqueues an update for fitness_workouts', async () => {
    seedWorkout()

    const result = await workoutRepository.updateUserMetadata(USER, 'w-1', {
      url: 'https://youtu.be/xyz',
      lugar: 'Casa',
    })

    expect(result.queued).toBe(true)

    const row = TABLES.get(fitnessWorkouts)?.[0]
    expect(row?.userMeta).toEqual({ url: 'https://youtu.be/xyz', lugar: 'Casa' })
    expect(typeof row?.updatedAt).toBe('number')

    expect(state.enqueued).toHaveLength(1)
    expect(state.enqueued[0].tableName).toBe('fitness_workouts')
    expect(state.enqueued[0].operation).toBe('update')
    expect(state.enqueued[0].recordId).toBe('w-1')
    const payload = state.enqueued[0].payload as Record<string, unknown>
    expect(payload.userMeta).toEqual({ url: 'https://youtu.be/xyz', lugar: 'Casa' })
  })

  it('clears a field when the value is undefined (mirrors server overwrite semantics)', async () => {
    seedWorkout()

    await workoutRepository.updateUserMetadata(USER, 'w-1', { lugar: 'Casa' })

    const row = TABLES.get(fitnessWorkouts)?.[0]
    expect(row?.userMeta).toEqual({ lugar: 'Casa' })
    const payload = state.enqueued[0].payload as Record<string, unknown>
    expect(payload.userMeta).toEqual({ lugar: 'Casa' })
  })

  it('throws when the workout does not exist', async () => {
    seedWorkout()

    await expect(
      workoutRepository.updateUserMetadata(USER, 'missing', { url: 'x' }),
    ).rejects.toThrow()
    expect(state.enqueued).toHaveLength(0)
  })
})

describe('workoutRepository.deleteWorkout', () => {
  beforeEach(() => {
    TABLES.clear()
    state.enqueued.length = 0
  })

  it('removes the local row and enqueues a delete for fitness_workouts', async () => {
    seedWorkout()

    const result = await workoutRepository.deleteWorkout(USER, 'w-1')

    expect(result.queued).toBe(true)
    expect(TABLES.get(fitnessWorkouts) ?? []).toHaveLength(0)

    expect(state.enqueued).toHaveLength(1)
    expect(state.enqueued[0].tableName).toBe('fitness_workouts')
    expect(state.enqueued[0].operation).toBe('delete')
    expect(state.enqueued[0].recordId).toBe('w-1')
  })

  it('throws when the workout does not exist', async () => {
    seedWorkout()

    await expect(workoutRepository.deleteWorkout(USER, 'missing')).rejects.toThrow()
    expect(state.enqueued).toHaveLength(0)
  })
})
