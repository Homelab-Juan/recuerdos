import { describe, expect, it } from 'vitest';
import type { Store, TransactionRow } from '@/lib/types/finance';

import { buildSpendingByHourStore } from './spendingByHourStore';

function tx(overrides: Record<string, unknown> = {}): TransactionRow {
  return {
    id: 't1',
    parentId: 't1',
    isSplitChild: false,
    occurredAt: Date.parse('2026-09-01T08:00:00Z'),
    dayKey: '2026-09-01',
    accountId: 'a1',
    amount: -10,
    kind: 'expense',
    ...overrides,
  } as TransactionRow;
}

function store(id: string, name: string): Store {
  return { id, userId: 'u1', name, createdAt: 0, updatedAt: 0 } as Store;
}

describe('buildSpendingByHourStore', () => {
  it('returns the empty projection when there are no transactions', () => {
    expect(buildSpendingByHourStore([], [store('s1', 'A')])).toEqual({
      total: 0,
      withTime: 0,
      withStore: 0,
      hours: [],
      stores: [],
      hasAny: false,
    });
  });

  it('reports real coverage counts over every read transaction', () => {
    const rows = [
      tx({ id: '1', transactionTime: '08:15' }),
      tx({ id: '2', transactionTime: '08:40' }),
      tx({ id: '3' }),
      tx({ id: '4', kind: 'income', transactionTime: '12:00' }),
    ];
    const result = buildSpendingByHourStore(rows, []);
    expect(result.total).toBe(4);
    expect(result.withTime).toBe(3);
    expect(result.withStore).toBe(0);
    expect(result.hasAny).toBe(true);
  });

  it('buckets expenses by hour from the leading HH and sums absolute amounts', () => {
    const rows = [
      tx({ id: '1', transactionTime: '08:15', amount: -10 }),
      tx({ id: '2', transactionTime: '08:40', amount: -20.5 }),
      tx({ id: '3', transactionTime: '13:05', amount: -30 }),
      tx({ id: '4', kind: 'income', transactionTime: '09:00', amount: 500 }),
    ];
    const result = buildSpendingByHourStore(rows, []);
    expect(result.hours).toEqual([
      { hour: 8, count: 2, amount: 30.5 },
      { hour: 13, count: 1, amount: 30 },
    ]);
  });

  it('inventories only hours that carry a real expense (no empty buckets)', () => {
    const rows = [tx({ id: '1', transactionTime: '08:15', amount: -10 })];
    const result = buildSpendingByHourStore(rows, []);
    expect(result.hours).toEqual([{ hour: 8, count: 1, amount: 10 }]);
  });

  it('buckets expenses by store, resolves the name, and sorts by amount desc', () => {
    const rows = [
      tx({ id: '1', storeId: 's1', amount: -12 }),
      tx({ id: '2', storeId: 's1', amount: -8 }),
      tx({ id: '3', storeId: 's2', amount: -25 }),
    ];
    const result = buildSpendingByHourStore(rows, [store('s1', 'Mercado'), store('s2', 'Panadería')]);
    expect(result.stores).toEqual([
      { storeId: 's2', name: 'Panadería', count: 1, amount: 25 },
      { storeId: 's1', name: 'Mercado', count: 2, amount: 20 },
    ]);
  });

  it('leaves the name empty for a store id with no matching store (view shows the fallback)', () => {
    const rows = [tx({ id: '1', storeId: 'sX', amount: -5 })];
    const result = buildSpendingByHourStore(rows, []);
    expect(result.stores).toEqual([{ storeId: 'sX', name: '', count: 1, amount: 5 }]);
  });
});
