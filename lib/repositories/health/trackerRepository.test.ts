import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── In-memory Drizzle-ish DB (same shape as workoutRepository.test.ts) ───
const TABLES = new Map<any, any[]>()

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c))
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val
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
  }
})

vi.mock('@/lib/sync/idGenerator', () => ({ generateId: vi.fn(() => 'test-gen-id') }))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts)
  }),
}))

// ─── Module under test (real resolveFkField against the mocked db) ───
import { trackerRepository } from './trackerRepository'
import { healthTrackers } from '@/lib/db/schema/health'
import { syncIdMap } from '@/lib/db/schema/sync'

const USER = 'user-1'
const CLIENT_UUID = 'client-uuid-1'
const REAL_CONVEX_ID = 'convex-real-1'

function seedTracker(overrides: Record<string, unknown> = {}) {
  TABLES.set(healthTrackers, [
    {
      id: CLIENT_UUID,
      userId: USER,
      type: 'weight',
      name: 'Weight',
      enabled: true,
      sortOrder: 0,
      config: { unit: 'kg' },
      createdAt: 1000,
      updatedAt: 1000,
      // Pre-push: create seeded convexId = recordId (trackerRepository.create),
      // the push write-back has not run yet on this device.
      convexId: CLIENT_UUID,
      ...overrides,
    },
  ])
}

function seedIdMap(clientUuid: string, convexId: string) {
  TABLES.set(syncIdMap, [
    { clientUuid, convexId, tableName: 'health_trackers', syncedAt: 2000 },
  ])
}

describe('trackerRepository.update — pre-push recordId resolution (health Q11)', () => {
  beforeEach(() => {
    TABLES.clear()
    state.enqueued.length = 0
  })

  it('resolves the enqueued recordId via sync_id_map instead of the bare client UUID', async () => {
    // Tracker created locally (convexId still equals the client UUID) while
    // a durable client-UUID → Convex _id mapping already exists — e.g. the
    // insert round-tripped in an earlier batch. The server update branch does
    // a direct get(recordId) with no insertIdMap fallback, so enqueueing the
    // bare client UUID is rejected and parks as conflict after 3 retries.
    seedTracker()
    seedIdMap(CLIENT_UUID, REAL_CONVEX_ID)

    await trackerRepository.update(CLIENT_UUID, { enabled: true })

    const update = state.enqueued.find((e) => e.operation === 'update')
    expect(update?.tableName).toBe('health_trackers')
    expect(update?.recordId).toBe(REAL_CONVEX_ID)
  })

  it('falls back to convexId ?? id when no durable mapping exists', async () => {
    seedTracker()
    TABLES.set(syncIdMap, [])

    await trackerRepository.update(CLIENT_UUID, { enabled: true })

    const update = state.enqueued.find((e) => e.operation === 'update')
    expect(update?.recordId).toBe(CLIENT_UUID)
  })

  it('resolves the enqueued recordId via sync_id_map on archive', async () => {
    seedTracker()
    seedIdMap(CLIENT_UUID, REAL_CONVEX_ID)

    await trackerRepository.archive(CLIENT_UUID)

    const update = state.enqueued.find((e) => e.operation === 'update')
    expect(update?.recordId).toBe(REAL_CONVEX_ID)
  })
})
