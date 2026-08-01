import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, beforeEach, vi } from 'vitest';

import {
  applyTransactionTriggers,
  applyTransactionToCreditCardCycles,
  computeCycleAccumulationOps,
  type CycleAccumulationOp,
} from './triggers';
import type { Transaction } from '@/lib/types/finance';
import {
  financeAccounts,
  financeRecurring,
  financeTransactions,
  financeAccountBalances,
  financeMonthlySummaries,
} from '@/lib/db/schema';

// ─── Mocks ─────────────────────────────────────────────────────────────────

// Drizzle is mocked so that the `eq`/`inArray`/`and`/`sql` conditions built
// inside triggers.ts produce plain objects the in-memory fake DB can evaluate.
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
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
    or: (...conds: any[]) => ({ type: 'or', conds }),
    sql: (strings: TemplateStringsArray, ...values: any[]) => ({
      type: 'sql',
      strings,
      values,
    }),
  };
});

vi.mock('@/lib/sync/idGenerator', () => ({ generateId: vi.fn(() => 'test-id') }));
vi.mock('@/lib/sync/queue', () => ({ enqueueWrite: vi.fn() }));

// ─── In-memory fake DB (extended from repositorySharing.test.ts) ──────────

const TABLES = new Map<any, any[]>();

function getRowValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName];
  const camel = colName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  return row[camel];
}

function evaluateCondition(row: Record<string, unknown>, cond: any): boolean {
  if (Array.isArray(cond)) return cond.every((c) => evaluateCondition(row, c));
  if (cond.type === 'eq') return getRowValue(row, cond.colName) === cond.val;
  if (cond.type === 'inArray') return cond.vals.includes(getRowValue(row, cond.colName));
  if (cond.type === 'or') return cond.conds.some((c: any) => evaluateCondition(row, c));
  return true;
}

// Evaluate a `sql\`...\`` template against a row: column placeholders resolve
// to the row's current value, other values are inlined as-is.
function evalSqlSetValue(row: Record<string, unknown>, v: any): unknown {
  if (v && v.type === 'sql') {
    let out = v.strings[0] ?? '';
    v.values.forEach((val: any, i: number) => {
      const resolved =
        val && typeof val === 'object' && 'name' in val ? getRowValue(row, val.name) : val;
      out += String(resolved) + (v.strings[i + 1] ?? '');
    });
    return out;
  }
  return v;
}

function createFakeDb(): any {
  const buildQueryResult = (table: any, conditions: any[]) => ({
    all: async () => {
      const rows = TABLES.get(table) ?? [];
      return rows.filter((row) => evaluateCondition(row, conditions));
    },
    get: async () => {
      const rows = TABLES.get(table) ?? [];
      return rows.find((row) => evaluateCondition(row, conditions));
    },
  });

  return {
    select: () => ({
      from: (table: any) => ({
        where: (cond: any) =>
          buildQueryResult(table, Array.isArray(cond) ? cond : [cond]),
        then: (resolve: any) => resolve(TABLES.get(table) ?? []),
      }),
    }),
    insert: (table: any) => ({
      values: (v: Record<string, unknown>) => {
        const rows = TABLES.get(table) ?? [];
        const target = (rows as any[])[0] ?? v;
        return {
          onConflictDoUpdate: async (opts: {
            target: any;
            set: Record<string, unknown>;
          }) => {
            const targetName = opts.target?.name;
            const existing = targetName
              ? rows.find((r) => getRowValue(r, targetName) === getRowValue(v, targetName))
              : undefined;
            if (existing) {
              for (const [k, val] of Object.entries(opts.set)) {
                existing[k] = evalSqlSetValue(existing, val);
              }
            } else {
              rows.push({ ...v });
            }
            return { changes: 1 };
          },
          then: async (resolve: any) => resolve({ lastInsertRowid: 0, changes: 1 }),
        };
      },
    }),
    update: (table: any) => ({
      set: (v: Record<string, unknown>) => ({
        where: async (cond: any) => {
          const rows = TABLES.get(table) ?? [];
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
        const rows = TABLES.get(table) ?? [];
        const conditions = Array.isArray(cond) ? cond : [cond];
        const remaining = rows.filter((row) => !evaluateCondition(row, conditions));
        TABLES.set(table, remaining);
        return { changes: rows.length - remaining.length };
      },
    }),
  };
}

// ─── Fixtures ──────────────────────────────────────────────────────────────

const USER = 'user-1';

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    userId: USER as Transaction['userId'],
    accountId: 'credit-uuid' as Transaction['accountId'],
    amount: 50,
    kind: 'expense',
    dayKey: '2024-02-05',
    occurredAt: Date.parse('2024-02-05T12:00:00Z'),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  } as Transaction;
}

function seedCreditAccountAndOpenCycle(tables: Map<any, any[]>) {
  tables.set(financeAccounts, [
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
  tables.set(financeRecurring, [
    {
      id: 10,
      userId: USER,
      accountId: 'checking-uuid',
      categoryId: 'cat-1',
      name: 'Cycle 2024-01-26',
      amount: 0,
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
      creditAccountId: 'credit-uuid',
      convexId: 'cycle-1',
    },
  ]);
}

// ─── Pure computation tests (mirror convex/tests/cycleAccumulation.test.ts) ─

describe('computeCycleAccumulationOps (Finding #12 case 1)', () => {
  const cycle = (overrides: Partial<{ id: number; convexId: string | null; amount: number; cycleStatus: string | null; cycleStartDayKey: string | null; cycleEndDayKey: string | null }> = {}) => ({
    id: 10,
    convexId: 'cycle-1',
    amount: 0,
    cycleStatus: 'open',
    cycleStartDayKey: '2024-01-26',
    cycleEndDayKey: '2024-02-26',
    ...overrides,
  });

  it('Branch (a): a tx in the current open cycle increments its amount', () => {
    const ops = computeCycleAccumulationOps(
      makeTx(),
      'credit',
      [cycle()],
      [],
      1,
      'tx-uuid',
    );
    expect(ops).toEqual([{ type: 'patch-cycle', cycleId: 10, amount: 50 }]);
  });

  it('Branch (a): sign=-1 decrements (delete path)', () => {
    const ops = computeCycleAccumulationOps(
      makeTx(),
      'credit',
      [cycle({ amount: 50 })],
      [],
      -1,
      'tx-uuid',
    );
    expect(ops).toEqual([{ type: 'patch-cycle', cycleId: 10, amount: 0 }]);
  });

  it('Branch (a): a non-cycle kind in the open cycle range produces no ops', () => {
    const ops = computeCycleAccumulationOps(
      makeTx({ kind: 'income' }),
      'credit',
      [cycle()],
      [],
      1,
      'tx-uuid',
    );
    expect(ops).toEqual([]);
  });

  it('Branch (b): a late tx reopens a closed cycle and patches its payment tx', () => {
    const closed = cycle({
      amount: 200,
      cycleStatus: 'closed',
      cycleStartDayKey: '2023-12-26',
      cycleEndDayKey: '2024-01-26',
    });
    const paymentTx = {
      id: 20,
      recurringId: 'cycle-1',
      dayKey: '2024-01-26',
      amount: 200,
      creditCardPaymentCreditAccountId: null,
    };
    const ops = computeCycleAccumulationOps(
      makeTx({ dayKey: '2024-01-15' }),
      'credit',
      [closed],
      [paymentTx],
      1,
      'tx-uuid',
    );
    expect(ops).toEqual([
      { type: 'patch-cycle', cycleId: 10, amount: 250, cycleStatus: 'closed' },
      { type: 'patch-tx-amount', txId: 20, amount: 250 },
    ]);
  });

  it('Branch (b): adjusts the credit-side balance when the payment tx carries creditCardPaymentCreditAccountId', () => {
    const closed = cycle({
      amount: 200,
      cycleStatus: 'closed',
      cycleStartDayKey: '2023-12-26',
      cycleEndDayKey: '2024-01-26',
    });
    const paymentTx = {
      id: 20,
      recurringId: 'cycle-1',
      dayKey: '2024-01-26',
      amount: 200,
      creditCardPaymentCreditAccountId: 'credit-uuid',
    };
    const ops = computeCycleAccumulationOps(
      makeTx({ dayKey: '2024-01-15' }),
      'credit',
      [closed],
      [paymentTx],
      1,
      'tx-uuid',
    );
    expect(ops).toContainEqual({
      type: 'adjust-credit-balance',
      creditAccountId: 'credit-uuid',
      delta: 50,
    });
  });

  it("Branch (b'): a tx in a pending_payment cycle patches the cycle in place", () => {
    const pending = cycle({
      amount: 100,
      cycleStatus: 'pending_payment',
      cycleStartDayKey: '2024-01-26',
      cycleEndDayKey: '2024-02-26',
    });
    const ops = computeCycleAccumulationOps(
      makeTx({ dayKey: '2024-02-05' }),
      'credit',
      [pending],
      [],
      1,
      'tx-uuid',
    );
    expect(ops).toEqual([{ type: 'patch-cycle', cycleId: 10, amount: 150 }]);
  });

  it('Branch (c): a tx with a future dayKey not in any cycle is flagged unattributed', () => {
    const ops = computeCycleAccumulationOps(
      makeTx({ dayKey: '2099-03-15' }),
      'credit',
      [cycle()],
      [],
      1,
      'tx-uuid',
    );
    expect(ops).toEqual([
      { type: 'patch-tx-flag', txConvexId: 'tx-uuid', cycleAttributionStatus: 'unattributed' },
    ]);
  });

  it('Branch (a) self-heal: a previously-unattributed tx moved into a cycle clears the flag', () => {
    const ops = computeCycleAccumulationOps(
      makeTx({ cycleAttributionStatus: 'unattributed' }),
      'credit',
      [cycle()],
      [],
      1,
      'tx-uuid',
    );
    expect(ops).toEqual([
      { type: 'patch-cycle', cycleId: 10, amount: 50 },
      { type: 'patch-tx-flag', txConvexId: 'tx-uuid', cycleAttributionStatus: null },
    ]);
  });

  it('returns no ops for a NON-credit account (regression guard)', () => {
    const ops = computeCycleAccumulationOps(
      makeTx(),
      'checking',
      [cycle()],
      [],
      1,
      'tx-uuid',
    );
    expect(ops).toEqual([]);
  });

  it('returns no ops for amount <= 0', () => {
    const ops = computeCycleAccumulationOps(
      makeTx({ amount: 0 }),
      'credit',
      [cycle()],
      [],
      1,
      'tx-uuid',
    );
    expect(ops).toEqual([]);
  });
});

// ─── Wiring test: local trigger updates the cycle on a credit-account write ─

describe('applyTransactionToCreditCardCycles via applyTransactionTriggers', () => {
  beforeEach(() => {
    TABLES.clear();
    TABLES.set(financeTransactions, []);
    TABLES.set(financeAccountBalances, []);
    TABLES.set(financeMonthlySummaries, []);
  });

  it('updates the local open-cycle amount when a credit-account tx is inserted', async () => {
    seedCreditAccountAndOpenCycle(TABLES);
    const db = createFakeDb();

    await applyTransactionTriggers(db, 'insert', makeTx(), undefined, 'tx-uuid');

    const cycleRow = (TABLES.get(financeRecurring) ?? [])[0];
    expect(cycleRow.amount).toBe(50);
    expect(cycleRow.cycleStatus).toBe('open');
  });

  it('reverses the open-cycle amount when a credit-account tx is deleted', async () => {
    seedCreditAccountAndOpenCycle(TABLES);
    const db = createFakeDb();

    await applyTransactionTriggers(
      db,
      'delete',
      makeTx({ cycleAttributionStatus: 'unattributed' }),
      makeTx({ cycleAttributionStatus: 'unattributed' }),
      'tx-uuid',
    );

    const cycleRow = (TABLES.get(financeRecurring) ?? [])[0];
    expect(cycleRow.amount).toBe(-50);
  });

  it('does NOT touch billing-cycle fields for a NON-credit account (regression guard)', async () => {
    TABLES.set(financeAccounts, [
      {
        id: 2,
        userId: USER,
        name: 'Checking',
        type: 'checking',
        currency: 'EUR',
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 0,
        updatedAt: 0,
        convexId: 'checking-uuid',
      },
    ]);
    // A cycle-like recurring row is linked to the checking account.
    TABLES.set(financeRecurring, [
      {
        id: 30,
        userId: USER,
        accountId: 'checking-uuid',
        categoryId: 'cat-1',
        name: 'Not a credit cycle',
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
        creditAccountId: 'checking-uuid',
        convexId: 'cycle-2',
      },
    ]);
    const db = createFakeDb();

    await applyTransactionTriggers(
      db,
      'insert',
      makeTx({ accountId: 'checking-uuid' as Transaction['accountId'] }),
      undefined,
      'tx-uuid',
    );

    const cycleRow = (TABLES.get(financeRecurring) ?? [])[0];
    expect(cycleRow.amount).toBe(100);
    expect(cycleRow.updatedAt).toBe(0);
  });

  it('applies the SAME math as the Convex helper for the Branch (a) scenario', async () => {
    // Mirrors convex/tests/cycleAccumulation.test.ts "Branch (a): a
    // transaction in the current open cycle increments its amount" — the
    // Convex side expects `amount === 50` for the same inputs.
    seedCreditAccountAndOpenCycle(TABLES);
    const db = createFakeDb();

    await applyTransactionToCreditCardCycles(
      db,
      'insert',
      makeTx({ dayKey: '2024-02-05' }),
      undefined,
      'tx-uuid',
    );

    const cycleRow = (TABLES.get(financeRecurring) ?? [])[0];
    expect(cycleRow.amount).toBe(50);
  });
});

// ─── Source-contract: wiring is present in applyTransactionTriggers ────────

describe('triggers.ts source contract (Finding #12 case 1)', () => {
  const ROOT = resolve(__dirname, '../../..');

  it('applyTransactionTriggers delegates to applyTransactionToCreditCardCycles', () => {
    const src = readFileSync(resolve(ROOT, 'lib/repositories/finance/triggers.ts'), 'utf8');
    expect(src).toContain('await applyTransactionToCreditCardCycles(');
  });

  it('the cycle trigger early-returns for non-credit accounts', () => {
    const src = readFileSync(resolve(ROOT, 'lib/repositories/finance/triggers.ts'), 'utf8');
    expect(src).toContain("account.type !== 'credit'");
  });
});
