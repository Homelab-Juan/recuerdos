import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Mock react-native-get-random-values ───
vi.mock('react-native-get-random-values', () => ({ default: {} }))

// ─── Mock Database Driver ───
// Uses a simple state-machine approach: track the current query type
// and apply filter/delete logic directly.
const dbQueueStore = new Map<string, any>()

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let pendingOp: string | null = null
    let currentConditions: any[] | null = null

    function matchingRowIds(): string[] {
      // Helper: convert snake_case to camelCase for fallback lookups.
      // Drizzle's col.name returns the SQL name (e.g. "created_at"),
      // but rows stored via values() use JS keys (e.g. "createdAt").
      function lookup(row: any, colName: string): any {
        if (colName in row) return row[colName]
        // Try camelCase fallback: "created_at" → "createdAt"
        const camel = colName.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
        return row[camel]
      }

      const ids: string[] = []
      for (const [id, row] of dbQueueStore.entries()) {
        if (!currentConditions || currentConditions.length === 0) {
          ids.push(id)
          continue
        }
        const match = currentConditions.every((c: any) => {
          if (c.type === 'eq') return lookup(row, c.colName) === c.val
          if (c.type === 'lt') return lookup(row, c.colName) < c.val
          return false
        })
        if (match) ids.push(id)
      }
      return ids
    }

    const whereResult = {
      all: async () => {
        return matchingRowIds().map((id) => dbQueueStore.get(id))
      },
      run: async () => {
        if (pendingOp === 'delete') {
          let count = 0
          for (const id of matchingRowIds()) {
            dbQueueStore.delete(id)
            count++
          }
          return { changes: count }
        }
        return { changes: 0 }
      },
      then(resolve: () => void) {
        if (pendingOp === 'delete') {
          for (const id of matchingRowIds()) dbQueueStore.delete(id)
        }
        resolve()
      },
    }

    const chain: any = {
      select: (_fields?: any) => { pendingOp = 'select'; return chain },
      from: (_t: any) => chain,
      insert: (_t: any) => { pendingOp = 'insert'; return chain },
      delete: (_t: any) => { pendingOp = 'delete'; return chain },
      where: (cond: any) => {
        currentConditions = Array.isArray(cond) ? cond : [cond]
        return whereResult
      },
      values: (v: any) => {
        if (pendingOp === 'insert') dbQueueStore.set(v.id, v)
        return chain
      },
    }
    return chain
  }),
}))

// ─── Mock drizzle-orm ───
// Note: Drizzle column `.name` returns the SQL column name (e.g. "created_at"),
// not the JS key (e.g. "createdAt"). The mock stores rows with SQL column names.
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  return {
    ...actual,
    eq: (col: any, val: any) => {
      const colName = col && typeof col === 'object' && 'name' in col ? col.name : String(col)
      return { type: 'eq', colName, val }
    },
    lt: (col: any, val: any) => {
      const colName = col && typeof col === 'object' && 'name' in col ? col.name : String(col)
      return { type: 'lt', colName, val }
    },
    and: (...conds: any[]) => conds,
  }
})

// ─── Imports ───
import { pruneSyncedQueue } from './prune'

describe('pruneSyncedQueue', () => {
  beforeEach(() => {
    dbQueueStore.clear()
  })

  it('removes synced rows older than 30 days', async () => {
    const old = Date.now() - 31 * 24 * 60 * 60 * 1000
    const fresh = Date.now()

    dbQueueStore.set('r-old', {
      id: 'r-old', clientId: 'c1', operation: 'insert',
      tableName: 'finance_accounts', recordId: 'a1',
      payload: '{}', clientTimestamp: old,
      status: 'synced', retryCount: 0, createdAt: old,
    })

    dbQueueStore.set('r-old-pending', {
      id: 'r-old-pending', clientId: 'c1', operation: 'insert',
      tableName: 'finance_accounts', recordId: 'a2',
      payload: '{}', clientTimestamp: old,
      status: 'pending', retryCount: 0, createdAt: old,
    })

    dbQueueStore.set('r-new', {
      id: 'r-new', clientId: 'c1', operation: 'insert',
      tableName: 'finance_accounts', recordId: 'a3',
      payload: '{}', clientTimestamp: fresh,
      status: 'synced', retryCount: 0, createdAt: fresh,
    })

    const removed = await pruneSyncedQueue()
    expect(removed).toBe(1)

    const ids = Array.from(dbQueueStore.keys())
    expect(ids).not.toContain('r-old')
    expect(ids).toContain('r-old-pending') // pending preserved
    expect(ids).toContain('r-new') // fresh synced preserved
  })
})
