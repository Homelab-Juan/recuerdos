import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeAccounts, financeAccountBalances, financeTransactions } from '@/lib/db/schema'
import type { Account, AccountRow, AccountType, Transaction } from '@/lib/types/finance'
import type { AccountId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { applyTransactionTriggers } from './triggers'

function toAccountRow(
  fields: {
    id: number | null
    convexId: string | null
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
    isDeleted: row.isDeleted,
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
  isDeleted: financeAccounts.isDeleted,
  createdAt: financeAccounts.createdAt,
  updatedAt: financeAccounts.updatedAt,
}

async function list(userId: string): Promise<AccountRow[]> {
  const db = await getDb()
  const rows = await db
    .select({ ...accountColumns, movement: financeAccountBalances.movement })
    .from(financeAccounts)
    .leftJoin(financeAccountBalances, eq(financeAccounts.convexId, financeAccountBalances.accountId))
    .where(eq(financeAccounts.userId, userId))
    .orderBy(desc(financeAccounts.createdAt))

  return rows.map(row => toAccountRow(row, row.movement ?? 0))
}

async function getById(id: string): Promise<AccountRow | null> {
  const db = await getDb()
  const row = await db
    .select({ ...accountColumns, movement: financeAccountBalances.movement })
    .from(financeAccounts)
    .leftJoin(financeAccountBalances, eq(financeAccounts.convexId, financeAccountBalances.accountId))
    .where(eq(financeAccounts.convexId, id))
    .get()

  return row ? toAccountRow(row, row.movement ?? 0) : null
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
  })

  // Create an initial_balance transaction to represent the account's
  // starting balance — keeps the transaction list accurate and is
  // consistent with how the Convex mutation (createAccount) works.
  const requestedInitialBalance = data.initialBalance ?? 0
  if (requestedInitialBalance !== 0 && data.type !== 'credit') {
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

    await applyTransactionTriggers(db, 'insert', transaction)
    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_transactions',
      recordId: txId,
      payload: transaction as unknown as Record<string, unknown>,
    })
  }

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

async function softDelete(id: string): Promise<WriteResult<Account>> {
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
    .set({ isDeleted: true, updatedAt: now })
    .where(eq(financeAccounts.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_accounts',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id), deletedAt: now },
  })

  return { data: previousAccount, queued: true }
}

export const accountRepository = { list, getById, create, update, softDelete }
