import { describe, expect, it } from 'vitest'
import type { Transaction } from '@/lib/types/finance'
import { computeBalanceDeltas, accumulateDelta, emptyMonthDelta } from './triggers'

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    userId: 'u1' as any,
    accountId: 'acc-source' as any,
    toAccountId: undefined,
    amount: 100,
    kind: 'expense',
    occurredAt: Date.now(),
    dayKey: '2026-07-15',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  } as Transaction
}

function deltasFor(operation: 'insert' | 'update' | 'delete', tx: Transaction, previous?: Transaction) {
  return computeBalanceDeltas(operation, tx, previous)
}

describe('computeBalanceDeltas', () => {
  it('insert income increases account balance', () => {
    const tx = makeTx({ kind: 'income', amount: 50 })
    expect(deltasFor('insert', tx)).toEqual([
      { accountId: 'acc-source', delta: 50 },
    ])
  })

  it('insert expense decreases account balance', () => {
    const tx = makeTx({ kind: 'expense', amount: 30 })
    expect(deltasFor('insert', tx)).toEqual([
      { accountId: 'acc-source', delta: -30 },
    ])
  })

  it('insert transfer debits source and credits destination', () => {
    const tx = makeTx({
      kind: 'transfer',
      amount: 100,
      toAccountId: 'acc-dest' as any,
    })
    expect(deltasFor('insert', tx)).toEqual([
      { accountId: 'acc-source', delta: -100 },
      { accountId: 'acc-dest', delta: 100 },
    ])
  })

  it('update transfer changes both source and destination', () => {
    const previous = makeTx({
      kind: 'transfer',
      amount: 50,
      toAccountId: 'acc-dest' as any,
    })
    const updated = makeTx({
      kind: 'transfer',
      amount: 75,
      toAccountId: 'acc-dest' as any,
    })
    expect(deltasFor('update', updated, previous)).toEqual([
      { accountId: 'acc-source', delta: -25 },
      { accountId: 'acc-dest', delta: -50 },
      { accountId: 'acc-dest', delta: 75 },
    ])
  })

  it('delete transfer reverses both accounts', () => {
    const tx = makeTx({
      kind: 'transfer',
      amount: 40,
      toAccountId: 'acc-dest' as any,
    })
    expect(deltasFor('delete', tx, tx)).toEqual([
      { accountId: 'acc-source', delta: 40 },
      { accountId: 'acc-dest', delta: -40 },
    ])
  })

  it('update from expense to transfer updates both source and destination', () => {
    const previous = makeTx({ kind: 'expense', amount: 60 })
    const updated = makeTx({
      kind: 'transfer',
      amount: 60,
      toAccountId: 'acc-dest' as any,
    })
    expect(deltasFor('update', updated, previous)).toEqual([
      { accountId: 'acc-source', delta: 0 },
      { accountId: 'acc-dest', delta: 60 },
    ])
  })

  it('update transfer destination reverts old destination and applies new one', () => {
    const previous = makeTx({
      kind: 'transfer',
      amount: 20,
      toAccountId: 'acc-dest-a' as any,
    })
    const updated = makeTx({
      kind: 'transfer',
      amount: 20,
      toAccountId: 'acc-dest-b' as any,
    })
    expect(deltasFor('update', updated, previous)).toEqual([
      { accountId: 'acc-source', delta: 0 },
      { accountId: 'acc-dest-a', delta: -20 },
      { accountId: 'acc-dest-b', delta: 20 },
    ])
  })

  it('update with changed source account reverts old source and applies new source', () => {
    const previous = makeTx({
      kind: 'transfer',
      amount: 20,
      toAccountId: 'acc-dest-a' as any,
    })
    const updated = makeTx({
      kind: 'transfer',
      amount: 20,
      accountId: 'acc-source-b' as any,
      toAccountId: 'acc-dest-a' as any,
    })
    expect(deltasFor('update', updated, previous)).toEqual([
      { accountId: 'acc-source', delta: 20 },
      { accountId: 'acc-source-b', delta: -20 },
      { accountId: 'acc-dest-a', delta: -20 },
      { accountId: 'acc-dest-a', delta: 20 },
    ])
  })
})

describe('accumulateDelta', () => {
  it('income increases income', () => {
    const delta = emptyMonthDelta('u1', '2026-07')
    const tx = makeTx({ kind: 'income', amount: 100, categoryId: 'cat-1' as any })
    accumulateDelta(delta, tx, 1, new Set())
    expect(delta.income).toBe(100)
    expect(delta.expense).toBe(0)
    expect(delta.creditExpense).toBe(0)
  })

  it('expense on checking account increases expense but not creditExpense', () => {
    const delta = emptyMonthDelta('u1', '2026-07')
    const tx = makeTx({ kind: 'expense', amount: 50, categoryId: 'cat-1' as any })
    accumulateDelta(delta, tx, 1, new Set())
    expect(delta.expense).toBe(50)
    expect(delta.creditExpense).toBe(0)
  })

  it('expense on credit account increases creditExpense', () => {
    const delta = emptyMonthDelta('u1', '2026-07')
    const tx = makeTx({
      kind: 'expense',
      amount: 50,
      categoryId: 'cat-1' as any,
    })
    accumulateDelta(delta, tx, 1, new Set(['acc-source']))
    expect(delta.expense).toBe(50)
    expect(delta.creditExpense).toBe(50)
  })

  it('excludeFromBudget transaction does not affect category totals', () => {
    const delta = emptyMonthDelta('u1', '2026-07')
    const tx = makeTx({
      kind: 'expense',
      amount: 50,
      categoryId: 'cat-1' as any,
      excludeFromBudget: true,
    })
    accumulateDelta(delta, tx, 1, new Set())
    expect(delta.expense).toBe(0)
    expect(delta.categoryTotals).toEqual({})
  })

  it('transfer updates account movements for both source and destination', () => {
    const delta = emptyMonthDelta('u1', '2026-07')
    const tx = makeTx({
      kind: 'transfer',
      amount: 100,
      toAccountId: 'acc-dest' as any,
    })
    accumulateDelta(delta, tx, 1, new Set())
    expect(delta.accountMovements).toEqual({
      'acc-source': { totalIn: 0, totalOut: 100 },
      'acc-dest': { totalIn: 100, totalOut: 0 },
    })
  })

  it('monthly summary totals match expected values for a known transaction set', () => {
    const delta = emptyMonthDelta('u1', '2026-07')
    const txs = [
      makeTx({ kind: 'income', amount: 1000 }),
      makeTx({ kind: 'expense', amount: 200, categoryId: 'cat-1' as any }),
      makeTx({
        kind: 'expense',
        amount: 100,
        categoryId: 'cat-2' as any,
      }),
      makeTx({
        kind: 'transfer',
        amount: 300,
        toAccountId: 'acc-dest' as any,
      }),
    ]
    for (const tx of txs) {
      accumulateDelta(delta, tx, 1, new Set())
    }
    expect(delta.income).toBe(1000)
    expect(delta.expense).toBe(300)
    expect(delta.income - delta.expense).toBe(700)
    expect(delta.categoryTotals).toEqual({
      'cat-1': 200,
      'cat-2': 100,
    })
  })
})
