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
  const activeBudget = null as { id: string } | null;
  return { enqueued, tables, activeBudget };
});

// Drizzle is mocked so the `eq`/`and` conditions built inside
// budgetRuleRepository.ts produce plain objects the in-memory fake DB can
// evaluate (same approach as cycleTrigger.test.ts / billingCycleRepository.test.ts).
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
    or: (...conds: any[]) => ({ type: 'or', conds }),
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

vi.mock('@/lib/sync/idGenerator', () => {
  let counter = 0;
  return { generateId: vi.fn(() => `new-rule-${++counter}`) };
});

vi.mock('@/lib/repositories/finance/budgetRepository', () => ({
  budgetRepository: {
    getActive: vi.fn(async () => state.activeBudget),
  },
}));

// ─── In-memory fake DB (extended from billingCycleRepository.test.ts) ───────

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName];
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  return row[camel];
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c));
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val;
  if (cond.type === 'or') return cond.conds.some((c: any) => evaluateCondition(row, c));
  return true;
}

function createFakeDb(): any {
  const buildQueryResult = (table: any, conditions: any[]) => ({
    all: async () => {
      const rows = state.tables.get(table) ?? [];
      return rows.filter((row) => evaluateCondition(row, conditions));
    },
    get: async () => {
      const rows = state.tables.get(table) ?? [];
      return rows.find((row) => evaluateCondition(row, conditions));
    },
  });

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
    delete: (table: any) => ({
      where: async (cond: any) => {
        const rows = state.tables.get(table) ?? [];
        const conditions = Array.isArray(cond) ? cond : [cond];
        const kept = rows.filter((row) => !evaluateCondition(row, conditions));
        state.tables.set(table, kept);
        return { changes: rows.length - kept.length };
      },
    }),
  };
}

// ─── Module under test ───────────────────────────────────────────────────────

import { budgetRuleRepository } from './budgetRuleRepository';
import { financeBudgetRules } from '@/lib/db/schema';

const USER = 'user-1';
const BUDGET = 'budget-1';

function baseRuleRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'rule-row-1',
    userId: USER,
    categoryId: 'cat-1',
    budgetId: BUDGET,
    pillar: 'expense',
    kind: 'one_month',
    amount: 100,
    frequency: null,
    goalId: null,
    monthKey: '2026-08',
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
  state.activeBudget = { id: BUDGET };
}

describe('budgetRuleRepository.setBudgetForMonth (doc 20, Component 4)', () => {
  beforeEach(() => {
    clearState();
  });

  it('creates a new one_month rule when none exists and enqueues the insert', async () => {
    state.tables.set(financeBudgetRules, []);

    const result = await budgetRuleRepository.setBudgetForMonth(USER, {
      categoryId: 'cat-1',
      monthKey: '2026-08',
      pillar: 'expense',
      amount: 250,
    });

    expect(result.created).toBe(true);
    expect(result.ruleId).toBe('new-rule-1');

    const rows = state.tables.get(financeBudgetRules)!;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: USER,
      categoryId: 'cat-1',
      budgetId: BUDGET,
      pillar: 'expense',
      kind: 'one_month',
      amount: 250,
      monthKey: '2026-08',
      isActive: true,
      convexId: 'new-rule-1',
    });

    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      operation: 'insert',
      tableName: 'finance_budget_rules',
      recordId: 'new-rule-1',
      payload: expect.objectContaining({
        userId: USER,
        categoryId: 'cat-1',
        budgetId: BUDGET,
        pillar: 'expense',
        kind: 'one_month',
        amount: 250,
        monthKey: '2026-08',
        isActive: true,
      }),
    });
  });

  it('patches an existing one_month rule for (user, category, pillar, monthKey) in the active budget', async () => {
    state.tables.set(financeBudgetRules, [baseRuleRow({ amount: 100 })]);

    const result = await budgetRuleRepository.setBudgetForMonth(USER, {
      categoryId: 'cat-1',
      monthKey: '2026-08',
      pillar: 'expense',
      amount: 300,
    });

    expect(result).toEqual({ ruleId: 'rule-1', created: false });

    const rows = state.tables.get(financeBudgetRules)!;
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(300);
    expect(rows[0].budgetId).toBe(BUDGET);

    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      operation: 'update',
      tableName: 'finance_budget_rules',
      recordId: 'rule-1',
      payload: expect.objectContaining({ amount: 300 }),
    });
    // Mirrors the server: budgetId is only repeated in the patch when the
    // existing rule is unbudgeted (legacy) and must be adopted into the
    // active budget.
    expect(state.enqueued[0].payload).not.toHaveProperty('budgetId');
  });

  it('adopts a legacy unbudgeted one_month rule into the active budget when patching', async () => {
    state.tables.set(financeBudgetRules, [baseRuleRow({ budgetId: null, amount: 100 })]);

    await budgetRuleRepository.setBudgetForMonth(USER, {
      categoryId: 'cat-1',
      monthKey: '2026-08',
      pillar: 'expense',
      amount: 150,
    });

    const rows = state.tables.get(financeBudgetRules)!;
    expect(rows[0].amount).toBe(150);
    expect(rows[0].budgetId).toBe(BUDGET);

    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0].payload).toMatchObject({ amount: 150, budgetId: BUDGET });
  });

  it('does not touch a one_month rule belonging to a different budget (creates a new one instead)', async () => {
    state.tables.set(financeBudgetRules, [baseRuleRow({ convexId: 'rule-other', budgetId: 'budget-2' })]);

    const result = await budgetRuleRepository.setBudgetForMonth(USER, {
      categoryId: 'cat-1',
      monthKey: '2026-08',
      pillar: 'expense',
      amount: 500,
    });

    expect(result.created).toBe(true);
    const rows = state.tables.get(financeBudgetRules)!;
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.convexId === 'rule-other').amount).toBe(100);
    const inserted = rows.find((r) => r.amount === 500)!;
    expect(inserted).toMatchObject({
      budgetId: BUDGET,
      amount: 500,
      categoryId: 'cat-1',
      monthKey: '2026-08',
    });
    expect(state.enqueued.map((e) => e.operation)).toEqual(['insert']);
  });

  it('rejects a non income/expense pillar (mirrors the server validation)', async () => {
    state.tables.set(financeBudgetRules, []);

    await expect(
      budgetRuleRepository.setBudgetForMonth(USER, {
        categoryId: 'cat-1',
        monthKey: '2026-08',
        pillar: 'savings',
        amount: 100,
      }),
    ).rejects.toThrow('one_month solo aplica a income/expense');
    expect(state.enqueued).toEqual([]);
  });

  it('rejects when the user has no active budget', async () => {
    state.activeBudget = null;
    state.tables.set(financeBudgetRules, []);

    await expect(
      budgetRuleRepository.setBudgetForMonth(USER, {
        categoryId: 'cat-1',
        monthKey: '2026-08',
        pillar: 'expense',
        amount: 100,
      }),
    ).rejects.toThrow('No tienes un presupuesto activo. Activa uno antes de editar.');
    expect(state.enqueued).toEqual([]);
  });

  it('rejects a negative amount', async () => {
    state.tables.set(financeBudgetRules, []);

    await expect(
      budgetRuleRepository.setBudgetForMonth(USER, {
        categoryId: 'cat-1',
        monthKey: '2026-08',
        pillar: 'expense',
        amount: -5,
      }),
    ).rejects.toThrow('Importe invalido');
    expect(state.enqueued).toEqual([]);
  });

  it('rejects a malformed monthKey', async () => {
    state.tables.set(financeBudgetRules, []);

    await expect(
      budgetRuleRepository.setBudgetForMonth(USER, {
        categoryId: 'cat-1',
        monthKey: '08-2026',
        pillar: 'expense',
        amount: 100,
      }),
    ).rejects.toThrow('monthKey inválido');
    expect(state.enqueued).toEqual([]);
  });

  it('restores a month by deleting its one_month override', async () => {
    state.tables.set(financeBudgetRules, [baseRuleRow({ amount: 0 })]);

    await expect(
      budgetRuleRepository.restoreBudgetRuleForMonth(USER, {
        categoryId: 'cat-1',
        monthKey: '2026-08',
        pillar: 'expense',
      }),
    ).resolves.toBe(true);

    expect(state.tables.get(financeBudgetRules)).toEqual([]);
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({
      operation: 'delete',
      tableName: 'finance_budget_rules',
      recordId: 'rule-1',
      payload: { id: 'rule-1' },
    });
  });
});
