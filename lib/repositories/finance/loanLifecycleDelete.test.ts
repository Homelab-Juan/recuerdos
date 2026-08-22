/// <reference types="vite/client" />
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'

// ─── Hoisted in-memory Drizzle-ish DB + push-capture state ─────────────────
// Same harness as loanLifecycle.test.ts / loanLifecycleUpdate.test.ts: a fresh
// chainable DB is returned on every getDb() call but all chains read/write the
// same hoisted stores, so data persists across repository calls and simulated
// push round-trips. `enqueueWrite` is captured with its deferPush flag; the
// fake SyncEngine `push()` groups the then-unbatched entries into a numbered
// batch and applies the same write-back the real doPush applies to accepted
// inserts (convex_id rewrite + sync_id_map entry).
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const stores: Record<string, Map<string, any>> = {}
  const enqueued: Array<{
    batch: number | null
    tableName: string
    recordId: string
    operation: string
    payload: Record<string, unknown>
    deferPush?: boolean
  }> = []
  let idCounter = 0
  let batchCounter = 0
  let convexCounter = 0
  return { tableNameByRef, stores, enqueued, idCounter, batchCounter, convexCounter }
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
  if (cond.type === 'inArray') return cond.vals.includes(getRowValue(row, cond.colName))
  if (cond.type === 'isNotNull') return getRowValue(row, cond.colName) != null
  if (cond.type === 'or') return cond.conds.some((c: any) => evalCond(row, c))
  if (cond.type === 'gte') return getRowValue(row, cond.colName) >= cond.val
  if (cond.type === 'lte') return getRowValue(row, cond.colName) <= cond.val
  if (cond.type === 'lt') return getRowValue(row, cond.colName) < cond.val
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
            store.set((row.clientUuid ?? row.id ?? row.convexId) as string, { ...row })
          }
        }
      }
      return chain
    },
    set: (d: Record<string, unknown>) => { ctx.setData = d; return chain },
    onConflictDoNothing: () => chain,
    onConflictDoUpdate: () => chain,
    where: (cond: any) => { ctx.where = cond; return makeResult() },
  }
  return chain
}

// ─── Mocks ───
vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push({ ...opts, batch: null })
  }),
}))

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => {
    const v = `auto-${state.idCounter}`
    state.idCounter++
    return v
  }),
}))

vi.mock('@/lib/sync/SyncEngine', () => ({
  getSyncEngine: () => ({
    push: async () => {
      const batchNum = ++state.batchCounter
      const rows = state.enqueued.filter((e) => e.batch === null)
      for (const e of rows) {
        e.batch = batchNum
        if (e.operation === 'insert') {
          const cid = `convex-${++state.convexCounter}`
          const store = state.stores[e.tableName]
          const row = store?.get(e.recordId)
          if (store && row) store.set(e.recordId, { ...row, convexId: cid })
          const map = state.stores['sync_id_map']
          if (map) {
            map.set(e.recordId, {
              clientUuid: e.recordId,
              convexId: cid,
              tableName: e.tableName,
              syncedAt: 1,
            })
          }
        }
      }
    },
  }),
  SyncEngine: class SyncEngine {},
  setSyncEngine: () => {},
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
  getStringItem: vi.fn(() => undefined),
  removeItem: vi.fn(() => true),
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
    gte: (col: any, val: any) => ({ type: 'gte', colName: colName(col), val }),
    lte: (col: any, val: any) => ({ type: 'lte', colName: colName(col), val }),
    lt: (col: any, val: any) => ({ type: 'lt', colName: colName(col), val }),
    desc: (col: any) => col,
    asc: (col: any) => col,
  }
})

// ─── Module under test + repos + schema ───
import { loanRepository } from './loanRepository'
import type { CreateLoanData } from './loanRepository'
import { applyTransactionTriggers } from './triggers'
import type { UserId, AccountId, CategoryId } from '@/lib/types/branded'
import {
  financeLoans,
  financeLoanRatePeriods,
  financeLoanAmortizationEvents,
  financeRecurring,
  financeBudgetRules,
  financeBudgets,
  userPreferences,
  syncIdMap,
  financeTransactions,
  financeAccounts,
  financeCategories,
  financeAccountBalances,
  financeMonthlySummaries,
  financeNotifications,
  shareGrants,
} from '@/lib/db/schema'

const USER = 'user-1' as UserId
const ACCOUNT = 'acc-1' as AccountId
const CATEGORY = 'cat-1' as CategoryId

function registerAll(): void {
  register('sync_id_map', syncIdMap)
  register('finance_loans', financeLoans)
  register('finance_loan_rate_periods', financeLoanRatePeriods)
  register('finance_loan_amortization_events', financeLoanAmortizationEvents)
  register('finance_recurring', financeRecurring)
  register('finance_budget_rules', financeBudgetRules)
  register('finance_budgets', financeBudgets)
  register('user_preferences', userPreferences)
  register('finance_transactions', financeTransactions)
  register('finance_accounts', financeAccounts)
  register('finance_categories', financeCategories)
  register('finance_account_balances', financeAccountBalances)
  register('finance_monthly_summaries', financeMonthlySummaries)
  register('finance_notifications', financeNotifications)
  register('share_grants', shareGrants)
}

function seedAccount(): void {
  state.stores['finance_accounts'].set(ACCOUNT, {
    id: 1,
    userId: USER,
    name: 'Cash',
    type: 'checking',
    currency: 'EUR',
    initialBalance: 0,
    currentBalance: 0,
    createdAt: 1,
    updatedAt: 1,
    convexId: ACCOUNT,
  })
  state.stores['sync_id_map'].set(ACCOUNT, {
    clientUuid: ACCOUNT,
    convexId: 'convex-account',
    tableName: 'finance_accounts',
    syncedAt: 1,
  })
  state.stores['finance_accounts'].set(ACCOUNT, {
    ...state.stores['finance_accounts'].get(ACCOUNT),
    convexId: 'convex-account',
  })
}

function loanInput(overrides: Partial<CreateLoanData> = {}): CreateLoanData {
  return {
    userId: USER,
    accountId: ACCOUNT,
    categoryId: CATEGORY,
    name: 'Car loan',
    principal: 10000,
    startDate: '2026-01-15',
    termMonths: 12,
    paymentDay: 15,
    rateType: 'fixed',
    initialRate: 5,
    ...overrides,
  }
}

function batchRows(n: number) {
  return state.enqueued.filter((e) => e.batch === n)
}

function loanRow() {
  return state.stores['finance_loans'].get('auto-0')
}

// Minimal pre-Fix-25 orphan loan row (no linked recurring), same shape as the
// loanLifecycleUpdate.test.ts orphan fixture.
function seedOrphanLoan(convexId: string, overrides: Record<string, unknown> = {}): void {
  state.stores['finance_loans'].set(convexId, {
    id: 99,
    userId: USER,
    name: 'Legacy loan',
    startDate: '2026-01-15',
    termMonths: 12,
    paymentDay: 15,
    rateType: 'fixed',
    initialRate: 5,
    currentInstallment: 856.07,
    firstInstallment: 856.07,
    firstInstallmentDayKey: '2026-01-15',
    remainingPrincipal: 10000,
    originalPrincipal: 10000,
    accountId: 'convex-account',
    categoryId: CATEGORY,
    recurringId: null,
    createdAt: 1,
    updatedAt: 1,
    convexId,
    ...overrides,
  })
}

describe('Strategy 15-D: loanRepository.deleteLoan cascade (rate periods, amortization, notifications, transaction loanId nullification, recurring, loan)', () => {
  beforeEach(() => {
    registerAll()
    state.enqueued.length = 0
    state.idCounter = 0
    state.batchCounter = 0
    state.convexCounter = 0
    for (const name of Object.keys(state.stores)) state.stores[name].clear()
    seedAccount()
    vi.setSystemTime(new Date('2026-01-20T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // ── Full cascade: every child type + the recurring + the loan ────────────
  it('cascades the full delete graph in one push batch, matching children by both the real id and the original client UUID', async () => {
    // Post-Fix-25 loan: linked recurring, seed rate period, first-installment
    // transaction. Two push cycles (batch 1 + batch 2) from create.
    await loanRepository.create(loanInput({ hasProrating: true }))
    const loanId = loanRow().convexId
    expect(loanId).toBe('convex-1')

    // The SEED rate period still references the loan's original client UUID
    // ('auto-0') because the push write-back only rewrites the row's own
    // convex_id, not child FKs — the cascade must match both values.
    const seedRatePeriod = state.stores['finance_loan_rate_periods'].get('auto-1')
    expect(seedRatePeriod.loanId).toBe('auto-0')
    expect(seedRatePeriod.convexId).toBe('convex-2')

    // A second rate period referencing the real id (post-round-trip child).
    state.stores['finance_loan_rate_periods'].set('rp-2', {
      id: 'rp-2',
      convexId: 'rp-2',
      userId: USER,
      loanId: loanId,
      startDate: '2026-07-15',
      rate: 6,
      origin: 'review',
      createdAt: 1,
    })
    // An amortization event.
    state.stores['finance_loan_amortization_events'].set('ae-1', {
      id: 'ae-1',
      convexId: 'ae-1',
      userId: USER,
      loanId: loanId,
      dayKey: '2026-03-15',
      amount: 200,
      type: 'partial',
      strategy: 'reduce_term',
      fee: { type: 'fixed', value: 5 },
      createdAt: 1,
    })
    // An open notification.
    state.stores['finance_notifications'].set('notif-1', {
      id: 'notif-1',
      convexId: 'notif-1',
      userId: USER,
      kind: 'loan_rate_review',
      loanId: loanId,
      dayKey: '2026-07-15',
      createdAt: 1,
    })

    const txBefore = [...state.stores['finance_transactions'].values()].find(
      (t) => t.loanId === loanId,
    )
    expect(txBefore).toBeDefined()
    expect(txBefore.recurringId).toBe('convex-3')

    await loanRepository.deleteLoan(loanId)

    // Loan, all children, and the recurring are gone.
    expect(state.stores['finance_loans'].size).toBe(0)
    expect(state.stores['finance_loan_rate_periods'].size).toBe(0)
    expect(state.stores['finance_loan_amortization_events'].size).toBe(0)
    expect(state.stores['finance_notifications'].size).toBe(0)
    expect(state.stores['finance_recurring'].size).toBe(0)

    // The transaction survives as an ordinary transaction, loanId nulled.
    const txAfter = [...state.stores['finance_transactions'].values()].find(
      (t) => t.convexId === txBefore.convexId,
    )
    expect(txAfter).toBeDefined()
    expect(txAfter.loanId).toBeNull()
    expect(txAfter.amount).toBe(txBefore.amount)

    // Everything landed in ONE push batch (batch 3 after create's two),
    // children deleted before the parent, all deferred.
    expect(state.batchCounter).toBe(3)
    const b3 = batchRows(3)
    expect(b3.map((e) => e.tableName)).toEqual([
      'finance_loan_rate_periods',
      'finance_loan_rate_periods',
      'finance_loan_amortization_events',
      'finance_notifications',
      'finance_transactions',
      'finance_recurring',
      'finance_loans',
    ])
    expect(b3.map((e) => e.operation)).toEqual([
      'delete', 'delete', 'delete', 'delete', 'update', 'delete', 'delete',
    ])
    expect(b3.every((e) => e.deferPush === true)).toBe(true)
    // The transaction update carries loanId null (not deleted).
    const txUpdate = b3.find((e) => e.tableName === 'finance_transactions')
    expect((txUpdate?.payload as Record<string, unknown>).loanId).toBeNull()
  })

  // ── No linked recurring (pre-Fix-25 orphan) → graceful skip ──────────────
  it('skips the recurring step gracefully and still cascades everything else for a loan with no linked recurring', async () => {
    seedOrphanLoan('loan-orphan')
    state.stores['finance_loan_rate_periods'].set('rp-1', {
      id: 'rp-1',
      convexId: 'rp-1',
      userId: USER,
      loanId: 'loan-orphan',
      startDate: '2026-01-15',
      rate: 5,
      origin: 'agreed',
      createdAt: 1,
    })
    state.stores['finance_loan_amortization_events'].set('ae-1', {
      id: 'ae-1',
      convexId: 'ae-1',
      userId: USER,
      loanId: 'loan-orphan',
      dayKey: '2026-03-15',
      amount: 200,
      type: 'partial',
      strategy: 'reduce_term',
      fee: { type: 'fixed', value: 5 },
      createdAt: 1,
    })
    state.stores['finance_notifications'].set('notif-1', {
      id: 'notif-1',
      convexId: 'notif-1',
      userId: USER,
      kind: 'loan_rate_review',
      loanId: 'loan-orphan',
      dayKey: '2026-07-15',
      createdAt: 1,
    })
    state.stores['finance_transactions'].set('tx-1', {
      id: 10,
      convexId: 'tx-1',
      userId: USER,
      accountId: 'convex-account',
      amount: 500,
      kind: 'expense',
      dayKey: '2026-02-15',
      loanId: 'loan-orphan',
      occurredAt: 1,
      createdAt: 1,
      updatedAt: 1,
    })

    await expect(loanRepository.deleteLoan('loan-orphan')).resolves.toBeDefined()

    expect(state.stores['finance_loans'].size).toBe(0)
    expect(state.stores['finance_loan_rate_periods'].size).toBe(0)
    expect(state.stores['finance_loan_amortization_events'].size).toBe(0)
    expect(state.stores['finance_notifications'].size).toBe(0)
    const tx = state.stores['finance_transactions'].get('tx-1')
    expect(tx).toBeDefined()
    expect(tx.loanId).toBeNull()
    // No recurring delete enqueued — graceful skip.
    expect(state.enqueued.filter((e) => e.tableName === 'finance_recurring')).toHaveLength(0)
  })

  // ── Empty optional steps → each no-ops, delete still succeeds ────────────
  it('no-ops every empty cascade step (no rate periods / amortization / notifications / transactions) and still deletes the loan + recurring', async () => {
    state.stores['finance_loans'].set('loan-solo', {
      id: 100,
      userId: USER,
      name: 'Solo loan',
      startDate: '2026-01-15',
      termMonths: 12,
      paymentDay: 15,
      rateType: 'fixed',
      initialRate: 5,
      currentInstallment: 856.07,
      firstInstallment: 856.07,
      firstInstallmentDayKey: '2026-01-15',
      remainingPrincipal: 10000,
      originalPrincipal: 10000,
      accountId: 'convex-account',
      categoryId: CATEGORY,
      recurringId: 'rec-solo',
      createdAt: 1,
      updatedAt: 1,
      convexId: 'loan-solo',
    })
    state.stores['finance_recurring'].set('rec-solo', {
      id: 200,
      convexId: 'rec-solo',
      userId: USER,
      accountId: 'convex-account',
      categoryId: CATEGORY,
      name: 'Solo recurring',
      amount: 856.07,
      kind: 'expense',
      frequency: 'monthly',
      dayOfMonth: 15,
      hour: 0,
      isActive: true,
      loanId: 'loan-solo',
      createdAt: 1,
      updatedAt: 1,
    })

    await expect(loanRepository.deleteLoan('loan-solo')).resolves.toBeDefined()

    expect(state.stores['finance_loans'].size).toBe(0)
    expect(state.stores['finance_recurring'].size).toBe(0)
    expect(state.stores['finance_loan_rate_periods'].size).toBe(0)
    expect(state.stores['finance_loan_amortization_events'].size).toBe(0)
    expect(state.stores['finance_notifications'].size).toBe(0)
    expect(state.stores['finance_transactions'].size).toBe(0)

    // Only the recurring + loan deletes were enqueued (children steps no-oped).
    const b1 = batchRows(1)
    expect(b1.map((e) => e.tableName)).toEqual(['finance_recurring', 'finance_loans'])
    expect(b1.map((e) => e.operation)).toEqual(['delete', 'delete'])
    expect(b1.every((e) => e.deferPush === true)).toBe(true)
  })

  // ── Transaction nullification is a genuine UPDATE, never a delete ────────
  it('fires transaction triggers for an update (not a delete) when nullifying loanId', async () => {
    await loanRepository.create(loanInput({ hasProrating: true }))
    const loanId = loanRow().convexId
    const txId = [...state.stores['finance_transactions'].values()].find(
      (t) => t.loanId === loanId,
    )?.convexId
    expect(txId).toBeDefined()

    vi.mocked(applyTransactionTriggers).mockClear()
    await loanRepository.deleteLoan(loanId)

    const updateCalls = vi.mocked(applyTransactionTriggers).mock.calls.filter(
      (c) => c[1] === 'update',
    )
    const deleteCalls = vi.mocked(applyTransactionTriggers).mock.calls.filter(
      (c) => c[1] === 'delete',
    )
    // The transaction survives with loanId nulled.
    const tx = [...state.stores['finance_transactions'].values()].find(
      (t) => t.convexId === txId,
    )
    expect(tx).toBeDefined()
    expect(tx.loanId).toBeNull()
    // Exactly one update trigger fired for the nullification; no delete.
    expect(updateCalls.length).toBe(1)
    expect(deleteCalls.length).toBe(0)
    // The update carried the unchanged amount (credit-cycle accumulation is
    // untouched — this is not an amount change).
    expect(updateCalls[0][2].amount).toBeTypeOf('number')
    expect(updateCalls[0][2].loanId).toBeNull()
  })
})
