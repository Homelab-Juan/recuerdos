import { sql } from 'drizzle-orm'
import type { Transaction, TransactionKind } from '@/lib/types/finance'
import {
  financeAccountBalances,
  financeMonthlySummaries,
} from '@/lib/db/schema'
import type { getDb } from '@/lib/db/driver'

type DrizzleDb = Awaited<ReturnType<typeof getDb>>
type TriggerOperation = 'insert' | 'update' | 'delete'

function computeBalanceDelta(kind: TransactionKind, amount: number): number {
  switch (kind) {
    case 'income':
      return amount
    case 'expense':
      return -amount
    case 'transfer':
      return -amount
    case 'initial_balance':
      return amount
  }
}

async function applyBalanceDelta(
  db: DrizzleDb,
  accountId: string,
  delta: number,
): Promise<void> {
  const now = Date.now()
  await db
    .insert(financeAccountBalances)
    .values({ accountId, movement: delta, updatedAt: now })
    .onConflictDoUpdate({
      target: financeAccountBalances.accountId,
      set: {
        movement: sql`${financeAccountBalances.movement} + ${delta}`,
        updatedAt: now,
      },
    })
}

async function updateAccountBalance(
  db: DrizzleDb,
  operation: TriggerOperation,
  transaction: Transaction,
  previousTransaction?: Transaction,
): Promise<void> {
  if (operation === 'insert') {
    const delta = computeBalanceDelta(transaction.kind, transaction.amount)
    await applyBalanceDelta(db, transaction.accountId, delta)
  } else if (operation === 'update' && previousTransaction) {
    const oldDelta = computeBalanceDelta(
      previousTransaction.kind,
      previousTransaction.amount,
    )
    const newDelta = computeBalanceDelta(transaction.kind, transaction.amount)
    await applyBalanceDelta(db, transaction.accountId, newDelta - oldDelta)
  } else if (operation === 'delete' && previousTransaction) {
    const delta = computeBalanceDelta(
      previousTransaction.kind,
      previousTransaction.amount,
    )
    await applyBalanceDelta(db, previousTransaction.accountId, -delta)
  }
}

async function updateMonthlySummary(
  db: DrizzleDb,
  operation: TriggerOperation,
  transaction: Transaction,
  previousTransaction?: Transaction,
): Promise<void> {
  const now = Date.now()

  const sourceForReverse =
    operation === 'delete' || operation === 'update'
      ? previousTransaction
      : undefined
  const sourceForApply =
    operation === 'insert' || operation === 'update'
      ? transaction
      : undefined

  function getContribution(tx: Transaction): {
    income: number
    expense: number
    creditExpense: number
  } {
    if (tx.kind === 'income') return { income: tx.amount, expense: 0, creditExpense: 0 }
    if (tx.kind === 'expense') return { income: 0, expense: tx.amount, creditExpense: 0 }
    return { income: 0, expense: 0, creditExpense: 0 }
  }

  const changes: Array<{
    monthKey: string
    userId: string
    delta: { income: number; expense: number; creditExpense: number }
  }> = []

  if (sourceForReverse) {
    const c = getContribution(sourceForReverse)
    changes.push({
      monthKey: sourceForReverse.dayKey.substring(0, 7),
      userId: sourceForReverse.userId,
      delta: {
        income: -c.income,
        expense: -c.expense,
        creditExpense: -c.creditExpense,
      },
    })
  }

  if (sourceForApply) {
    const c = getContribution(sourceForApply)
    changes.push({
      monthKey: sourceForApply.dayKey.substring(0, 7),
      userId: sourceForApply.userId,
      delta: { income: c.income, expense: c.expense, creditExpense: c.creditExpense },
    })
  }

  for (const change of changes) {
    const id = `${change.userId}_${change.monthKey}`
    const netBalance = change.delta.income - change.delta.expense

    await db
      .insert(financeMonthlySummaries)
      .values({
        id,
        userId: change.userId,
        monthKey: change.monthKey,
        income: change.delta.income,
        expense: change.delta.expense,
        creditExpense: change.delta.creditExpense,
        netBalance,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: financeMonthlySummaries.id,
        set: {
          income: sql`${financeMonthlySummaries.income} + ${change.delta.income}`,
          expense: sql`${financeMonthlySummaries.expense} + ${change.delta.expense}`,
          creditExpense: sql`${financeMonthlySummaries.creditExpense} + ${change.delta.creditExpense}`,
          netBalance: sql`${financeMonthlySummaries.netBalance} + ${netBalance}`,
          updatedAt: now,
        },
      })
  }
}

export async function applyTransactionTriggers(
  db: DrizzleDb,
  operation: TriggerOperation,
  transaction: Transaction,
  previousTransaction?: Transaction,
): Promise<void> {
  await updateAccountBalance(db, operation, transaction, previousTransaction)
  await updateMonthlySummary(db, operation, transaction, previousTransaction)
}
