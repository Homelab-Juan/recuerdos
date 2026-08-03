import { eq, sql, inArray, and } from 'drizzle-orm'
import type { Transaction, TransactionKind } from '@/lib/types/finance'
import {
  financeAccountBalances,
  financeAccounts,
  financeMonthlySummaries,
  financeRecurring,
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
    creditCardPaymentCreditAccountId?: string
  },
  accountType?: string,
): BalanceDelta[] {
  const delta = computeBalanceDelta(transaction.kind, transaction.amount, accountType)
  const result: BalanceDelta[] = [{ accountId: transaction.accountId, delta }]
  if (transaction.kind === 'transfer' && transaction.toAccountId) {
    result.push({ accountId: transaction.toAccountId, delta: transaction.amount })
  }
  // An auto-generated credit-card payment debits the checking account (the
  // tx's own delta above) AND credits the card account, reducing its debt.
  // Mirrors the server-side `adjustCreditAccountBalance` in closePendingCycle,
  // which finance_account_balances never syncs down — so the rebuild must
  // derive the credit-side effect from the payment tx itself.
  if (transaction.creditCardPaymentCreditAccountId) {
    result.push({
      accountId: transaction.creditCardPaymentCreditAccountId,
      delta: transaction.amount,
    })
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
    if (transaction.creditCardPaymentCreditAccountId) {
      result.push({
        accountId: transaction.creditCardPaymentCreditAccountId,
        delta: transaction.amount,
      })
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
    if (previousTransaction.creditCardPaymentCreditAccountId) {
      result.push({
        accountId: previousTransaction.creditCardPaymentCreditAccountId,
        delta: -previousTransaction.amount,
      })
    }
    if (transaction.creditCardPaymentCreditAccountId) {
      result.push({
        accountId: transaction.creditCardPaymentCreditAccountId,
        delta: transaction.amount,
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
    if (previousTransaction.creditCardPaymentCreditAccountId) {
      result.push({
        accountId: previousTransaction.creditCardPaymentCreditAccountId,
        delta: -previousTransaction.amount,
      })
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
      creditCardPaymentCreditAccountId: tx.creditCardPaymentCreditAccountId ?? undefined,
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
  txConvexId?: string,
): Promise<void> {
  await updateAccountBalance(db, operation, transaction, previousTransaction)
  await updateMonthlySummary(db, operation, transaction, previousTransaction)
  await applyTransactionToCreditCardCycles(
    db,
    operation,
    transaction,
    previousTransaction,
    txConvexId,
  )
}

// ── Credit-card billing-cycle accumulation (Finding #12 case 1) ──────────────
//
// Local port of `convex/finance/cycleAccumulation.ts`
// `applyTransactionToCreditCardCycle`. The Convex helper patches the credit
// cycle's `amount` on `finance_recurring` when a transaction is written on a
// credit account. Before this fix the local SQLite write path only updated
// `finance_account_balances` and `finance_monthly_summaries`, leaving the
// local open-cycle amount stale. The math below mirrors the Convex branches:
//
//   (a)  tx.dayKey inside the genuinely current open cycle  → patch the cycle
//        amount in place (+/- sign * tx.amount).
//   (b)  tx.dayKey inside a closed/reopened cycle (late tx) → patch the cycle
//        amount, patch the auto-generated payment transaction (looked up by
//        (recurringId=cycle.convexId, dayKey=cycleEndDayKey)) and adjust the
//        credit-side balance; the cycle ends "closed" (the "reopened" transient
//        is never observed).
//   (b') tx.dayKey inside a pending_payment cycle (Phase D) → patch the cycle
//        amount, defensively patch the payment tx if it exists.
//   (c)  no known cycle contains the dayKey → flag the tx
//        `cycleAttributionStatus = "unattributed"`.
//
// The local port differs from the Convex original in two deliberate ways:
//   • `patch-cycle` for branch (b) emits the final status ("closed") directly
//     instead of the reopened→closed two-step, because the intermediate state
//     is never observable.
//   • The `cycleAttributionStatus` flag is derived from the pre-write
//     `previousTransaction` (the best local approximation of the Convex
//     re-read of the current doc), and flag ops are skipped on delete (the row
//     is already gone). A non-credit account or an account with no credit-card
//     recurring rows produces no ops at all.

type CreditCycleRow = {
  id: number
  convexId: string | null
  amount: number
  cycleStatus: string | null
  cycleStartDayKey: string | null
  cycleEndDayKey: string | null
}

type CyclePaymentTx = {
  id: number
  recurringId: string | null
  dayKey: string | null
  amount: number
  creditCardPaymentCreditAccountId: string | null
}

export type CycleAccumulationOp =
  | { type: 'patch-cycle'; cycleId: number; amount: number; cycleStatus?: string }
  | { type: 'patch-tx-amount'; txId: number; amount: number }
  | { type: 'patch-tx-flag'; txConvexId: string; cycleAttributionStatus: 'unattributed' | null }
  | { type: 'adjust-credit-balance'; creditAccountId: string; delta: number }

function isDayKeyInCycleRange(
  dayKey: string,
  start: string | null,
  end: string | null,
): boolean {
  return start !== null && end !== null && dayKey >= start && dayKey < end
}

function findCyclePaymentTx(
  paymentTxs: CyclePaymentTx[],
  cycle: CreditCycleRow,
): CyclePaymentTx | undefined {
  return paymentTxs.find(
    (p) =>
      p.recurringId !== null &&
      p.recurringId === cycle.convexId &&
      p.dayKey === cycle.cycleEndDayKey,
  )
}

/**
 * Pure computation mirroring `applyTransactionToCreditCardCycle`. Given the
 * account type, the credit account's cycle rows, and the auto-generated
 * payment transactions for those cycles, returns the list of local DB
 * operations that keep the cycle accumulation in sync. Returns `[]` for any
 * non-credit account (regression guard: non-credit transactions must never
 * touch billing-cycle fields).
 */
export function computeCycleAccumulationOps(
  tx: Pick<
    Transaction,
    'accountId' | 'amount' | 'kind' | 'dayKey' | 'cycleAttributionStatus'
  >,
  accountType: string | undefined,
  cycles: CreditCycleRow[],
  paymentTxs: CyclePaymentTx[],
  sign: 1 | -1,
  txConvexId: string,
): CycleAccumulationOp[] {
  if (accountType !== 'credit') return []
  if (tx.amount <= 0) return []

  const currentFlag = tx.cycleAttributionStatus
  const isCycleKind = tx.kind === 'expense' || tx.kind === 'initial_balance'

  // ── Branch (a): genuinely current open cycle contains the dayKey ──────
  const openCycle = cycles.find(
    (c) =>
      c.cycleStatus === 'open' &&
      isDayKeyInCycleRange(tx.dayKey, c.cycleStartDayKey, c.cycleEndDayKey),
  )
  if (openCycle) {
    if (!isCycleKind) return []
    const ops: CycleAccumulationOp[] = [
      { type: 'patch-cycle', cycleId: openCycle.id, amount: openCycle.amount + sign * tx.amount },
    ]
    if (currentFlag === 'unattributed') {
      ops.push({ type: 'patch-tx-flag', txConvexId, cycleAttributionStatus: null })
    }
    return ops
  }

  if (!isCycleKind) return []

  // ── Branch (b): closed/reopened cycle contains the dayKey (late tx) ──
  const closedCycle = cycles.find(
    (c) =>
      (c.cycleStatus === 'closed' || c.cycleStatus === 'reopened') &&
      isDayKeyInCycleRange(tx.dayKey, c.cycleStartDayKey, c.cycleEndDayKey),
  )
  if (closedCycle) {
    const ops: CycleAccumulationOp[] = [
      {
        type: 'patch-cycle',
        cycleId: closedCycle.id,
        amount: closedCycle.amount + sign * tx.amount,
        cycleStatus: 'closed',
      },
    ]
    const paymentTx = findCyclePaymentTx(paymentTxs, closedCycle)
    if (paymentTx) {
      ops.push({ type: 'patch-tx-amount', txId: paymentTx.id, amount: paymentTx.amount + sign * tx.amount })
      if (paymentTx.creditCardPaymentCreditAccountId) {
        ops.push({
          type: 'adjust-credit-balance',
          creditAccountId: paymentTx.creditCardPaymentCreditAccountId,
          delta: sign * tx.amount,
        })
      }
    }
    if (currentFlag === 'unattributed') {
      ops.push({ type: 'patch-tx-flag', txConvexId, cycleAttributionStatus: null })
    }
    return ops
  }

  // ── Branch (b'): pending_payment cycle contains the dayKey (Phase D) ──
  const pendingCycle = cycles.find(
    (c) =>
      c.cycleStatus === 'pending_payment' &&
      isDayKeyInCycleRange(tx.dayKey, c.cycleStartDayKey, c.cycleEndDayKey),
  )
  if (pendingCycle) {
    const ops: CycleAccumulationOp[] = [
      { type: 'patch-cycle', cycleId: pendingCycle.id, amount: pendingCycle.amount + sign * tx.amount },
    ]
    const paymentTx = findCyclePaymentTx(paymentTxs, pendingCycle)
    if (paymentTx) {
      ops.push({ type: 'patch-tx-amount', txId: paymentTx.id, amount: paymentTx.amount + sign * tx.amount })
      if (paymentTx.creditCardPaymentCreditAccountId) {
        ops.push({
          type: 'adjust-credit-balance',
          creditAccountId: paymentTx.creditCardPaymentCreditAccountId,
          delta: sign * tx.amount,
        })
      }
    }
    if (currentFlag === 'unattributed') {
      ops.push({ type: 'patch-tx-flag', txConvexId, cycleAttributionStatus: null })
    }
    return ops
  }

  // ── Branch (c): no known cycle contains this dayKey ───────────────────
  if (currentFlag !== 'unattributed') {
    return [{ type: 'patch-tx-flag', txConvexId, cycleAttributionStatus: 'unattributed' }]
  }
  return []
}

async function applyCycleAccumulationOps(
  db: DrizzleDb,
  ops: CycleAccumulationOp[],
): Promise<void> {
  const now = Date.now()
  for (const op of ops) {
    if (op.type === 'patch-cycle') {
      const set: Record<string, unknown> = { amount: op.amount, updatedAt: now }
      if (op.cycleStatus !== undefined) set.cycleStatus = op.cycleStatus
      await db
        .update(financeRecurring)
        .set(set as unknown as typeof financeRecurring.$inferInsert)
        .where(eq(financeRecurring.id, op.cycleId))
    } else if (op.type === 'patch-tx-amount') {
      await db
        .update(financeTransactions)
        .set({ amount: op.amount, updatedAt: now } as unknown as typeof financeTransactions.$inferInsert)
        .where(eq(financeTransactions.id, op.txId))
    } else if (op.type === 'patch-tx-flag') {
      await db
        .update(financeTransactions)
        .set({ cycleAttributionStatus: op.cycleAttributionStatus } as unknown as typeof financeTransactions.$inferInsert)
        .where(eq(financeTransactions.convexId, op.txConvexId))
    } else if (op.type === 'adjust-credit-balance') {
      await applyBalanceDelta(db, op.creditAccountId, op.delta)
    }
  }
}

/**
 * Replicate the Convex-side credit-cycle accumulation on the local SQLite
 * write path. No-op for transactions whose account is not a credit account,
 * for amounts <= 0, or when the credit account has no recurring/cycle rows.
 */
export async function applyTransactionToCreditCardCycles(
  db: DrizzleDb,
  operation: TriggerOperation,
  transaction: Transaction,
  previousTransaction: Transaction | undefined,
  txConvexId?: string,
): Promise<void> {
  // The transactions that participate in a diff (update reverses the old
  // state, then applies the new; delete reverses the old state).
  const participants: Array<{ tx: Transaction; sign: 1 | -1 }> =
    operation === 'insert'
      ? [{ tx: transaction, sign: 1 }]
      : operation === 'delete'
        ? [{ tx: previousTransaction ?? transaction, sign: -1 }]
        : [
            { tx: previousTransaction ?? transaction, sign: -1 },
            { tx: transaction, sign: 1 },
          ]

  const accountIds = [...new Set(participants.map((p) => p.tx.accountId))]
  for (const accountId of accountIds) {
    const account = await db
      .select()
      .from(financeAccounts)
      .where(eq(financeAccounts.convexId, accountId))
      .get()
    if (!account || account.type !== 'credit') continue

    const cycles = (await db
      .select()
      .from(financeRecurring)
      .where(eq(financeRecurring.creditAccountId, accountId))
      .all()) as unknown as CreditCycleRow[]
    if (cycles.length === 0) continue

    const cycleConvexIds = cycles
      .map((c) => c.convexId)
      .filter((id): id is string => id !== null)
    let paymentTxs: CyclePaymentTx[] = []
    if (cycleConvexIds.length > 0) {
      paymentTxs = (await db
        .select()
        .from(financeTransactions)
        .where(inArray(financeTransactions.recurringId, cycleConvexIds))
        .all()) as unknown as CyclePaymentTx[]
    }

    for (const { tx, sign } of participants) {
      if (tx.accountId !== accountId) continue
      let ops = computeCycleAccumulationOps(tx, 'credit', cycles, paymentTxs, sign, txConvexId ?? tx.accountId)
      // The tx row is gone on delete — flag ops would no-op anyway, drop them.
      if (operation === 'delete') {
        ops = ops.filter((op) => op.type !== 'patch-tx-flag')
      }
      // Without a local tx identifier we cannot target the right row for flag
      // ops — drop them rather than risk patching a wrong (or nonexistent)
      // finance_transactions row. The cycle amount math is unaffected.
      if (!txConvexId) {
        ops = ops.filter((op) => op.type !== 'patch-tx-flag')
      }
      await applyCycleAccumulationOps(db, ops)
    }
  }
}
