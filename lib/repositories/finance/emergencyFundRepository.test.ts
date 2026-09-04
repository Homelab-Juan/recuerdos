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
  let idCounter = 0;
  let genCounter = 0;
  return { enqueued, tables, idCounter, genCounter };
});

// Drizzle operators are mocked so the query builders produce plain objects the
// in-memory fake DB can evaluate (same approach as budgetRepository.test.ts).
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
    asc: (col: any) => col,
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
  generateId: vi.fn(() => `gentoy-${++state.genCounter}`),
}));

vi.mock('@/lib/sync/syncIdMap', () => ({
  resolveFkField: vi.fn(async (_field: string, value: unknown) => value),
}));

// ─── In-memory fake DB ─────────────────────────────────────────────────────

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
        where: (cond: any) => buildQueryResult(table, Array.isArray(cond) ? cond : [cond]),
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

// ─── Module under test ──────────────────────────────────────────────────────

import { emergencyFundRepository, EmergencyFundError } from './emergencyFundRepository';
import {
  financeEmergencyFunds,
  financeEmergencyFundAllocations,
  financeAccounts,
  financeAccountBalances,
  financeMonthlySummaries,
  financeTransactions,
  financeWealthAllocations,
  shareGrants,
} from '@/lib/db/schema';

const USER = 'user-1';
const OWNER = 'user-2';

function baseFundRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'fund-convex-1',
    userId: USER,
    kind: 'emergency',
    name: 'Fondo de emergencia',
    targetAmount: 1000,
    totalAllocated: 0,
    isActive: true,
    createdAt: 100,
    updatedAt: 100,
    syncedAt: null,
    convexId: 'fund-convex-1',
    ...overrides,
  };
}

function provisioningFundRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'fund-convex-2',
    userId: USER,
    kind: 'provisioning',
    name: 'Gastos anuales',
    targetAmount: 2852.79,
    totalAllocated: 0,
    isActive: true,
    createdAt: 200,
    updatedAt: 200,
    syncedAt: null,
    convexId: 'fund-convex-2',
    ...overrides,
  };
}

function accountRow(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: id === 'a-local-1' ? 1 : id === 'a-local-2' ? 2 : 3,
    userId: USER,
    name: `Savings ${id}`,
    type: 'savings',
    currency: 'EUR',
    initialBalance: 0,
    currentBalance: 0,
    convexId: id,
    createdAt: 0,
    updatedAt: 0,
    syncedAt: null,
    ...overrides,
  };
}

function balanceRow(accountId: string, movement: number): Record<string, unknown> {
  return { accountId, movement, updatedAt: 0 };
}

function clearState() {
  state.tables.clear();
  state.enqueued.length = 0;
  state.genCounter = 0;
  state.idCounter = 0;
}

describe('emergencyFundRepository.create', () => {
  beforeEach(() => clearState());

  it('creates an active emergency-kind reserve by default with totalAllocated 0', async () => {
    const result = await emergencyFundRepository.create({ userId: USER, name: '  Fondo  ', targetAmount: 1500 });

    const rows = state.tables.get(financeEmergencyFunds)!;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: USER, name: 'Fondo', kind: 'emergency', targetAmount: 1500, totalAllocated: 0, isActive: true });

    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({ operation: 'insert', tableName: 'finance_emergency_funds' });
    expect(state.enqueued[0].payload).toMatchObject({ kind: 'emergency' });
    expect(result.queued).toBe(true);
    expect(result.data).toMatchObject({ name: 'Fondo', kind: 'emergency', targetAmount: 1500, totalAllocated: 0, isActive: true });
  });

  it('creates a provisioning-kind reserve when kind is passed', async () => {
    const result = await emergencyFundRepository.create({ userId: USER, name: 'Gastos anuales', targetAmount: 3000, kind: 'provisioning' });

    const rows = state.tables.get(financeEmergencyFunds)!;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'provisioning', name: 'Gastos anuales', targetAmount: 3000, isActive: true });
    expect(result.data).toMatchObject({ kind: 'provisioning' });
  });

  it('rejects a non-positive target amount', async () => {
    await expect(emergencyFundRepository.create({ userId: USER, name: 'Fondo', targetAmount: 0 })).rejects.toMatchObject({ code: 'emergency_fund_invalid_target' });
    await expect(emergencyFundRepository.create({ userId: USER, name: 'Fondo', targetAmount: -5 })).rejects.toMatchObject({ code: 'emergency_fund_invalid_target' });
    expect(state.enqueued).toEqual([]);
  });

  it('rejects a second active reserve of the same kind, allows a different kind', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);

    await expect(emergencyFundRepository.create({ userId: USER, name: 'Otro', targetAmount: 500 })).rejects.toMatchObject({ code: 'emergency_fund_active_exists' });
    await expect(emergencyFundRepository.create({ userId: USER, name: 'Otro', targetAmount: 500, kind: 'emergency' })).rejects.toMatchObject({ code: 'emergency_fund_active_exists', kind: 'emergency' });
    expect(state.enqueued).toEqual([]);

    const provisioning = await emergencyFundRepository.create({ userId: USER, name: 'Gastos anuales', targetAmount: 3000, kind: 'provisioning' });
    expect(provisioning.data).toMatchObject({ kind: 'provisioning', isActive: true });
    const rows = state.tables.get(financeEmergencyFunds)!;
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.kind)).toEqual(['emergency', 'provisioning']);
  });

  it('deactivation releases only that kind slot, not the other kind', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow({ isActive: false }), provisioningFundRow()]);

    // The emergency slot is free (its reserve was deactivated) even while the
    // provisioning reserve stays active.
    const result = await emergencyFundRepository.create({ userId: USER, name: 'Nuevo fondo', targetAmount: 800 });
    expect(result.data).toMatchObject({ kind: 'emergency', isActive: true });

    await expect(emergencyFundRepository.create({ userId: USER, name: 'Otra reserva', targetAmount: 100, kind: 'provisioning' })).rejects.toMatchObject({ code: 'emergency_fund_active_exists', kind: 'provisioning' });
  });
});

describe('emergencyFundRepository.topUp', () => {
  beforeEach(() => clearState());

  it('splits an amount across all selected savings accounts deterministically', async () => {
    // Accounts ordered by id: a-local-1 (balance 300) then a-local-2 (balance 500).
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(financeAccounts, [
      accountRow('a-local-1', { initialBalance: 300 }),
      accountRow('a-local-2', { initialBalance: 500 }),
    ]);
    state.tables.set(financeAccountBalances, [
      balanceRow('a-local-1', 0),
      balanceRow('a-local-2', 0),
    ]);

    const result = await emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 400, selection: { scope: 'all' } });

    // Greedy by stable id order: a-local-1 <- 300, a-local-2 <- 100.
    const allocations = state.tables.get(financeEmergencyFundAllocations)!;
    expect(allocations).toHaveLength(2);
    expect(allocations[0]).toMatchObject({ accountId: 'a-local-1', amount: 300, emergencyFundId: 'fund-convex-1' });
    expect(allocations[1]).toMatchObject({ accountId: 'a-local-2', amount: 100, emergencyFundId: 'fund-convex-1' });

    expect(result.data.totalAllocated).toBe(400);
    const fundRows = state.tables.get(financeEmergencyFunds)!;
    expect(fundRows[0].totalAllocated).toBe(400);

    // Enqueues: 2 allocation inserts + 1 fund update.
    const enqueuedTables = state.enqueued.map((e) => e.tableName);
    expect(enqueuedTables).toEqual(['finance_emergency_fund_allocations', 'finance_emergency_fund_allocations', 'finance_emergency_funds']);
  });

  it('top-ups from a specific selected account', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(financeAccounts, [
      accountRow('a-local-1', { initialBalance: 100 }),
      accountRow('a-local-2', { initialBalance: 1000 }),
    ]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0), balanceRow('a-local-2', 0)]);

    await emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 250, selection: { scope: 'selected', accountIds: ['a-local-2' as never] } });

    const allocations = state.tables.get(financeEmergencyFundAllocations)!;
    expect(allocations).toHaveLength(1);
    expect(allocations[0]).toMatchObject({ accountId: 'a-local-2', amount: 250 });
  });

  it('includes shared savings accounts (via grants) and marks them isShared', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(shareGrants, [
      { id: 1, ownerId: OWNER, granteeId: USER, domain: 'finance', resourceType: 'account', resourceId: 'shared-savings', createdAt: 0, updatedAt: 0 },
    ]);
    state.tables.set(financeAccounts, [
      accountRow('shared-savings', { userId: OWNER, name: 'Shared Savings', initialBalance: 600, convexId: 'shared-savings' }),
    ]);
    state.tables.set(financeAccountBalances, [balanceRow('shared-savings', 0)]);

    const balances = await emergencyFundRepository.getAccountBalances(USER);
    expect(balances).toHaveLength(1);
    expect(balances[0]).toMatchObject({ accountId: 'shared-savings', balance: 600, isShared: true });

    const result = await emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 200, selection: { scope: 'all' } });
    expect(result.data.totalAllocated).toBe(200);
  });

  it('rejects topping up from a non-savings account', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(financeAccounts, [
      accountRow('a-checking', { type: 'checking', initialBalance: 500 }),
    ]);
    state.tables.set(financeAccountBalances, [balanceRow('a-checking', 0)]);

    await expect(emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 100, selection: { scope: 'selected', accountIds: ['a-checking' as never] } })).rejects.toMatchObject({ code: 'emergency_fund_account_not_accessible' });
  });

  it('allows amount equal to the selected capacity', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 100 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);

    const result = await emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 100, selection: { scope: 'all' } });
    expect(result.data.totalAllocated).toBe(100);
  });

  it('rejects an amount greater than the selected capacity', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 100 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);

    await expect(emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 101, selection: { scope: 'all' } })).rejects.toMatchObject({ code: 'emergency_fund_amount_exceeds_balance' });
    // No allocations written, no fund total bumped.
    expect(state.tables.get(financeEmergencyFundAllocations) ?? []).toHaveLength(0);
    expect(state.tables.get(financeEmergencyFunds)![0].totalAllocated).toBe(0);
  });

  it('allows overfunding beyond the target amount', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow({ targetAmount: 100, totalAllocated: 0 })]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 1000 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);

    const result = await emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 500, selection: { scope: 'all' } });
    expect(result.data.totalAllocated).toBe(500);
    expect(result.data.totalAllocated).toBeGreaterThan(result.data.targetAmount);
  });

  it('does NOT touch account balances or monthly summaries', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 300 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);
    state.tables.set(financeMonthlySummaries, [{ id: `${USER}_2026-08`, userId: USER, monthKey: '2026-08', income: 0, expense: 0, updatedAt: 0 }]);
    const balanceBefore = { ...state.tables.get(financeAccountBalances)![0] };
    const summaryBefore = JSON.parse(JSON.stringify(state.tables.get(financeMonthlySummaries)![0]));

    await emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 100, selection: { scope: 'all' } });

    expect(state.tables.get(financeAccountBalances)![0]).toEqual(balanceBefore);
    expect(state.tables.get(financeMonthlySummaries)![0]).toEqual(summaryBefore);
    expect(state.tables.get(financeAccounts)![0].initialBalance).toBe(300);
    // Only fund + allocation enqueues — never a transaction/budget write.
    expect(state.enqueued.every((e) => e.tableName === 'finance_emergency_funds' || e.tableName === 'finance_emergency_fund_allocations')).toBe(true);
  });

  it('rejects a top-up on an inactive fund', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow({ isActive: false })]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 300 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);
    await expect(emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 100, selection: { scope: 'all' } })).rejects.toMatchObject({ code: 'emergency_fund_inactive' });
  });

  it('rejects to up a fund that does not belong to the caller', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow({ userId: OWNER })]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 300 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);
    await expect(emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 100, selection: { scope: 'all' } })).rejects.toMatchObject({ code: 'emergency_fund_not_found' });
  });

  it('rejects an empty selected-account list', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(financeAccounts, []);
    state.tables.set(financeAccountBalances, []);
    await expect(emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 100, selection: { scope: 'selected', accountIds: [] } })).rejects.toMatchObject({ code: 'emergency_fund_no_accounts_selected' });
  });

  it('rejects a non-positive amount', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow()]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 300 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);
    await expect(emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 0, selection: { scope: 'all' } })).rejects.toMatchObject({ code: 'emergency_fund_invalid_amount' });
  });
});

describe('emergencyFundRepository.drawDown', () => {
  beforeEach(() => clearState());

  it('reduces only the plan book and records a provisioning_drawdown line (never the account balance)', async () => {
    state.tables.set(financeEmergencyFunds, [provisioningFundRow({ totalAllocated: 500 })]);
    state.tables.set(financeEmergencyFundAllocations, [
      { id: 'alloc-1', userId: USER, emergencyFundId: 'fund-convex-2', accountId: 'a-local-1', amount: 500, createdAt: 100, updatedAt: 100, convexId: 'alloc-1' },
    ]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 500 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);
    state.tables.set(financeMonthlySummaries, [{ id: `${USER}_2026-08`, userId: USER, monthKey: '2026-08', income: 0, expense: 0, updatedAt: 0 }]);
    const allocBefore = JSON.parse(JSON.stringify(state.tables.get(financeEmergencyFundAllocations)!));
    const balanceBefore = { ...state.tables.get(financeAccountBalances)![0] };

    const result = await emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: 100, recurringId: 'rec-1', transactionId: 'tx-1' });

    expect(result.data.totalAllocated).toBe(400);
    expect(state.tables.get(financeEmergencyFunds)![0].totalAllocated).toBe(400);

    // Allocation rows stay byte-identical (plan book only, decision #2).
    expect(state.tables.get(financeEmergencyFundAllocations)!).toEqual(allocBefore);

    // A single provisioning_drawdown ledger line is recorded.
    const lines = state.tables.get(financeWealthAllocations)!;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ userId: USER, pillar: 'savings', purpose: 'provisioning_drawdown', amount: -100, reserveId: 'fund-convex-2', recurringId: 'rec-1', transactionId: 'tx-1', order: 0 });

    // Two enqueues (fund update + ledger line insert), never a balance/summary write.
    expect(state.enqueued.map((e) => `${e.operation}:${e.tableName}`).sort()).toEqual(['insert:finance_wealth_allocations', 'update:finance_emergency_funds']);
    expect(state.tables.get(financeAccountBalances)![0]).toEqual(balanceBefore);
    expect(state.tables.get(financeMonthlySummaries)![0].expense).toBe(0);
  });

  it('computes the available pool net of recorded reserve withdrawals', async () => {
    // 500 in the plan book, 400 already withdrawn from the reserve → only 100 left.
    state.tables.set(financeEmergencyFunds, [provisioningFundRow({ totalAllocated: 500 })]);
    state.tables.set(financeWealthAllocations, [
      { id: 'wa-w', userId: USER, pillar: 'savings', purpose: 'reserve_withdrawal', amount: -400, reserveId: 'fund-convex-2', order: 0, createdAt: 0, updatedAt: 0, convexId: 'wa-w' },
    ]);

    await expect(emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: 150, recurringId: 'rec-1', transactionId: 'tx-1' })).rejects.toMatchObject({ code: 'reserve_drawdown_exceeds_available' });
    await expect(emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: 100, recurringId: 'rec-1', transactionId: 'tx-1' })).resolves.toMatchObject({ data: { totalAllocated: 400 } });
  });

  it('treats a repeated confirmation for the same payment as idempotent', async () => {
    state.tables.set(financeEmergencyFunds, [provisioningFundRow({ totalAllocated: 500 })]);

    await emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: 100, recurringId: 'rec-1', transactionId: 'tx-1' });
    const retry = await emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: 100, recurringId: 'rec-1', transactionId: 'tx-1' });

    expect(retry).toMatchObject({ data: { totalAllocated: 400 }, queued: false });
    expect(state.tables.get(financeWealthAllocations)).toHaveLength(1);
  });

  it('rejects a non-positive amount', async () => {
    state.tables.set(financeEmergencyFunds, [provisioningFundRow({ totalAllocated: 500 })]);
    await expect(emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: 0, recurringId: 'rec-1', transactionId: 'tx-1' })).rejects.toMatchObject({ code: 'reserve_drawdown_exceeds_available' });
    await expect(emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: -5, recurringId: 'rec-1', transactionId: 'tx-1' })).rejects.toMatchObject({ code: 'reserve_drawdown_exceeds_available' });
    expect(state.tables.get(financeEmergencyFunds)![0].totalAllocated).toBe(500);
    expect(state.tables.get(financeWealthAllocations) ?? []).toHaveLength(0);
  });

  it('rejects drawdowns on an emergency-kind reserve (wrong kind)', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow({ totalAllocated: 500 })]);
    await expect(emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 100, recurringId: 'rec-1', transactionId: 'tx-1' })).rejects.toMatchObject({ code: 'reserve_drawdown_wrong_kind', kind: 'emergency' });
    expect(state.tables.get(financeEmergencyFunds)![0].totalAllocated).toBe(500);
  });

  it('rejects a drawdown on a fund that does not belong to the caller', async () => {
    state.tables.set(financeEmergencyFunds, [provisioningFundRow({ userId: OWNER, totalAllocated: 500 })]);
    await expect(emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: 100, recurringId: 'rec-1', transactionId: 'tx-1' })).rejects.toMatchObject({ code: 'emergency_fund_not_found' });
  });

  it('rejects a drawdown on an inactive reserve', async () => {
    state.tables.set(financeEmergencyFunds, [provisioningFundRow({ isActive: false, totalAllocated: 500 })]);
    await expect(emergencyFundRepository.drawDown({ userId: USER, emergencyFundId: 'fund-convex-2' as never, amount: 100, recurringId: 'rec-1', transactionId: 'tx-1' })).rejects.toMatchObject({ code: 'emergency_fund_inactive' });
  });
});

describe('emergencyFundRepository.deactivate', () => {
  beforeEach(() => clearState());

  it('releases only the deactivated reserve slot and preserves history (multi-reserve)', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow({ totalAllocated: 500 }), provisioningFundRow({ totalAllocated: 400 })]);
    state.tables.set(financeEmergencyFundAllocations, [
      { id: 'alloc-1', userId: USER, emergencyFundId: 'fund-convex-1', accountId: 'a-local-1', amount: 500, createdAt: 100, updatedAt: 100, convexId: 'alloc-1' },
      { id: 'alloc-2', userId: USER, emergencyFundId: 'fund-convex-2', accountId: 'a-local-1', amount: 400, createdAt: 200, updatedAt: 200, convexId: 'alloc-2' },
    ]);

    const result = await emergencyFundRepository.deactivate(USER, 'fund-convex-1' as never);
    expect(result.data.isActive).toBe(false);
    expect(state.tables.get(financeEmergencyFunds)![0].isActive).toBe(false);
    // The other reserve stays active; both histories preserved.
    expect(state.tables.get(financeEmergencyFunds)![1].isActive).toBe(true);
    expect(state.tables.get(financeEmergencyFundAllocations)).toHaveLength(2);
    expect(state.enqueued).toHaveLength(1);
    expect(state.enqueued[0]).toMatchObject({ operation: 'update', tableName: 'finance_emergency_funds' });

    // The released kind slot accepts a new reserve; the occupied one does not.
    await expect(emergencyFundRepository.create({ userId: USER, name: 'Reemplazo', targetAmount: 700 })).resolves.toMatchObject({ data: { kind: 'emergency', isActive: true } });
    await expect(emergencyFundRepository.create({ userId: USER, name: 'Otra', targetAmount: 100, kind: 'provisioning' })).rejects.toMatchObject({ code: 'emergency_fund_active_exists' });
  });

  it('throws not_found when the fund does not exist', async () => {
    state.tables.set(financeEmergencyFunds, []);
    await expect(emergencyFundRepository.deactivate(USER, 'fund-convex-1' as never)).rejects.toMatchObject({ code: 'emergency_fund_not_found' });
  });
});

describe('emergencyFundRepository multi-reserve netting', () => {
  beforeEach(() => clearState());

  it('nets every active reserve allocation, so two reserves never claim the same balance', async () => {
    state.tables.set(financeEmergencyFunds, [
      baseFundRow({ totalAllocated: 400 }),
      provisioningFundRow({ totalAllocated: 400 }),
    ]);
    state.tables.set(financeEmergencyFundAllocations, [
      { id: 'alloc-1', userId: USER, emergencyFundId: 'fund-convex-1', accountId: 'a-local-1', amount: 400, createdAt: 100, updatedAt: 100, convexId: 'alloc-1' },
      { id: 'alloc-2', userId: USER, emergencyFundId: 'fund-convex-2', accountId: 'a-local-1', amount: 300, createdAt: 200, updatedAt: 200, convexId: 'alloc-2' },
      { id: 'alloc-3', userId: USER, emergencyFundId: 'fund-convex-2', accountId: 'a-local-2', amount: 100, createdAt: 201, updatedAt: 201, convexId: 'alloc-3' },
    ]);
    state.tables.set(financeAccounts, [
      accountRow('a-local-1', { initialBalance: 600 }),
      accountRow('a-local-2', { initialBalance: 600 }),
    ]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0), balanceRow('a-local-2', 0)]);

    // a-local-1: 600 − (400 + 300) → 0; a-local-2: 600 − 100 → 500.
    const capacity = await emergencyFundRepository.getSelectedAccountCapacity(USER, { scope: 'all' });
    expect(capacity).toBe(500);

    // A top-up can draw the netted capacity of either reserve but no more:
    // with the old single-fund netting, 600 would have been available on
    // a-local-1 alone (double reservation).
    await expect(emergencyFundRepository.topUp({ userId: USER, emergencyFundId: 'fund-convex-1' as never, amount: 500, selection: { scope: 'all' } })).resolves.toMatchObject({ data: { totalAllocated: 900 } });
    const rows = state.tables.get(financeEmergencyFunds)!;
    expect(rows[0].totalAllocated).toBe(900);
  });

  it('nets reserve allocations on top of goal reservations', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow({ totalAllocated: 300 })]);
    state.tables.set(financeEmergencyFundAllocations, [
      { id: 'alloc-1', userId: USER, emergencyFundId: 'fund-convex-1', accountId: 'a-local-1', amount: 300, createdAt: 100, updatedAt: 100, convexId: 'alloc-1' },
    ]);
    // A transfer whose goal allocation reserves 200 on the same account.
    state.tables.set(financeTransactions, [{
      id: 'tx-1', userId: USER, kind: 'transfer', accountId: 'a-local-1', toAccountId: 'a-local-1', amount: 200, occurredAt: 0, dayKey: '2026-07-01', createdAt: 0, updatedAt: 0, convexId: 'tx-1',
    }]);
    state.tables.set(financeWealthAllocations, [{
      id: 'wa-1', userId: USER, transactionId: 'tx-1', pillar: 'savings', purpose: 'goal', amount: 200, order: 0, createdAt: 0, updatedAt: 0, convexId: 'wa-1',
    }]);
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 1000 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0)]);

    // 1000 − 300 (reserve) − 200 (goal) = 500.
    const capacity = await emergencyFundRepository.getSelectedAccountCapacity(USER, { scope: 'all' });
    expect(capacity).toBe(500);
  });
});

describe('emergencyFundRepository.list / listAllocations / getSelectedAccountCapacity', () => {
  beforeEach(() => clearState());

  it('lists all funds for a user', async () => {
    state.tables.set(financeEmergencyFunds, [baseFundRow({ isActive: false }), baseFundRow({ id: 'fund-2', convexId: 'fund-2', targetAmount: 2000 })]);
    const funds = await emergencyFundRepository.list(USER);
    expect(funds).toHaveLength(2);
  });

  it('reads a pre-m0018 row (no kind field) as emergency kind', async () => {
    const legacyRow = { ...baseFundRow() }
    delete legacyRow.kind
    state.tables.set(financeEmergencyFunds, [legacyRow, provisioningFundRow()]);

    const funds = await emergencyFundRepository.list(USER);
    expect(funds.map((fund) => fund.kind)).toEqual(['emergency', 'provisioning']);
    expect((await emergencyFundRepository.listActive(USER)).map((fund) => fund.kind)).toEqual(['emergency', 'provisioning']);
    expect((await emergencyFundRepository.getActiveByKind(USER, 'emergency'))?.id).toBe('fund-convex-1');
    expect((await emergencyFundRepository.getActiveByKind(USER, 'provisioning'))?.id).toBe('fund-convex-2');
  });

  it('returns per-account allocations for a fund', async () => {
    state.tables.set(financeEmergencyFundAllocations, [
      { id: 'alloc-1', userId: USER, emergencyFundId: 'fund-convex-1', accountId: 'a-local-1', amount: 200, createdAt: 100, updatedAt: 100, convexId: 'alloc-1' },
      { id: 'alloc-2', userId: USER, emergencyFundId: 'fund-convex-1', accountId: 'a-local-2', amount: 100, createdAt: 200, updatedAt: 200, convexId: 'alloc-2' },
      { id: 'alloc-3', userId: OWNER, emergencyFundId: 'fund-convex-1', accountId: 'a-local-1', amount: 999, createdAt: 300, updatedAt: 300, convexId: 'alloc-3' },
    ]);
    const allocations = await emergencyFundRepository.listAllocations(USER, 'fund-convex-1' as never);
    expect(allocations).toHaveLength(2);
    expect(allocations.map((a) => a.id)).toEqual(['alloc-1', 'alloc-2']);
  });

  it('computes the selected capacity as the sum of account balances', async () => {
    state.tables.set(financeAccounts, [accountRow('a-local-1', { initialBalance: 300 }), accountRow('a-local-2', { initialBalance: 500 })]);
    state.tables.set(financeAccountBalances, [balanceRow('a-local-1', 0), balanceRow('a-local-2', 0)]);
    const capacityAll = await emergencyFundRepository.getSelectedAccountCapacity(USER, { scope: 'all' });
    expect(capacityAll).toBe(800);
    const capacitySelected = await emergencyFundRepository.getSelectedAccountCapacity(USER, { scope: 'selected', accountIds: ['a-local-1' as never] });
    expect(capacitySelected).toBe(300);
  });

  it('exposes the error class carrying a code (and an optional colliding kind)', () => {
    const err = new EmergencyFundError('emergency_fund_not_found');
    expect(err.code).toBe('emergency_fund_not_found');
    expect(err.kind).toBeUndefined();
    expect(err).toBeInstanceOf(Error);

    const kindErr = new EmergencyFundError('emergency_fund_active_exists', 'provisioning');
    expect(kindErr.code).toBe('emergency_fund_active_exists');
    expect(kindErr.kind).toBe('provisioning');
  });
});
