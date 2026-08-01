import { eq, sql, inArray, and } from 'drizzle-orm'
import type { Transaction, TransactionKind } from '@/lib/types/finance'
import {
  financeAccountBalances,
  financeAccounts,
  financeMonthlySummaries,
  financeTransactions,
} from '@/lib/db/schema'
import type { getDb } from '@/lib/db/driver'

type DrizzleDb = Awaited<ReturnType<typeof getDb>>
type TriggerOperation = 'insert' | 'update' | 'delete'

function computeBalanceDelta(kind: TransactionKind, amount: number, accountType?: string): number {
  if (kind === 'initial_balance') {
    if (accountType === 'credit') return -amount
    return amount
  }
  switch (kind) {
    case 'income':
      return amount
    case 'expense':
      return -amount
    case 'transfer':
      return -amount
  }
  return 0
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

type BalanceDelta = { accountId: string; delta: number }

export function computeRebuildBalanceDeltas(
  transaction: {
    accountId: string
    toAccountId?: string
    amount: number
    kind: TransactionKind
  },
  accountType?: string,
): BalanceDelta[] {
  const delta = computeBalanceDelta(transaction.kind, transaction.amount, accountType)
  const result: BalanceDelta[] = [{ accountId: transaction.accountId, delta }]
  if (transaction.kind === 'transfer' && transaction.toAccountId) {
    result.push({ accountId: transaction.toAccountId, delta: transaction.amount })
  }
  return result
}

export function computeBalanceDeltas(
  operation: TriggerOperation,
  transaction: Transaction,
  previousTransaction?: Transaction,
  accountType?: string,
): BalanceDelta[] {
  if (operation === 'insert') {
    const delta = computeBalanceDelta(transaction.kind, transaction.amount, accountType)
    const result: BalanceDelta[] = [{ accountId: transaction.accountId, delta }]
    if (transaction.toAccountId) {
      result.push({ accountId: transaction.toAccountId, delta: -delta })
    }
    return result
  }

  if (operation === 'update' && previousTransaction) {
    const oldDelta = computeBalanceDelta(
      previousTransaction.kind,
      previousTransaction.amount,
      accountType,
    )
    const newDelta = computeBalanceDelta(transaction.kind, transaction.amount, accountType)
    const result: BalanceDelta[] = []

    if (previousTransaction.accountId === transaction.accountId) {
      result.push({ accountId: transaction.accountId, delta: newDelta - oldDelta })
    } else {
      result.push({ accountId: previousTransaction.accountId, delta: -oldDelta })
      result.push({ accountId: transaction.accountId, delta: newDelta })
    }

    if (previousTransaction.toAccountId) {
      result.push({
        accountId: previousTransaction.toAccountId,
        delta: oldDelta,
      })
    }
    if (transaction.toAccountId) {
      result.push({
        accountId: transaction.toAccountId,
        delta: -newDelta,
      })
    }
    return result
  }

  if (operation === 'delete' && previousTransaction) {
    const delta = computeBalanceDelta(
      previousTransaction.kind,
      previousTransaction.amount,
      accountType,
    )
    const result: BalanceDelta[] = [
      { accountId: previousTransaction.accountId, delta: -delta },
    ]
    if (previousTransaction.toAccountId) {
      result.push({ accountId: previousTransaction.toAccountId, delta })
    }
    return result
  }

  return []
}

async function updateAccountBalance(
  db: DrizzleDb,
  operation: TriggerOperation,
  transaction: Transaction,
  previousTransaction?: Transaction,
): Promise<void> {
  const account = await db
    .select({ type: financeAccounts.type })
    .from(financeAccounts)
    .where(eq(financeAccounts.convexId, transaction.accountId))
    .get()
  const accountType = account?.type
  const deltas = computeBalanceDeltas(operation, transaction, previousTransaction, accountType)
  for (const { accountId, delta } of deltas) {
    await applyBalanceDelta(db, accountId, delta)
  }
}

type MonthDelta = {
  monthKey: string
  userId: string
  income: number
  expense: number
  creditExpense: number
  categoryTotals: Record<string, number>
  accountMovements: Record<string, { totalIn: number; totalOut: number }>
  loanPayments: Map<string, number>
  savingContributions: Map<string, number>
  recurringTransactions: Map<string, number>
}

function computeCategoryTotalsDelta(
  tx: Transaction,
  sign: 1 | -1,
): Record<string, number> {
  if (tx.excludeFromBudget) return {}
  if ((tx.kind === 'income' || tx.kind === 'expense') && tx.categoryId) {
    return { [tx.categoryId]: sign * tx.amount }
  }
  return {}
}

function computeAccountMovementsDelta(
  tx: Transaction,
  sign: 1 | -1,
  creditAccountIds?: Set<string>,
): Record<string, { totalIn: number; totalOut: number }> {
  if (tx.excludeFromBudget) return {}
  const amount = sign * tx.amount
  if (tx.kind === 'income') {
    return { [tx.accountId]: { totalIn: amount, totalOut: 0 } }
  }
  if (tx.kind === 'initial_balance') {
    if (creditAccountIds?.has(tx.accountId)) {
      return { [tx.accountId]: { totalIn: 0, totalOut: amount } }
    }
    return { [tx.accountId]: { totalIn: amount, totalOut: 0 } }
  }
  if (tx.kind === 'expense') {
    return { [tx.accountId]: { totalIn: 0, totalOut: amount } }
  }
  if (tx.kind === 'transfer') {
    const result: Record<string, { totalIn: number; totalOut: number }> = {
      [tx.accountId]: { totalIn: 0, totalOut: amount },
    }
    if (tx.toAccountId) {
      result[tx.toAccountId] = { totalIn: amount, totalOut: 0 }
    }
    return result
  }
  return {}
}

function computeLoanPaymentsDelta(
  tx: Transaction,
  sign: 1 | -1,
): Map<string, number> {
  const result = new Map<string, number>()
  if (tx.excludeFromBudget) return result
  if (
    tx.kind === 'expense' &&
    tx.loanId &&
    tx.splitStatus !== 'draft'
  ) {
    result.set(tx.loanId, sign * tx.amount)
  }
  return result
}

function computeSavingContributionsDelta(
  tx: Transaction,
  sign: 1 | -1,
): Map<string, number> {
  const result = new Map<string, number>()
  if (tx.excludeFromBudget) return result
  if (
    tx.kind === 'expense' &&
    tx.savingId &&
    tx.isSplit !== true &&
    tx.splitStatus !== 'draft'
  ) {
    result.set(tx.savingId, sign * tx.amount)
  }
  return result
}

function computeRecurringTransactionsDelta(
  tx: Transaction,
  sign: 1 | -1,
): Map<string, number> {
  const result = new Map<string, number>()
  if (tx.excludeFromBudget) return result
  if (tx.recurringId) {
    result.set(tx.recurringId, sign * tx.amount)
  }
  return result
}

export function accumulateDelta(
  target: MonthDelta,
  source: Transaction,
  sign: 1 | -1,
  creditAccountIds: Set<string>,
): void {
  if (source.excludeFromBudget) return

  const amount = sign * source.amount

  if (source.kind === 'income') {
    target.income += amount
  } else if (source.kind === 'expense') {
    target.expense += amount
    if (creditAccountIds.has(source.accountId)) {
      target.creditExpense += amount
    }
  }

  const catDelta = computeCategoryTotalsDelta(source, sign)
  for (const [catId, d] of Object.entries(catDelta)) {
    target.categoryTotals[catId] = (target.categoryTotals[catId] ?? 0) + d
  }

  const accDelta = computeAccountMovementsDelta(source, sign, creditAccountIds)
  for (const [accId, mov] of Object.entries(accDelta)) {
    const current = target.accountMovements[accId] ?? { totalIn: 0, totalOut: 0 }
    target.accountMovements[accId] = {
      totalIn: current.totalIn + mov.totalIn,
      totalOut: current.totalOut + mov.totalOut,
    }
  }

  const loanDelta = computeLoanPaymentsDelta(source, sign)
  for (const [loanId, amt] of loanDelta) {
    target.loanPayments.set(loanId, (target.loanPayments.get(loanId) ?? 0) + amt)
  }

  const savingDelta = computeSavingContributionsDelta(source, sign)
  for (const [savingId, amt] of savingDelta) {
    target.savingContributions.set(savingId, (target.savingContributions.get(savingId) ?? 0) + amt)
  }

  const recurringDelta = computeRecurringTransactionsDelta(source, sign)
  for (const [recurringId, amt] of recurringDelta) {
    target.recurringTransactions.set(recurringId, (target.recurringTransactions.get(recurringId) ?? 0) + amt)
  }
}

export function emptyMonthDelta(userId: string, monthKey: string): MonthDelta {
  return {
    monthKey,
    userId,
    income: 0,
    expense: 0,
    creditExpense: 0,
    categoryTotals: {},
    accountMovements: {},
    loanPayments: new Map(),
    savingContributions: new Map(),
    recurringTransactions: new Map(),
  }
}

async function loadCreditAccountIds(
  db: DrizzleDb,
  accountIds: string[],
): Promise<Set<string>> {
  const uniqueIds = [...new Set(accountIds.filter(Boolean))]
  if (uniqueIds.length === 0) return new Set()
  const rows = await db
    .select({ convexId: financeAccounts.convexId })
    .from(financeAccounts)
    .where(and(eq(financeAccounts.type, 'credit'), inArray(financeAccounts.convexId, uniqueIds)))
    .all()
  return new Set(rows.map((r) => r.convexId).filter((id): id is string => id !== null && id !== undefined))
}

function applyDeltasToArr<T extends { amount: number }>(
  arr: T[],
  idKey: keyof T,
  deltas: Map<string, number>,
): T[] {
  const result = [...arr]
  for (const [id, delta] of deltas) {
    const idx = result.findIndex((item) => String(item[idKey]) === id)
    if (idx >= 0) {
      const newAmt = result[idx].amount + delta
      if (Math.abs(newAmt) < 0.001) {
        result.splice(idx, 1)
      } else {
        result[idx] = { ...result[idx], amount: newAmt }
      }
    } else if (Math.abs(delta) >= 0.001) {
      result.push({ [idKey]: id, amount: delta } as unknown as T)
    }
  }
  return result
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

  const relevantAccountIds = [
    transaction.accountId,
    transaction.toAccountId,
    previousTransaction?.accountId,
    previousTransaction?.toAccountId,
  ].filter(Boolean) as string[]
  const creditAccountIds = await loadCreditAccountIds(db, relevantAccountIds)

  const monthDeltas = new Map<string, MonthDelta>()

  function addToMonth(source: Transaction, sign: 1 | -1) {
    const monthKey = source.dayKey.substring(0, 7)
    if (!monthDeltas.has(monthKey)) {
      monthDeltas.set(monthKey, emptyMonthDelta(source.userId, monthKey))
    }
    accumulateDelta(monthDeltas.get(monthKey)!, source, sign, creditAccountIds)
  }

  if (sourceForReverse) addToMonth(sourceForReverse, -1)
  if (sourceForApply) addToMonth(sourceForApply, 1)

  for (const [monthKey, delta] of monthDeltas) {
    const id = `${delta.userId}_${monthKey}`
    const netBalance = delta.income - delta.expense

    const existing = await db
      .select()
      .from(financeMonthlySummaries)
      .where(eq(financeMonthlySummaries.id, id))
      .get()

    function nullToRecord<V>(
      val: unknown,
    ): Record<string, V> {
      return (val ?? {}) as Record<string, V>
    }
    function nullToArr<T>(
      val: unknown,
    ): T[] {
      return (val ?? []) as T[]
    }

    const catTotals = nullToRecord<number>(existing?.categoryTotals)
    for (const [catId, d] of Object.entries(delta.categoryTotals)) {
      const newVal = (catTotals[catId] ?? 0) + d
      if (Math.abs(newVal) < 0.001) {
        delete catTotals[catId]
      } else {
        catTotals[catId] = newVal
      }
    }

    const accMovements = nullToRecord<{ totalIn: number; totalOut: number }>(
      existing?.accountMovements,
    )
    for (const [accId, mov] of Object.entries(delta.accountMovements)) {
      const current = accMovements[accId] ?? { totalIn: 0, totalOut: 0 }
      accMovements[accId] = {
        totalIn: current.totalIn + mov.totalIn,
        totalOut: current.totalOut + mov.totalOut,
      }
    }

    const loanArr = applyDeltasToArr(
      nullToArr<{ loanId: string; amount: number }>(existing?.loanPayments),
      'loanId' as const,
      delta.loanPayments,
    )

    const savArr = applyDeltasToArr(
      nullToArr<{ savingId: string; amount: number }>(existing?.savingContributions),
      'savingId' as const,
      delta.savingContributions,
    )

    const recArr = applyDeltasToArr(
      nullToArr<{ recurringId: string; amount: number }>(
        existing?.recurringTransactions,
      ),
      'recurringId' as const,
      delta.recurringTransactions,
    )

    await db
      .insert(financeMonthlySummaries)
      .values({
        id,
        userId: delta.userId,
        monthKey,
        income: delta.income,
        expense: delta.expense,
        creditExpense: delta.creditExpense,
        netBalance,
        categoryTotals: catTotals,
        accountMovements: accMovements,
        loanPayments: loanArr,
        savingContributions: savArr,
        recurringTransactions: recArr,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: financeMonthlySummaries.id,
        set: {
          income: sql`${financeMonthlySummaries.income} + ${delta.income}`,
          expense: sql`${financeMonthlySummaries.expense} + ${delta.expense}`,
          creditExpense: sql`${financeMonthlySummaries.creditExpense} + ${delta.creditExpense}`,
          netBalance: sql`${financeMonthlySummaries.netBalance} + ${netBalance}`,
          categoryTotals: catTotals,
          accountMovements: accMovements,
          loanPayments: loanArr,
          savingContributions: savArr,
          recurringTransactions: recArr,
          updatedAt: now,
        },
      })
  }
}

export async function rebuildFinanceAccountBalances(db: DrizzleDb): Promise<void> {
  const [txs, accounts] = await Promise.all([
    db.select().from(financeTransactions).all(),
    db.select({ convexId: financeAccounts.convexId, type: financeAccounts.type })
      .from(financeAccounts).all(),
  ])

  const accountTypeMap = new Map<string, string>()
  for (const acct of accounts) {
    if (acct.convexId) accountTypeMap.set(acct.convexId, acct.type)
  }

  const movements = new Map<string, number>()
  for (const tx of txs) {
    const acctType = accountTypeMap.get(tx.accountId)
    const deltas = computeRebuildBalanceDeltas({
      accountId: tx.accountId,
      toAccountId: tx.toAccountId ?? undefined,
      amount: tx.amount,
      kind: tx.kind as TransactionKind,
    }, acctType)
    for (const { accountId, delta } of deltas) {
      const current = movements.get(accountId) ?? 0
      movements.set(accountId, current + delta)
    }
  }

  const now = Date.now()
  await db.delete(financeAccountBalances)

  for (const [accountId, movement] of movements) {
    await db.insert(financeAccountBalances).values({ accountId, movement, updatedAt: now })
  }
}

export async function rebuildFinanceMonthlySummaries(db: DrizzleDb): Promise<void> {
  const [txs, accounts] = await Promise.all([
    db.select().from(financeTransactions).all(),
    db
      .select({ convexId: financeAccounts.convexId, type: financeAccounts.type })
      .from(financeAccounts)
      .all(),
  ])

  const creditAccountIds = new Set(
    accounts
      .filter((a) => a.type === 'credit')
      .map((a) => a.convexId)
      .filter((id): id is string => id !== null && id !== undefined),
  )

  const monthDeltas = new Map<string, MonthDelta>()
  for (const tx of txs) {
    const monthKey = tx.dayKey.substring(0, 7)
    if (!monthDeltas.has(monthKey)) {
      monthDeltas.set(monthKey, emptyMonthDelta(tx.userId, monthKey))
    }
    accumulateDelta(monthDeltas.get(monthKey)!, tx as unknown as Transaction, 1, creditAccountIds)
  }

  const now = Date.now()
  await db.delete(financeMonthlySummaries)

  for (const delta of monthDeltas.values()) {
    const id = `${delta.userId}_${delta.monthKey}`
    await db.insert(financeMonthlySummaries).values({
      id,
      userId: delta.userId,
      monthKey: delta.monthKey,
      income: delta.income,
      expense: delta.expense,
      creditExpense: delta.creditExpense,
      netBalance: delta.income - delta.expense,
      categoryTotals: delta.categoryTotals,
      accountMovements: delta.accountMovements,
      loanPayments: [...delta.loanPayments].map(([loanId, amount]) => ({ loanId, amount })),
      savingContributions: [...delta.savingContributions].map(([savingId, amount]) => ({ savingId, amount })),
      recurringTransactions: [...delta.recurringTransactions].map(([recurringId, amount]) => ({ recurringId, amount })),
      updatedAt: now,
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
