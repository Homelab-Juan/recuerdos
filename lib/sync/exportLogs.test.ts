import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted WeakMap for reference-based table identification ───
const { tableTypeMap } = vi.hoisted(() => ({
  tableTypeMap: new WeakMap<object, string>(),
}))

// ─── Mock react-native-get-random-values ───
vi.mock('react-native-get-random-values', () => ({ default: {} }))

// ─── Mock expo-constants ───
vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '9.9.9' } },
}))

// ─── Mock Database Driver ───
// In-memory stores for sync_logs (keyed by id) and sync_meta (keyed by key).
// Supports the query shapes exportSyncLogsToNdjson / listRecentSyncCycles emit:
// select/from/where/orderBy/limit/all|get with eq/gte/inArray/and/asc conditions.
const dbStores: { sync_logs: Map<string, any>; sync_meta: Map<string, any> } = {
  sync_logs: new Map(),
  sync_meta: new Map(),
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
  if (cond.type === 'gte') return getRowValue(row, cond.colName) >= cond.val
  if (cond.type === 'inArray') return cond.vals.includes(getRowValue(row, cond.colName))
  return true
}

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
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
          if (typeof av === 'string' || typeof bv === 'string') {
            return sortAsc
              ? String(av).localeCompare(String(bv))
              : String(bv).localeCompare(String(av))
          }
          return sortAsc ? av - bv : bv - av
        })
      }
      if (limitVal != null) return rows.slice(0, limitVal)
      return rows
    }

    const q: any = {
      select: (_fields?: any) => q,
      from: (t: object) => {
        currentTable = tableTypeMap.get(t) ?? 'sync_logs'
        currentConditions = null
        sortCol = null
        sortAsc = true
        limitVal = null
        return q
      },
      where: (cond: any) => {
        currentConditions = Array.isArray(cond) ? cond : [cond]
        return q
      },
      orderBy: (col: any, dir?: 'asc' | 'desc') => {
        if (col && typeof col === 'object' && 'colName' in col) {
          sortCol = col.colName
          sortAsc = dir !== 'desc' && col.type !== 'desc'
        } else {
          sortCol = col && typeof col === 'object' && 'name' in col ? col.name : String(col)
          sortAsc = dir !== 'desc'
        }
        return q
      },
      limit: (n: number) => {
        limitVal = n
        return q
      },
      all: async () => matchingRows(),
      get: async () => matchingRows()[0],
    }
    return q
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
    gte: (col: any, val: any) => ({ type: 'gte', colName: colName(col), val }),
    inArray: (col: any, vals: any[]) => ({ type: 'inArray', colName: colName(col), vals }),
    and: (...conds: any[]) => conds,
    asc: (col: any) => ({ type: 'asc', colName: colName(col) }),
  }
})

// ─── Imports ───
import { exportSyncLogsToNdjson, listRecentSyncCycles } from './exportLogs'
import { syncLogs, syncMeta } from '@/lib/db/schema'

tableTypeMap.set(syncLogs as object, 'sync_logs')
tableTypeMap.set(syncMeta as object, 'sync_meta')

function seedRow(partial: any): void {
  dbStores.sync_logs.set(partial.id, {
    id: partial.id,
    cycleId: partial.cycleId ?? 'cycle-1',
    ts: partial.ts,
    level: partial.level ?? 'info',
    event: partial.event ?? 'push_start',
    clientId: 'test-client',
    appVersion: '9.9.9',
    ...partial,
  })
}

function parseLines(out: string): any[] {
  return out.split('\n').filter((l) => l.length > 0).map((l) => JSON.parse(l))
}

describe('exportSyncLogsToNdjson', () => {
  beforeEach(() => {
    dbStores.sync_logs.clear()
    dbStores.sync_meta.clear()
    dbStores.sync_meta.set('clientId', { key: 'clientId', value: 'test-client' })
    dbStores.sync_meta.set('serverClockOffsetMs', {
      key: 'serverClockOffsetMs',
      value: '1234',
    })
  })

  it('produces valid NDJSON with an export_header first line and ascending rows', async () => {
    seedRow({ id: 'a', cycleId: 'cy-1', ts: 1000, event: 'cycle_start', trigger: 'manual' })
    seedRow({ id: 'b', cycleId: 'cy-1', ts: 2000, event: 'push_start' })
    seedRow({
      id: 'c',
      cycleId: 'cy-1',
      ts: 3000,
      event: 'cycle_complete',
      data: JSON.stringify({ durationMs: 42 }),
    })

    const out = await exportSyncLogsToNdjson({})
    const lines = parseLines(out)
    expect(lines).toHaveLength(4)

    const header = lines[0]
    expect(header.event).toBe('export_header')
    expect(header.totalLines).toBe(3)
    expect(header.clientId).toBe('test-client')
    expect(header.appVersion).toBe('9.9.9')
    expect(header.clockOffsetMs).toBe(1234)
    expect(header.filter).toBe('all')
    expect(typeof header.exportedAt).toBe('number')

    expect(lines[1]).toMatchObject({ id: 'a', cycleId: 'cy-1', ts: 1000, event: 'cycle_start', trigger: 'manual' })
    expect(lines[2]).toMatchObject({ id: 'b', ts: 2000 })
    expect(lines[3]).toMatchObject({ id: 'c', ts: 3000 })
    expect(lines[3].data).toEqual({ durationMs: 42 })
  })

  it('filters to warn/error rows when errorsOnly is set', async () => {
    seedRow({ id: 'a', ts: 1000, event: 'cycle_start' })
    seedRow({ id: 'b', ts: 2000, level: 'warn', event: 'push_retry' })
    seedRow({ id: 'c', ts: 3000, level: 'error', event: 'push_failed' })

    const out = await exportSyncLogsToNdjson({ errorsOnly: true })
    const lines = parseLines(out)
    expect(lines).toHaveLength(3)
    expect(lines[0].totalLines).toBe(2)
    expect(lines[0].filter).toContain('errors-only')
    expect(lines[1].id).toBe('b')
    expect(lines[2].id).toBe('c')
  })

  it('caps the number of data rows at maxLines', async () => {
    for (let i = 0; i < 7; i++) seedRow({ id: `row-${i}`, ts: i * 100 })

    const out = await exportSyncLogsToNdjson({ maxLines: 3 })
    const lines = parseLines(out)
    expect(lines).toHaveLength(4)
    expect(lines[0].totalLines).toBe(3)
    expect(lines.slice(1).map((l) => l.id)).toEqual(['row-0', 'row-1', 'row-2'])
  })

  it('filters by cycleId and labels the header filter', async () => {
    seedRow({ id: 'a', cycleId: 'cy-1', ts: 1000, event: 'cycle_start' })
    seedRow({ id: 'b', cycleId: 'cy-2', ts: 2000, event: 'cycle_start' })

    const out = await exportSyncLogsToNdjson({ cycleId: 'cy-2' })
    const lines = parseLines(out)
    expect(lines).toHaveLength(2)
    expect(lines[0].totalLines).toBe(1)
    expect(lines[0].filter).toContain('cy-2')
    expect(lines[1].id).toBe('b')
  })

  it('filters by since timestamp', async () => {
    seedRow({ id: 'a', ts: 1000, event: 'cycle_start' })
    seedRow({ id: 'b', ts: 2000, event: 'push_start' })

    const out = await exportSyncLogsToNdjson({ since: 1500 })
    const lines = parseLines(out)
    expect(lines).toHaveLength(2)
    expect(lines[0].filter).toContain('since:1500')
    expect(lines[1].id).toBe('b')
  })
})

describe('listRecentSyncCycles', () => {
  beforeEach(() => {
    dbStores.sync_logs.clear()
    dbStores.sync_meta.clear()
    dbStores.sync_meta.set('clientId', { key: 'clientId', value: 'test-client' })
  })

  it('groups cycles from cycle_start/complete/error events', async () => {
    seedRow({ id: 'a', cycleId: 'cy-ok', ts: 1000, event: 'cycle_start', trigger: 'interval' })
    seedRow({ id: 'b', cycleId: 'cy-ok', ts: 1500, event: 'push_start' })
    seedRow({
      id: 'c',
      cycleId: 'cy-ok',
      ts: 2000,
      event: 'cycle_complete',
      data: JSON.stringify({ durationMs: 1000 }),
    })

    seedRow({ id: 'd', cycleId: 'cy-err', ts: 3000, event: 'cycle_start', trigger: 'watermark' })
    seedRow({ id: 'e', cycleId: 'cy-err', ts: 3100, level: 'error', event: 'push_failed' })
    seedRow({
      id: 'f',
      cycleId: 'cy-err',
      ts: 3200,
      level: 'error',
      event: 'cycle_error',
      data: JSON.stringify({ message: 'boom' }),
    })

    const cycles = await listRecentSyncCycles()
    expect(cycles).toHaveLength(2)

    const ok = cycles.find((c) => c.cycleId === 'cy-ok')!
    expect(ok).toMatchObject({
      trigger: 'interval',
      startedAt: 1000,
      outcome: 'ok',
      durationMs: 1000,
      errorCount: 0,
    })

    const err = cycles.find((c) => c.cycleId === 'cy-err')!
    expect(err).toMatchObject({
      trigger: 'watermark',
      startedAt: 3000,
      outcome: 'error',
      durationMs: null,
      errorCount: 2,
    })
  })

  it('sorts most recent first and respects the limit argument', async () => {
    for (let i = 0; i < 5; i++) {
      seedRow({
        id: `s-${i}`,
        cycleId: `cy-${i}`,
        ts: (i + 1) * 1000,
        event: 'cycle_start',
        trigger: 'manual',
      })
    }

    const cycles = await listRecentSyncCycles(2)
    expect(cycles).toHaveLength(2)
    expect(cycles[0].cycleId).toBe('cy-4')
    expect(cycles[1].cycleId).toBe('cy-3')
    expect(cycles[0].startedAt).toBe(5000)
  })

  it('filters out cycles older than since', async () => {
    seedRow({ id: 'old', cycleId: 'cy-old', ts: 1000, event: 'cycle_start', trigger: 'interval' })
    seedRow({ id: 'new', cycleId: 'cy-new', ts: 5000, event: 'cycle_start', trigger: 'interval' })

    const cycles = await listRecentSyncCycles(undefined, { since: 3000 })
    expect(cycles).toHaveLength(1)
    expect(cycles[0].cycleId).toBe('cy-new')
  })

  it('keeps only cycles with an error outcome when errorsOnly is set', async () => {
    seedRow({ id: 'ok', cycleId: 'cy-ok', ts: 1000, event: 'cycle_start', trigger: 'manual' })
    seedRow({ id: 'err', cycleId: 'cy-err', ts: 2000, event: 'cycle_start', trigger: 'manual' })
    seedRow({
      id: 'fac',
      cycleId: 'cy-err',
      ts: 2500,
      level: 'error',
      event: 'cycle_error',
      data: JSON.stringify({ message: 'boom' }),
    })

    const cycles = await listRecentSyncCycles(undefined, { errorsOnly: true })
    expect(cycles).toHaveLength(1)
    expect(cycles[0].cycleId).toBe('cy-err')
    expect(cycles[0].outcome).toBe('error')
  })

  it('filters to a single cycle by cycleId', async () => {
    seedRow({ id: 'a', cycleId: 'cy-1', ts: 1000, event: 'cycle_start', trigger: 'manual' })
    seedRow({ id: 'b', cycleId: 'cy-2', ts: 2000, event: 'cycle_start', trigger: 'manual' })

    const cycles = await listRecentSyncCycles(undefined, { cycleId: 'cy-2' })
    expect(cycles).toHaveLength(1)
    expect(cycles[0].cycleId).toBe('cy-2')
  })
})