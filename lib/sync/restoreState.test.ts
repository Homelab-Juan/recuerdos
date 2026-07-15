import { describe, expect, it, beforeEach, vi } from 'vitest'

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
            return store.has('restoreState')
              ? { key: 'restoreState', value: store.get('restoreState')! }
              : undefined
          return undefined
        },
        then(resolve: () => void) {
          if (pendingOp === 'update')
            store.set('restoreState', pendingData.value as string)
          if (pendingOp === 'delete')
            store.delete('restoreState')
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
      where: makeWhere,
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
    expect(await getRestoreState()).toBe('idle')
    expect(await needsRestore()).toBe(true)
  })

  it('transitions idle → pending → done', async () => {
    await markRestorePending()
    expect(await getRestoreState()).toBe('pending')
    await markRestoreDone()
    expect(await getRestoreState()).toBe('done')
    expect(await needsRestore()).toBe(false)
  })

  it('"failed" still counts as "needs restore"', async () => {
    await markRestorePending()
    await markRestoreFailed()
    expect(await getRestoreState()).toBe('failed')
    expect(await needsRestore()).toBe(true)
  })
})
