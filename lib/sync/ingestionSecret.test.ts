import { describe, expect, it, beforeEach, vi } from 'vitest'

vi.mock('drizzle-orm', () => ({
  eq: (_column: unknown, value: string) => value,
}))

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

const mutationMock = vi.fn()

vi.mock('@/lib/convex/client', () => ({
  convexClient: { mutation: (...args: unknown[]) => mutationMock(...args) },
}))

vi.mock('@/lib/convex/queries', () => ({
  api: {
    users: {
      ensureExternalIngestionSecret: 'ensureExternalIngestionSecret',
      regenerateExternalIngestionSecret: 'regenerateExternalIngestionSecret',
    },
  },
}))

const {
  ensureExternalIngestionSecret,
  regenerateExternalIngestionSecret,
} = await import('./ingestionSecret')

beforeEach(() => {
  store = new Map()
  mutationMock.mockReset()
})

describe('ingestionSecret (sync module)', () => {
  it('ensure returns the cached secret without hitting Convex', async () => {
    store.set('ingestionSecret', 'rcd_cached')

    await expect(ensureExternalIngestionSecret()).resolves.toBe('rcd_cached')
    expect(mutationMock).not.toHaveBeenCalled()
  })

  it('ensure calls the mutation and caches when nothing is cached', async () => {
    mutationMock.mockResolvedValue({ secret: 'rcd_new' })

    await expect(ensureExternalIngestionSecret()).resolves.toBe('rcd_new')
    expect(mutationMock).toHaveBeenCalledOnce()
    expect(store.get('ingestionSecret')).toBe('rcd_new')
  })

  it('regenerate always rotates via Convex and re-caches', async () => {
    store.set('ingestionSecret', 'rcd_old')
    mutationMock.mockResolvedValue({ secret: 'rcd_rotated' })

    await expect(regenerateExternalIngestionSecret()).resolves.toBe('rcd_rotated')
    expect(mutationMock).toHaveBeenCalledOnce()
    expect(store.get('ingestionSecret')).toBe('rcd_rotated')
  })
})
