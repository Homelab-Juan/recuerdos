import { describe, expect, it, beforeEach, vi } from 'vitest'

vi.mock('drizzle-orm', () => ({
  eq: (_column: unknown, value: string) => value,
}))

// In-memory mock store for sync_meta (same shape as restoreState.test.ts)
let store: Map<string, string>

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let pendingOp = ''
    let pendingData: Record<string, unknown> = {}

    function makeWhere(): { get: () => Promise<{ key: string; value: string } | undefined> } & { then: (resolve: () => void) => void } {
      const result: any = {
        get: async () => {
          if (pendingOp === 'select')
            return store.has(pendingData.key as string)
              ? { key: pendingData.key as string, value: store.get(pendingData.key as string)! }
              : undefined
          return undefined
        },
        then(resolve: () => void) {
          if (pendingOp === 'update')
            store.set(pendingData.key as string, pendingData.value as string)
          if (pendingOp === 'delete') store.delete(pendingData.key as string)
          resolve()
        },
      }
      return result
    }

    const chain = {
      select: () => { pendingOp = 'select'; return chain },
      from: () => chain,
      insert: () => { pendingOp = 'insert'; return chain },
      update: () => { pendingOp = 'update'; return chain },
      delete: () => { pendingOp = 'delete'; return chain },
      set: (d: Record<string, unknown>) => { pendingData = d; return chain },
      values: (d: Record<string, unknown>) => {
        store.set(d.key as string, d.value as string)
        return chain
      },
      where: (key: string) => { pendingData.key = key; return makeWhere() },
    }
    return chain
  }),
}))

const { getSyncMetaValue, setSyncMetaValue } = await import('./syncMeta')

beforeEach(() => {
  store = new Map()
})

describe('syncMeta accessor', () => {
  it('returns null for a missing key', async () => {
    await expect(getSyncMetaValue('nope')).resolves.toBeNull()
  })

  it('round-trips set then get', async () => {
    await setSyncMetaValue('ingestionSecret', 'rcd_abc')
    await expect(getSyncMetaValue('ingestionSecret')).resolves.toBe('rcd_abc')
  })

  it('overwrites an existing key', async () => {
    await setSyncMetaValue('ingestionSecret', 'rcd_old')
    await setSyncMetaValue('ingestionSecret', 'rcd_new')
    await expect(getSyncMetaValue('ingestionSecret')).resolves.toBe('rcd_new')
  })
})
