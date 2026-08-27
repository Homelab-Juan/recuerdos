import { describe, expect, it, beforeEach, vi } from 'vitest'

vi.mock('drizzle-orm', () => ({
  eq: (_column: unknown, value: string) => value,
}))

// In-memory mock store for sync_meta
let store: Map<string, string>

// Mock getDb to return a drizzle-like query builder against the in-memory store
vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let pendingOp = ''
    let pendingData: Record<string, unknown> = {}

    // where() returns a thenable + get() combo so both
    //   await db.update().set().where()  (update/delete — no .get())
    //   await db.select().from().where().get()  (select — uses .get())
    // work correctly.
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
          if (pendingOp === 'delete')
             store.delete(pendingData.key as string)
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

// Now import the module under test (after mock is set up)
const { getRestoreState, markRestoreDone, markRestoreFailed, markRestorePending, needsRestore } =
  await import('./restoreState')

describe('restoreState', () => {
  beforeEach(() => {
    store = new Map<string, string>()
  })

  it('starts as idle', async () => {
    expect(await getRestoreState('a')).toBe('idle')
    expect(await needsRestore('a')).toBe(true)
  })

  it('transitions idle → pending → done', async () => {
    await markRestorePending('a')
    expect(await getRestoreState('a')).toBe('pending')
    await markRestoreDone('a')
    expect(await getRestoreState('a')).toBe('done')
    expect(await needsRestore('a')).toBe(false)
  })

  it('"failed" still counts as "needs restore"', async () => {
    await markRestorePending('a')
    await markRestoreFailed('a')
    expect(await getRestoreState('a')).toBe('failed')
    expect(await needsRestore('a')).toBe(true)
  })

  it('keeps independent user markers and makes repeated writes idempotent', async () => {
    await markRestoreDone('a')
    await markRestorePending('a')
    await markRestoreDone('a')
    await markRestoreFailed('b')
    expect(await getRestoreState('a')).toBe('done')
    expect(await getRestoreState('b')).toBe('failed')
  })
})
