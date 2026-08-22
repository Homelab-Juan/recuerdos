import { describe, expect, it, beforeEach, vi } from 'vitest'
import type { SyncLogRow } from './logger'

// ─── Hoisted WeakMap for reference-based table identification ───
const { tableTypeMap } = vi.hoisted(() => ({
  tableTypeMap: new WeakMap<object, string>(),
}))

// ─── Mocks ───
vi.mock('react-native-get-random-values', () => ({ default: {} }))

// In-memory stores: sync_logs (keyed by id) and sync_meta (keyed by key).
const dbStores: { sync_logs: Map<string, any>; sync_meta: Map<string, any> } = {
  sync_logs: new Map(),
  sync_meta: new Map(),
}

let idSeq: string[] = []
let idCounter = 0

function nextId(): string {
  const v = idSeq[idCounter] ?? `auto-${idCounter}`
  idCounter++
  return v
}

function getRowValue(row: Record<string, unknown>, colName: string): any {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => {
    let currentTable: string | null = null
    const chain: any = {
      select: () => chain,
      insert: (t: object) => {
        const name = tableTypeMap.get(t) ?? 'unknown'
        return {
          values: async (v: any) => {
            const rows = Array.isArray(v) ? v : [v]
            for (const row of rows) {
              if (name === 'sync_logs') {
                dbStores.sync_logs.set(row.id, { ...row })
              } else {
                dbStores.sync_meta.set(row.key, { ...row })
              }
            }
          },
        }
      },
      from: (t: object) => {
        currentTable = tableTypeMap.get(t) ?? 'unknown'
        return chain
      },
      where: (cond: any) => {
        const store = currentTable === 'sync_meta' ? dbStores.sync_meta : dbStores.sync_logs
        const row = [...store.values()].find((r) => {
          if (cond?.type === 'eq') return getRowValue(r, cond.colName) === cond.val
          return true
        })
        return {
          get: async () => row,
          then: (resolve: (v?: unknown) => void) => resolve(row),
        }
      },
    }
    return chain
  }),
}))

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => nextId()),
}))

const mmkvState = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}))

vi.mock('@/lib/mmkv', () => ({
  getItem: vi.fn((key: string) => mmkvState.store.get(key)),
  setItem: vi.fn((key: string, value: unknown) => {
    mmkvState.store.set(key, value)
    return true
  }),
}))

vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '9.9.9' } },
}))

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  const colName = (col: any) =>
    col && typeof col === 'object' && 'name' in col ? col.name : String(col)
  return {
    ...actual,
    eq: (col: any, val: any) => ({ type: 'eq', colName: colName(col), val }),
  }
})

// ─── Module under test ───
import {
  logSyncEvent,
  runSyncCycle,
  getCycleId,
  getServerClockOffsetMs,
  setSyncLogSink,
  setDebugEnabled,
  addCycleStat,
} from './logger'
import { syncLogs, syncMeta } from '@/lib/db/schema'

tableTypeMap.set(syncLogs as object, 'sync_logs')
tableTypeMap.set(syncMeta as object, 'sync_meta')

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('logger', () => {
  beforeEach(() => {
    dbStores.sync_logs.clear()
    dbStores.sync_meta.clear()
    mmkvState.store.clear()
    idSeq = []
    idCounter = 0
    setSyncLogSink(null)
    setDebugEnabled(false)
  })

  it('setSyncLogSink captures rows and logSyncEvent fills cycle_id/ts/app_version', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    logSyncEvent({
      level: 'info',
      event: 'push_batch_start',
      tableName: 'finance_transactions',
      data: { count: 3 },
    })
    await flush()

    expect(captured).toHaveLength(1)
    const row = captured[0]
    expect(row.event).toBe('push_batch_start')
    expect(row.level).toBe('info')
    expect(row.cycleId).toBe('')
    expect(typeof row.ts).toBe('number')
    expect(row.appVersion).toBe('9.9.9')
    expect(row.tableName).toBe('finance_transactions')
    expect(JSON.parse(row.data!)).toEqual({ count: 3 })
    expect(row.clientId).toBeTruthy()

    // The same row was persisted to sync_logs.
    expect(dbStores.sync_logs.size).toBe(1)
    expect(dbStores.sync_logs.get(row.id)).toMatchObject({ event: 'push_batch_start' })
  })

  it('logSyncEvent never throws even when the DB write fails', async () => {
    const driver = await import('@/lib/db/driver')
    const getDbMock = driver.getDb as ReturnType<typeof vi.fn>
    getDbMock.mockRejectedValueOnce(new Error('db unavailable'))

    expect(() =>
      logSyncEvent({ level: 'info', event: 'cycle_start' }),
    ).not.toThrow()
    await flush()
  })

  it('runSyncCycle emits lifecycle events and exposes an ambient cycle id', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    let seenDuring = getCycleId()
    await runSyncCycle('manual', async () => {
      seenDuring = getCycleId()
      logSyncEvent({ level: 'info', event: 'push_batch_start' })
    })
    await flush()

    const events = captured.map((r) => r.event)
    expect(events).toEqual(
      expect.arrayContaining(['cycle_start', 'push_batch_start', 'cycle_complete']),
    )

    const cycleStart = captured.find((r) => r.event === 'cycle_start')!
    const cycleComplete = captured.find((r) => r.event === 'cycle_complete')!
    const pushStart = captured.find((r) => r.event === 'push_batch_start')!

    expect(seenDuring).toBe(cycleStart.cycleId)
    expect(cycleStart.level).toBe('info')
    expect(JSON.parse(cycleStart.data!)).toMatchObject({
      trigger: 'manual',
      clockOffsetMs: null,
    })
    expect(cycleComplete.cycleId).toBe(cycleStart.cycleId)
    expect(JSON.parse(cycleComplete.data!)).toHaveProperty('durationMs')
    expect(pushStart.cycleId).toBe(cycleStart.cycleId)

    // The ambient cycle id is cleared after the cycle completes.
    expect(getCycleId()).toBeNull()
  })

  it('runSyncCycle rethrows the wrapped error', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    const boom = new Error('boom')
    await expect(
      runSyncCycle('manual', async () => {
        throw boom
      }),
    ).rejects.toBe(boom)

    await flush()
    const cycleError = captured.find((r) => r.event === 'cycle_error')
    expect(cycleError).toBeDefined()
    expect(cycleError!.level).toBe('error')
    expect(JSON.parse(cycleError!.data!)).toEqual({ message: 'boom' })
    expect(getCycleId()).toBeNull()
  })

  it('runSyncCycle does not nest when a cycle is already active', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    let innerSeen = ''
    await runSyncCycle('interval', async () => {
      await runSyncCycle('enqueue', async () => {
        innerSeen = getCycleId() ?? ''
        logSyncEvent({ level: 'info', event: 'push_batch_start' })
      })
    })
    await flush()

    const starts = captured.filter((r) => r.event === 'cycle_start')
    expect(starts).toHaveLength(1)
    const outer = starts[0]
    expect(innerSeen).toBe(outer.cycleId)
    expect(getCycleId()).toBeNull()

    // Dev-only nested-cycle warn fired with the outer cycle id.
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('nested sync cycle attempt'),
      outer.cycleId,
    )
    warnSpy.mockRestore()
  })

  it('runSyncCycle suppresses the nested-cycle warn when __DEV__ is false', async () => {
    const prevDev = (global as any).__DEV__
    ;(global as any).__DEV__ = false
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      let outerSeen = ''
      let innerSeen = ''
      await runSyncCycle('manual', async () => {
        outerSeen = getCycleId() ?? ''
        await runSyncCycle('enqueue', async () => {
          innerSeen = getCycleId() ?? ''
        })
      })
      await flush()
      expect(innerSeen).toBe(outerSeen)
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      ;(global as any).__DEV__ = prevDev
      warnSpy.mockRestore()
    }
  })

  it('runSyncCycle never throws when the nested-cycle warn itself throws', async () => {
    const prevDev = (global as any).__DEV__
    ;(global as any).__DEV__ = true
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => {
        throw new Error('console unavailable')
      })
    try {
      let innerSeen = ''
      await expect(
        runSyncCycle('manual', async () => {
          await runSyncCycle('enqueue', async () => {
            innerSeen = getCycleId() ?? ''
          })
        }),
      ).resolves.toBeUndefined()
      expect(innerSeen).not.toBe('')
    } finally {
      ;(global as any).__DEV__ = prevDev
      warnSpy.mockRestore()
    }
  })

  it('drops debug entries by default and emits them when the MMKV toggle is on', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    logSyncEvent({ level: 'debug', event: 'pull_page_fetched' })
    await flush()
    expect(captured.filter((r) => r.event === 'pull_page_fetched')).toHaveLength(0)

    setDebugEnabled(true)
    logSyncEvent({ level: 'debug', event: 'pull_page_fetched' })
    await flush()
    expect(captured.filter((r) => r.event === 'pull_page_fetched')).toHaveLength(1)
    expect(captured[captured.length - 1].level).toBe('debug')

    // Non-debug entries are never gated.
    logSyncEvent({ level: 'info', event: 'cycle_start' })
    await flush()
    expect(captured.filter((r) => r.event === 'cycle_start')).toHaveLength(1)
  })

  it('getServerClockOffsetMs returns null when unset and the number when set', async () => {
    expect(await getServerClockOffsetMs()).toBeNull()

    dbStores.sync_meta.set('serverClockOffsetMs', {
      key: 'serverClockOffsetMs',
      value: '1234',
    })
    expect(await getServerClockOffsetMs()).toBe(1234)
  })

  it('runSyncCycle includes the clock offset in cycle_start data once known', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })
    dbStores.sync_meta.set('serverClockOffsetMs', {
      key: 'serverClockOffsetMs',
      value: '42',
    })

    await runSyncCycle('watermark', async () => {})
    await flush()

    const cycleStart = captured.find((r) => r.event === 'cycle_start')!
    expect(JSON.parse(cycleStart.data!)).toMatchObject({
      trigger: 'watermark',
      clockOffsetMs: 42,
    })
  })

  it('merges recorded stats into cycle_complete data', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    await runSyncCycle('manual', async () => {
      addCycleStat('pushed', 3)
      addCycleStat('pulled', 7)
      addCycleStat('rejectedCount', 1)
    })
    await flush()

    const cycleComplete = captured.find((r) => r.event === 'cycle_complete')!
    expect(JSON.parse(cycleComplete.data!)).toMatchObject({
      durationMs: expect.any(Number),
      pushed: 3,
      pulled: 7,
      rejectedCount: 1,
    })
  })

  it('cycle_complete always includes all count keys defaulting to 0', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    await runSyncCycle('manual', async () => {})
    await flush()

    const cycleComplete = captured.find((r) => r.event === 'cycle_complete')!
    expect(JSON.parse(cycleComplete.data!)).toEqual({
      durationMs: expect.any(Number),
      pushed: 0,
      pulled: 0,
      rejectedCount: 0,
    })
  })

  it('resets stats between consecutive cycles (no leakage)', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    await runSyncCycle('interval', async () => {
      addCycleStat('pushed', 5)
    })
    await runSyncCycle('manual', async () => {
      addCycleStat('pulled', 2)
    })
    await flush()

    const completes = captured.filter((r) => r.event === 'cycle_complete')
    expect(completes).toHaveLength(2)
    expect(JSON.parse(completes[0].data!)).toMatchObject({ pushed: 5, pulled: 0, rejectedCount: 0 })
    expect(JSON.parse(completes[1].data!)).toMatchObject({ pushed: 0, pulled: 2, rejectedCount: 0 })
  })

  it('nested runSyncCycle accumulates stats into the outer cycle', async () => {
    const captured: SyncLogRow[] = []
    setSyncLogSink((row) => {
      captured.push(row)
    })

    await runSyncCycle('manual', async () => {
      addCycleStat('pushed', 2)
      await runSyncCycle('enqueue', async () => {
        addCycleStat('pushed', 3)
        addCycleStat('rejectedCount', 1)
      })
      addCycleStat('pulled', 4)
    })
    await flush()

    const starts = captured.filter((r) => r.event === 'cycle_start')
    expect(starts).toHaveLength(1)
    const cycleComplete = captured.find((r) => r.event === 'cycle_complete')!
    expect(JSON.parse(cycleComplete.data!)).toMatchObject({
      pushed: 5,
      pulled: 4,
      rejectedCount: 1,
    })
  })

  it('addCycleStat never throws on bad input', () => {
    expect(() => addCycleStat('pushed', NaN)).not.toThrow()
    expect(() => addCycleStat('pulled', Infinity)).not.toThrow()
    expect(() => addCycleStat('rejectedCount', -3)).not.toThrow()
    expect(() => addCycleStat('pushed', undefined as unknown as number)).not.toThrow()
    expect(() => addCycleStat('pushed', 'x' as unknown as number)).not.toThrow()
  })
})