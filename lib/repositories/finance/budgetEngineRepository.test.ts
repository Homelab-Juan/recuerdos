/// <reference types="vite/client" />

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, beforeEach, vi } from 'vitest';

const ROOT = resolve(__dirname, '../../..');

function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

// ─── Functional test support: in-memory Drizzle-ish DB for loadSharedBudgetData
// These mocks are hoisted and apply only to the module-under-test.

const TABLES = new Map<any, any[]>()

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName]
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
  return row[camel]
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c))
  if (cond.type === 'eq') {
    return getRowValue(row, cond.colName) === cond.val
  }
  if (cond.type === 'inArray') {
    const val = getRowValue(row, cond.colName)
    return cond.vals.includes(val)
  }
  if (cond.type === 'boolean') {
    return cond.val === true || cond.val === false
      ? getRowValue(row, cond.colName) === cond.val
      : true
  }
  return true
}

function createFakeDb() {
  function buildQueryResult(table: any, conditions: any[]) {
    const queryResult = {
      all: async () => {
        const rows = TABLES.get(table) ?? []
        return rows.filter((row) => evaluateCondition(row, conditions))
      },
      get: async () => {
        const rows = TABLES.get(table) ?? []
        return rows.find((row) => evaluateCondition(row, conditions))
      },
      orderBy: () => queryResult,
      then: (resolve: any, reject: any) =>
        queryResult.all().then(resolve, reject),
    }
    return queryResult
  }

  function queryBuilder(table?: any): any {
    const chain: any = {
      select: () => chain,
      from: (t: any) => {
        // Return an object that supports both .where() and direct awaiting
        const tableQuery = {
          where: (conds: any) => {
            const conditions = Array.isArray(conds) ? conds : [conds]
            return buildQueryResult(t, conditions)
          },
          then: (resolve: any, reject: any) =>
            Promise.resolve(TABLES.get(t) ?? []).then(resolve, reject),
        }
        return tableQuery
      },
      insert: () => chain,
      delete: () => chain,
      where: (conds: any) => {
        const conditions = Array.isArray(conds) ? conds : [conds]
        return buildQueryResult(table, conditions)
      },
      values: () => chain,
    }
    return chain
  }

  const result = queryBuilder(undefined)
  return result
}

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>()
  return {
    ...actual,
    eq: (col: any, val: any) => ({
      type: 'eq',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      val,
    }),
    inArray: (col: any, vals: any[]) => ({
      type: 'inArray',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      vals,
    }),
    and: (...conds: any[]) => conds,
  }
})

describe('budgetEngineRepository: shared budget data loading (Task 2)', () => {
  const src = read('lib/repositories/finance/budgetEngineRepository.ts');

  it('imports shareGrants from the schema', () => {
    expect(src).toContain('shareGrants');
    expect(src).toContain("from '@/lib/db/schema'");
  });

  it('defines a loadSharedBudgetData function', () => {
    expect(src).toContain('async function loadSharedBudgetData');
  });

  it('loadSharedBudgetData queries share_grants by granteeId + finance domain', () => {
    expect(src).toContain('eq(shareGrants.granteeId, userId)');
    expect(src).toContain("eq(shareGrants.domain, 'finance')");
  });

  it('loadSharedBudgetData loads rules, goals, and recurring by owner IDs', () => {
    expect(src).toContain('ownerIds');
    expect(src).toContain('financeBudgetRules');
    expect(src).toContain('financeGoals');
    expect(src).toContain('financeRecurring');
    // Uses inArray for the owner-ID filter (SQL-level, not JS-level)
    expect(src).toContain('inArray');
    // Filters by isActive
    expect(src).toContain('eq(financeBudgetRules.isActive, true)');
    expect(src).toContain('eq(financeGoals.isActive, true)');
    expect(src).toContain('eq(financeRecurring.isActive, true)');
  });

  it('loadSharedBudgetData returns empty arrays when no grants exist', () => {
    expect(src).toContain('if (grants.length === 0)');
    expect(src).toContain(
      'return { sharedRules: [], sharedGoals: [], sharedRecurring: [] }',
    );
  });

  it('getPillarBubbleView wires loadSharedBudgetData into shared arrays', () => {
    // The Promise.all includes loadSharedBudgetData
    expect(src).toContain('loadSharedBudgetData(userId)');
    // getPillarBubbleView passes sharedRules and sharedGoals from the result
    // sharedCategories and sharedTransactions are intentionally empty
    expect(src).toContain('sharedBudgetData.sharedRules');
    expect(src).toContain('sharedBudgetData.sharedGoals');
    // sharedCategories intentionally empty (loadCategories already loads all)
    expect(src).toContain('sharedCategories: []');
    // sharedTransactions intentionally empty (matches Convex behavior)
    expect(src).toContain('sharedTransactions: []');
  });

  it('getBudgetTree wires loadSharedBudgetData into shared arrays', () => {
    // buildTreeForMonth takes sharedRecurring (unlike buildPillarBubbleView)
    expect(src).toContain('sharedBudgetData.sharedRecurring');
    // sharedCategories intentionally empty
    expect(src).toContain('sharedCategories: []');
  });

  it('getBudgetTreeForYear wires loadSharedBudgetData into shared arrays', () => {
    // Same shared arrays as getBudgetTree, used in the year loop
    expect(src).toContain('sharedBudgetData.sharedRules');
    expect(src).toContain('sharedBudgetData.sharedGoals');
    expect(src).toContain('sharedBudgetData.sharedRecurring');
  });

  it('normalizes rule and recurring categoryIds before passing to the engine', () => {
    // Regression guard for local/Convex category id mismatches: rules
    // created before a category has a convexId may store the local
    // integer id, while transactions are normalized to the convex id.
    expect(src).toContain('normalizeRuleCategoryIds');
    expect(src).toContain('normalizeRecurringCategoryIds');
    expect(src).toContain('normalizeCategoryId');
  });

  it('no longer hardcodes empty sharedRules/sharedGoals/sharedRecurring', () => {
    // The old pattern was hardcoded empty arrays in all three methods.
    // After the fix, only sharedCategories and sharedTransactions remain
    // intentionally empty (with justification in comments).
    // Count occurrences of each pattern:
    const sharedRulesEmpty = (src.match(/sharedRules:\s*\[\]/g) ?? []).length;
    const sharedGoalsEmpty = (src.match(/sharedGoals:\s*\[\]/g) ?? []).length;
    const sharedRecurringEmpty = (src.match(/sharedRecurring:\s*\[\]/g) ?? []).length;

    // sharedRules: [] should only appear in the "no grants" early return
    expect(sharedRulesEmpty).toBe(1);
    // sharedGoals: [] should only appear in the "no grants" early return
    expect(sharedGoalsEmpty).toBe(1);
    // sharedRecurring: [] should only appear in the "no grants" early return
    expect(sharedRecurringEmpty).toBe(1);
  });

  it('documents why sharedCategories and sharedTransactions are empty', () => {
    // The comments use backticks around the key names
    expect(src).toContain('intentionally empty');
    expect(src).toContain('sharedCategories');
    expect(src).toContain('sharedTransactions');
    expect(src).toContain('loadCategories');
    expect(src).toContain('Convex behavior');
  });
});

describe('budgetEngineRepository: getBudgetTree with user export data (Comida regression)', () => {
  beforeEach(() => {
    TABLES.clear()
  })

  it('matches a transaction whose categoryId is a Convex id to a category with a matching convexId', async () => {
    const userId = 'k17ed979pchh074bpyya7rwpsh8199cb'
    const categoryId = 'n571nf9y9089krfgwy1nz25wch8b2g3r'
    const accountId = 'n17d84yjh4erpzn5b8w3z8187h8b1p3g'
    const txConvexId = 'q572k2mzc00wt0c2nfv9q9cdz58b2whw'
    const monthKey = '2026-07'

    const { syncMeta } = await import('@/lib/db/schema')
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeAccountsTable = (await import('@/lib/db/schema')).financeAccounts
    const financeTransactionsTable = (await import('@/lib/db/schema')).financeTransactions

    TABLES.set(syncMeta, [
      { key: 'activeBudgetId', value: '' },
    ])

    TABLES.set(financeCategoriesTable, [
      {
        id: 1,
        userId,
        name: 'Comida',
        convexId: categoryId,
        parentIds: null,
        parentId: null,
        color: '#EF4444',
        icon: null,
        monthlyBudget: null,
        isSystem: null,
        createdAt: 1784803332756,
        updatedAt: 1784803332756,
        syncedAt: 1784812433671,
      },
      {
        id: 2,
        userId,
        name: 'Nomina',
        convexId: 'n57ff32ary1wq7f06070psnhxs8b195t',
        parentIds: null,
        parentId: null,
        color: '#22C55E',
        icon: null,
        monthlyBudget: null,
        isSystem: null,
        createdAt: 1784717349387,
        updatedAt: 1784717349387,
        syncedAt: 1784812433671,
      },
    ])

    TABLES.set(financeAccountsTable, [
      {
        id: 1,
        userId,
        name: 'Prueba',
        type: 'checking',
        currency: 'EUR',
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 1784717761892,
        updatedAt: 1784717761892,
        parentAccountId: null,
        creditLimit: null,
        paymentDay: null,
        resetDay: null,
        installmentMonths: null,
        interestRate: null,
        closingTime: null,
        timezone: 'Europe/Madrid',
        syncedAt: 1784812433551,
        convexId: accountId,
      },
      {
        id: 2,
        userId,
        name: 'Test',
        type: 'checking',
        currency: 'EUR',
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 1784713811019,
        updatedAt: 1784713811019,
        parentAccountId: null,
        creditLimit: null,
        paymentDay: null,
        resetDay: null,
        installmentMonths: null,
        interestRate: null,
        closingTime: null,
        timezone: 'Europe/Madrid',
        syncedAt: 1784812433551,
        convexId: 'n1768y1tr1ksajv3xrpgwgre518b0614',
      },
    ])

    TABLES.set(financeTransactionsTable, [
      {
        id: 1,
        userId,
        accountId,
        name: 'Test',
        amount: 5,
        categoryId,
        kind: 'expense',
        toAccountId: null,
        loanId: null,
        loanAmortizationEventId: null,
        savingId: null,
        recurringId: null,
        storeId: null,
        splitGroupId: null,
        splitStatus: null,
        pillar: null,
        isSplit: null,
        goalAllocations: null,
        externalRef: null,
        participants: null,
        tags: null,
        receiptPath: null,
        occurredAt: 1784808590982,
        dayKey: '2026-07-23',
        transactionTime: '14:09',
        source: null,
        createdAt: 1784808591020,
        updatedAt: 1784808605717,
        excludeFromBudget: null,
        creditCardPaymentCreditAccountId: null,
        cycleAttributionStatus: null,
        syncedAt: 1784812433352,
        convexId: txConvexId,
      },
      {
        id: 2,
        userId,
        accountId,
        name: null,
        amount: 50,
        categoryId: null,
        kind: 'initial_balance',
        toAccountId: null,
        loanId: null,
        loanAmortizationEventId: null,
        savingId: null,
        recurringId: null,
        storeId: null,
        splitGroupId: null,
        splitStatus: null,
        pillar: null,
        isSplit: null,
        goalAllocations: null,
        externalRef: null,
        participants: null,
        tags: null,
        receiptPath: null,
        occurredAt: 1784717761892,
        dayKey: '2026-07-22',
        transactionTime: null,
        source: 'initial_balance',
        createdAt: 1784717761892,
        updatedAt: 1784717761892,
        excludeFromBudget: null,
        creditCardPaymentCreditAccountId: null,
        cycleAttributionStatus: null,
        syncedAt: 1784812433352,
        convexId: 'q578ah1rwh2bapq37wqaaemgns8b1b3a',
      },
      {
        id: 3,
        userId,
        accountId: 'n1768y1tr1ksajv3xrpgwgre518b0614',
        name: null,
        amount: 50,
        categoryId: null,
        kind: 'initial_balance',
        toAccountId: null,
        loanId: null,
        loanAmortizationEventId: null,
        savingId: null,
        recurringId: null,
        storeId: null,
        splitGroupId: null,
        splitStatus: null,
        pillar: null,
        isSplit: null,
        goalAllocations: null,
        externalRef: null,
        participants: null,
        tags: null,
        receiptPath: null,
        occurredAt: 1784713811019,
        dayKey: '2026-07-22',
        transactionTime: null,
        source: 'initial_balance',
        createdAt: 1784713811019,
        updatedAt: 1784713811019,
        excludeFromBudget: null,
        creditCardPaymentCreditAccountId: null,
        cycleAttributionStatus: null,
        syncedAt: 1784812433352,
        convexId: 'q57dagfcgk7z22qmepfea8jzn18b0v5r',
      },
    ])

    const { budgetEngineRepository } = await import('./budgetEngineRepository')
    const tree = await budgetEngineRepository.getBudgetTree(userId, monthKey)

    const comida = tree.byCategoryId[categoryId]
    expect(comida).toBeDefined()
    expect(comida.name).toBe('Comida')
    expect(comida.realized).toBe(-5)
    expect(comida.planned).toBe(0)
    expect(tree.expenseCategoryIds).toContain(categoryId)
  })
})

describe('budgetEngineRepository: per-node byPillar scoping (Calderón regression)', () => {
  beforeEach(() => {
    TABLES.clear()
  })

  it('keeps the signed cross-pillar sum but emits pillar-scoped planned/realized for a mixed parent', async () => {
    // The user-reported bug: Calderon has an income rule (+450
    // Alquiler) and an expense rule (-44.13 Comunidad) on its
    // children. The old engine emitted a single signed net
    // (450 − 44.13 = 405.87) for the outer/parent bubble and the
    // pillar-list rows, so the expense context showed income too.
    // The engine now emits `byPillar` per node alongside the
    // unchanged signed `planned`/`realized`.
    const userId = 'user-calderon-scoping'
    const catCalderon = 'cat-calderon'
    const catAlquiler = 'cat-alquiler'
    const catComunidad = 'cat-comunidad'
    const accountId = 'acct-calderon-checking'
    const monthKey = '2026-07'

    const { syncMeta, financeCategories, financeAccounts, financeBudgetRules, financeTransactions } = await import('@/lib/db/schema')
    TABLES.set(syncMeta, [{ key: 'activeBudgetId', value: 'budget-calderon' }])

    TABLES.set(financeCategories, [
      { id: 1, userId, name: 'Calderon', convexId: catCalderon, parentId: null, parentIds: null, color: '#123456', icon: null, monthlyBudget: null, isSystem: null, createdAt: 100, updatedAt: 100, syncedAt: null },
      { id: 2, userId, name: 'Alquiler', convexId: catAlquiler, parentId: catCalderon, parentIds: null, color: '#22C55E', icon: null, monthlyBudget: null, isSystem: null, createdAt: 100, updatedAt: 100, syncedAt: null },
      { id: 3, userId, name: 'Comunidad', convexId: catComunidad, parentId: catCalderon, parentIds: null, color: '#EF4444', icon: null, monthlyBudget: null, isSystem: null, createdAt: 100, updatedAt: 100, syncedAt: null },
    ])

    TABLES.set(financeAccounts, [
      { id: 1, userId, name: 'Checking', type: 'checking', currency: 'EUR', initialBalance: 0, currentBalance: 0, createdAt: 100, updatedAt: 100, convexId: accountId, parentAccountId: null, creditLimit: null, paymentDay: null, resetDay: null, installmentMonths: null, interestRate: null, closingTime: null, timezone: 'Europe/Madrid', syncedAt: null },
    ])

    TABLES.set(financeBudgetRules, [
      { id: 'rule-alquiler', userId, categoryId: catAlquiler, budgetId: 'budget-calderon', pillar: 'income', kind: 'one_month', amount: 450, frequency: null, goalId: null, monthKey, monthOfYear: null, isActive: true, createdAt: 100, updatedAt: 100, syncedAt: null },
      { id: 'rule-comunidad', userId, categoryId: catComunidad, budgetId: 'budget-calderon', pillar: 'expense', kind: 'one_month', amount: 44.13, frequency: null, goalId: null, monthKey, monthOfYear: null, isActive: true, createdAt: 100, updatedAt: 100, syncedAt: null },
    ])

    // Pending income/expense recurrings (not materialized by any tx)
    // fold into realized — mirroring the user's 450 / 44.13 amounts.
    const { financeRecurring } = await import('@/lib/db/schema')
    TABLES.set(financeRecurring, [
      { id: 1, userId, accountId, categoryId: catAlquiler, name: 'Alquiler', amount: 450, kind: 'income', frequency: 'monthly', dayOfMonth: 1, dayOfWeek: null, daysOfMonth: null, interval: null, monthOfYear: null, hour: 9, cycleStatus: null, cycleStartDayKey: null, cycleEndDayKey: null, closingTime: null, timezone: 'Europe/Madrid', cycleLocale: null, creditAccountId: null, budgetRuleId: 'rule-alquiler', loanId: null, activateFromDayKey: null, isActive: true, createdAt: 100, updatedAt: 100, syncedAt: null },
      { id: 2, userId, accountId, categoryId: catComunidad, name: 'Comunidad', amount: 44.13, kind: 'expense', frequency: 'monthly', dayOfMonth: 1, dayOfWeek: null, daysOfMonth: null, interval: null, monthOfYear: null, hour: 9, cycleStatus: null, cycleStartDayKey: null, cycleEndDayKey: null, closingTime: null, timezone: 'Europe/Madrid', cycleLocale: null, creditAccountId: null, budgetRuleId: 'rule-comunidad', loanId: null, activateFromDayKey: null, isActive: true, createdAt: 100, updatedAt: 100, syncedAt: null },
    ])

    // No transactions — nothing else can leak into the aggregates.
    TABLES.set(financeTransactions, [])

    const { budgetEngineRepository } = await import('./budgetEngineRepository')
    const tree = await budgetEngineRepository.getBudgetTree(userId, monthKey)

    const calderon = tree.byCategoryId[catCalderon]
    expect(calderon).toBeDefined()
    // The signed cross-pillar sum is UNCHANGED (450 − 44.13).
    expect(calderon.planned).toBeCloseTo(405.87, 5)
    expect(calderon.realized).toBeCloseTo(405.87, 5)
    // The pillar-scoped side is what the expense context should show.
    expect(calderon.byPillar.income.planned).toBeCloseTo(450, 5)
    expect(calderon.byPillar.income.realized).toBeCloseTo(450, 5)
    expect(calderon.byPillar.expense.planned).toBeCloseTo(-44.13, 5)
    expect(calderon.byPillar.expense.realized).toBeCloseTo(-44.13, 5)
    expect(calderon.byPillar.savings.planned).toBe(0)
    expect(calderon.byPillar.investment.planned).toBe(0)
    // Flat child nodes carry their own scoped values.
    const alquiler = tree.byCategoryId[catAlquiler]
    expect(alquiler.byPillar.income.planned).toBeCloseTo(450, 5)
    const comunidad = tree.byCategoryId[catComunidad]
    expect(comunidad.byPillar.expense.planned).toBeCloseTo(-44.13, 5)
  })
})

describe('budgetEngineRepository: split transaction expansion (local-first)', () => {
  beforeEach(() => {
    TABLES.clear()
  })

  it('expands split parents: each child line contributes to its own category realized amount', async () => {
    const userId = 'user-split-tester'
    const catComida = 'cat-comida-split-01'
    const catJuegos = 'cat-juegos-split-02'
    const accountId = 'acct-split-checking'
    const parentTxId = 'tx-amazon-split'

    // syncMeta
    const { syncMeta } = await import('@/lib/db/schema')
    TABLES.set(syncMeta, [{ key: 'activeBudgetId', value: '' }])

    // Categories
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    TABLES.set(financeCategoriesTable, [
      { id: 1, userId, name: 'Comida', convexId: catComida, parentIds: null, color: '#EF4444', icon: null, monthlyBudget: null, isSystem: null, createdAt: 100, updatedAt: 100, syncedAt: null },
      { id: 2, userId, name: 'Juegos', convexId: catJuegos, parentIds: null, color: '#22C55E', icon: null, monthlyBudget: null, isSystem: null, createdAt: 100, updatedAt: 100, syncedAt: null },
    ])

    // Account
    const financeAccountsTable = (await import('@/lib/db/schema')).financeAccounts
    TABLES.set(financeAccountsTable, [
      { id: 1, userId, name: 'Checking', type: 'checking', currency: 'EUR', initialBalance: 0, currentBalance: 100, createdAt: 100, updatedAt: 100, convexId: accountId, parentAccountId: null, creditLimit: null, paymentDay: null, resetDay: null, installmentMonths: null, interestRate: null, closingTime: null, timezone: null, syncedAt: null },
    ])

    // Split parent transaction: "Amazon" 50€ split into Comida 25€ + Juegos 25€
    const financeTransactionsTable = (await import('@/lib/db/schema')).financeTransactions
    TABLES.set(financeTransactionsTable, [
      {
        id: 1, userId, accountId, name: 'Amazon',
        amount: 50, categoryId: null, kind: 'expense',
        toAccountId: null, loanId: null, loanAmortizationEventId: null,
        savingId: null, recurringId: null, storeId: null,
        splitGroupId: null, splitStatus: null, pillar: 'expense',
        isSplit: true,
        goalAllocations: null, externalRef: null, participants: null,
        tags: null, receiptPath: null, occurredAt: 1700000000000,
        dayKey: '2026-07-15', transactionTime: null, createdAt: 100,
        updatedAt: 100, syncedAt: null, convexId: parentTxId,
        excludeFromBudget: null,
      },
    ])

    // Split items: 25€ Comida + 25€ Juegos
    const financeSplitItemsTable = (await import('@/lib/db/schema')).financeSplitItems
    TABLES.set(financeSplitItemsTable, [
      { id: 'split-1', convexId: 'split-1', userId, transactionId: parentTxId, order: 0, amount: 25, categoryId: catComida, savingId: null, note: null, createdAt: 100, updatedAt: 100, syncedAt: null },
      { id: 'split-2', convexId: 'split-2', userId, transactionId: parentTxId, order: 1, amount: 25, categoryId: catJuegos, savingId: null, note: null, createdAt: 100, updatedAt: 100, syncedAt: null },
    ])

    const { budgetEngineRepository } = await import('./budgetEngineRepository')
    const tree = await budgetEngineRepository.getBudgetTree(userId, '2026-07')

    const comida = tree.byCategoryId[catComida]
    const juegos = tree.byCategoryId[catJuegos]

    expect(comida).toBeDefined()
    expect(comida.realized).toBe(-25)
    expect(juegos).toBeDefined()
    expect(juegos.realized).toBe(-25)

    // Parent is not counted (its categoryId is null) — no double counting
    expect(tree.expenseCategoryIds).toContain(catComida)
    expect(tree.expenseCategoryIds).toContain(catJuegos)
  })
})

describe('budgetEngineRepository: grant-type-aware shared budget data loading (Task 12)', () => {
  beforeEach(() => {
    TABLES.clear()
  })

  it('only surfaces rules/goals inside a category grant subtree and no recurring', async () => {
    const { loadSharedBudgetData } = await import('./budgetEngineRepository')

    // Seed in-memory tables.
    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeBudgetRulesTable = (await import('@/lib/db/schema')).financeBudgetRules
    const financeGoalsTable = (await import('@/lib/db/schema')).financeGoals
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeRecurringTable = (await import('@/lib/db/schema')).financeRecurring

    TABLES.set(shareGrantsTable, [
      {
        id: 1,
        ownerId: 'user-owner',
        granteeId: 'user-grantee',
        domain: 'finance',
        resourceType: 'category',
        resourceId: 'cat-shared',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeCategoriesTable, [
      {
        id: 1,
        userId: 'user-owner',
        name: 'Shared Category',
        convexId: 'cat-shared',
        parentIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
      {
        id: 2,
        userId: 'user-owner',
        name: 'Shared Child',
        convexId: 'cat-child',
        parentIds: ['cat-shared'],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
      {
        id: 3,
        userId: 'user-owner',
        name: 'Other Category',
        convexId: 'cat-other',
        parentIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
    ])

    TABLES.set(financeBudgetRulesTable, [
      {
        id: 'rule-in-scope',
        userId: 'user-owner',
        categoryId: 'cat-shared',
        budgetId: null,
        pillar: 'expense',
        kind: 'fixed',
        amount: 100,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'rule-in-scope-child',
        userId: 'user-owner',
        categoryId: 'cat-child',
        budgetId: null,
        pillar: 'expense',
        kind: 'fixed',
        amount: 50,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'rule-out-of-scope',
        userId: 'user-owner',
        categoryId: 'cat-other',
        budgetId: null,
        pillar: 'expense',
        kind: 'fixed',
        amount: 200,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeGoalsTable, [
      {
        id: 'goal-in-scope',
        userId: 'user-owner',
        name: 'In Scope Goal',
        pillar: 'expense',
        categoryId: 'cat-shared',
        targetAmount: 1000,
        startDayKey: '2026-01-01',
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'goal-out-of-scope',
        userId: 'user-owner',
        name: 'Out of Scope Goal',
        pillar: 'expense',
        categoryId: 'cat-other',
        targetAmount: 2000,
        startDayKey: '2026-01-01',
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeRecurringTable, [
      {
        id: 'recurring-on-account',
        userId: 'user-owner',
        accountId: 'acc-shared',
        categoryId: 'cat-shared',
        name: 'Shared Recurring',
        amount: 10,
        kind: 'expense',
        frequency: 'monthly',
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    const result = await loadSharedBudgetData('user-grantee')

    const ruleIds = result.sharedRules.map((r: any) => r.id).sort()
    const goalIds = result.sharedGoals.map((g: any) => g.id).sort()
    const recurringIds = result.sharedRecurring.map((r: any) => r.id).sort()

    expect(ruleIds).toEqual(['rule-in-scope', 'rule-in-scope-child'])
    expect(goalIds).toEqual(['goal-in-scope'])
    expect(recurringIds).toEqual([])
  })

  it('category grant on a child exposes the parent chain (ancestor closure)', async () => {
    const { loadSharedBudgetData } = await import('./budgetEngineRepository')

    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeBudgetRulesTable = (await import('@/lib/db/schema')).financeBudgetRules
    const financeGoalsTable = (await import('@/lib/db/schema')).financeGoals
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeRecurringTable = (await import('@/lib/db/schema')).financeRecurring

    // Sharing a child category must also share its parents (the path
    // up to the root). The grant is on the leaf "Comunidad", so the
    // parent "Calderon" is included in the closure.
    TABLES.set(shareGrantsTable, [
      {
        id: 1,
        ownerId: 'user-owner',
        granteeId: 'user-grantee',
        domain: 'finance',
        resourceType: 'category',
        resourceId: 'cat-comunidad',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeCategoriesTable, [
      {
        id: 1,
        userId: 'user-owner',
        name: 'Calderon',
        convexId: 'cat-calderon',
        parentIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
      {
        id: 2,
        userId: 'user-owner',
        name: 'Comunidad',
        convexId: 'cat-comunidad',
        parentIds: ['cat-calderon'],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
      {
        id: 3,
        userId: 'user-owner',
        name: 'Other Category',
        convexId: 'cat-other',
        parentIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
    ])

    TABLES.set(financeBudgetRulesTable, [
      {
        id: 'rule-child',
        userId: 'user-owner',
        categoryId: 'cat-comunidad',
        budgetId: null,
        pillar: 'expense',
        kind: 'fixed',
        amount: 44,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'rule-parent',
        userId: 'user-owner',
        categoryId: 'cat-calderon',
        budgetId: null,
        pillar: 'expense',
        kind: 'fixed',
        amount: 100,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'rule-out-of-scope',
        userId: 'user-owner',
        categoryId: 'cat-other',
        budgetId: null,
        pillar: 'expense',
        kind: 'fixed',
        amount: 200,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeGoalsTable, [])
    TABLES.set(financeRecurringTable, [])

    const result = await loadSharedBudgetData('user-grantee')

    const ruleIds = result.sharedRules.map((r: any) => r.id).sort()
    expect(ruleIds).toEqual(['rule-child', 'rule-parent'])
    expect(ruleIds).not.toContain('rule-out-of-scope')
    expect(result.sharedRecurring).toEqual([])
  })

  it('account grant surfaces all owner rules/goals and only recurring on the granted account', async () => {
    const { loadSharedBudgetData } = await import('./budgetEngineRepository')

    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeBudgetRulesTable = (await import('@/lib/db/schema')).financeBudgetRules
    const financeGoalsTable = (await import('@/lib/db/schema')).financeGoals
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeRecurringTable = (await import('@/lib/db/schema')).financeRecurring

    TABLES.set(shareGrantsTable, [
      {
        id: 2,
        ownerId: 'user-owner',
        granteeId: 'user-grantee',
        domain: 'finance',
        resourceType: 'account',
        resourceId: 'acc-shared',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeCategoriesTable, [
      {
        id: 1,
        userId: 'user-owner',
        name: 'Some Category',
        convexId: 'cat-some',
        parentIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
    ])

    TABLES.set(financeBudgetRulesTable, [
      {
        id: 'rule-owner',
        userId: 'user-owner',
        categoryId: 'cat-some',
        budgetId: null,
        pillar: 'expense',
        kind: 'fixed',
        amount: 100,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeGoalsTable, [
      {
        id: 'goal-owner',
        userId: 'user-owner',
        name: 'Owner Goal',
        pillar: 'expense',
        categoryId: 'cat-some',
        targetAmount: 1000,
        startDayKey: '2026-01-01',
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeRecurringTable, [
      {
        id: 'recurring-shared-account',
        userId: 'user-owner',
        accountId: 'acc-shared',
        categoryId: 'cat-some',
        name: 'On Shared Account',
        amount: 10,
        kind: 'expense',
        frequency: 'monthly',
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'recurring-other-account',
        userId: 'user-owner',
        accountId: 'acc-other',
        categoryId: 'cat-some',
        name: 'On Other Account',
        amount: 10,
        kind: 'expense',
        frequency: 'monthly',
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    const result = await loadSharedBudgetData('user-grantee')

    expect(result.sharedRules.map((r: any) => r.id)).toEqual(['rule-owner'])
    expect(result.sharedGoals.map((g: any) => g.id)).toEqual(['goal-owner'])
    expect(result.sharedRecurring.map((r: any) => r.id)).toEqual(['recurring-shared-account'])
  })

  it('budget grant surfaces only rules/goals for that budget', async () => {
    const { loadSharedBudgetData } = await import('./budgetEngineRepository')

    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeBudgetRulesTable = (await import('@/lib/db/schema')).financeBudgetRules
    const financeGoalsTable = (await import('@/lib/db/schema')).financeGoals
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeRecurringTable = (await import('@/lib/db/schema')).financeRecurring

    TABLES.set(shareGrantsTable, [
      {
        id: 3,
        ownerId: 'user-owner',
        granteeId: 'user-grantee',
        domain: 'finance',
        resourceType: 'budget',
        resourceId: 'budget-shared',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeCategoriesTable, [
      {
        id: 1,
        userId: 'user-owner',
        name: 'Some Category',
        convexId: 'cat-some',
        parentIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
    ])

    TABLES.set(financeBudgetRulesTable, [
      {
        id: 'rule-in-budget',
        userId: 'user-owner',
        categoryId: 'cat-some',
        budgetId: 'budget-shared',
        goalId: 'goal-in-budget',
        pillar: 'expense',
        kind: 'fixed',
        amount: 100,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 'rule-out-of-budget',
        userId: 'user-owner',
        categoryId: 'cat-some',
        budgetId: 'budget-other',
        pillar: 'expense',
        kind: 'fixed',
        amount: 200,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeGoalsTable, [
      {
        id: 'goal-in-budget',
        userId: 'user-owner',
        name: 'In Budget Goal',
        pillar: 'expense',
        categoryId: 'cat-some',
        targetAmount: 1000,
        startDayKey: '2026-01-01',
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeRecurringTable, [
      {
        id: 'recurring-on-account',
        userId: 'user-owner',
        accountId: 'acc-shared',
        categoryId: 'cat-some',
        name: 'Some Recurring',
        amount: 10,
        kind: 'expense',
        frequency: 'monthly',
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    const result = await loadSharedBudgetData('user-grantee')

    expect(result.sharedRules.map((r: any) => r.id)).toEqual(['rule-in-budget'])
    expect(result.sharedGoals.map((g: any) => g.id)).toEqual(['goal-in-budget'])
    expect(result.sharedRecurring).toEqual([])
  })

  it('store grant surfaces no shared budget data', async () => {
    const { loadSharedBudgetData } = await import('./budgetEngineRepository')

    const shareGrantsTable = (await import('@/lib/db/schema')).shareGrants
    const financeBudgetRulesTable = (await import('@/lib/db/schema')).financeBudgetRules
    const financeGoalsTable = (await import('@/lib/db/schema')).financeGoals
    const financeCategoriesTable = (await import('@/lib/db/schema')).financeCategories
    const financeRecurringTable = (await import('@/lib/db/schema')).financeRecurring

    TABLES.set(shareGrantsTable, [
      {
        id: 4,
        ownerId: 'user-owner',
        granteeId: 'user-grantee',
        domain: 'finance',
        resourceType: 'store',
        resourceId: 'store-shared',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeCategoriesTable, [
      {
        id: 1,
        userId: 'user-owner',
        name: 'Some Category',
        convexId: 'cat-some',
        parentIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        isSystem: false,
      },
    ])

    TABLES.set(financeBudgetRulesTable, [
      {
        id: 'rule-owner',
        userId: 'user-owner',
        categoryId: 'cat-some',
        budgetId: null,
        pillar: 'expense',
        kind: 'fixed',
        amount: 100,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeGoalsTable, [
      {
        id: 'goal-owner',
        userId: 'user-owner',
        name: 'Owner Goal',
        pillar: 'expense',
        categoryId: 'cat-some',
        targetAmount: 1000,
        startDayKey: '2026-01-01',
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    TABLES.set(financeRecurringTable, [
      {
        id: 'recurring-owner',
        userId: 'user-owner',
        accountId: 'acc-shared',
        categoryId: 'cat-some',
        name: 'Owner Recurring',
        amount: 10,
        kind: 'expense',
        frequency: 'monthly',
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])

    const result = await loadSharedBudgetData('user-grantee')

    expect(result.sharedRules).toEqual([])
    expect(result.sharedGoals).toEqual([])
    expect(result.sharedRecurring).toEqual([])
  })
});
