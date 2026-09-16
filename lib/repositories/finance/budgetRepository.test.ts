import { describe, expect, it, beforeEach, vi } from 'vitest';

// ─── Hoisted state: in-memory fake DB + captured enqueueWrite calls ────────

const state = vi.hoisted(() => {
  const enqueued: Array<{
    tableName: string;
    recordId: string;
    operation: string;
    payload: Record<string, unknown>;
  }> = [];
  const tables = new Map<any, any[]>();
  let genCounter = 0;
  return { enqueued, tables, genCounter };
});

// Drizzle is mocked so the `eq`/`and`/`or`/`inArray`/`desc` conditions built
// inside the repositories produce plain objects the in-memory fake DB can
// evaluate (same approach as billingCycleRepository.test.ts /
// budgetRuleRepository.test.ts / repositorySharing.test.ts).
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  return {
    ...actual,
    eq: (col: any, val: any) => ({
      type: 'eq',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      val,
    }),
    ne: (col: any, val: any) => ({
      type: 'ne',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      val,
    }),
    and: (...conds: any[]) => conds,
    or: (...conds: any[]) => ({ type: 'or', conds }),
    inArray: (col: any, vals: any[]) => ({
      type: 'inArray',
      colName: col && typeof col === 'object' && 'name' in col ? col.name : String(col),
      vals,
    }),
    desc: (col: any) => col,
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

vi.mock('@/lib/sync/idGenerator', () => ({
  generateId: vi.fn(() => `new-rule-${++state.genCounter}`),
}));

vi.mock('@/lib/kvStore', () => ({
  setStringItem: vi.fn(() => true),
  getStringItem: vi.fn(() => null),
  removeItem: vi.fn(() => true),
}));

// ─── In-memory fake DB (extended from repositorySharing.test.ts) ────────────

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName];
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  return row[camel];
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c));
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val;
  if (cond.type === 'ne') return getRowValue(row, cond.colName) !== cond.val;
  if (cond.type === 'inArray') return cond.vals.includes(getRowValue(row, cond.colName));
  if (cond.type === 'or') return cond.conds.some((c: any) => evaluateCondition(row, c));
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
      then: (resolve: any, reject: any) =>
        result.all().then(resolve, reject),
    };
    return {
      ...result,
      orderBy: () => result,
    };
  }

  return {
    select: () => ({
      from: (table: any) => ({
        where: (cond: any) =>
          buildQueryResult(table, Array.isArray(cond) ? cond : [cond]),
      }),
    }),
    insert: (table: any) => ({
      values: (v: Record<string, unknown>) => {
        const rows = state.tables.get(table) ?? [];
        rows.push({ ...v });
        state.tables.set(table, rows);
        return { changes: 1 };
      },
    }),
    update: (table: any) => ({
      set: (v: Record<string, unknown>) => ({
        where: async (cond: any) => {
          const rows = state.tables.get(table) ?? [];
          const conditions = Array.isArray(cond) ? cond : [cond];
          let changes = 0;
          for (const row of rows) {
            if (evaluateCondition(row, conditions)) {
              Object.assign(row, { ...v });
              changes++;
            }
          }
          return { changes };
        },
      }),
    }),
  };
}

// ─── Module under test ───────────────────────────────────────────────────────

import { budgetRepository } from './budgetRepository';
import {
  financeBudgets,
  financeRecurring,
  financeBudgetRules,
  userPreferences,
} from '@/lib/db/schema';

const USER = 'user-1';
const BUDGET = 'budget-1';

function baseBudgetRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'budget-row-1',
    userId: USER,
    name: 'Hogar',
    createdAt: 0,
    updatedAt: 0,
    syncedAt: null,
    convexId: BUDGET,
    ...overrides,
  };
}

function baseRecurringRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 10,
    userId: USER,
    accountId: 'acc-1',
    categoryId: 'cat-1',
    name: 'Netflix',
    amount: 15,
    kind: 'expense',
    frequency: 'monthly',
    dayOfMonth: 5,
    hour: 0,
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    budgetRuleId: null,
    convexId: 'rec-1',
    ...overrides,
  };
}

function baseRuleRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'rule-row-1',
    userId: USER,
    categoryId: 'cat-1',
    budgetId: BUDGET,
    pillar: 'expense',
    kind: 'fixed',
    amount: 15,
    frequency: 'monthly',
    goalId: null,
    monthKey: null,
    monthOfYear: null,
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    syncedAt: null,
    convexId: 'rule-1',
    ...overrides,
  };
}

function clearState() {
  state.tables.clear();
  state.enqueued.length = 0;
  state.genCounter = 0;
}

describe('budgetRepository.syncWithRecurrings (doc 21, Component 5)', () => {
  beforeEach(() => {
    clearState();
  });

  it('leave-and-sync: keeps an active rule on this budget and syncs amount/frequency/monthOfYear', async () => {
    state.tables.set(financeBudgets, [baseBudgetRow()]);
    state.tables.set(financeRecurring, [
      baseRecurringRow({
        convexId: 'rec-1',
        amount: 20,
        frequency: 'weekly',
        monthOfYear: null,
        budgetRuleId: 'rule-1',
      }),
    ]);
    state.tables.set(financeBudgetRules, [
      baseRuleRow({ convexId: 'rule-1', budgetId: BUDGET, amount: 15, frequency: 'monthly' }),
    ]);

    await budgetRepository.syncWithRecurrings(USER, BUDGET);

    // One update enqueue for the rule, syncing to the recurring's values.
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      operation: 'update',
      tableName: 'finance_budget_rules',
      recordId: 'rule-1',
    });
    expect(state.enqueued[0].payload).toMatchObject({
      amount: 20,
      frequency: 'weekly',
      budgetId: BUDGET,
    });
  });

  it('reuses a linked rule when recurring stores its local rule id', async () => {
    state.tables.set(financeBudgets, [baseBudgetRow()]);
    state.tables.set(financeRecurring, [
      baseRecurringRow({
        budgetRuleId: 'rule-row-1',
        amount: 20,
      }),
    ]);
    state.tables.set(financeBudgetRules, [
      baseRuleRow({
        id: 'rule-row-1',
        convexId: 'rule-convex-1',
        amount: 15,
      }),
    ]);

    await budgetRepository.syncWithRecurrings(USER, BUDGET);

    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      operation: 'update',
      tableName: 'finance_budget_rules',
      recordId: 'rule-convex-1',
    });
    expect(state.enqueued[0].payload).toMatchObject({ amount: 20 });
  });

  it('move-and-sync: patches budgetId first, then syncs amount/frequency/monthOfYear', async () => {
    state.tables.set(financeBudgets, [baseBudgetRow()]);
    state.tables.set(financeRecurring, [
      baseRecurringRow({
        convexId: 'rec-1',
        amount: 30,
        frequency: 'monthly',
        budgetRuleId: 'rule-1',
      }),
    ]);
    state.tables.set(financeBudgetRules, [
      baseRuleRow({ convexId: 'rule-1', budgetId: 'budget-other', amount: 15, frequency: 'monthly' }),
    ]);

    await budgetRepository.syncWithRecurrings(USER, BUDGET);

    // Two updates to the same rule, mirroring the server's two patches.
    expect(state.enqueued).toHaveLength(2);
    expect(state.enqueued[0]).toMatchObject({
      operation: 'update',
      tableName: 'finance_budget_rules',
      recordId: 'rule-1',
    });
    expect(state.enqueued[0].payload).toMatchObject({ budgetId: BUDGET });
    expect(state.enqueued[1]).toMatchObject({
      operation: 'update',
      tableName: 'finance_budget_rules',
      recordId: 'rule-1',
    });
    expect(state.enqueued[1].payload).toMatchObject({ amount: 30, frequency: 'monthly' });
  });

  it('create-and-link: inserts the rule BEFORE linking the recurring (ordering is load-bearing)', async () => {
    state.tables.set(financeBudgets, [baseBudgetRow()]);
    state.tables.set(financeRecurring, [
      baseRecurringRow({
        convexId: 'rec-1',
        amount: 25,
        frequency: 'monthly',
        kind: 'expense',
        categoryId: 'cat-2',
        budgetRuleId: null,
      }),
    ]);
    state.tables.set(financeBudgetRules, []);

    await budgetRepository.syncWithRecurrings(USER, BUDGET);

    // Order: finance_budget_rules INSERT first, then finance_recurring UPDATE.
    expect(state.enqueued.map((e) => [e.tableName, e.operation, e.recordId])).toEqual([
      ['finance_budget_rules', 'insert', 'new-rule-1'],
      ['finance_recurring', 'update', 'rec-1'],
    ]);

    const ruleInsert = state.enqueued[0];
    expect(ruleInsert.payload).toMatchObject({
      userId: USER,
      categoryId: 'cat-2',
      budgetId: BUDGET,
      pillar: 'expense',
      kind: 'fixed',
      amount: 25,
      frequency: 'monthly',
      isActive: true,
    });
    expect(state.enqueued[1].payload).toMatchObject({ budgetRuleId: 'new-rule-1' });

    // The recurring's local row was updated to link the new rule.
    const recurringRows = state.tables.get(financeRecurring)!;
    expect(recurringRows[0].budgetRuleId).toBe('new-rule-1');
  });

  it('create-and-link: income recurring creates an income-pillar fixed rule', async () => {
    state.tables.set(financeBudgets, [baseBudgetRow()]);
    state.tables.set(financeRecurring, [
      baseRecurringRow({
        convexId: 'rec-1',
        amount: 1000,
        frequency: 'monthly',
        kind: 'income',
        budgetRuleId: null,
      }),
    ]);
    state.tables.set(financeBudgetRules, []);

    await budgetRepository.syncWithRecurrings(USER, BUDGET);

    expect(state.enqueued[0]).toMatchObject({
      operation: 'insert',
      tableName: 'finance_budget_rules',
      recordId: 'new-rule-1',
    });
    expect(state.enqueued[0].payload).toMatchObject({ pillar: 'income', kind: 'fixed' });
  });

  it('create-and-link: a recurring whose linked rule is inactive gets a fresh rule + relink', async () => {
    state.tables.set(financeBudgets, [baseBudgetRow()]);
    state.tables.set(financeRecurring, [
      baseRecurringRow({
        convexId: 'rec-1',
        amount: 12,
        frequency: 'monthly',
        budgetRuleId: 'rule-1',
      }),
    ]);
    state.tables.set(financeBudgetRules, [
      baseRuleRow({ convexId: 'rule-1', budgetId: BUDGET, isActive: false }),
    ]);

    await budgetRepository.syncWithRecurrings(USER, BUDGET);

    expect(state.enqueued.map((e) => [e.tableName, e.operation, e.recordId])).toEqual([
      ['finance_budget_rules', 'insert', 'new-rule-1'],
      ['finance_recurring', 'update', 'rec-1'],
    ]);
    expect(state.enqueued[1].payload).toMatchObject({ budgetRuleId: 'new-rule-1' });
  });

  it('only processes active recurrings (inactive recurrings are skipped)', async () => {
    state.tables.set(financeBudgets, [baseBudgetRow()]);
    state.tables.set(financeRecurring, [
      baseRecurringRow({ convexId: 'rec-active', amount: 5, budgetRuleId: null }),
      baseRecurringRow({ convexId: 'rec-inactive', amount: 999, isActive: false, budgetRuleId: null }),
    ]);
    state.tables.set(financeBudgetRules, []);

    await budgetRepository.syncWithRecurrings(USER, BUDGET);

    expect(state.enqueued).toHaveLength(2); // 1 insert + 1 recurring link, for rec-active only
    expect(state.enqueued[0].payload).toMatchObject({ amount: 5 });
  });

  it('throws Presupuesto no encontrado when the budget does not exist, zero enqueues', async () => {
    state.tables.set(financeBudgets, []);
    state.tables.set(financeRecurring, [baseRecurringRow()]);
    state.tables.set(financeBudgetRules, []);

    await expect(budgetRepository.syncWithRecurrings(USER, BUDGET)).rejects.toThrow(
      'Presupuesto no encontrado',
    );
    expect(state.enqueued).toEqual([]);
  });
});

describe('budgetRepository.ensureDefaultBudget (FULL_UI_AUDIT_FINDINGS #7)', () => {
  beforeEach(() => {
    clearState();
  });

  it('creates, activates and syncs a default budget when none exists but active recurrings do', async () => {
    state.tables.set(financeBudgets, []);
    state.tables.set(financeRecurring, [
      baseRecurringRow({
        convexId: 'rec-1',
        amount: 25,
        frequency: 'monthly',
        kind: 'expense',
        categoryId: 'cat-2',
        budgetRuleId: null,
      }),
    ]);
    state.tables.set(financeBudgetRules, []);
    state.tables.set(userPreferences, []);

    const result = await budgetRepository.ensureDefaultBudget(USER, 'Mi presupuesto');

    expect(result.created).toBe(true);
    expect(result.budget?.name).toBe('Mi presupuesto');

    // The new budget is active.
    const active = await budgetRepository.getActive(USER);
    expect(active?.id).toBe(result.budget?.id);

    // syncWithRecurrings ran against it: a rule was created and linked.
    const ruleInserts = state.enqueued.filter(
      (e) => e.tableName === 'finance_budget_rules' && e.operation === 'insert',
    );
    expect(ruleInserts).toHaveLength(1);
    expect(ruleInserts[0].payload).toMatchObject({ budgetId: result.budget?.id });
    const recurringUpdates = state.enqueued.filter(
      (e) => e.tableName === 'finance_recurring' && e.operation === 'update',
    );
    expect(recurringUpdates).toHaveLength(1);
  });

  it('returns null with zero writes when no budgets and no active recurrings exist', async () => {
    state.tables.set(financeBudgets, []);
    state.tables.set(financeRecurring, [
      baseRecurringRow({ convexId: 'rec-inactive', isActive: false, budgetRuleId: null }),
    ]);
    state.tables.set(financeBudgetRules, []);
    state.tables.set(userPreferences, []);

    const result = await budgetRepository.ensureDefaultBudget(USER, 'Mi presupuesto');

    expect(result).toEqual({ created: false, budget: null });
    expect(state.enqueued).toEqual([]);
  });

  it('is a no-op when a budget already exists (never duplicates the implicit plan)', async () => {
    state.tables.set(financeBudgets, [baseBudgetRow()]);
    state.tables.set(financeRecurring, [
      baseRecurringRow({ convexId: 'rec-1', budgetRuleId: null }),
    ]);
    state.tables.set(financeBudgetRules, []);
    state.tables.set(userPreferences, []);

    const result = await budgetRepository.ensureDefaultBudget(USER, 'Mi presupuesto');

    expect(result.created).toBe(false);
    expect(state.enqueued).toEqual([]);
    expect(state.tables.get(financeBudgets)).toHaveLength(1);
  });

  it('concurrent calls create at most one budget', async () => {
    state.tables.set(financeBudgets, []);
    state.tables.set(financeRecurring, [baseRecurringRow({ convexId: 'rec-1' })]);
    state.tables.set(financeBudgetRules, []);
    state.tables.set(userPreferences, []);

    const [first, second] = await Promise.all([
      budgetRepository.ensureDefaultBudget(USER, 'Mi presupuesto'),
      budgetRepository.ensureDefaultBudget(USER, 'Mi presupuesto'),
    ]);

    expect(state.tables.get(financeBudgets)).toHaveLength(1);
    expect(first.budget?.id).toBe(second.budget?.id);
  });
});
