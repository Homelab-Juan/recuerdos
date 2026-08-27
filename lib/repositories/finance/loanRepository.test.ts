/// <reference types="vite/client" />
import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted in-memory Drizzle-ish DB + capture state ───────────────────
// Same harness pattern as loanLifecycle.test.ts / syncIdMap.test.ts.
const state = vi.hoisted(() => {
  const tableNameByRef = new WeakMap<object, string>()
  const stores: Record<string, Map<string, any>> = {}
  const enqueued: Array<{
    tableName: string
    recordId: string
    operation: string
    payload: Record<string, unknown>
  }> = []
  let idCounter = 0
  return { tableNameByRef, stores, enqueued, idCounter }
})

function registerTable(name: string, ref: object): void {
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
  if (cond.type === 'or') return cond.conds.some((c: any) => evalCond(row, c))
  return true
}

function createFakeDb(): any {
  const ctx: {
    op: string | null
    table: object | null
    where: any
    setData: Record<string, unknown> | null
  } = { op: null, table: null, where: null, setData: null }

  const rows = () => {
    const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
    const store = state.stores[name]
    if (!store) return []
    return [...store.values()].filter((row) => evalCond(row, ctx.where))
  }

  const makeResult = () => ({
    orderBy: () => makeResult(),
    get: async () => rows()[0] ?? undefined,
    all: async () => rows(),
    then(resolve: (v?: unknown) => void) {
      const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
      const store = state.stores[name]
      if (store) {
        if (ctx.op === 'update' && ctx.setData) {
          for (const [k, row] of store.entries()) {
            if (evalCond(row, ctx.where)) store.set(k, { ...row, ...ctx.setData })
          }
        } else if (ctx.op === 'delete') {
          for (const [k, row] of store.entries()) {
            if (evalCond(row, ctx.where)) store.delete(k)
          }
        }
      }
      resolve()
    },
  })

  const chain: any = {
    select: () => { ctx.op = 'select'; return chain },
    insert: (t: object) => { ctx.op = 'insert'; ctx.table = t; return chain },
    update: (t: object) => { ctx.op = 'update'; ctx.table = t; return chain },
    delete: (t: object) => { ctx.op = 'delete'; ctx.table = t; return chain },
    from: (t: object) => { ctx.table = t; ctx.where = null; ctx.setData = null; return chain },
    values: (v: any) => {
      if (ctx.op === 'insert') {
        const name = state.tableNameByRef.get(ctx.table as object) ?? 'unknown'
        const store = state.stores[name]
        if (store) store.set((v.id ?? v.convexId) as string, { ...v })
      }
      return chain
    },
    set: (d: Record<string, unknown>) => { ctx.setData = d; return chain },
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
        for (const [key, row] of store.entries()) {
          if (row.convexId === clientUuid) store.set(key, { ...row, convexId })
        }
        return { rowsAffected: 1 }
      },
    },
  }
  return chain
}

// ─── Mocks ───
vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => {
    state.idCounter += 1
    return `test-uuid-${state.idCounter}`
  }),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts)
  }),
}))

vi.mock('@/lib/sync/SyncEngine', () => ({
  getSyncEngine: () => null,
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
    desc: (col: any) => col,
    asc: (col: any) => col,
  }
})

// ─── Module under test ───
import { loanRepository } from './loanRepository'
import {
  financeLoans,
  financeLoanRatePeriods,
  financeLoanAmortizationEvents,
  financeRecurring,
  financeTransactions,
  financeBudgetRules,
  financeBudgets,
  userPreferences,
  syncIdMap,
  financeAccounts,
  financeCategories,
  financeAccountBalances,
  financeMonthlySummaries,
  shareGrants,
} from '@/lib/db/schema'

describe('loanRepository: local convexId on loan children (Finding #5)', () => {
  beforeEach(() => {
    registerTable('finance_loans', financeLoans)
    registerTable('finance_loan_rate_periods', financeLoanRatePeriods)
    registerTable('finance_loan_amortization_events', financeLoanAmortizationEvents)
    registerTable('finance_recurring', financeRecurring)
    registerTable('finance_transactions', financeTransactions)
    registerTable('finance_budget_rules', financeBudgetRules)
    registerTable('finance_budgets', financeBudgets)
    registerTable('user_preferences', userPreferences)
    registerTable('sync_id_map', syncIdMap)
    registerTable('finance_accounts', financeAccounts)
    registerTable('finance_categories', financeCategories)
    registerTable('finance_account_balances', financeAccountBalances)
    registerTable('finance_monthly_summaries', financeMonthlySummaries)
    registerTable('share_grants', shareGrants)
    state.enqueued.length = 0
    state.idCounter = 0
    for (const name of Object.keys(state.stores)) state.stores[name].clear()
  })

  it('returns the category from the linked recurring row in loan detail', async () => {
    state.stores['finance_loans'].set('loan-1', {
      id: 1,
      convexId: 'loan-1',
      userId: 'user-1',
      name: 'Mortgage',
      startDate: '2026-01-01',
      termMonths: 12,
      paymentDay: 1,
      rateType: 'fixed',
      initialRate: 5,
      currentInstallment: 900,
      firstInstallment: 900,
      firstInstallmentDayKey: '2026-02-01',
      remainingPrincipal: 10000,
      originalPrincipal: 10000,
      recurringId: 'recurring-1',
      createdAt: 1,
      updatedAt: 1,
    })
    state.stores['finance_recurring'].set('recurring-1', {
      id: 1,
      convexId: 'recurring-1',
      userId: 'user-1',
      loanId: 'loan-1',
      accountId: 'account-1',
      categoryId: 'category-1',
      name: 'Mortgage',
      amount: 900,
      kind: 'expense',
      frequency: 'monthly',
      dayOfMonth: 1,
      hour: 0,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    })

    const detail = await loanRepository.getDetail('loan-1')

    expect(detail.categoryId).toBe('category-1')
  })

  it('sets convexId = client UUID on loan, rate period, and amortization event insert sites', async () => {
    await loanRepository.create({
      userId: 'user-1',
      accountId: 'acc-1',
      categoryId: 'cat-1',
      name: 'Car loan',
      principal: 10000,
      startDate: '2026-01-01',
      termMonths: 12,
      paymentDay: 15,
      rateType: 'fixed',
      initialRate: 5,
    })
    // create() generateId sequence: loan (test-uuid-1), rate period
    // (test-uuid-2), recurring (test-uuid-3). No active budget → no rule.
    const loanRecordId = state.enqueued[0].recordId
    expect(loanRecordId).toBe('test-uuid-1')

    await loanRepository.addRatePeriod(loanRecordId, {
      userId: 'user-1',
      startDate: '2026-07-01',
      rate: 6,
      origin: 'review',
    })

    await loanRepository.createAmortizationEvent({
      userId: 'user-1',
      loanId: loanRecordId,
      dayKey: '2026-08-15',
      amount: 2000,
      type: 'partial',
      strategy: 'reduce_installment',
      fee: { type: 'fixed', value: 50 },
    } as any)

    const rpInitial = state.stores['finance_loan_rate_periods'].get('test-uuid-2')
    const rpAdded = state.stores['finance_loan_rate_periods'].get('test-uuid-4')
    const ae = state.stores['finance_loan_amortization_events'].get('test-uuid-5')
    const loan = state.stores['finance_loans'].get('test-uuid-1')

    expect(loan.convexId).toBe('test-uuid-1')
    // Before the fix these were undefined/NULL — the push round-trip could not
    // match them via `UPDATE ... SET convex_id = ? WHERE convex_id = ?`.
    expect(rpInitial.convexId).toBe('test-uuid-2')
    expect(rpAdded.convexId).toBe('test-uuid-4')
    expect(ae.convexId).toBe('test-uuid-5')
  })

  it('simulated push round-trip rewrites child convexId to the server ID', async () => {
    await loanRepository.create({
      userId: 'user-1',
      accountId: 'acc-1',
      categoryId: 'cat-1',
      name: 'Car loan',
      principal: 10000,
      startDate: '2026-01-01',
      termMonths: 12,
      paymentDay: 15,
      rateType: 'fixed',
      initialRate: 5,
    })
    const loanRecordId = state.enqueued[0].recordId // test-uuid-1 (loan)

    await loanRepository.addRatePeriod(loanRecordId, {
      userId: 'user-1',
      startDate: '2026-07-01',
      rate: 6,
      origin: 'review',
    })

    await loanRepository.createAmortizationEvent({
      userId: 'user-1',
      loanId: loanRecordId,
      dayKey: '2026-08-15',
      amount: 2000,
      type: 'partial',
      strategy: 'reduce_installment',
      fee: { type: 'fixed', value: 50 },
    } as any)

    // Simulate the server accepting every queued INSERT and returning a real
    // Convex _id via insertIdMap, then run the exact SQL SyncEngine.doPush
    // executes to rewrite the local convex_id (lib/sync/SyncEngine.ts:358-388).
    // Updates (e.g. the phase-2 loan recurringId patch) carry a resolved
    // recordId and do not rewrite convex_id, mirroring the real write-back.
    const { getDb } = await import('@/lib/db/driver')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db: any = await getDb()
    let serverCounter = 0
    for (const q of state.enqueued.filter((e) => e.operation === 'insert')) {
      const serverId = `convex-${++serverCounter}`
      await db.$client.runAsync(
        `UPDATE ${q.tableName} SET convex_id = ? WHERE convex_id = ?`,
        [serverId, q.recordId],
      )
    }

    // After the round-trip, child rows that were queued carry the real Convex _id.
    // create() enqueues: loan (convex-1), initial rate period (convex-2),
    // recurring (convex-3). addRatePeriod: convex-4. createAmortizationEvent:
    // convex-5.
    expect(state.stores['finance_loans'].get('test-uuid-1').convexId).toBe('convex-1')
    expect(
      state.stores['finance_loan_rate_periods'].get('test-uuid-2').convexId,
    ).toBe('convex-2')
    expect(
      state.stores['finance_loan_rate_periods'].get('test-uuid-4').convexId,
    ).toBe('convex-4')
    expect(
      state.stores['finance_loan_amortization_events'].get('test-uuid-5').convexId,
    ).toBe('convex-5')

    // The initial rate period created inside create() is now enqueued (Strategy
    // 15-A bug fix), so it round-trips like every other child row.
    expect(state.stores['finance_recurring'].get('test-uuid-3').convexId).toBe('convex-3')
  })

  // ─── CRUD operations (added by risk-03) ────────────────────────────────────

  /** Seed a loan row directly into the fake DB (bypasses create's many deps). */
  function seedLoan(overrides: Record<string, any> = {}) {
    const now = Date.now()
    const id = overrides.convexId ?? `loan-crud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const row = {
      convexId: id,
      userId: 'user-1',
      name: 'Seeded Loan',
      startDate: '2026-01-15',
      termMonths: 12,
      paymentDay: 15,
      rateType: 'fixed',
      initialRate: 6.5,
      currentInstallment: 871.48,
      firstInstallment: 871.48,
      firstInstallmentDayKey: '2026-01-15',
      remainingPrincipal: 100000,
      originalPrincipal: 100000,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    }
    state.stores['finance_loans'].set(id, row)
    return row
  }

  it('gets loan by id', async () => {
    seedLoan({ name: 'GetById Loan', convexId: 'loan-get-1' })
    const loan = await loanRepository.getById('loan-get-1')
    expect(loan).not.toBeNull()
    expect(loan!.name).toBe('GetById Loan')
  })

  it('returns null for nonexistent loan', async () => {
    const loan = await loanRepository.getById('nonexistent')
    expect(loan).toBeNull()
  })

  it('updates loan fields', async () => {
    seedLoan({ name: 'Original Name', convexId: 'loan-upd-1' })
    const updated = await loanRepository.update('loan-upd-1', { name: 'Updated Name' })
    expect(updated.data.name).toBe('Updated Name')
  })

  it('deletes a loan', async () => {
    seedLoan({ name: 'Delete Me', convexId: 'loan-del-1' })
    await loanRepository.deleteLoan('loan-del-1')
    const afterDelete = await loanRepository.getById('loan-del-1')
    expect(afterDelete).toBeNull()
  })
})
