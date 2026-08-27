import { describe, expect, it, vi } from 'vitest'
import type { PullResult, SyncProvider, SyncResult } from './SyncProvider'

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    const query: any = {
      select: () => query,
      from: () => query,
      where: () => query,
      limit: () => query,
      get: async () => undefined,
      all: async () => [],
      insert: () => query,
      update: () => query,
      set: () => query,
      values: () => query,
    }
    return query
  }),
}))

import { SyncEngine } from './SyncEngine'

const emptyPull: PullResult = { changes: [], timestamp: 1, cursor: null, hasMore: false }
const emptyPush: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, accepted: [], rejected: [] }

class DeferredProvider implements SyncProvider {
  push = vi.fn(async () => emptyPush)
  pull = vi.fn<() => Promise<PullResult>>()
  subscribe = vi.fn(() => () => {})
  authenticate = vi.fn(async () => {})
  isOnline = vi.fn(() => true)
}

describe('SyncEngine serialized drain', () => {
  it('coalesces sync requests without overlapping provider calls or dropping the second request', async () => {
    const provider = new DeferredProvider()
    let releasePull!: () => void
    provider.pull.mockImplementationOnce(() => new Promise((resolve) => {
      releasePull = () => resolve(emptyPull)
    })).mockResolvedValue(emptyPull)
    const engine = new SyncEngine(provider)

    const first = engine.sync('interval')
    await vi.waitFor(() => expect(provider.pull).toHaveBeenCalledTimes(1))
    const second = engine.sync('watermark')

    expect(provider.pull).toHaveBeenCalledTimes(1)
    releasePull()
    await Promise.all([first, second])

    // Each empty page is retried once by the engine.
    expect(provider.pull).toHaveBeenCalledTimes(4)
    expect(provider.push).toHaveBeenCalledTimes(0)
    expect(engine.isSyncing).toBe(false)
  })
})
