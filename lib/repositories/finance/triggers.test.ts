import { describe, expect, it } from 'vitest'
import type { Transaction } from '@/lib/types/finance'
import { computeBalanceDeltas } from './triggers'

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
