import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeTransactions } from '@/lib/db/schema'
import type { Transaction, TransactionRow } from '@/lib/types/finance'
import type { TransactionId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { applyTransactionTriggers } from './triggers'

function toTransactionRow(row: typeof financeTransactions.$inferSelect): TransactionRow {
  const id = (row.convexId ?? String(row.id)) as TransactionId
  return {
    id,
    parentId: id,
    isSplitChild: false,
    occurredAt: row.occurredAt,
    dayKey: row.dayKey,
    accountId: row.accountId as TransactionRow['accountId'],
    ...(row.toAccountId ? { toAccountId: row.toAccountId as TransactionRow['toAccountId'] } : {}),
    amount: row.amount,
    ...(row.categoryId ? { categoryId: row.categoryId as TransactionRow['categoryId'] } : {}),
    kind: row.kind as TransactionRow['kind'],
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
    deletedAt: row.deletedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    excludeFromBudget: row.excludeFromBudget ?? undefined,
    creditCardPaymentCreditAccountId: row.creditCardPaymentCreditAccountId as Transaction['creditCardPaymentCreditAccountId'] ?? undefined,
    cycleAttributionStatus: row.cycleAttributionStatus as Transaction['cycleAttributionStatus'] ?? undefined,
  }
}

async function list(
  userId: string,
  filters?: { dayKey?: string; accountId?: string },
  limit: number = 100,
): Promise<TransactionRow[]> {
  const db = await getDb()
  const conditions = [eq(financeTransactions.userId, userId)]

  if (filters?.dayKey) {
    conditions.push(eq(financeTransactions.dayKey, filters.dayKey))
  }
  if (filters?.accountId) {
    conditions.push(eq(financeTransactions.accountId, filters.accountId))
  }

  const rows = await db
    .select()
    .from(financeTransactions)
    .where(and(...conditions))
    .orderBy(desc(financeTransactions.occurredAt))
    .limit(limit)

  return rows.map(toTransactionRow)
}

async function getById(id: string): Promise<TransactionRow | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeTransactions)
    .where(eq(financeTransactions.id, Number(id)))
    .get()

  return row ? toTransactionRow(row) : null
}

async function create(data: Omit<Transaction, 'createdAt' | 'updatedAt'>): Promise<WriteResult<Transaction>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeTransactions).values({
    ...data as unknown as typeof financeTransactions.$inferInsert,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const transaction: Transaction = { ...data, createdAt: now, updatedAt: now }
  await applyTransactionTriggers(db, 'insert', transaction)
  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_transactions',
    recordId,
    payload: transaction as unknown as Record<string, unknown>,
  })

  return { data: transaction, queued: true }
}

async function update(
  id: string,
  data: Partial<Omit<Transaction, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<Transaction>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeTransactions)
    .where(eq(financeTransactions.id, Number(id)))
    .get()

  if (!existing) {
    throw new Error(`Transaction not found: ${id}`)
  }

  const previousTransaction = drizzleRowToTransaction(existing)

  await db
    .update(financeTransactions)
    .set({ ...data, updatedAt: now } as unknown as typeof financeTransactions.$inferInsert)
    .where(eq(financeTransactions.id, Number(id)))

  const newTransaction: Transaction = { ...previousTransaction, ...data, updatedAt: now }
  await applyTransactionTriggers(db, 'update', newTransaction, previousTransaction)
  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_transactions',
    recordId: existing.convexId ?? String(existing.id),
    payload: newTransaction as unknown as Record<string, unknown>,
  })

  return { data: newTransaction, queued: true }
}

async function softDelete(id: string): Promise<WriteResult<Transaction>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeTransactions)
    .where(eq(financeTransactions.id, Number(id)))
    .get()

  if (!existing) {
    throw new Error(`Transaction not found: ${id}`)
  }

  const previousTransaction = drizzleRowToTransaction(existing)

  await db
    .update(financeTransactions)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(financeTransactions.id, Number(id)))

  await applyTransactionTriggers(db, 'delete', previousTransaction, previousTransaction)
  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_transactions',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id), deletedAt: now },
  })

  return { data: previousTransaction, queued: true }
}

export const transactionRepository = { list, getById, create, update, softDelete }
