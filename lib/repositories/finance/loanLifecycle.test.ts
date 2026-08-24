/// <reference types="vite/client" />
import { describe, expect, it, beforeEach, vi } from 'vitest'

// ─── Hoisted in-memory Drizzle-ish DB + push-capture state ─────────────────
// Mirrors the harness in lib/sync/syncIdMap.test.ts (Strategy 16-A): a fresh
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
import { recurringRepository } from './recurringRepository'
import type { UserId, AccountId, CategoryId, BudgetRuleId } from '@/lib/types/branded'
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
  // Record the durable account mapping so resolveFkField resolves the client
  // UUID to the real Convex _id (the account already round-tripped).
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

function seedActiveBudget(): void {
  state.stores['finance_budgets'].set('budget-1', {
    id: 'budget-1',
    userId: USER,
    name: 'Main',
    createdAt: 1,
    updatedAt: 1,
    convexId: 'budget-convex',
  })
  state.stores['user_preferences'].set('pref-1', {
    id: 'pref-1',
    userId: USER,
    key: 'activeBudgetId',
    value: 'budget-convex',
    updatedAt: 1,
    convexId: 'pref-1',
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

function enqueuedOp(n: number, tableName: string) {
  return batchRows(n).find((e) => e.tableName === tableName)
}

describe('Strategy 15-A/15-B: loan + recurring creation auto-linking lifecycle', () => {
  beforeEach(() => {
    registerAll()
    state.enqueued.length = 0
    state.idCounter = 0
    state.batchCounter = 0
    state.convexCounter = 0
    for (const name of Object.keys(state.stores)) state.stores[name].clear()
    seedAccount()
  })

  // ── Main contract: prorated loan + active budget ───────────────────────
  it('creates the full row graph (loan → recurring → budget rule → rate period → first-installment tx)', async () => {
    seedActiveBudget()
    const result = await loanRepository.create(loanInput({ hasProrating: true }))

    // ── Batch 1: [budget rule, loan, rate period, recurring] ──
    expect(batchRows(1).map((e) => e.tableName)).toEqual([
      'finance_budget_rules',
      'finance_loans',
      'finance_loan_rate_periods',
      'finance_recurring',
    ])
    // Every phase-1 enqueue was deferred (single manual push).
    for (const e of batchRows(1)) expect(e.deferPush).toBe(true)

    // The rate period is now enqueued (the bug this phase fixes).
    const ratePeriodEnqueue = enqueuedOp(1, 'finance_loan_rate_periods')
    expect(ratePeriodEnqueue?.recordId).toBe('auto-1')
    expect((ratePeriodEnqueue?.payload as Record<string, unknown>).origin).toBe('agreed')

    // ── Batch 2: [first-installment tx, loan recurringId patch] ──
    expect(batchRows(2).map((e) => e.tableName)).toEqual([
      'finance_transactions',
      'finance_loans',
    ])

    // ── Local row graph ──
    // Loan: recurringId patched (phase 2), firstInstallmentConsumedAt set.
    const loanRow = state.stores['finance_loans'].get('auto-0')
    expect(loanRow.convexId).toBe('convex-2')
    expect(loanRow.recurringId).toBe('convex-4')
    expect(loanRow.firstInstallmentConsumedAt).toBeTypeOf('number')
    expect(loanRow.firstInstallment).toBe(result.data.firstInstallment)

    // Recurring: linked to the loan, correct amount/dayOfMonth/loanId + rule.
    const recurringRow = state.stores['finance_recurring'].get('auto-3')
    expect(recurringRow.convexId).toBe('convex-4')
    expect(recurringRow.amount).toBe(result.data.currentInstallment)
    expect(recurringRow.dayOfMonth).toBe(15)
    expect(recurringRow.frequency).toBe('monthly')
    expect(recurringRow.kind).toBe('expense')
    expect(recurringRow.categoryId).toBe(CATEGORY)
    expect(recurringRow.loanId).toBe('convex-2')
    expect(recurringRow.budgetRuleId).toBe('convex-1')
    expect(recurringRow.isActive).toBe(true)

    // Budget rule: fixed monthly expense rule for the category on the budget.
    const ruleRow = state.stores['finance_budget_rules'].get('auto-2')
    expect(ruleRow.categoryId).toBe(CATEGORY)
    expect(ruleRow.budgetId).toBe('budget-convex')
    expect(ruleRow.pillar).toBe('expense')
    expect(ruleRow.kind).toBe('fixed')
    expect(ruleRow.amount).toBe(result.data.currentInstallment)
    expect(ruleRow.frequency).toBe('monthly')

    // First-installment transaction: auto source, linked to recurring + loan.
    const txRow = state.stores['finance_transactions'].get('auto-4')
    expect(txRow).toBeDefined()
    expect(txRow.amount).toBe(result.data.firstInstallment)
    expect(txRow.source).toBe('auto')
    expect(txRow.kind).toBe('expense')
    expect(txRow.recurringId).toBe('convex-4')
    expect(txRow.loanId).toBe('convex-2')
    expect(txRow.dayKey).toBe(result.data.firstInstallmentDayKey)

    // The phase-2 loan UPDATE payload carries the RESOLVED recurring id.
    const loanUpdate = enqueuedOp(2, 'finance_loans')
    expect(loanUpdate?.recordId).toBe('convex-2')
    expect((loanUpdate?.payload as Record<string, unknown>).recurringId).toBe('convex-4')
    expect((loanUpdate?.payload as Record<string, unknown>).firstInstallmentConsumedAt).toBeTypeOf('number')
  })

  // ── Non-prorated: no first-installment transaction ─────────────────────
  it('creates no first-installment transaction for a non-prorated loan', async () => {
    seedActiveBudget()
    await loanRepository.create(loanInput({ hasProrating: false }))

    const txEnqueue = state.enqueued.find((e) => e.tableName === 'finance_transactions')
    expect(txEnqueue).toBeUndefined()
    expect(state.stores['finance_transactions'].size).toBe(0)

    // The loan row exists and is linked, but the cron-consumed sentinel is unset
    // (the cron writes the regular first payment for a non-prorated loan).
    const loanRow = state.stores['finance_loans'].get('auto-0')
    expect(loanRow.recurringId).toBeDefined()
    expect(loanRow.firstInstallmentConsumedAt).toBeUndefined()
  })

  // ── startsNextMonth: whole schedule deferred one month ──────────────────
  it('shifts the loan schedule and defers recurring activation when startsNextMonth is true', async () => {
    seedActiveBudget()
    await loanRepository.create(loanInput({ startsNextMonth: true }))

    const loanRow = [...state.stores['finance_loans'].values()][0]
    const recurringRow = state.stores['finance_recurring'].get('auto-3')
    // start 2026-01-15 aligns with paymentDay 15, so base firstInstallmentDayKey
    // = 2026-01-15. startsNextMonth shifts the WHOLE schedule +1 month so the
    // loan's own amortization view (firstInstallmentDayKey) and the linked
    // recurring's activation agree — otherwise a loan created in advance of its
    // first payment is rendered as fully paid.
    expect(loanRow.firstInstallmentDayKey).toBe('2026-02-15')
    expect(recurringRow.activateFromDayKey).toBe('2026-02-15')
    // Both the loan's first scheduled payment and the recurring's first tick
    // land on the same date.
    expect(recurringRow.activateFromDayKey).toBe(loanRow.firstInstallmentDayKey)

    const result = await loanRepository.create(loanInput({ startsNextMonth: false }))
    expect(result.data.recurringId).toBeDefined()
  })

  // ── No active budget: silent skip ──────────────────────────────────────
  it('creates loan + recurring with no budget rule and no error when no active budget exists', async () => {
    // No budget seeded → resolveOrCreateBudgetRule returns null.
    await loanRepository.create(loanInput({ hasProrating: true }))

    // Without a budget rule the generateId sequence is: loan (auto-0),
    // rate period (auto-1), recurring (auto-2).
    expect(state.stores['finance_budget_rules'].size).toBe(0)
    expect(state.stores['finance_loans'].get('auto-0').recurringId).toBeDefined()
    expect(state.stores['finance_recurring'].get('auto-2').budgetRuleId).toBeNull()
  })

  // ── recurringRepository.create: auto-link vs pre-supplied rule ─────────
  it('recurringRepository.create auto-creates/links a budget rule when none is supplied', async () => {
    seedActiveBudget()
    const recurring = await recurringRepository.create(
      {
        userId: USER,
        accountId: ACCOUNT,
        categoryId: CATEGORY,
        name: 'Rent',
        amount: 800,
        kind: 'expense',
        frequency: 'monthly',
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
      },
      { deferPush: true },
    )

    const ruleEnqueue = state.enqueued.find((e) => e.tableName === 'finance_budget_rules')
    const recurringEnqueue = state.enqueued.find((e) => e.tableName === 'finance_recurring')
    expect(ruleEnqueue).toBeDefined()
    // Rule INSERT enqueued before the recurring INSERT.
    expect(state.enqueued.indexOf(ruleEnqueue!)).toBeLessThan(
      state.enqueued.indexOf(recurringEnqueue!),
    )
    // The recurring links the just-created rule (same-batch, client UUID).
    expect((recurringEnqueue?.payload as Record<string, unknown>).budgetRuleId).toBe(ruleEnqueue?.recordId)
    expect(recurring.data.budgetRuleId).toBe(ruleEnqueue?.recordId)
  })

  it('recurringRepository.create uses a pre-supplied budgetRuleId as-is (no double-creation)', async () => {
    seedActiveBudget()
    // A rule already exists for the category.
    state.stores['finance_budget_rules'].set('rule-1', {
      id: 'rule-1',
      userId: USER,
      categoryId: CATEGORY,
      budgetId: 'budget-convex',
      pillar: 'expense',
      kind: 'fixed',
      amount: 800,
      frequency: 'monthly',
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
      convexId: 'rule-1',
    })
    state.stores['sync_id_map'].set('rule-1', {
      clientUuid: 'rule-1',
      convexId: 'convex-rule',
      tableName: 'finance_budget_rules',
      syncedAt: 1,
    })

    await recurringRepository.create(
      {
        userId: USER,
        accountId: ACCOUNT,
        categoryId: CATEGORY,
        name: 'Rent',
        amount: 800,
        kind: 'expense',
        frequency: 'monthly',
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        budgetRuleId: 'rule-1' as BudgetRuleId,
      },
      { deferPush: true },
    )

    // No new rule enqueued; only the recurring.
    const rules = state.enqueued.filter((e) => e.tableName === 'finance_budget_rules')
    expect(rules).toHaveLength(0)
    const recurringEnqueue = state.enqueued.find((e) => e.tableName === 'finance_recurring')
    expect((recurringEnqueue?.payload as Record<string, unknown>).budgetRuleId).toBe('convex-rule')
  })

  // ── Shared helper dedup: second loan/recurring for same category reuses ──
  it('reuses an existing active (category, pillar) rule instead of duplicating it', async () => {
    seedActiveBudget()
    // Pre-seed an active expense rule on the active budget for the category.
    state.stores['finance_budget_rules'].set('rule-1', {
      id: 'rule-1',
      userId: USER,
      categoryId: CATEGORY,
      budgetId: 'budget-convex',
      pillar: 'expense',
      kind: 'fixed',
      amount: 500,
      frequency: 'monthly',
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
      convexId: 'rule-1',
    })

    await loanRepository.create(loanInput())

    // No NEW rule was inserted — the existing rule is re-used (its amount is
    // patched to match the loan's installment, mirroring legacy createLoan).
    const ruleInserts = state.enqueued.filter(
      (e) => e.tableName === 'finance_budget_rules' && e.operation === 'insert',
    )
    expect(ruleInserts).toHaveLength(0)
    expect(state.stores['finance_budget_rules'].size).toBe(1)

    // The recurring links the existing rule (its local convexId). With no rule
    // insert the generateId sequence is: loan (auto-0), rate period (auto-1),
    // recurring (auto-2).
    const recurringRow = state.stores['finance_recurring'].get('auto-2')
    expect(recurringRow.budgetRuleId).toBe('rule-1')
  })

  // ── Enqueue ordering: phase-1 batch lands together, phase-2 resolves ───
  it('lands the insert group in one deferred batch and resolves the loan recurringId in a second', async () => {
    seedActiveBudget()
    await loanRepository.create(loanInput({ hasProrating: true }))

    // Two push cycles only.
    expect(state.batchCounter).toBe(2)
    // Phase 1 carries every INSERT (rule, loan, rate period, recurring).
    const b1 = batchRows(1)
    expect(b1.map((e) => e.operation)).toEqual(['insert', 'insert', 'insert', 'insert'])
    expect(b1.every((e) => e.deferPush === true)).toBe(true)
    // Phase 2 carries the transaction + the resolved loan patch.
    const b2 = batchRows(2)
    expect(b2.map((e) => e.tableName)).toEqual(['finance_transactions', 'finance_loans'])
    expect(b2.every((e) => e.deferPush === true)).toBe(true)
  })
})
