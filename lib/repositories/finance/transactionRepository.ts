import { eq, and, desc, isNull, inArray, or, sql } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeTransactions, financeAccounts, financeAccountBalances, financeCategories, financeWealthAllocations } from '@/lib/db/schema'
import type { Transaction, TransactionRow, TransactionKind } from '@/lib/types/finance'
import type { TransactionId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import { applyTransactionTriggers } from './triggers'
import { getVisibleAccountIds } from './grantRepository'
import { measurePerformance } from '@/lib/performance/diagnostics'

async function loadCategoryIdMap(db: any): Promise<Map<string, string>> {
  const rows = await db.select().from(financeCategories)
  const map = new Map<string, string>()
  for (const row of rows) {
    const localId = String(row.id)
    const convexId = row.convexId ?? localId
    map.set(localId, convexId)
  }
  return map
}

function normalizeCategoryId(
  categoryId: string | undefined,
  map: Map<string, string>,
): string | undefined {
  if (!categoryId) return undefined
  return map.get(categoryId) ?? categoryId
}

function movementForAccount(
  amount: number,
  kind: TransactionKind,
  accountId: string,
  lineAccountId: string,
  toAccountId?: string,
  accountType?: string,
): number {
  if (kind === 'transfer') {
    if (lineAccountId === accountId) return -amount
    if (toAccountId === accountId) return amount
    return 0
  }
  if (lineAccountId !== accountId) return 0
  if (kind === 'income') return amount
  if (kind === 'initial_balance') {
    if (accountType === 'credit') return -amount
    return amount
  }
  return -amount
}

function toTransactionRow(row: typeof financeTransactions.$inferSelect, categoryIdMap?: Map<string, string>): TransactionRow {
  const id = (row.convexId ?? String(row.id)) as TransactionId
  const categoryId = row.categoryId
    ? (categoryIdMap?.get(row.categoryId) ?? row.categoryId)
    : undefined
  return {
    id,
    parentId: id,
    isSplitChild: false,
    occurredAt: row.occurredAt,
    dayKey: row.dayKey,
    accountId: row.accountId as TransactionRow['accountId'],
    ...(row.toAccountId ? { toAccountId: row.toAccountId as TransactionRow['toAccountId'] } : {}),
    amount: row.amount,
    ...(categoryId ? { categoryId: categoryId as TransactionRow['categoryId'] } : {}),
    kind: row.kind as TransactionRow['kind'],
    ...(row.source ? { source: row.source } : {}),
    ...(row.pillar ? { pillar: row.pillar as TransactionRow['pillar'] } : {}),
    ...(row.name ? { name: row.name } : {}),
    ...(row.storeId ? { storeId: row.storeId as TransactionRow['storeId'] } : {}),
    ...(row.loanId ? { loanId: row.loanId as TransactionRow['loanId'] } : {}),
    ...(row.savingId ? { savingId: row.savingId as TransactionRow['savingId'] } : {}),
    ...(row.recurringId ? { recurringId: row.recurringId as TransactionRow['recurringId'] } : {}),
    ...(row.splitGroupId ? { splitGroupId: row.splitGroupId } : {}),
    ...(row.splitStatus ? { splitStatus: row.splitStatus as TransactionRow['splitStatus'] } : {}),
    ...(row.goalAllocations ? { goalAllocations: row.goalAllocations as TransactionRow['goalAllocations'] } : {}),
    ...(row.excludeFromBudget ? { excludeFromBudget: true } : {}),
    ...(row.cycleAttributionStatus ? { cycleAttributionStatus: row.cycleAttributionStatus as TransactionRow['cycleAttributionStatus'] } : {}),
    ...(row.transactionTime ? { transactionTime: row.transactionTime } : {}),
    ...(row.isSplit === true ? { isSplit: true } : {}),
  }
}

function drizzleRowToTransaction(row: typeof financeTransactions.$inferSelect): Transaction {
  return {
    userId: row.userId as Transaction['userId'],
    accountId: row.accountId as Transaction['accountId'],
    name: row.name ?? undefined,
    amount: row.amount,
    categoryId: row.categoryId as Transaction['categoryId'] ?? undefined,
    kind: row.kind as Transaction['kind'],
    toAccountId: row.toAccountId as Transaction['toAccountId'] ?? undefined,
    loanId: row.loanId as Transaction['loanId'] ?? undefined,
    loanAmortizationEventId: row.loanAmortizationEventId ?? undefined,
    savingId: row.savingId as Transaction['savingId'] ?? undefined,
    recurringId: row.recurringId as Transaction['recurringId'] ?? undefined,
    storeId: row.storeId as Transaction['storeId'] ?? undefined,
    splitGroupId: row.splitGroupId ?? undefined,
    splitStatus: row.splitStatus as Transaction['splitStatus'] ?? undefined,
    pillar: row.pillar as Transaction['pillar'] ?? undefined,
    isSplit: row.isSplit ?? undefined,
    goalAllocations: row.goalAllocations as Transaction['goalAllocations'] ?? undefined,
    externalRef: row.externalRef ?? undefined,
    participants: row.participants as Transaction['participants'] ?? undefined,
    tags: row.tags as Transaction['tags'] ?? undefined,
    receiptPath: row.receiptPath ?? undefined,
    occurredAt: row.occurredAt,
    dayKey: row.dayKey,
    transactionTime: row.transactionTime ?? undefined,
    source: row.source ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    excludeFromBudget: row.excludeFromBudget ?? undefined,
    creditCardPaymentCreditAccountId: row.creditCardPaymentCreditAccountId as Transaction['creditCardPaymentCreditAccountId'] ?? undefined,
    cycleAttributionStatus: row.cycleAttributionStatus as Transaction['cycleAttributionStatus'] ?? undefined,
  }
}

async function list(
  userId: string,
  filters?: { dayKey?: string; monthKey?: string; accountId?: string },
  limit: number = 100,
): Promise<TransactionRow[]> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)

  const txCondition = sharedIds.length > 0
    ? or(eq(financeTransactions.userId, userId), inArray(financeTransactions.accountId, sharedIds))
    : eq(financeTransactions.userId, userId)

  const [rows, categoryMap] = await Promise.all([
    (async () => {
      const andConditions = [txCondition]

      if (filters?.dayKey) {
        andConditions.push(eq(financeTransactions.dayKey, filters.dayKey))
      }
      if (filters?.monthKey) {
        andConditions.push(sql`${financeTransactions.dayKey} LIKE ${filters.monthKey + '%'}`)
      }
      if (filters?.accountId) {
        andConditions.push(eq(financeTransactions.accountId, filters.accountId))
      }

      return await db
        .select()
        .from(financeTransactions)
        .where(and(...andConditions.filter(Boolean)))
        .orderBy(
          desc(financeTransactions.dayKey),
          desc(financeTransactions.transactionTime),
          desc(financeTransactions.id),
        )
        .limit(limit)
    })(),
    loadCategoryIdMap(db),
  ])

  return rows.map((row) => toTransactionRow(row, categoryMap))
}

async function getById(id: string): Promise<TransactionRow | null> {
  const db = await getDb()
  const [row, categoryMap] = await Promise.all([
    db
      .select()
      .from(financeTransactions)
      .where(eq(financeTransactions.convexId, id))
      .get(),
    loadCategoryIdMap(db),
  ])

  return row ? toTransactionRow(row, categoryMap) : null
}

// ── ETag read for split-transaction conflict checks ─────────────────────────
// `getById` returns a `TransactionRow` that intentionally omits `updatedAt`,
// so callers needing only the optimistic-lock field use this instead of
// bypassing the repository with a raw drizzle read.
async function getUpdatedAtByConvexId(convexId: string): Promise<number> {
  const db = await getDb()
  const row = await db
    .select({ updatedAt: financeTransactions.updatedAt })
    .from(financeTransactions)
    .where(eq(financeTransactions.convexId, convexId))
    .get()
  if (!row) {
    throw new Error('Movimiento no encontrado')
  }
  return row.updatedAt
}

async function create(
  data: Omit<Transaction, 'createdAt' | 'updatedAt'>,
  opts?: { deferPush?: boolean },
): Promise<WriteResult<Transaction> & { id: string }> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  // Strategy 16-A: resolve every parent FK (account/category/toAccount/loan/
  // saving/recurring/store/credit account) through sync_id_map. When a parent
  // has already round-tripped, the local row + payload carry the real Convex
  // `_id`; otherwise the client UUID is kept and the same-batch insertIdMap
  // resolves it server-side. The resolved values also feed the local triggers
  // so balance bookkeeping stays keyed on the same id as the account row.
  const [accountId, categoryId, toAccountId, loanId, savingId, recurringId, storeId, creditCardPaymentCreditAccountId] =
    await Promise.all([
      resolveFkField('finance_accounts', data.accountId),
      resolveFkField('finance_categories', data.categoryId),
      resolveFkField('finance_accounts', data.toAccountId),
      resolveFkField('finance_loans', data.loanId),
      resolveFkField('finance_savings', data.savingId),
      resolveFkField('finance_recurring', data.recurringId),
      resolveFkField('finance_stores', data.storeId),
      resolveFkField('finance_accounts', data.creditCardPaymentCreditAccountId),
    ])

  const transaction: Transaction = {
    ...data,
    accountId: accountId as Transaction['accountId'],
    ...(categoryId ? { categoryId: categoryId as Transaction['categoryId'] } : {}),
    ...(toAccountId ? { toAccountId: toAccountId as Transaction['toAccountId'] } : {}),
    ...(loanId ? { loanId: loanId as Transaction['loanId'] } : {}),
    ...(savingId ? { savingId: savingId as Transaction['savingId'] } : {}),
    ...(recurringId ? { recurringId: recurringId as Transaction['recurringId'] } : {}),
    ...(storeId ? { storeId: storeId as Transaction['storeId'] } : {}),
    ...(creditCardPaymentCreditAccountId
      ? { creditCardPaymentCreditAccountId: creditCardPaymentCreditAccountId as Transaction['creditCardPaymentCreditAccountId'] }
      : {}),
    createdAt: now,
    updatedAt: now,
  }

  await db.insert(financeTransactions).values({
    ...transaction as unknown as typeof financeTransactions.$inferInsert,
    convexId: recordId,
  })

  await applyTransactionTriggers(db, 'insert', transaction, undefined, recordId)
  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_transactions',
    recordId,
    payload: transaction as unknown as Record<string, unknown>,
    ...(opts?.deferPush ? { deferPush: true } : {}),
  })

  return { data: transaction, id: recordId, queued: true }
}

async function update(
  id: string,
  data: Partial<Omit<Transaction, 'createdAt' | 'updatedAt'>>,
  opts?: { deferPush?: boolean },
): Promise<WriteResult<Transaction>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeTransactions)
    .where(eq(financeTransactions.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Transaction not found: ${id}`)
  }

  const previousTransaction = drizzleRowToTransaction(existing)

  await db
    .update(financeTransactions)
    .set({ ...data, updatedAt: now } as unknown as typeof financeTransactions.$inferInsert)
    .where(eq(financeTransactions.convexId, id))

  const newTransaction: Transaction = { ...previousTransaction, ...data, updatedAt: now }
  await applyTransactionTriggers(db, 'update', newTransaction, previousTransaction, existing.convexId ?? String(existing.id))
  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_transactions',
    recordId: existing.convexId ?? String(existing.id),
    payload: newTransaction as unknown as Record<string, unknown>,
    ...(opts?.deferPush ? { deferPush: true } : {}),
  })

  return { data: newTransaction, queued: true }
}

async function deleteTransaction(id: string): Promise<WriteResult<Transaction>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeTransactions)
    .where(eq(financeTransactions.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Transaction not found: ${id}`)
  }

  const previousTransaction = drizzleRowToTransaction(existing)

  // Cascade the transaction's wealth allocations so the balances
  // (goal progress, savings bubble rows) return to the state as if the
  // transaction never happened.
  const resolvedTransactionId = (await resolveFkField('finance_transactions', id)) ?? id
  const allocationRows = await db
    .select()
    .from(financeWealthAllocations)
    .where(and(eq(financeWealthAllocations.userId, previousTransaction.userId), eq(financeWealthAllocations.transactionId, resolvedTransactionId)))
  await db
    .delete(financeWealthAllocations)
    .where(and(eq(financeWealthAllocations.userId, previousTransaction.userId), eq(financeWealthAllocations.transactionId, resolvedTransactionId)))
  for (const allocationRow of allocationRows) {
    const allocationDeleteId = allocationRow.convexId ?? String(allocationRow.id)
    await enqueueWrite({ operation: 'delete', tableName: 'finance_wealth_allocations', recordId: allocationDeleteId, payload: { id: allocationDeleteId } })
  }

  await db
    .delete(financeTransactions)
    .where(eq(financeTransactions.convexId, id))

  await applyTransactionTriggers(db, 'delete', previousTransaction, previousTransaction, existing.convexId ?? String(existing.id))
  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_transactions',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id) },
  })

  return { data: previousTransaction, queued: true }
}

async function listPage(
  userId: string,
  options: { limit: number; offset?: number },
): Promise<{ page: TransactionRow[]; isDone: boolean }> {
  const db = await getDb()
  const limit = options.limit
  const offset = options.offset ?? 0
  const sharedIds = await getVisibleAccountIds(userId)

  const txCondition = sharedIds.length > 0
    ? or(eq(financeTransactions.userId, userId), inArray(financeTransactions.accountId, sharedIds))
    : eq(financeTransactions.userId, userId)

  const rows = await db
    .select()
    .from(financeTransactions)
    .where(txCondition)
    .orderBy(
      desc(financeTransactions.dayKey),
      desc(financeTransactions.transactionTime),
      desc(financeTransactions.id),
    )
    .limit(limit + 1)
    .offset(offset)

  const isDone = rows.length <= limit
  const pageRows = rows.slice(0, limit)

  if (pageRows.length === 0) {
    return { page: [], isDone: true }
  }

  const [enriched, categoryMap] = await Promise.all([
    attachRunningBalances(db, userId, pageRows, sharedIds),
    loadCategoryIdMap(db),
  ])
  const page = enriched.map((row) => {
    const normalized = row.categoryId
      ? (categoryMap.get(row.categoryId as string) ?? row.categoryId)
      : row.categoryId
    return { ...row, categoryId: normalized as TransactionRow['categoryId'] | undefined }
  })
  return { page, isDone }
}

async function attachRunningBalances(
  db: any,
  userId: string,
  pageRows: (typeof financeTransactions.$inferSelect)[],
  sharedIds?: string[],
): Promise<TransactionRow[]> {
  if (pageRows.length === 0) return []

  const accountIds = new Set<string>()
  for (const row of pageRows) {
    accountIds.add(row.accountId)
    if (row.toAccountId) accountIds.add(row.toAccountId)
  }

  const accountTypeMap = new Map<string, string>()
  const balances = new Map<string, number>()
  for (const acctId of accountIds) {
    const account = await db
      .select({ initialBalance: financeAccounts.initialBalance, type: financeAccounts.type })
      .from(financeAccounts)
      .where(eq(financeAccounts.convexId, acctId))
      .get()
    const balRow = await db
      .select({ movement: financeAccountBalances.movement })
      .from(financeAccountBalances)
      .where(eq(financeAccountBalances.accountId, acctId))
      .get()
    const initialBalance = account?.initialBalance ?? 0
    const movement = balRow?.movement ?? 0
    balances.set(acctId, initialBalance + movement)
    if (account) accountTypeMap.set(acctId, account.type)
  }

  const top = pageRows[0]
  const topDayKey = top.dayKey
  const topTime = top.transactionTime ?? ''
  const topId = top.id

  const newerTxCondition = sharedIds && sharedIds.length > 0
    ? or(eq(financeTransactions.userId, userId), inArray(financeTransactions.accountId, sharedIds))
    : eq(financeTransactions.userId, userId)

  const newerRows = await db
    .select()
    .from(financeTransactions)
    .where(and(
      newerTxCondition,
      // Rows strictly newer than the top of the page in the same
      // canonical order the UI displays them: dayKey (the user's
      // transaction date), then transactionTime, then local row id.
      // occurredAt is the creation instant for manual transactions
      // (set to Date.now() in the form), so it must NOT drive this
      // comparison — a transfer dated July 31 but created on Aug 3
      // would otherwise be treated as newer than the Aug 1/3
      // expenses it predates, corrupting the running balance.
      sql`(
        ${financeTransactions.dayKey} > ${topDayKey}
        OR (
          ${financeTransactions.dayKey} = ${topDayKey}
          AND (
            COALESCE(${financeTransactions.transactionTime}, '') > ${topTime}
            OR (
              COALESCE(${financeTransactions.transactionTime}, '') = ${topTime}
              AND ${financeTransactions.id} > ${topId}
            )
          )
        )
      )`,
    ))
    .orderBy(
      desc(financeTransactions.dayKey),
      desc(financeTransactions.transactionTime),
      desc(financeTransactions.id),
    )

  for (const row of newerRows) {
    for (const acctId of accountIds) {
      const movement = movementForAccount(
        row.amount,
        row.kind as TransactionKind,
        acctId,
        row.accountId,
        row.toAccountId ?? undefined,
        accountTypeMap.get(acctId),
      )
      const current = balances.get(acctId) ?? 0
      balances.set(acctId, current - movement)
    }
  }

  const running = new Map(balances)
  const enriched: TransactionRow[] = []

  for (const row of pageRows) {
    const txRow = toTransactionRow(row)
    const acctId = row.accountId
    const bal = running.get(acctId) ?? 0

    enriched.push({ ...txRow, runningBalanceAfter: bal })

    const movement = movementForAccount(
      row.amount,
      row.kind as TransactionKind,
      acctId,
      row.accountId,
      row.toAccountId ?? undefined,
      accountTypeMap.get(acctId),
    )
    running.set(acctId, bal - movement)

    if (row.kind === 'transfer' && row.toAccountId) {
      const destAcct = row.toAccountId
      const destBal = running.get(destAcct) ?? 0
      const destMovement = movementForAccount(
        row.amount,
        row.kind as TransactionKind,
        destAcct,
        row.accountId,
        row.toAccountId,
        accountTypeMap.get(destAcct),
      )
      running.set(destAcct, destBal - destMovement)
    }
  }

  return enriched
}

export const transactionRepository = {
  list: (...args: Parameters<typeof list>) => measurePerformance('finance.repository.transactions-list', () => list(...args)),
  listPage: (...args: Parameters<typeof listPage>) => measurePerformance('finance.repository.transactions-page', () => listPage(...args)),
  getById, getUpdatedAtByConvexId, create, update, deleteTransaction,
}
