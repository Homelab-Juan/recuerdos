import { eq, and, desc, or, inArray } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeAccounts, financeAccountBalances, financeTransactions } from '@/lib/db/schema'
import type { Account, AccountRow, AccountType, Transaction } from '@/lib/types/finance'
import type { AccountId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { getSyncEngine } from '@/lib/sync/SyncEngine'
import { applyTransactionTriggers } from './triggers'
import { getVisibleAccountIds } from './grantRepository'

function toAccountRow(
  fields: {
    id: number | null
    convexId: string | null
    userId: string
    name: string
    type: string
    currency: string
    initialBalance: number
    parentAccountId: string | null
    creditLimit: number | null
    paymentDay: number | null
    resetDay: number | null
    installmentMonths: number | null
    interestRate: number | null
    closingTime: string | null
    timezone: string | null
  },
  movement: number,
): AccountRow {
  const id = (fields.convexId ?? String(fields.id)) as AccountId
  return {
    id,
    userId: fields.userId as Account['userId'],
    name: fields.name,
    type: fields.type as AccountType,
    currency: fields.currency,
    initialBalance: fields.initialBalance,
    currentBalance: fields.initialBalance + movement,
    ...(fields.parentAccountId ? { parentAccountId: fields.parentAccountId as AccountId } : {}),
    ...(fields.creditLimit ? { creditLimit: fields.creditLimit } : {}),
    ...(fields.paymentDay ? { paymentDay: fields.paymentDay } : {}),
    ...(fields.resetDay ? { resetDay: fields.resetDay } : {}),
    ...(fields.installmentMonths ? { installmentMonths: fields.installmentMonths } : {}),
    ...(fields.interestRate ? { interestRate: fields.interestRate } : {}),
    ...(fields.closingTime ? { closingTime: fields.closingTime } : {}),
    ...(fields.timezone ? { timezone: fields.timezone } : {}),
  }
}

function drizzleRowToAccount(row: typeof financeAccounts.$inferSelect): Account {
  return {
    userId: row.userId as Account['userId'],
    name: row.name,
    type: row.type as AccountType,
    currency: row.currency,
    initialBalance: row.initialBalance,
    currentBalance: row.currentBalance,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.parentAccountId ? { parentAccountId: row.parentAccountId as AccountId } : {}),
    ...(row.creditLimit ? { creditLimit: row.creditLimit } : {}),
    ...(row.paymentDay ? { paymentDay: row.paymentDay } : {}),
    ...(row.resetDay ? { resetDay: row.resetDay } : {}),
    ...(row.installmentMonths ? { installmentMonths: row.installmentMonths } : {}),
    ...(row.interestRate ? { interestRate: row.interestRate } : {}),
    ...(row.closingTime ? { closingTime: row.closingTime } : {}),
    ...(row.timezone ? { timezone: row.timezone } : {}),
  }
}

const accountColumns = {
  id: financeAccounts.id,
  convexId: financeAccounts.convexId,
  userId: financeAccounts.userId,
  name: financeAccounts.name,
  type: financeAccounts.type,
  currency: financeAccounts.currency,
  initialBalance: financeAccounts.initialBalance,
  parentAccountId: financeAccounts.parentAccountId,
  creditLimit: financeAccounts.creditLimit,
  paymentDay: financeAccounts.paymentDay,
  resetDay: financeAccounts.resetDay,
  installmentMonths: financeAccounts.installmentMonths,
  interestRate: financeAccounts.interestRate,
  closingTime: financeAccounts.closingTime,
  timezone: financeAccounts.timezone,
  createdAt: financeAccounts.createdAt,
  updatedAt: financeAccounts.updatedAt,
}

async function list(userId: string): Promise<AccountRow[]> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)

  const condition = sharedIds.length > 0
    ? or(eq(financeAccounts.userId, userId), inArray(financeAccounts.convexId, sharedIds))
    : eq(financeAccounts.userId, userId)

  const rows = await db
    .select({ ...accountColumns, movement: financeAccountBalances.movement })
    .from(financeAccounts)
    .leftJoin(financeAccountBalances, eq(financeAccounts.convexId, financeAccountBalances.accountId))
    .where(condition)
    .orderBy(desc(financeAccounts.createdAt))

  return rows.map(row => toAccountRow(row as unknown as Parameters<typeof toAccountRow>[0], (row as unknown as { movement: number | null }).movement ?? 0))
}

async function getById(id: string): Promise<AccountRow | null> {
  const db = await getDb()
  const row = await db
    .select({ ...accountColumns, movement: financeAccountBalances.movement })
    .from(financeAccounts)
    .leftJoin(financeAccountBalances, eq(financeAccounts.convexId, financeAccountBalances.accountId))
    .where(eq(financeAccounts.convexId, id))
    .get()

  return row ? toAccountRow(row as unknown as Parameters<typeof toAccountRow>[0], (row as unknown as { movement: number | null }).movement ?? 0) : null
}

async function create(data: Omit<Account, 'createdAt' | 'updatedAt'>): Promise<WriteResult<Account> & { id: string }> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeAccounts).values({
    ...(data as unknown as typeof financeAccounts.$inferInsert),
    convexId: recordId,
    initialBalance: 0,
    currentBalance: 0,
    createdAt: now,
    updatedAt: now,
  })

  const account: Account = {
    ...data,
    initialBalance: 0,
    currentBalance: 0,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_accounts',
    recordId,
    payload: account as unknown as Record<string, unknown>,
    deferPush: true,
  })

  // Create an initial_balance transaction locally so the UI shows it
  // immediately and the local triggers compute the correct balance.
  // The transaction's accountId uses the account's local convexId (UUID).
  // The applyChanges mutation handles the UUID→Convex _id remapping
  // via insertIdMap when both are in the same push batch.
  const requestedInitialBalance = data.initialBalance ?? 0
  if (requestedInitialBalance !== 0) {
    const txId = generateId()
    const dayKey = new Date().toISOString().split('T')[0]
    const occurredAt = Math.max(
      Date.UTC(
        Number.parseInt(dayKey.split('-')[0], 10),
        Number.parseInt(dayKey.split('-')[1], 10) - 1,
        Number.parseInt(dayKey.split('-')[2], 10),
      ),
      now,
    )

    await db.insert(financeTransactions).values({
      convexId: txId,
      userId: data.userId,
      accountId: recordId,
      amount: requestedInitialBalance,
      kind: 'initial_balance',
      occurredAt,
      dayKey,
      source: 'initial_balance',
      createdAt: now,
      updatedAt: now,
    } as unknown as typeof financeTransactions.$inferInsert)

    const transaction = {
      userId: data.userId,
      accountId: recordId,
      amount: requestedInitialBalance,
      kind: 'initial_balance' as const,
      occurredAt,
      dayKey,
      source: 'initial_balance',
      createdAt: now,
      updatedAt: now,
    } as Transaction

    await applyTransactionTriggers(db, 'insert', transaction, undefined, txId)
    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_transactions',
      recordId: txId,
      payload: transaction as unknown as Record<string, unknown>,
      deferPush: true,
    })
  }

  // Both writes are enqueued — push once so they land in the same batch.
  // This lets the server remap accountId (client UUID → real Convex _id)
  // via the insertIdMap from the account insert.
  getSyncEngine()?.push().catch((err) => console.error('[sync] push failed:', err))

  return { data: account, id: recordId, queued: true }
}

async function update(
  id: string,
  data: Partial<Omit<Account, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<Account>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeAccounts)
    .where(eq(financeAccounts.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Account not found: ${id}`)
  }

  const previousAccount = drizzleRowToAccount(existing)

  await db
    .update(financeAccounts)
    .set({ ...data, updatedAt: now } as unknown as typeof financeAccounts.$inferInsert)
    .where(eq(financeAccounts.convexId, id))

  const newAccount: Account = { ...previousAccount, ...data, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_accounts',
    recordId: existing.convexId ?? String(existing.id),
    payload: newAccount as unknown as Record<string, unknown>,
  })

  return { data: newAccount, queued: true }
}

async function deleteAccount(id: string): Promise<WriteResult<Account>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeAccounts)
    .where(eq(financeAccounts.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Account not found: ${id}`)
  }

  const previousAccount = drizzleRowToAccount(existing)

  const recordId = existing.convexId ?? String(existing.id)
  console.log('[sync-debug] deleteAccount:', {
    id,
    convexId: existing.convexId,
    localId: existing.id,
    recordId,
    userId: existing.userId,
    name: existing.name,
  })

  // Cascade: delete all transactions referencing this account, and enqueue
  // their deletes so they also disappear from Convex.
  const relatedTxs = await db
    .select()
    .from(financeTransactions)
    .where(eq(financeTransactions.accountId, id))
    .all()

  for (const tx of relatedTxs) {
    const txRecord: Transaction = {
      userId: tx.userId as Transaction['userId'],
      accountId: tx.accountId as Transaction['accountId'],
      amount: tx.amount,
      kind: tx.kind as Transaction['kind'],
      dayKey: tx.dayKey,
      occurredAt: tx.occurredAt,
      name: tx.name ?? undefined,
      categoryId: tx.categoryId as Transaction['categoryId'] ?? undefined,
      toAccountId: tx.toAccountId as Transaction['toAccountId'] ?? undefined,
      source: tx.source ?? undefined,
      createdAt: tx.createdAt,
      updatedAt: tx.updatedAt,
    }
    await db
      .delete(financeTransactions)
      .where(tx.convexId ? eq(financeTransactions.convexId, tx.convexId) : undefined)
    await applyTransactionTriggers(db, 'delete', txRecord, txRecord, tx.convexId ?? undefined)
    await enqueueWrite({
      operation: 'delete',
      tableName: 'finance_transactions',
      recordId: tx.convexId ?? String(tx.id),
      payload: { id: tx.convexId ?? String(tx.id) },
    })
  }

  await db
    .delete(financeAccounts)
    .where(eq(financeAccounts.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_accounts',
    recordId,
    payload: { id: recordId },
  })

  return { data: previousAccount, queued: true }
}

export const accountRepository = { list, getById, create, update, deleteAccount }
