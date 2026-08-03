import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted WeakMap for reference-based table identification ───
const { tableTypeMap } = vi.hoisted(() => ({
  tableTypeMap: new WeakMap<object, 'queue' | 'idMap'>(),
}))

// ─── Mock react-native-get-random-values ───
vi.mock('react-native-get-random-values', () => ({ default: {} }))

// ─── Mock Database Driver ───
// Two stores: sync_queue (pruned) and sync_id_map (must never be touched).
// The state machine routes queries to the right store via the table reference.
const dbStores: { queue: Map<string, any>; idMap: Map<string, any> } = {
  queue: new Map(),
  idMap: new Map(),
}

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let pendingOp: string | null = null
    let currentTable: 'queue' | 'idMap' | null = null
    let currentConditions: any[] | null = null

    function currentStore(): Map<string, any> {
      return currentTable === 'idMap' ? dbStores.idMap : dbStores.queue
    }

    // Helper: convert snake_case to camelCase for fallback lookups.
    // Drizzle's col.name returns the SQL name (e.g. "created_at"),
    // but rows stored via values() use JS keys (e.g. "createdAt").
    function lookup(row: any, colName: string): any {
      if (colName in row) return row[colName]
      const camel = colName.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
      return row[camel]
    }

    function matchingRowIds(): string[] {
      const ids: string[] = []
      for (const [id, row] of currentStore().entries()) {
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
        return matchingRowIds().map((id) => currentStore().get(id))
      },
      run: async () => {
        if (pendingOp === 'delete') {
          let count = 0
          for (const id of matchingRowIds()) {
            currentStore().delete(id)
            count++
          }
          return { changes: count }
        }
        return { changes: 0 }
      },
      then(resolve: () => void) {
        if (pendingOp === 'delete') {
          for (const id of matchingRowIds()) currentStore().delete(id)
        }
        resolve()
      },
    }

    const chain: any = {
      select: (_fields?: any) => { pendingOp = 'select'; return chain },
      from: (t: object) => { currentTable = tableTypeMap.get(t) ?? null; return chain },
      insert: (t: object) => { pendingOp = 'insert'; currentTable = tableTypeMap.get(t) ?? null; return chain },
      delete: (t: object) => { pendingOp = 'delete'; currentTable = tableTypeMap.get(t) ?? null; return chain },
      where: (cond: any) => {
        currentConditions = Array.isArray(cond) ? cond : [cond]
        return whereResult
      },
      values: (v: any) => {
        if (pendingOp === 'insert') currentStore().set(v.id, v)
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
import { syncQueue, syncIdMap } from '@/lib/db/schema'

// Register table references so the mock routes by table.
tableTypeMap.set(syncQueue as object, 'queue')
tableTypeMap.set(syncIdMap as object, 'idMap')

describe('pruneSyncedQueue', () => {
  beforeEach(() => {
    dbStores.queue.clear()
    dbStores.idMap.clear()
  })

  it('removes synced rows older than 30 days', async () => {
    const old = Date.now() - 31 * 24 * 60 * 60 * 1000
    const fresh = Date.now()

    dbStores.queue.set('r-old', {
      id: 'r-old', clientId: 'c1', operation: 'insert',
      tableName: 'finance_accounts', recordId: 'a1',
      payload: '{}', clientTimestamp: old,
      status: 'synced', retryCount: 0, createdAt: old,
    })

    dbStores.queue.set('r-old-pending', {
      id: 'r-old-pending', clientId: 'c1', operation: 'insert',
      tableName: 'finance_accounts', recordId: 'a2',
      payload: '{}', clientTimestamp: old,
      status: 'pending', retryCount: 0, createdAt: old,
    })

    dbStores.queue.set('r-new', {
      id: 'r-new', clientId: 'c1', operation: 'insert',
      tableName: 'finance_accounts', recordId: 'a3',
      payload: '{}', clientTimestamp: fresh,
      status: 'synced', retryCount: 0, createdAt: fresh,
    })

    const removed = await pruneSyncedQueue()
    expect(removed).toBe(1)

    const ids = Array.from(dbStores.queue.keys())
    expect(ids).not.toContain('r-old')
    expect(ids).toContain('r-old-pending') // pending preserved
    expect(ids).toContain('r-new') // fresh synced preserved
  })

  it('leaves sync_id_map rows untouched', async () => {
    const old = Date.now() - 31 * 24 * 60 * 60 * 1000
    const fresh = Date.now()

    // sync_queue rows to give the prune a real deletion target.
    dbStores.queue.set('r-old', {
      id: 'r-old', clientId: 'c1', operation: 'insert',
      tableName: 'finance_accounts', recordId: 'a1',
      payload: '{}', clientTimestamp: old,
      status: 'synced', retryCount: 0, createdAt: old,
    })
    dbStores.queue.set('r-fresh', {
      id: 'r-fresh', clientId: 'c1', operation: 'insert',
      tableName: 'finance_accounts', recordId: 'a2',
      payload: '{}', clientTimestamp: fresh,
      status: 'synced', retryCount: 0, createdAt: fresh,
    })

    // sync_id_map rows — deliberately ancient `syncedAt`, so if the prune's
    // query ever leaked onto this table (it must not) they would be at risk.
    dbStores.idMap.set('uuid-1', {
      clientUuid: 'uuid-1', convexId: 'convex-1',
      tableName: 'finance_accounts', syncedAt: old,
    })
    dbStores.idMap.set('uuid-2', {
      clientUuid: 'uuid-2', convexId: 'convex-2',
      tableName: 'finance_loans', syncedAt: old,
    })

    const removed = await pruneSyncedQueue()
    expect(removed).toBe(1)

    expect(dbStores.queue.has('r-old')).toBe(false)
    expect(dbStores.queue.has('r-fresh')).toBe(true)

    // The map is completely untouched by the prune run.
    expect(dbStores.idMap.size).toBe(2)
    expect(dbStores.idMap.get('uuid-1')).toEqual({
      clientUuid: 'uuid-1', convexId: 'convex-1',
      tableName: 'finance_accounts', syncedAt: old,
    })
    expect(dbStores.idMap.get('uuid-2')).toEqual({
      clientUuid: 'uuid-2', convexId: 'convex-2',
      tableName: 'finance_loans', syncedAt: old,
    })
  })
})
