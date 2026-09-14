/// <reference types="vite/client" />
import { describe, expect, it, beforeEach, vi } from 'vitest'
import type { SyncChange, SyncProvider, SyncResult } from './SyncProvider'

// ─── Hoisted in-memory Drizzle-ish DB + capture state ────────────────────
// The driver is mocked to return a fresh chainable DB every getDb() call, but
// every chain reads/writes the same hoisted stores, so data persists across
// repository calls and simulated push round-trips exactly like the real driver.
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const stores: Record<string, Map<string, any>> = {}
  const enqueued: Array<{
    tableName: string
    recordId: string
    operation: string
    payload: Record<string, unknown>
  }> = []
  const idSeq: string[] = []
  let idCounter = 0
  return { tableNameByRef, stores, enqueued, idSeq, idCounter }
})

function register(name: string, ref: object): void {
  state.tableNameByRef.set(ref, name)
  state.stores[name] = new Map()
}

function getRowValue(row: Record<string, unknown>, colName: string): any {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

function evalCond(row: Record<string, unknown>, cond: any): boolean {
  if (cond == null) return true
  if (Array.isArray(cond)) return cond.every((c) => evalCond(row, c))
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val
  if (cond.type === 'ne') return getRowValue(row, cond.colName) !== cond.val
  if (cond.type === 'inArray') return cond.vals.includes(getRowValue(row, cond.colName))
  if (cond.type === 'isNotNull') return getRowValue(row, cond.colName) != null
  if (cond.type === 'isNull') return getRowValue(row, cond.colName) == null
  if (cond.type === 'or') return cond.conds.some((c: any) => evalCond(row, c))
  if (cond.type === 'gte') return getRowValue(row, cond.colName) >= cond.val
  if (cond.type === 'lte') return getRowValue(row, cond.colName) <= cond.val
  if (cond.type === 'lt') return getRowValue(row, cond.colName) < cond.val
  if (cond.type === 'between') {
    const v = getRowValue(row, cond.colName)
    return v >= cond.lo && v <= cond.hi
  }
  return true
}

function createFakeDb(): any {
  const ctx: {
    op: string | null
    table: object | null
    where: any
    setData: Record<string, unknown> | null
    limit: number | null
  } = { op: null, table: null, where: null, setData: null, limit: null }

  const rows = () => {
    const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
    const store = state.stores[name]
    if (!store) return []
    return [...store.values()].filter((row) => evalCond(row, ctx.where))
  }

  const makeResult = () => ({
    limit: (n: number) => { ctx.limit = n; return makeResult() },
    orderBy: () => makeResult(),
    offset: () => makeResult(),
    get: async () => rows()[0] ?? undefined,
    all: async () => {
      const all = rows()
      return ctx.limit != null ? all.slice(0, ctx.limit) : all
    },
    then(resolve: (v?: unknown) => void, reject: (e?: unknown) => void) {
      try {
        const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
        const store = state.stores[name]
        if (store) {
          if (ctx.op === 'update' && ctx.setData) {
            for (const [k, row] of store.entries()) {
              if (evalCond(row, ctx.where)) store.set(k, { ...row, ...ctx.setData })
            }
          }
          if (ctx.op === 'delete') {
            for (const [k, row] of store.entries()) {
              if (evalCond(row, ctx.where)) store.delete(k)
            }
          }
        }
        resolve()
      } catch (e) {
        reject(e)
      }
    },
  })

  const chain: any = {
    select: () => { ctx.op = 'select'; return chain },
    insert: (t: object) => { ctx.op = 'insert'; ctx.table = t; return chain },
    update: (t: object) => { ctx.op = 'update'; ctx.table = t; return chain },
    delete: (t: object) => { ctx.op = 'delete'; ctx.table = t; return chain },
    from: (t: object) => { ctx.table = t; ctx.where = null; ctx.setData = null; ctx.limit = null; return chain },
    values: (v: any) => {
      if (ctx.op === 'insert') {
        const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
        const store = state.stores[name]
        const rowsToStore = Array.isArray(v) ? v : [v]
        if (store) {
          for (const row of rowsToStore) {
            // sync_id_map is keyed by clientUuid (its primary key); the rest of
            // the tables are keyed by their own id/convexId.
            store.set((row.clientUuid ?? row.id ?? row.convexId) as string, { ...row })
          }
        }
      }
      return chain
    },
    set: (d: Record<string, unknown>) => { ctx.setData = d; return chain },
    onConflictDoNothing: () => chain,
    where: (cond: any) => { ctx.where = cond; return makeResult() },
    // Raw SQLite client used by SyncEngine.doPush to rewrite convex_id after a
    // successful push: `UPDATE <table> SET convex_id = ? WHERE convex_id = ?`.
    $client: {
      runAsync: async (sql: string, params: any[]) => {
        const m = sql.match(/^UPDATE\s+(\w+)/)
        const tableName = m?.[1]
        if (!tableName || !state.stores[tableName]) return { rowsAffected: 0 }
        const [convexId, clientUuid] = params
        const store = state.stores[tableName]
        let affected = 0
        for (const [key, row] of store.entries()) {
          if (row.convexId === clientUuid) {
            store.set(key, { ...row, convexId })
            affected++
          }
        }
        return { rowsAffected: affected }
      },
    },
  }
  return chain
}

// ─── Mocks ───
vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts)
  }),
}))

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => {
    const v = state.idSeq[state.idCounter] ?? `auto-${state.idCounter}`
    state.idCounter++
    return v
  }),
}))

vi.mock('@/lib/repositories/finance/triggers', () => ({
  applyTransactionTriggers: vi.fn(),
  rebuildFinanceAccountBalances: vi.fn(),
  rebuildFinanceMonthlySummaries: vi.fn(),
}))

vi.mock('@/lib/repositories/writeCounter', () => ({
  bumpWriteCount: vi.fn(),
}))

vi.mock('@/lib/kvStore', () => ({
  setStringItem: vi.fn(),
  getStringItem: vi.fn(() => null),
  removeItem: vi.fn(),
}))

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  const colName = (col: any) =>
    col && typeof col === 'object' && 'name' in col ? col.name : String(col)
  return {
    ...actual,
    eq: (col: any, val: any) => ({ type: 'eq', colName: colName(col), val }),
    and: (...conds: any[]) => conds,
    or: (...conds: any[]) => ({ type: 'or', conds }),
    inArray: (col: any, vals: any[]) => ({ type: 'inArray', colName: colName(col), vals }),
    isNotNull: (col: any) => ({ type: 'isNotNull', colName: colName(col) }),
    isNull: (col: any) => ({ type: 'isNull', colName: colName(col) }),
    ne: (col: any, val: any) => ({ type: 'ne', colName: colName(col), val }),
    gte: (col: any, val: any) => ({ type: 'gte', colName: colName(col), val }),
    lte: (col: any, val: any) => ({ type: 'lte', colName: colName(col), val }),
    lt: (col: any, val: any) => ({ type: 'lt', colName: colName(col), val }),
    between: (col: any, lo: any, hi: any) => ({ type: 'between', colName: colName(col), lo, hi }),
    desc: (col: any) => col,
    asc: (col: any) => col,
  }
})

// ─── Module under test + repos + schema ───
import { SyncEngine } from './SyncEngine'
import { resolveFkField, recordIdMapping } from './syncIdMap'
import { routineRepository } from '@/lib/repositories/fitness/routineRepository'
import { workoutRepository } from '@/lib/repositories/fitness/workoutRepository'
import { recurringRepository } from '@/lib/repositories/finance/recurringRepository'
import { loanRepository } from '@/lib/repositories/finance/loanRepository'
import { grantRepository } from '@/lib/repositories/finance/grantRepository'
import {
  fitnessRoutines,
  fitnessExercises,
  syncIdMap,
  syncQueue,
  financeAccounts,
  financeRecurring,
  financeLoans,
  financeLoanRatePeriods,
  shareGrants,
} from '@/lib/db/schema'
import type { UserId } from '@/lib/types/branded'

const USER = 'user-1'

function seedPendingQueue(entries: Array<{ tableName: string; recordId: string }>): void {
  const queue = state.stores['sync_queue']
  entries.forEach((e, i) => {
    queue.set(`q${i}`, {
      id: `q${i}`,
      clientId: 'test-client',
      operation: 'insert',
      tableName: e.tableName,
      recordId: e.recordId,
      payload: '{}',
      clientTimestamp: Date.now(),
      status: 'pending',
      retryCount: 0,
      createdAt: Date.now(),
    })
  })
}

/** Simulate batch-1 acceptance + the SyncEngine write-back for one insert. */
async function simulateWriteBack(
  tableName: string,
  clientUuid: string,
  convexId: string,
): Promise<void> {
  await recordIdMapping(tableName, clientUuid, convexId)
  const db: any = await (await import('@/lib/db/driver')).getDb()
  await db.$client.runAsync(
    `UPDATE ${tableName} SET convex_id = ? WHERE convex_id = ?`,
    [convexId, clientUuid],
  )
}

describe('Strategy 16-A: persistent client-UUID → Convex _id map', () => {
  beforeEach(() => {
    state.enqueued.length = 0
    state.idCounter = 0
    state.idSeq = []
    // Clear every store that was registered.
    for (const name of Object.keys(state.stores)) state.stores[name].clear()
  })

  // ── Unit: resolver + writer ──────────────────────────────────────────
  it('resolveFkField returns the raw value when no map entry exists', async () => {
    register('sync_id_map', syncIdMap)
    expect(await resolveFkField('fitness_routines', 'uuid-r')).toBe('uuid-r')
  })

  it('resolveFkField returns the durable convexId when a map entry exists', async () => {
    register('sync_id_map', syncIdMap)
    await recordIdMapping('fitness_routines', 'uuid-r', 'convex-r')
    expect(await resolveFkField('fitness_routines', 'uuid-r')).toBe('convex-r')
    // A different table's entry does not leak across tables.
    expect(await resolveFkField('finance_accounts', 'uuid-r')).toBe('uuid-r')
  })

  it('recordIdMapping is idempotent per clientUuid', async () => {
    register('sync_id_map', syncIdMap)
    await recordIdMapping('fitness_routines', 'uuid-r', 'convex-1')
    await recordIdMapping('fitness_routines', 'uuid-r', 'convex-2')
    const rows = [...state.stores['sync_id_map'].values()]
    expect(rows).toHaveLength(1)
    expect(rows[0].convexId).toBe('convex-2')
  })

  // ── Unit: SyncEngine write-back records every accepted insert ────────
  it('SyncEngine.doPush writes a sync_id_map entry for every accepted insert, text-PK and convexId-keyed', async () => {
    register('sync_id_map', syncIdMap)
    register('sync_queue', syncQueue)
    register('fitness_routines', fitnessRoutines)
    register('finance_accounts', financeAccounts)

    const routineUuid = 'uuid-routine'
    const accountUuid = 'uuid-account'
    state.stores['fitness_routines'].set(routineUuid, {
      id: routineUuid, userId: USER, name: 'Push day', exercises: null,
      createdAt: 1, updatedAt: 1, convexId: routineUuid,
    })
    state.stores['finance_accounts'].set(accountUuid, {
      id: 1, userId: USER, name: 'Cash', type: 'checking', currency: 'EUR',
      initialBalance: 0, currentBalance: 0, createdAt: 1, updatedAt: 1, convexId: accountUuid,
    })
    seedPendingQueue([
      { tableName: 'fitness_routines', recordId: routineUuid },
      { tableName: 'finance_accounts', recordId: accountUuid },
    ])

    const provider: SyncProvider = {
      push: vi.fn(async (changes: SyncChange[]): Promise<SyncResult> => {
        const insertIdMap: Record<string, string> = {}
        changes.forEach((c, i) => { insertIdMap[c.recordId] = `convex-${i + 1}` })
        return {
          pushed: changes.length,
          pulled: 0,
          conflicts: 0,
          accepted: changes.map((c) => c.recordId),
          rejected: [],
          insertIdMap,
        }
      }),
      pull: vi.fn(async () => ({ changes: [], timestamp: 0, cursor: null, hasMore: false })),
      subscribe: vi.fn(() => () => {}),
      authenticate: vi.fn(async () => {}),
      isOnline: vi.fn(() => true),
    }

    const engine = new SyncEngine(provider)
    await (engine as any).doPush()

    const mapRows = [...state.stores['sync_id_map'].values()]
    const routineEntry = mapRows.find((r) => r.tableName === 'fitness_routines')
    const accountEntry = mapRows.find((r) => r.tableName === 'finance_accounts')
    expect(routineEntry?.clientUuid).toBe(routineUuid)
    expect(routineEntry?.convexId).toBe('convex-1')
    expect(accountEntry?.clientUuid).toBe(accountUuid)
    expect(accountEntry?.convexId).toBe('convex-2')

    // The existing convex_id write-back still ran for both table types.
    expect(state.stores['fitness_routines'].get(routineUuid).convexId).toBe('convex-1')
    expect(state.stores['finance_accounts'].get(accountUuid).convexId).toBe('convex-2')

    // The queued rows were marked synced.
    expect(state.stores['sync_queue'].get('q0').status).toBe('synced')
    expect(state.stores['sync_queue'].get('q1').status).toBe('synced')
  })

  // ── Write-back refresh: convex_id rewrite must notify readers ──────────
  // Regression test: push write-back rewrites convex_id on the local row
  // (client UUID → real Convex _id). Readers key on convexId, so a UI
  // holding the pre-push client UUID fails its next edit/delete with
  // "not found" unless the patched tables are bumped for refresh.
  it('SyncEngine.doPush bumps write counts for tables whose convex_id was rewritten', async () => {
    register('sync_id_map', syncIdMap)
    register('sync_queue', syncQueue)
    register('finance_accounts', financeAccounts)
    const { bumpWriteCount } = await import('@/lib/repositories/writeCounter')
    vi.mocked(bumpWriteCount).mockClear()

    const accountUuid = 'uuid-account-refresh'
    state.stores['finance_accounts'].set(accountUuid, {
      id: 7, userId: USER, name: 'Cash', type: 'checking', currency: 'EUR',
      initialBalance: 0, currentBalance: 0, createdAt: 1, updatedAt: 1, convexId: accountUuid,
    })
    seedPendingQueue([{ tableName: 'finance_accounts', recordId: accountUuid }])

    const provider: SyncProvider = {
      push: vi.fn(async (changes: SyncChange[]): Promise<SyncResult> => ({
        pushed: changes.length,
        pulled: 0,
        conflicts: 0,
        accepted: changes.map((c) => c.recordId),
        rejected: [],
        insertIdMap: Object.fromEntries(changes.map((c) => [c.recordId, `convex-${c.recordId}`])),
      })),
      pull: vi.fn(async () => ({ changes: [], timestamp: 0, cursor: null, hasMore: false })),
      subscribe: vi.fn(() => () => {}),
      authenticate: vi.fn(async () => {}),
      isOnline: vi.fn(() => true),
    }

    const engine = new SyncEngine(provider)
    await (engine as any).doPush()

    expect(state.stores['finance_accounts'].get(accountUuid).convexId).toBe(`convex-${accountUuid}`)
    expect(vi.mocked(bumpWriteCount)).toHaveBeenCalledWith('finance_accounts')
  })

  // ── Scenario: routine created in batch 1, exercise added in batch 2 ──
  it('addExercise resolves routineId through the map once the routine has round-tripped', async () => {
    register('sync_id_map', syncIdMap)
    register('fitness_routines', fitnessRoutines)
    register('fitness_exercises', fitnessExercises)

    // Batch 1: create + sync the routine (write-back records the mapping).
    state.idSeq = ['uuid-routine']
    state.idCounter = 0
    await routineRepository.create({ userId: USER as UserId, name: 'Push day' })
    expect(state.enqueued[0]).toMatchObject({ tableName: 'fitness_routines', recordId: 'uuid-routine' })
    await simulateWriteBack('fitness_routines', 'uuid-routine', 'convex-routine')

    // Batch 2: add an exercise to the already-synced routine. Pre-fix the
    // payload would carry the client UUID ('uuid-routine') and the server
    // would reject it in this separate push; post-fix it resolves to the real
    // Convex `_id` so the push is accepted.
    state.idSeq = ['uuid-exercise']
    state.idCounter = 0
    await routineRepository.addExercise('uuid-routine' as never, {
      userId: USER, name: 'Bench press', sets: 3, reps: 10,
    })

    const exerciseEnqueue = state.enqueued.find((e) => e.tableName === 'fitness_exercises')
    expect(exerciseEnqueue?.recordId).toBe('uuid-exercise')
    expect((exerciseEnqueue?.payload as Record<string, unknown>).routineId).toBe('convex-routine')
    // The local row keeps the client routineId so local joins against the
    // routine's never-changing UUID `id` still work.
    const localExercise = state.stores['fitness_exercises'].get('uuid-exercise')
    expect(localExercise.routineId).toBe('uuid-routine')
  })

  it('assignRoutine and logSet/upsertNote resolve their parent FKs once the parent round-tripped', async () => {
    register('sync_id_map', syncIdMap)
    register('fitness_routines', fitnessRoutines)
    register('fitness_calendar_assignments', (await import('@/lib/db/schema')).fitnessCalendarAssignments)
    register('fitness_exercises', fitnessExercises)
    register('fitness_workout_logs', (await import('@/lib/db/schema')).fitnessWorkoutLogs)
    register('fitness_exercise_notes', (await import('@/lib/db/schema')).fitnessExerciseNotes)

    await simulateWriteBack('fitness_routines', 'uuid-routine', 'convex-routine')
    await simulateWriteBack('fitness_exercises', 'uuid-exercise', 'convex-exercise')

    await workoutRepository.assignRoutine(USER, '2026-01-15', 'uuid-routine' as never)
    const assignment = state.enqueued.find((e) => e.tableName === 'fitness_calendar_assignments')
    expect((assignment?.payload as Record<string, unknown>).routineId).toBe('convex-routine')

    state.idSeq = ['uuid-log']
    await workoutRepository.logSet(USER, {
      exerciseId: 'uuid-exercise' as never, dayKey: '2026-01-15', setNumber: 1, reps: 10, weight: 60,
    })
    const log = state.enqueued.find((e) => e.tableName === 'fitness_workout_logs')
    expect((log?.payload as Record<string, unknown>).exerciseId).toBe('convex-exercise')

    state.idSeq = ['uuid-note']
    await workoutRepository.upsertNote(USER, {
      exerciseId: 'uuid-exercise' as never, dayKey: '2026-01-15', notes: 'grip wide',
    })
    const note = state.enqueued.find((e) => e.tableName === 'fitness_exercise_notes')
    expect((note?.payload as Record<string, unknown>).exerciseId).toBe('convex-exercise')
  })

  // ── Scenario: finance_recurring (accountId) cross-batch ──────────────
  it('recurringRepository.create resolves accountId through the map', async () => {
    register('sync_id_map', syncIdMap)
    register('finance_accounts', financeAccounts)
    register('finance_recurring', financeRecurring)
    register('share_grants', shareGrants)

    state.stores['finance_accounts'].set('uuid-account', {
      id: 1, userId: USER, name: 'Cash', type: 'checking', currency: 'EUR',
      initialBalance: 0, currentBalance: 0, createdAt: 1, updatedAt: 1, convexId: 'uuid-account',
    })
    await simulateWriteBack('finance_accounts', 'uuid-account', 'convex-account')

    state.idSeq = ['uuid-recurring']
    await recurringRepository.create({
      userId: USER,
      accountId: 'uuid-account',
      categoryId: 'cat-1',
      name: 'Rent',
      amount: 800,
      kind: 'expense',
      frequency: 'monthly',
      dayOfMonth: 1,
      hour: 0,
      isActive: true,
    } as never)

    const recurring = state.enqueued.find((e) => e.tableName === 'finance_recurring')
    expect((recurring?.payload as Record<string, unknown>).accountId).toBe('convex-account')
    const localRow = state.stores['finance_recurring'].get('uuid-recurring')
    expect(localRow.accountId).toBe('convex-account')
  })

  // ── Scenario: finance_loan_rate_periods (loanId) cross-batch ─────────
  it('loanRepository.addRatePeriod resolves loanId through the map', async () => {
    register('sync_id_map', syncIdMap)
    register('finance_loans', financeLoans)
    register('finance_loan_rate_periods', financeLoanRatePeriods)

    state.stores['finance_loans'].set('uuid-loan', {
      id: 1, userId: USER, name: 'Car loan', startDate: '2026-01-01', termMonths: 12,
      paymentDay: 15, rateType: 'fixed', initialRate: 5, currentInstallment: 850,
      firstInstallment: 850, firstInstallmentDayKey: '2026-02-15', remainingPrincipal: 10000,
      accountId: 'acc-1', createdAt: 1, updatedAt: 1, convexId: 'uuid-loan',
    })
    await simulateWriteBack('finance_loans', 'uuid-loan', 'convex-loan')

    state.idSeq = ['uuid-rate-period']
    await loanRepository.addRatePeriod('uuid-loan', {
      userId: USER, startDate: '2026-07-01', rate: 6, origin: 'review',
    })

    const rp = state.enqueued.find((e) => e.tableName === 'finance_loan_rate_periods')
    expect((rp?.payload as Record<string, unknown>).loanId).toBe('convex-loan')
    const localRow = state.stores['finance_loan_rate_periods'].get('uuid-rate-period')
    expect(localRow.loanId).toBe('convex-loan')
  })

  // ── Scenario: share_grants (resourceId) cross-batch ──────────────────
  it('grantRepository.createGrant resolves resourceId through the map', async () => {
    register('sync_id_map', syncIdMap)
    register('finance_accounts', financeAccounts)
    register('share_grants', shareGrants)

    state.stores['finance_accounts'].set('uuid-account', {
      id: 1, userId: USER, name: 'Cash', type: 'checking', currency: 'EUR',
      initialBalance: 0, currentBalance: 0, createdAt: 1, updatedAt: 1, convexId: 'uuid-account',
    })
    await simulateWriteBack('finance_accounts', 'uuid-account', 'convex-account')

    state.idSeq = ['uuid-grant']
    await grantRepository.createGrant({
      ownerId: USER,
      granteeId: 'user-2',
      domain: 'finance',
      resourceType: 'account',
      resourceId: 'uuid-account',
    })

    const grant = state.enqueued.find((e) => e.tableName === 'share_grants')
    expect((grant?.payload as Record<string, unknown>).resourceId).toBe('convex-account')
    const localRow = state.stores['share_grants'].get('uuid-grant')
    expect(localRow.resourceId).toBe('convex-account')
  })

  // ── Scenario: same-batch regression (map is additive, not a replacement) ──
  it('keeps the client UUID when the parent has NOT round-tripped (same-batch path preserved)', async () => {
    register('sync_id_map', syncIdMap)
    register('fitness_routines', fitnessRoutines)
    register('fitness_exercises', fitnessExercises)

    // No map entry: the routine has not been pushed yet.
    state.idSeq = ['uuid-routine']
    state.idCounter = 0
    await routineRepository.create({ userId: USER as UserId, name: 'Push day' })
    state.idSeq = ['uuid-exercise']
    state.idCounter = 0
    await routineRepository.addExercise('uuid-routine' as never, {
      userId: USER, name: 'Bench press', sets: 3, reps: 10,
    })

    // The payload keeps the client UUID exactly as before — applyChanges'
    // per-batch insertIdMap resolves it when routine + exercise push together.
    const exerciseEnqueue = state.enqueued.find((e) => e.tableName === 'fitness_exercises')
    expect((exerciseEnqueue?.payload as Record<string, unknown>).routineId).toBe('uuid-routine')
    expect(state.stores['fitness_exercises'].get('uuid-exercise').routineId).toBe('uuid-routine')
  })
})
