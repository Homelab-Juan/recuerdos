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
  return { enqueued, tables };
});

// Drizzle is mocked so the `eq`/`and`/`ne` conditions built inside
// billingCycleRepository.ts produce plain objects the in-memory fake DB can
// evaluate (same approach as cycleTrigger.test.ts).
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

// ─── In-memory fake DB (extended from cycleTrigger.test.ts) ─────────────────

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName];
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  return row[camel];
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c));
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val;
  if (cond.type === 'ne') return getRowValue(row, cond.colName) !== cond.val;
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

import { billingCycleRepository } from './billingCycleRepository';
import { financeRecurring, financeAccounts, financeTransactions } from '@/lib/db/schema';

const USER = 'user-1';

function baseCycleRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 10,
    userId: USER,
    accountId: 'checking-uuid',
    categoryId: 'cat-1',
    name: 'Cycle 2024-01-26',
    amount: 100,
    kind: 'billing_cycle',
    frequency: 'monthly',
    dayOfMonth: 26,
    hour: 0,
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
    cycleStatus: 'open',
    cycleStartDayKey: '2024-01-26',
    cycleEndDayKey: '2024-02-26',
    timezone: 'Europe/Madrid',
    creditAccountId: 'credit-uuid',
    convexId: 'cycle-1',
    ...overrides,
  };
}

function baseTxRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 100,
    userId: USER,
    accountId: 'credit-uuid',
    name: 'tx',
    amount: 0,
    kind: 'expense',
    dayKey: '2024-02-26',
    occurredAt: 0,
    createdAt: 0,
    updatedAt: 0,
    cycleAttributionStatus: undefined,
    convexId: 'tx-1',
    ...overrides,
  };
}

function seedHappyPathForward() {
  state.tables.set(financeAccounts, [
    {
      id: 1,
      userId: USER,
      name: 'Visa',
      type: 'credit',
      currency: 'EUR',
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
      convexId: 'credit-uuid',
    },
  ]);
  state.tables.set(financeRecurring, [
    baseCycleRow(),
    baseCycleRow({
      id: 11,
      convexId: 'cycle-2',
      name: 'Cycle 2024-02-26',
      cycleStartDayKey: '2024-02-26',
      cycleEndDayKey: '2024-03-26',
    }),
  ]);
  state.tables.set(financeTransactions, [
    baseTxRow({
      id: 101,
      convexId: 'tx-1',
      amount: 50,
      kind: 'expense',
      cycleAttributionStatus: 'unattributed',
    }),
    baseTxRow({
      id: 102,
      convexId: 'tx-2',
      amount: 30,
      kind: 'initial_balance',
      cycleAttributionStatus: 'unattributed',
    }),
    baseTxRow({
      id: 103,
      convexId: 'tx-3',
      amount: 999,
      kind: 'income',
      cycleAttributionStatus: undefined,
    }),
    baseTxRow({
      id: 104,
      convexId: 'tx-4',
      amount: 77,
      kind: 'expense',
      dayKey: '2024-02-25',
      cycleAttributionStatus: undefined,
    }),
  ]);
}

function clearState() {
  state.tables.clear();
  state.enqueued.length = 0;
}

describe('billingCycleRepository.shiftCycleEndDay (doc 19, Component 3)', () => {
  beforeEach(() => {
    clearState();
  });

  it('forward shift: moves cycleEndDayKey, adjusts next cycle start, recomputes amount, clears flags, and enqueues 3 writes', async () => {
    seedHappyPathForward();

    const result = await billingCycleRepository.shiftCycleEndDay(USER, 'cycle-1', 1);

    expect(result).toEqual({ ok: true, newEndDayKey: '2024-02-27' });

    const cycles = state.tables.get(financeRecurring)!;
    const cycle1 = cycles.find((c) => c.convexId === 'cycle-1')!;
    const cycle2 = cycles.find((c) => c.convexId === 'cycle-2')!;
    expect(cycle1.cycleEndDayKey).toBe('2024-02-27');
    // 100 base + 50 expense + 30 initial_balance on the boundary day (income ignored).
    expect(cycle1.amount).toBe(180);
    expect(cycle2.cycleStartDayKey).toBe('2024-02-27');

    const txs = state.tables.get(financeTransactions)!;
    expect(txs.find((t) => t.convexId === 'tx-1').cycleAttributionStatus).toBeNull();
    expect(txs.find((t) => t.convexId === 'tx-2').cycleAttributionStatus).toBeNull();
    expect(txs.find((t) => t.convexId === 'tx-3').cycleAttributionStatus).toBeUndefined();
    expect(txs.find((t) => t.convexId === 'tx-4').cycleAttributionStatus).toBeUndefined();

    // Three separate enqueues, in the server mutation's order: next-cycle
    // start patch, cycle end-day+amount patch, per-tx flag patches.
    const enqueued = state.enqueued.map((e) => ({
      tableName: e.tableName,
      operation: e.operation,
      recordId: e.recordId,
      payload: e.payload,
    }));
    expect(enqueued.map((e) => [e.tableName, e.operation, e.recordId])).toEqual([
      ['finance_recurring', 'update', 'cycle-2'],
      ['finance_recurring', 'update', 'cycle-1'],
      ['finance_transactions', 'update', 'tx-1'],
      ['finance_transactions', 'update', 'tx-2'],
    ]);
    expect(enqueued[1].payload).toMatchObject({ cycleEndDayKey: '2024-02-27', amount: 180 });
    expect(enqueued[0].payload).toMatchObject({ cycleStartDayKey: '2024-02-27' });
    expect(enqueued[2].payload).toMatchObject({ cycleAttributionStatus: null });
    expect(enqueued[3].payload).toMatchObject({ cycleAttributionStatus: null });
  });

  it('backward shift: shrinks cycle, sets unattributed on transactions leaving the cycle', async () => {
    state.tables.set(financeRecurring, [
      baseCycleRow(),
      baseCycleRow({
        id: 11,
        convexId: 'cycle-2',
        name: 'Cycle 2024-02-26',
        cycleStartDayKey: '2024-02-26',
        cycleEndDayKey: '2024-03-26',
      }),
    ]);
    // The day leaving the cycle is newEndDayKey = 2024-02-25.
    state.tables.set(financeTransactions, [
      baseTxRow({ id: 101, convexId: 'tx-b', amount: 40, dayKey: '2024-02-25', cycleAttributionStatus: undefined }),
    ]);

    const result = await billingCycleRepository.shiftCycleEndDay(USER, 'cycle-1', -1);

    expect(result.newEndDayKey).toBe('2024-02-25');

    const cycles = state.tables.get(financeRecurring)!;
    const cycle1 = cycles.find((c) => c.convexId === 'cycle-1')!;
    expect(cycle1.cycleEndDayKey).toBe('2024-02-25');
    expect(cycle1.amount).toBe(60); // 100 - 40
    expect(cycles.find((c) => c.convexId === 'cycle-2').cycleStartDayKey).toBe('2024-02-25');

    const txs = state.tables.get(financeTransactions)!;
    expect(txs.find((t) => t.convexId === 'tx-b').cycleAttributionStatus).toBe('unattributed');

    const enqueued = state.enqueued.map((e) => [e.tableName, e.operation, e.recordId]);
    expect(enqueued).toEqual([
      ['finance_recurring', 'update', 'cycle-2'],
      ['finance_recurring', 'update', 'cycle-1'],
      ['finance_transactions', 'update', 'tx-b'],
    ]);
    expect(state.enqueued[2].payload).toMatchObject({ cycleAttributionStatus: 'unattributed' });
  });

  it('does not touch the next cycle when its start does not match the old end', async () => {
    state.tables.set(financeRecurring, [
      baseCycleRow(),
      baseCycleRow({
        id: 11,
        convexId: 'cycle-2',
        name: 'Cycle 2024-02-28',
        cycleStartDayKey: '2024-02-28', // not equal to cycle-1's end 2024-02-26
        cycleEndDayKey: '2024-03-28',
      }),
    ]);
    state.tables.set(financeTransactions, []);

    await billingCycleRepository.shiftCycleEndDay(USER, 'cycle-1', 1);

    const enqueued = state.enqueued.map((e) => [e.tableName, e.recordId]);
    expect(enqueued).toEqual([['finance_recurring', 'cycle-1']]);
  });

  it('rejects a non-billing_cycle recurring', async () => {
    state.tables.set(financeRecurring, [baseCycleRow({ kind: 'expense' })]);
    state.tables.set(financeTransactions, []);

    await expect(billingCycleRepository.shiftCycleEndDay(USER, 'cycle-1', 1)).rejects.toThrow(
      'Not a billing cycle',
    );
    expect(state.enqueued).toEqual([]);
  });

  it('rejects a non-open cycle', async () => {
    state.tables.set(financeRecurring, [baseCycleRow({ cycleStatus: 'closed' })]);
    state.tables.set(financeTransactions, []);

    await expect(billingCycleRepository.shiftCycleEndDay(USER, 'cycle-1', 1)).rejects.toThrow(
      'Only open cycles can be shifted',
    );
    expect(state.enqueued).toEqual([]);
  });

  it('rejects a cycle missing required fields', async () => {
    state.tables.set(financeRecurring, [baseCycleRow({ timezone: undefined })]);
    state.tables.set(financeTransactions, []);

    await expect(billingCycleRepository.shiftCycleEndDay(USER, 'cycle-1', 1)).rejects.toThrow(
      'Cycle missing required fields',
    );
    expect(state.enqueued).toEqual([]);
  });

  it('rejects a cycle owned by another user (owner-only gate)', async () => {
    state.tables.set(financeRecurring, [baseCycleRow({ userId: 'user-2' })]);
    state.tables.set(financeTransactions, []);

    await expect(billingCycleRepository.shiftCycleEndDay(USER, 'cycle-1', 1)).rejects.toThrow(
      'Not authorized',
    );
    expect(state.enqueued).toEqual([]);
  });

  it('rejects a shift that would invert the cycle range', async () => {
    // Range [2024-02-26, 2024-02-27) — one day wide; -1 would collapse it.
    state.tables.set(financeRecurring, [
      baseCycleRow({ cycleStartDayKey: '2024-02-26', cycleEndDayKey: '2024-02-27' }),
    ]);
    state.tables.set(financeTransactions, []);

    await expect(billingCycleRepository.shiftCycleEndDay(USER, 'cycle-1', -1)).rejects.toThrow(
      'Shift would invert cycle range',
    );
    expect(state.enqueued).toEqual([]);
  });

  it('rejects an unknown cycle', async () => {
    state.tables.set(financeRecurring, []);
    state.tables.set(financeTransactions, []);

    await expect(billingCycleRepository.shiftCycleEndDay(USER, 'missing', 1)).rejects.toThrow(
      'Cycle not found',
    );
    expect(state.enqueued).toEqual([]);
  });
});
