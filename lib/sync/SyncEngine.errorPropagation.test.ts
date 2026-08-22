import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { SyncProvider } from './SyncProvider'

// ─── Hoisted state: fake driver table identification + seeded queue rows. ───
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const pendingQueue: Array<Record<string, unknown>> = []
  return { tableNameByRef, pendingQueue }
})

// Fake driver: the only reads that matter are the sync_queue pending selects
// (push), which return the seeded rows so the fake provider.push is actually
// reached. Everything else is a benign chain so the logger's persistence and
// the engine's sync_meta reads never throw.
vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let pendingTable: object | null = null
    const query: any = {
      select: () => query,
      from: (t: object) => {
        pendingTable = t
        return query
      },
      insert: () => query,
      update: () => query,
      delete: () => query,
      set: () => query,
      values: () => query,
      where: () => query,
      limit: () => query,
      get: async () => undefined,
      all: async () =>
        pendingTable && state.tableNameByRef.get(pendingTable) === 'sync_queue'
          ? [...state.pendingQueue]
          : [],
    }
    return query
  }),
}))

import { SyncEngine } from './SyncEngine'
import { setSyncLogSink, type SyncLogRow } from './logger'
import { syncQueue } from '@/lib/db/schema'

state.tableNameByRef.set(syncQueue as object, 'sync_queue')

class FakeProvider implements SyncProvider {
  push = vi.fn()
  pull = vi.fn()
  subscribe = vi.fn(() => () => {})
  authenticate = vi.fn(async () => {})
  isOnline = vi.fn(() => true)
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('SyncEngine.sync error propagation', () => {
  beforeEach(() => {
    state.pendingQueue.length = 0
    setSyncLogSink(null)
  })

  it('propagates a provider.push rejection and logs a cycle_error row', async () => {
    state.pendingQueue.push({
      id: 'q-1',
      tableName: 'finance_transactions',
      recordId: 'tx-1',
      operation: 'insert',
      payload: JSON.stringify({ amount: 10 }),
      clientId: 'test-client',
      clientTimestamp: Date.now(),
      status: 'pending',
      retryCount: 0,
    })

    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    const provider = new FakeProvider()
    const boom = new Error('boom')
    provider.push.mockRejectedValue(boom)

    const engine = new SyncEngine(provider)
    await expect(engine.sync()).rejects.toBe(boom)
    await flush()

    // The failure surfaced as a cycle_error event carrying the same message.
    const cycleError = captured.find((r) => r.event === 'cycle_error')
    expect(cycleError).toBeDefined()
    expect(cycleError!.level).toBe('error')
    expect(JSON.parse(cycleError!.data!)).toEqual({ message: 'boom' })
  })
})