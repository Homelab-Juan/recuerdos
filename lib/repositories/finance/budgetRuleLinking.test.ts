import { describe, expect, it, beforeEach, vi } from 'vitest';

// In-memory fake DB shared with budgetRepository.test.ts.
const state = vi.hoisted(() => {
  const enqueued: Array<Record<string, unknown>> = [];
  const tables = new Map<any, any[]>();
  return { enqueued, tables };
});

const activeBudget = vi.hoisted(() => ({ id: 'budget-1' }));

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  return {
    ...actual,
    eq: (col: any, val: any) => ({
      type: 'eq',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      val,
    }),
    and: (...conds: any[]) => conds,
  };
});

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}));

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts);
  }),
}));

vi.mock('@/lib/repositories/finance/budgetRepository', () => ({
  budgetRepository: {
    getActive: vi.fn(async () => activeBudget),
  },
}));

vi.mock('@/lib/repositories/finance/budgetRuleRepository', () => ({
  budgetRuleRepository: {
    update: vi.fn(async (id: string, patch: never) => {
      const rows = state.tables.get(financeBudgetRules) ?? [];
      for (const row of rows) {
        if (row.convexId === id || row.id === id) Object.assign(row, patch as Record<string, unknown>);
      }
      state.enqueued.push({ operation: 'update', tableName: 'finance_budget_rules', recordId: id, payload: patch });
      return { data: { id }, queued: true };
    }),
    create: vi.fn(),
  },
}));

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName];
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  return row[camel];
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c));
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val;
  return true;
}

function createFakeDb(): any {
  function buildQueryResult(table: any, conditions: any[]) {
    const result = {
      all: async () => {
        const rows = state.tables.get(table) ?? [];
        return rows.filter((row) => evaluateCondition(row, conditions));
      },
      get: async () => {
        const rows = state.tables.get(table) ?? [];
        return rows.find((row) => evaluateCondition(row, conditions));
      },
      then: (resolve: any, reject: any) => result.all().then(resolve, reject),
    };
    return { ...result, orderBy: () => result };
  }
  return {
    select: () => ({
      from: (table: any) => ({
        where: (cond: any) => buildQueryResult(table, Array.isArray(cond) ? cond : [cond]),
      }),
    }),
  };
}

import { recomputeCategoryRuleAmount } from './budgetRuleLinking';
import { financeBudgetRules, financeRecurring } from '@/lib/db/schema';

const USER = 'user-1';
const CAT = 'cat-tecnologia';

function baseRuleRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'rule-row',
    userId: USER,
    categoryId: CAT,
    budgetId: 'budget-1',
    pillar: 'expense',
    kind: 'fixed',
    amount: 107.33,
    frequency: 'monthly',
    isActive: true,
    convexId: 'rule-convex',
    ...overrides,
  };
}

function recurringRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: overrides.id ?? 1,
    userId: USER,
    accountId: 'acc-1',
    categoryId: CAT,
    name: 'Loan',
    amount: 666.67,
    kind: 'expense',
    frequency: 'monthly',
    dayOfMonth: 2,
    hour: 0,
    isActive: true,
    convexId: `rec-${overrides.id ?? 1}`,
    ...overrides,
  };
}

describe('recomputeCategoryRuleAmount', () => {
  beforeEach(() => {
    state.enqueued.length = 0;
    state.tables.clear();
  });

  it('raises the rule amount to the sum of the category monthly recurrings (multi-loan fix)', async () => {
    state.tables.set(financeBudgetRules, [baseRuleRow({ amount: 107.33 })]);
    state.tables.set(financeRecurring, [
      recurringRow({ id: 1, amount: 666.67 }),
      recurringRow({ id: 2, amount: 107.33 }),
    ]);

    const result = await recomputeCategoryRuleAmount(USER, CAT, 'expense');

    expect(result).toBe(774);
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0].payload).toMatchObject({ amount: 774 });
  });

  it('does not reduce a rule that already covers its recurrings', async () => {
    state.tables.set(financeBudgetRules, [baseRuleRow({ amount: 500 })]);
    state.tables.set(financeRecurring, [recurringRow({ id: 1, amount: 100 })]);

    const result = await recomputeCategoryRuleAmount(USER, CAT, 'expense');

    expect(result).toBe(500);
    expect(state.enqueued).toHaveLength(0);
  });

  it('ignores non-monthly recurrings when summing', async () => {
    state.tables.set(financeBudgetRules, [baseRuleRow({ amount: 107.33 })]);
    state.tables.set(financeRecurring, [
      recurringRow({ id: 1, amount: 666.67 }),
      recurringRow({ id: 2, amount: 77, frequency: 'weekly' }),
    ]);

    const result = await recomputeCategoryRuleAmount(USER, CAT, 'expense');

    // Only the monthly recurring (666.67) counts; the weekly 77 is ignored.
    expect(result).toBe(666.67);
  });
});
