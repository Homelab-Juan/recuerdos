import { eq, and, inArray } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeSplitItems } from '@/lib/db/schema'
import type { SplitItem } from '@/lib/types/finance'
import type { SplitItemId, TransactionId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'

function drizzleRowToSplitItem(
  row: typeof financeSplitItems.$inferSelect,
): SplitItem {
  return {
    id: (row.convexId ?? row.id) as SplitItemId,
    userId: row.userId as SplitItem['userId'],
    transactionId: row.transactionId as TransactionId,
    order: row.order,
    amount: row.amount,
    categoryId: row.categoryId as SplitItem['categoryId'],
    ...(row.savingId ? { savingId: row.savingId as SplitItem['savingId'] } : {}),
    ...(row.note ? { note: row.note } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function listByTransaction(transactionId: string): Promise<SplitItem[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeSplitItems)
    .where(eq(financeSplitItems.transactionId, transactionId))
    .orderBy(financeSplitItems.order)

  return rows.map(drizzleRowToSplitItem)
}

async function create(
  data: Omit<SplitItem, 'id' | 'createdAt' | 'updatedAt'>,
  recordId?: string,
): Promise<WriteResult<SplitItem>> {
  const db = await getDb()
  const now = Date.now()
  const id = recordId ?? generateId()

  // Strategy 16-A: resolve the parent transaction/category/saving FKs so split
  // items created after their parents round-tripped link to real Convex ids in
  // both the local row and the payload.
  const [transactionId, categoryId, savingId] = await Promise.all([
    resolveFkField('finance_transactions', data.transactionId),
    resolveFkField('finance_categories', data.categoryId),
    resolveFkField('finance_savings', data.savingId),
  ])

  await db.insert(financeSplitItems).values({
    id,
    convexId: id,
    userId: data.userId,
    transactionId: transactionId as string,
    order: data.order,
    amount: data.amount,
    categoryId: (categoryId ?? null) as string | null,
    savingId: (savingId ?? null) as string | null,
    note: data.note ?? null,
    createdAt: now,
    updatedAt: now,
  })

  const item: SplitItem = {
    id: id as SplitItemId,
    ...data,
    transactionId: transactionId as TransactionId,
    ...(categoryId ? { categoryId: categoryId as SplitItem['categoryId'] } : {}),
    ...(savingId ? { savingId: savingId as SplitItem['savingId'] } : {}),
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_split_items',
    recordId: id,
    payload: item as unknown as Record<string, unknown>,
  })

  return { data: item, queued: true, recordId: id }
}

async function update(
  splitId: SplitItemId,
  patch: Partial<Omit<SplitItem, 'createdAt' | 'updatedAt' | 'id' | 'userId' | 'transactionId'>>,
): Promise<WriteResult<SplitItem>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeSplitItems)
    .where(eq(financeSplitItems.convexId, splitId))
    .get()

  if (!existing) {
    throw new Error(`Split item not found: ${splitId}`)
  }

  const previous = drizzleRowToSplitItem(existing)

  await db
    .update(financeSplitItems)
    .set({
      order: patch.order ?? existing.order,
      amount: patch.amount ?? existing.amount,
      categoryId: patch.categoryId ?? existing.categoryId,
      savingId: patch.savingId !== undefined ? patch.savingId : existing.savingId,
      note: patch.note !== undefined ? patch.note : existing.note,
      updatedAt: now,
    })
    .where(eq(financeSplitItems.convexId, splitId))

  const updated: SplitItem = { ...previous, ...patch, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_split_items',
    recordId: existing.convexId ?? existing.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function hardDelete(splitId: SplitItemId): Promise<WriteResult<SplitItem>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeSplitItems)
    .where(eq(financeSplitItems.convexId, splitId))
    .get()

  if (!existing) {
    throw new Error(`Split item not found: ${splitId}`)
  }

  const previous = drizzleRowToSplitItem(existing)

  await db
    .delete(financeSplitItems)
    .where(eq(financeSplitItems.convexId, splitId))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_split_items',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })

  return { data: previous, queued: true }
}

async function unSplit(transactionId: string): Promise<WriteResult<SplitItem[]>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeSplitItems)
    .where(eq(financeSplitItems.transactionId, transactionId))

  if (existing.length === 0) {
    return { data: [], queued: false }
  }

  const items = existing.map(drizzleRowToSplitItem)

  await db
    .delete(financeSplitItems)
    .where(eq(financeSplitItems.transactionId, transactionId))

  for (const row of existing) {
    await enqueueWrite({
      operation: 'delete',
      tableName: 'finance_split_items',
      recordId: row.convexId ?? row.id,
      payload: { id: row.convexId ?? row.id },
    })
  }

  return { data: items, queued: true }
}

async function listByTransactions(transactionIds: string[]): Promise<SplitItem[]> {
  if (transactionIds.length === 0) return []
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeSplitItems)
    .where(inArray(financeSplitItems.transactionId, transactionIds))
    .orderBy(financeSplitItems.order)

  return rows.map(drizzleRowToSplitItem)
}

export const splitRepository = { listByTransaction, listByTransactions, create, update, hardDelete, unSplit }
