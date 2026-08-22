import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted WeakMap for reference-based table identification ───
const { tableTypeMap } = vi.hoisted(() => ({
  tableTypeMap: new WeakMap<object, string>(),
}))

// ─── Mock react-native-get-random-values ───
vi.mock('react-native-get-random-values', () => ({ default: {} }))

// ─── Mock Database Driver ───
// Single store for sync_logs. Supports the query shapes pruneSyncLogs emits:
// select/from/where/orderBy/limit/all + delete/where/run, with eq/lt/inArray
// conditions and and() groups.
const dbStores: { sync_logs: Map<string, any> } = {
  sync_logs: new Map(),
}

function getRowValue(row: any, colName: string): any {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
  return row[camel]
}

function evalCond(row: any, cond: any): boolean {
  if (cond == null) return true
  if (Array.isArray(cond)) return cond.every((c) => evalCond(row, c))
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val
  if (cond.type === 'lt') return getRowValue(row, cond.colName) < cond.val
  if (cond.type === 'inArray') return cond.vals.includes(getRowValue(row, cond.colName))
  return true
}

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let pendingOp: string | null = null
    let currentTable: string | null = null
    let currentConditions: any[] | null = null
    let sortCol: string | null = null
    let sortAsc = true
    let limitVal: number | null = null

    function currentStore(): Map<string, any> {
      return currentTable ? dbStores[currentTable] : dbStores.sync_logs
    }

    function matchingRows(): any[] {
      const rows = [...currentStore().values()].filter((row) => {
        if (!currentConditions || currentConditions.length === 0) return true
        return currentConditions.every((c: any) => evalCond(row, c))
      })
      if (sortCol) {
        rows.sort((a, b) => {
          const av = getRowValue(a, sortCol!)
          const bv = getRowValue(b, sortCol!)
          return sortAsc ? av - bv : bv - av
        })
      }
      if (limitVal != null) return rows.slice(0, limitVal)
      return rows
    }

    const result = {
      all: async () => matchingRows(),
      run: async () => {
        if (pendingOp === 'delete') {
          let count = 0
          for (const id of matchingRows().map((r) => r.id)) {
            if (currentStore().delete(id)) count++
          }
          return { changes: count }
        }
        return { changes: 0 }
      },
      then(resolve: () => void) {
        if (pendingOp === 'delete') {
          for (const id of matchingRows().map((r) => r.id)) currentStore().delete(id)
        }
        resolve()
      },
      orderBy: (col: any, dir?: 'asc' | 'desc') => {
        sortCol = col && typeof col === 'object' && 'name' in col ? col.name : String(col)
        sortAsc = dir !== 'desc'
        return result
      },
      limit: (n: number) => { limitVal = n; return result },
    }

    const chain: any = {
      select: (_fields?: any) => { pendingOp = 'select'; return chain },
      from: (t: object) => {
        currentTable = tableTypeMap.get(t) ?? 'sync_logs'
        currentConditions = null
        sortCol = null
        sortAsc = true
        limitVal = null
        return chain
      },
      delete: (t: object) => {
        pendingOp = 'delete'
        currentTable = tableTypeMap.get(t) ?? 'sync_logs'
        return chain
      },
      where: (cond: any) => {
        currentConditions = Array.isArray(cond) ? cond : [cond]
        return result
      },
    }
    return chain
  }),
}))

// ─── Mock drizzle-orm ───
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  const colName = (col: any) =>
    col && typeof col === 'object' && 'name' in col ? col.name : String(col)
  return {
    ...actual,
    eq: (col: any, val: any) => ({ type: 'eq', colName: colName(col), val }),
    lt: (col: any, val: any) => ({ type: 'lt', colName: colName(col), val }),
    inArray: (col: any, vals: any[]) => ({ type: 'inArray', colName: colName(col), vals }),
    and: (...conds: any[]) => conds,
  }
})

// ─── Imports ───
import { pruneSyncLogs } from './prune'
import { syncLogs } from '@/lib/db/schema'

tableTypeMap.set(syncLogs as object, 'sync_logs')

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

function seedLog(id: string, level: string, ts: number): void {
  dbStores.sync_logs.set(id, {
    id,
    cycleId: `cycle-${id}`,
    ts,
    level,
    event: 'push_start',
    clientId: 'c1',
  })
}

describe('pruneSyncLogs', () => {
  beforeEach(() => {
    dbStores.sync_logs.clear()
  })

  it('removes info/debug rows older than 7 days and keeps recent ones', async () => {
    const now = Date.now()
    seedLog('i-old', 'info', now - 8 * DAY_MS)
    seedLog('d-old', 'debug', now - 10 * DAY_MS)
    seedLog('i-recent', 'info', now - 1 * DAY_MS)
    seedLog('d-recent', 'debug', now)

    const removed = await pruneSyncLogs()
    expect(removed).toBe(2)

    const ids = Array.from(dbStores.sync_logs.keys())
    expect(ids).not.toContain('i-old')
    expect(ids).not.toContain('d-old')
    expect(ids).toContain('i-recent')
    expect(ids).toContain('d-recent')
  })

  it('keeps warn/error past 7 days but removes them past 30 days', async () => {
    const now = Date.now()
    seedLog('w-8d', 'warn', now - 8 * DAY_MS)
    seedLog('e-8d', 'error', now - 8 * DAY_MS)
    seedLog('w-31d', 'warn', now - 31 * DAY_MS)
    seedLog('e-31d', 'error', now - 31 * DAY_MS)

    const removed = await pruneSyncLogs()
    expect(removed).toBe(2)

    const ids = Array.from(dbStores.sync_logs.keys())
    expect(ids).toContain('w-8d')
    expect(ids).toContain('e-8d')
    expect(ids).not.toContain('w-31d')
    expect(ids).not.toContain('e-31d')
  })

  it('enforces the info/debug cap by removing the oldest excess rows', async () => {
    const now = Date.now()
    // 5001 recent info rows (all within the 7-day age window) — one over the 5,000 cap.
    for (let i = 0; i < 5001; i++) seedLog(`info-${i}`, 'info', now - i * 1000)

    const removed = await pruneSyncLogs()
    expect(removed).toBe(1)

    // The oldest (largest age offset) row is the one removed.
    expect(dbStores.sync_logs.has('info-5000')).toBe(false)
    expect(dbStores.sync_logs.has('info-0')).toBe(true)
    expect(dbStores.sync_logs.size).toBe(5000)
  })

  it('enforces the warn/error cap by removing the oldest excess rows', async () => {
    const now = Date.now()
    // 501 recent warn rows — one over the 500 cap.
    for (let i = 0; i < 501; i++) seedLog(`warn-${i}`, 'warn', now - i * HOUR_MS)

    const removed = await pruneSyncLogs()
    expect(removed).toBe(1)

    expect(dbStores.sync_logs.has('warn-500')).toBe(false)
    expect(dbStores.sync_logs.has('warn-0')).toBe(true)
    expect(dbStores.sync_logs.size).toBe(500)
  })

  it('returns 0 without throwing when getDb fails', async () => {
    const driver = await import('@/lib/db/driver')
    const getDbMock = driver.getDb as ReturnType<typeof vi.fn>
    getDbMock.mockRejectedValueOnce(new Error('db unavailable'))

    const removed = await pruneSyncLogs()
    expect(removed).toBe(0)
  })

  it('returns 0 without throwing when a query fails mid-run', async () => {
    const driver = await import('@/lib/db/driver')
    const getDbMock = driver.getDb as ReturnType<typeof vi.fn>
    // A db whose select throws.
    getDbMock.mockResolvedValueOnce({
      select: () => { throw new Error('boom') },
    })

    const removed = await pruneSyncLogs()
    expect(removed).toBe(0)
  })
})