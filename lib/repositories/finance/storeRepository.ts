import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeStores } from '@/lib/db/schema'
import type { Store } from '@/lib/types/finance'
import type { StoreId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

function drizzleRowToStore(row: typeof financeStores.$inferSelect): Store {
  return {
    id: row.convexId as Store['id'],
    userId: row.userId as Store['userId'],
    name: row.name,
    isDeleted: row.isDeleted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function list(userId: string): Promise<Store[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeStores)
    .where(
      and(
        eq(financeStores.userId, userId),
        eq(financeStores.isDeleted, false),
      ),
    )
    .orderBy(desc(financeStores.createdAt))

  return rows.map(drizzleRowToStore)
}

async function getById(id: string): Promise<Store | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeStores)
    .where(eq(financeStores.convexId, id))
    .get()

  return row ? drizzleRowToStore(row) : null
}

async function create(
  data: Omit<Store, 'createdAt' | 'updatedAt' | 'id'>,
): Promise<WriteResult<Store>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeStores).values({
    ...(data as unknown as typeof financeStores.$inferInsert),
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const store: Store = {
    ...data,
    id: recordId as Store['id'],
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_stores',
    recordId,
    payload: store as unknown as Record<string, unknown>,
  })

  return { data: store, queued: true, recordId }
}

async function update(
  id: string,
  data: Partial<Omit<Store, 'createdAt' | 'updatedAt' | 'id'>>,
): Promise<WriteResult<Store>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeStores)
    .where(eq(financeStores.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Store not found: ${id}`)
  }

  const previous = drizzleRowToStore(existing)

  await db
    .update(financeStores)
    .set({ ...data, updatedAt: now } as unknown as typeof financeStores.$inferInsert)
    .where(eq(financeStores.convexId, id))

  const updated: Store = { ...previous, ...data, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_stores',
    recordId: existing.convexId ?? String(existing.id),
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function softDelete(id: string): Promise<WriteResult<Store>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeStores)
    .where(eq(financeStores.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Store not found: ${id}`)
  }

  const previous = drizzleRowToStore(existing)

  await db
    .update(financeStores)
    .set({ isDeleted: true, updatedAt: now })
    .where(eq(financeStores.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_stores',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id), deletedAt: now },
  })

  return { data: previous, queued: true }
}

export const storeRepository = { list, getById, create, update, softDelete }
