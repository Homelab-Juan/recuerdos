import { describe, expect, it, vi } from 'vitest'

vi.mock('drizzle-orm', () => ({
  eq: () => ({}),
  asc: () => ({}),
  desc: () => ({}),
}))

// Sequence-based fake: getSyncMetrics issues its queries in a fixed order
// (pending.all, conflict.all, lastSynced.all, oldest.all, meta.get), so each
// terminal call pops the next canned response.
let allResponses: unknown[][] = []
let getResponses: unknown[] = []

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {}
    chain.select = () => chain
    chain.from = () => chain
    chain.where = () => chain
    chain.orderBy = () => chain
    chain.limit = () => chain
    chain.all = async () => allResponses.shift() ?? []
    chain.get = async () => getResponses.shift() ?? undefined
    return chain
  }),
}))

const { getSyncMetrics } = await import('./syncMetrics')

describe('getSyncMetrics', () => {
  it('reports pending/conflict counts, queue age and lastPulledAt', async () => {
    const now = Date.now()
    allResponses = [
      [{ clientTimestamp: now - 9000 }, { clientTimestamp: now - 1000 }],
      [{ id: 'c1' }],
      [{ createdAt: 123 }],
      [{ clientTimestamp: now - 9000 }],
    ]
    getResponses = [{ key: 'lastPulledAt', value: '999' }]

    const metrics = await getSyncMetrics()

    expect(metrics.pendingCount).toBe(2)
    expect(metrics.conflictCount).toBe(1)
    expect(metrics.lastSyncedAt).toBe(123)
    expect(metrics.lastPulledAt).toBe(999)
    expect(metrics.queueAge).not.toBeNull()
    expect(metrics.queueAge as number).toBeGreaterThanOrEqual(9000)
    expect(metrics.queueAge as number).toBeLessThan(60000)
  })

  it('returns zeros/nulls on an empty queue with no pull yet', async () => {
    allResponses = [[], [], [], []]
    getResponses = [undefined]

    const metrics = await getSyncMetrics()

    expect(metrics).toEqual({
      pendingCount: 0,
      conflictCount: 0,
      lastSyncedAt: null,
      queueAge: null,
      lastPulledAt: null,
    })
  })
})
