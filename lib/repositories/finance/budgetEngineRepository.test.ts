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
  function queryBuilder(table?: any): any {
    const chain: any = {
      select: () => chain,
      from: (t: any) => queryBuilder(t),
      insert: () => chain,
      delete: () => chain,
      where: (conds: any) => {
        const conditions = Array.isArray(conds) ? conds : [conds]
        const queryResult = {
          all: async () => {
            const rows = TABLES.get(table) ?? []
            return rows.filter((row) => evaluateCondition(row, conditions))
          },
          then: (resolve: any, reject: any) =>
            queryResult.all().then(resolve, reject),
        }
        return queryResult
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
