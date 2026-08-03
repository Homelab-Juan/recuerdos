import { describe, expect, it } from 'vitest';
import {
  computeBalanceDeltas,
  computeRebuildBalanceDeltas,
  accumulateDelta,
  emptyMonthDelta,
} from './triggers';
import type { Transaction } from '@/lib/types/finance';

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    userId: 'user1' as Transaction['userId'],
    accountId: 'acc1' as Transaction['accountId'],
    amount: 100,
    kind: 'expense',
    dayKey: '2024-07-15',
    occurredAt: Date.now(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  } as Transaction;
}

describe('computeBalanceDeltas', () => {
  it('inserts a transfer: debits source and credits destination', () => {
    const tx = makeTx({ kind: 'transfer', toAccountId: 'acc2' as Transaction['accountId'] });
    const deltas = computeBalanceDeltas('insert', tx);

    expect(deltas).toEqual([
      { accountId: 'acc1', delta: -100 },
      { accountId: 'acc2', delta: 100 },
    ]);
  });

  it('updates a transfer amount: adjusts both accounts', () => {
    const prevTx = makeTx({
      kind: 'transfer',
      toAccountId: 'acc2' as Transaction['accountId'],
      amount: 100,
    });
    const newTx = makeTx({
      kind: 'transfer',
      toAccountId: 'acc2' as Transaction['accountId'],
      amount: 150,
    });
    const deltas = computeBalanceDeltas('update', newTx, prevTx);

    const netByAccount = deltas.reduce((acc, { accountId, delta }) => {
      acc.set(accountId, (acc.get(accountId) ?? 0) + delta);
      return acc;
    }, new Map<string, number>());

    expect(netByAccount.get('acc1')).toBe(-50);
    expect(netByAccount.get('acc2')).toBe(50);
  });

  it('updates from expense to transfer: creates destination credit', () => {
    const prevTx = makeTx({ kind: 'expense' });
    const newTx = makeTx({
      kind: 'transfer',
      toAccountId: 'acc2' as Transaction['accountId'],
    });
    const deltas = computeBalanceDeltas('update', newTx, prevTx);

    expect(deltas).toContainEqual({ accountId: 'acc1', delta: 0 });
    expect(deltas).toContainEqual({ accountId: 'acc2', delta: 100 });
  });

  it('deletes a transfer: reverses both accounts movements', () => {
    const prevTx = makeTx({
      kind: 'transfer',
      toAccountId: 'acc2' as Transaction['accountId'],
      amount: 90,
    });
    const deltas = computeBalanceDeltas('delete', makeTx({}), prevTx);

    expect(deltas).toEqual([
      { accountId: 'acc1', delta: 90 },
      { accountId: 'acc2', delta: -90 },
    ]);
  });

  it('inserts income and expense: updates a single account', () => {
    const incomeDeltas = computeBalanceDeltas('insert', makeTx({ kind: 'income', amount: 200 }));
    expect(incomeDeltas).toEqual([{ accountId: 'acc1', delta: 200 }]);

    const expenseDeltas = computeBalanceDeltas('insert', makeTx({ kind: 'expense', amount: 50 }));
    expect(expenseDeltas).toEqual([{ accountId: 'acc1', delta: -50 }]);
  });
});

describe('computeRebuildBalanceDeltas', () => {
  it('includes the destination credit when rebuilding a transfer', () => {
    const deltas = computeRebuildBalanceDeltas({
      accountId: 'acc1',
      toAccountId: 'acc2',
      amount: 1200,
      kind: 'transfer',
    });

    expect(deltas).toEqual([
      { accountId: 'acc1', delta: -1200 },
      { accountId: 'acc2', delta: 1200 },
    ]);
  });
});

describe('credit-card payment balance rule', () => {
  it('inserting an auto payment debits checking and credits the card', () => {
    const tx = makeTx({
      accountId: 'checking' as Transaction['accountId'],
      creditCardPaymentCreditAccountId: 'card' as Transaction['accountId'],
      amount: 1514.7,
    });
    const deltas = computeBalanceDeltas('insert', tx);

    expect(deltas).toEqual([
      { accountId: 'checking', delta: -1514.7 },
      { accountId: 'card', delta: 1514.7 },
    ]);
  });

  it('deleting an auto payment reverses both sides', () => {
    const tx = makeTx({
      accountId: 'checking' as Transaction['accountId'],
      creditCardPaymentCreditAccountId: 'card' as Transaction['accountId'],
      amount: 500,
    });
    const deltas = computeBalanceDeltas('delete', tx, tx);

    expect(deltas).toEqual([
      { accountId: 'checking', delta: 500 },
      { accountId: 'card', delta: -500 },
    ]);
  });

  it('rebuild derives the credit-side effect from the payment tx', () => {
    const deltas = computeRebuildBalanceDeltas({
      accountId: 'checking',
      amount: 1514.7,
      kind: 'expense',
      creditCardPaymentCreditAccountId: 'card',
    }, 'checking');

    expect(deltas).toEqual([
      { accountId: 'checking', delta: -1514.7 },
      { accountId: 'card', delta: 1514.7 },
    ]);
  });
});

describe('accumulateDelta', () => {
  it('records transfer inflows and outflows for account movements', () => {
    const target = emptyMonthDelta('user1', '2024-07');
    const tx = makeTx({
      kind: 'transfer',
      toAccountId: 'acc2' as Transaction['accountId'],
      amount: 100,
    });

    accumulateDelta(target, tx, 1, new Set());

    expect(target.accountMovements.acc1).toEqual({ totalIn: 0, totalOut: 100 });
    expect(target.accountMovements.acc2).toEqual({ totalIn: 100, totalOut: 0 });
    expect(target.income).toBe(0);
    expect(target.expense).toBe(0);
  });

  it('records income and expense in monthly totals', () => {
    const target = emptyMonthDelta('user1', '2024-07');
    accumulateDelta(target, makeTx({ kind: 'income', amount: 200 }), 1, new Set());
    accumulateDelta(target, makeTx({ kind: 'expense', amount: 50 }), 1, new Set());

    expect(target.income).toBe(200);
    expect(target.expense).toBe(50);
  });

  it('excludes transactions marked excludeFromBudget', () => {
    const target = emptyMonthDelta('user1', '2024-07');
    const tx = makeTx({ kind: 'expense', amount: 75, excludeFromBudget: true });
    accumulateDelta(target, tx, 1, new Set());

    expect(target.expense).toBe(0);
    expect(target.accountMovements.acc1).toBeUndefined();
  });
});
