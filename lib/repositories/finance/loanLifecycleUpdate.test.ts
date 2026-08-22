/// <reference types="vite/client" />
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'

// ─── Hoisted in-memory Drizzle-ish DB + push-capture state ─────────────────
// Same harness as loanLifecycle.test.ts (fixes/25): a fresh chainable DB is
// returned on every getDb() call but all chains read/write the same hoisted
// stores, so data persists across repository calls and simulated push
// round-trips. `enqueueWrite` is captured with its deferPush flag; the fake
// SyncEngine `push()` groups the then-unbatched entries into a numbered batch
// and applies the same write-back the real doPush applies to accepted inserts
// (convex_id rewrite + sync_id_map entry).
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
import { loanNotificationRepository } from './loanNotificationRepository'
import { resolveFirstInstallment, ceilToCents, frenchInstallment } from './loanMath'
import type { UserId, AccountId, CategoryId } from '@/lib/types/branded'
import {
  financeLoans,
  financeLoanRatePeriods,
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

function recurringRow() {
  return state.stores['finance_recurring'].get('auto-2')
}

function firstInstallmentTx() {
  const recurringId = loanRow().recurringId
  return [...state.stores['finance_transactions'].values()].find(
    (t) => t.recurringId === recurringId,
  )
}

describe('Strategy 15-C: loanRepository.update lifecycle (engine recompute + linked-recurring sync + first-installment reconciliation)', () => {
  beforeEach(() => {
    registerAll()
    state.enqueued.length = 0
    state.idCounter = 0
    state.batchCounter = 0
    state.convexCounter = 0
    for (const name of Object.keys(state.stores)) state.stores[name].clear()
    seedAccount()
    // Pin "now" so the reconciliation block treats the 2026 first-installment
    // dayKeys as future (`oldDayKey >= today` → patch/move paths fire), exactly
    // like the legacy tests (vi.setSystemTime 2026-01-20).
    vi.setSystemTime(new Date('2026-01-20T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // ── Engine-affecting change (rate) → recompute + recurring + tx reconcile ──
  it('recomputes installment on a rate change and reconciles the first-installment tx + recurring (same dayKey)', async () => {
    await loanRepository.create(loanInput({ hasProrating: true, paymentDay: 1 }))
    const loanId = loanRow().convexId

    const before = { ...loanRow() }
    await loanRepository.update(loanId, { initialRate: 6 })

    // Loan engine fields recomputed.
    const after = loanRow()
    const expectedInstallment = ceilToCents(
      resolveFirstInstallment({
        principal: 10000,
        annualRate: 6,
        termMonths: 12,
        startDate: '2026-01-15',
        paymentDay: 1,
        forceProrating: true,
      }).regularInstallment,
    )
    expect(after.currentInstallment).toBe(expectedInstallment)
    expect(after.currentInstallment).not.toBe(before.currentInstallment)
    expect(after.firstInstallment).not.toBe(before.firstInstallment)
    expect(after.firstInstallmentDayKey).toBe(before.firstInstallmentDayKey)

    // First-installment tx amount patched (same dayKey branch).
    const tx = firstInstallmentTx()
    expect(tx).toBeDefined()
    expect(tx.amount).toBe(after.firstInstallment)

    // Recurring amount + dayOfMonth patched.
    const recurring = recurringRow()
    expect(recurring.amount).toBe(after.currentInstallment)
    expect(recurring.dayOfMonth).toBe(1)

    // The update enqueued the loan + tx + recurring in ONE deferred push batch.
    const batch3 = batchRows(3)
    expect(batch3.map((e) => e.tableName).sort()).toEqual([
      'finance_loans',
      'finance_recurring',
      'finance_transactions',
    ])
    expect(batch3.every((e) => e.deferPush === true)).toBe(true)
  })

  // ── Non-engine-affecting change (name only) → plain patch, guard holds ──
  it('does not recompute or touch the recurring/transaction for a name-only edit (Bug 4 guard)', async () => {
    await loanRepository.create(loanInput({ hasProrating: true, paymentDay: 1 }))
    const loanId = loanRow().convexId
    const installmentBefore = loanRow().currentInstallment
    const recurringAmountBefore = recurringRow().amount
    const txBefore = firstInstallmentTx()

    await loanRepository.update(loanId, { name: 'Renamed' })

    const after = loanRow()
    expect(after.name).toBe('Renamed')
    expect(after.currentInstallment).toBe(installmentBefore)
    expect(after.firstInstallment).toBe(txBefore.amount)
    expect(recurringRow().amount).toBe(recurringAmountBefore)

    // No recurring / transaction writes in the update batch.
    const batch3 = batchRows(3)
    expect(batch3.map((e) => e.tableName)).toEqual(['finance_loans'])
  })

  // ── account/category change → propagated to the linked recurring ────────
  it('propagates a categoryId change to the linked recurring without recomputing', async () => {
    state.stores['finance_categories'].set('cat-2', {
      id: 2,
      userId: USER,
      name: 'Car Insurance',
      createdAt: 1,
      updatedAt: 1,
      convexId: 'cat-2',
    })
    await loanRepository.create(loanInput())
    const loanId = loanRow().convexId
    const installmentBefore = loanRow().currentInstallment
    const recurringAmountBefore = recurringRow().amount

    await loanRepository.update(loanId, { categoryId: 'cat-2' as CategoryId })

    const after = loanRow()
    expect(after.categoryId).toBe('cat-2')
    expect(after.currentInstallment).toBe(installmentBefore)
    // The recurring is the canonical owner of the category.
    expect(recurringRow().categoryId).toBe('cat-2')
    // Amount untouched (metadata-only edit).
    expect(recurringRow().amount).toBe(recurringAmountBefore)
  })

  // ── Loan with no linked recurring → graceful skip ────────────────────────
  it('recomputes the loan but skips recurring/reconciliation gracefully when no linked recurring exists', async () => {
    // A pre-Fix-25 loan row with no recurringId.
    state.stores['finance_loans'].set('loan-orphan', {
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
      convexId: 'loan-orphan',
    })

    await expect(loanRepository.update('loan-orphan', { initialRate: 6 })).resolves.toBeDefined()

    const after = state.stores['finance_loans'].get('loan-orphan')
    const expectedInstallment = ceilToCents(
      resolveFirstInstallment({
        principal: 10000,
        annualRate: 6,
        termMonths: 12,
        startDate: '2026-01-15',
        paymentDay: 15,
      }).regularInstallment,
    )
    expect(after.currentInstallment).toBe(expectedInstallment)
    expect(after.name).toBe('Legacy loan')
    // No recurring update was enqueued.
    expect(state.enqueued.filter((e) => e.tableName === 'finance_recurring')).toHaveLength(0)
    // No transaction update was enqueued.
    expect(state.enqueued.filter((e) => e.tableName === 'finance_transactions')).toHaveLength(0)
  })

  // ── nextReviewDate recompute for mixed loans ─────────────────────────────
  it('recomputes nextReviewDate from the new firstInstallmentDayKey for a mixed loan', async () => {
    await loanRepository.create(
      loanInput({ rateType: 'mixed', mixedFixedMonths: 6, nextReviewDate: '2026-07-15' }),
    )
    const loanId = loanRow().convexId
    // Original: startDate 2026-01-15 aligned with paymentDay 15, so
    // firstInstallmentDayKey = 2026-01-15 → nextReviewDate = 2026-07-15.
    expect(loanRow().firstInstallmentDayKey).toBe('2026-01-15')
    expect(loanRow().nextReviewDate).toBe('2026-07-15')

    // Changing paymentDay moves firstInstallmentDayKey → nextReviewDate follows.
    await loanRepository.update(loanId, { paymentDay: 1 })

    expect(loanRow().firstInstallmentDayKey).toBe('2026-02-01')
    expect(loanRow().nextReviewDate).toBe('2026-08-01')
  })

  // ── DayKey change → transaction moved ────────────────────────────────────
  it('moves the first-installment transaction when the dayKey changes (future old tx)', async () => {
    await loanRepository.create(loanInput({ hasProrating: true, paymentDay: 5 }))
    const loanId = loanRow().convexId
    const oldDayKey = loanRow().firstInstallmentDayKey
    // startDate 2026-01-15 + paymentDay 5 → firstInstallmentDayKey 2026-02-05.
    expect(oldDayKey).toBe('2026-02-05')

    await loanRepository.update(loanId, { paymentDay: 1 })

    const after = loanRow()
    expect(after.firstInstallmentDayKey).toBe('2026-02-01')
    const tx = firstInstallmentTx()
    expect(tx.dayKey).toBe('2026-02-01')
    expect(tx.amount).toBe(after.firstInstallment)
    // Nothing remains at the old dayKey.
    const atOld = [...state.stores['finance_transactions'].values()].find(
      (t) => t.recurringId === loanRow().recurringId && t.dayKey === oldDayKey,
    )
    expect(atOld).toBeUndefined()
  })

  // ── Non-prorated → prorated: replacement first-installment tx inserted ───
  it('inserts a replacement first-installment transaction when an edit introduces prorating', async () => {
    // Non-prorated loan (startDate aligns with paymentDay) → no eager tx.
    await loanRepository.create(loanInput())
    const loanId = loanRow().convexId
    expect(state.stores['finance_transactions'].size).toBe(0)

    // Changing paymentDay to 1 makes the loan prorated (new first-installment
    // dayKey 2026-02-01, still future) with no pre-existing tx to patch.
    await loanRepository.update(loanId, { paymentDay: 1 })

    const after = loanRow()
    expect(after.firstInstallmentDayKey).toBe('2026-02-01')
    const tx = firstInstallmentTx()
    expect(tx).toBeDefined()
    expect(tx.dayKey).toBe('2026-02-01')
    expect(tx.amount).toBe(after.firstInstallment)
    expect(tx.source).toBe('auto')
    expect(tx.kind).toBe('expense')
    expect(tx.loanId).toBe(loanId)
    expect(tx.recurringId).toBe(after.recurringId)
    // Insert went through the transaction write path (enqueued an insert).
    const txInsert = batchRows(3).find((e) => e.tableName === 'finance_transactions')
    expect(txInsert?.operation).toBe('insert')
  })
})

describe('Strategy 15-C: rate-review lifecycle (applyRateReview)', () => {
  beforeEach(() => {
    registerAll()
    state.enqueued.length = 0
    state.idCounter = 0
    state.batchCounter = 0
    state.convexCounter = 0
    for (const name of Object.keys(state.stores)) state.stores[name].clear()
    seedAccount()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('inserts the review rate period, patches loan + recurring, and dismisses open review notifications', async () => {
    await loanRepository.create(loanInput({ rateType: 'variable', nextReviewDate: '2026-07-15' }))
    const loanId = loanRow().convexId

    // Seed an open review notification.
    state.stores['finance_notifications'].set('notif-1', {
      id: 'notif-1',
      userId: USER,
      kind: 'loan_rate_review',
      loanId,
      dayKey: '2026-07-15',
      createdAt: 1,
      convexId: 'notif-1',
    })

    const newRate = 6
    const reviewDayKey = '2026-07-15'
    const newNextReviewDate = '2027-01-15'
    await loanRepository.applyRateReview(loanId, {
      userId: USER as string,
      reviewDayKey,
      newRate,
      newNextReviewDate,
    })

    // Rate period inserted (origin "review").
    const ratePeriods = [...state.stores['finance_loan_rate_periods'].values()]
    const reviewPeriod = ratePeriods.find((rp) => rp.origin === 'review')
    expect(reviewPeriod).toBeDefined()
    expect(reviewPeriod.rate).toBe(newRate)
    expect(reviewPeriod.startDate).toBe(reviewDayKey)
    expect(reviewPeriod.loanId).toBe(loanId)

    // Loan patched: currentInstallment / lastReviewedAt / nextReviewDate.
    const expectedInstallment = ceilToCents(frenchInstallment(10000, newRate, 12))
    const after = loanRow()
    expect(after.currentInstallment).toBe(expectedInstallment)
    expect(after.lastReviewedAt).toBe(reviewDayKey)
    expect(after.nextReviewDate).toBe(newNextReviewDate)

    // Recurring amount patched so future cron ticks use the new installment.
    expect(recurringRow().amount).toBe(expectedInstallment)

    // Open review notification dismissed.
    const notif = state.stores['finance_notifications'].get('notif-1')
    expect(notif.dismissedAt).toBeTypeOf('number')
  })

  it('still inserts the rate period + patches the loan when the loan has no linked recurring', async () => {
    state.stores['finance_loans'].set('loan-orphan', {
      id: 99,
      userId: USER,
      name: 'Legacy loan',
      startDate: '2026-01-15',
      termMonths: 12,
      paymentDay: 15,
      rateType: 'variable',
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
      convexId: 'loan-orphan',
    })

    await expect(
      loanRepository.applyRateReview('loan-orphan', {
        userId: USER as string,
        reviewDayKey: '2026-07-15',
        newRate: 6,
      }),
    ).resolves.toBeDefined()

    const after = state.stores['finance_loans'].get('loan-orphan')
    expect(after.currentInstallment).toBe(ceilToCents(frenchInstallment(10000, 6, 12)))
    expect(after.lastReviewedAt).toBe('2026-07-15')
    // Rate period still inserted.
    const reviewPeriod = [...state.stores['finance_loan_rate_periods'].values()].find(
      (rp) => rp.origin === 'review',
    )
    expect(reviewPeriod).toBeDefined()
    // No recurring update enqueued (graceful skip).
    expect(state.enqueued.filter((e) => e.tableName === 'finance_recurring')).toHaveLength(0)
  })

  it('rejects a review date before the mixed-loan switch dayKey (legacy validation)', async () => {
    await loanRepository.create(
      loanInput({ rateType: 'mixed', mixedFixedMonths: 6 }),
    )
    const loanId = loanRow().convexId
    // firstInstallmentDayKey 2026-01-15 + 6 months → switch 2026-07-15.
    await expect(
      loanRepository.applyRateReview(loanId, {
        userId: USER as string,
        reviewDayKey: '2026-06-15',
        newRate: 6,
      }),
    ).rejects.toThrow(/fase variable/i)
  })
})

describe('loanNotificationRepository.dismiss deferPush option', () => {
  beforeEach(() => {
    registerAll()
    state.enqueued.length = 0
    state.idCounter = 0
    state.batchCounter = 0
    state.convexCounter = 0
    for (const name of Object.keys(state.stores)) state.stores[name].clear()
  })

  it('enqueues the dismissal with deferPush when requested', async () => {
    state.stores['finance_notifications'].set('notif-1', {
      id: 'notif-1',
      userId: USER,
      kind: 'loan_rate_review',
      loanId: 'loan-x',
      dayKey: '2026-07-15',
      createdAt: 1,
      convexId: 'notif-1',
    })
    await loanNotificationRepository.dismiss('notif-1', { deferPush: true })

    const enqueue = state.enqueued.find((e) => e.tableName === 'finance_notifications')
    expect(enqueue?.deferPush).toBe(true)
    expect(state.stores['finance_notifications'].get('notif-1').dismissedAt).toBeTypeOf('number')
  })
})
