import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeCategories } from '@/lib/db/schema'
import type { Category } from '@/lib/types/finance'
import type { CategoryId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

function drizzleRowToCategory(row: typeof financeCategories.$inferSelect): Category {
  return {
    id: row.convexId as Category['id'],
    userId: row.userId as Category['userId'],
    name: row.name,
    isDeleted: row.isDeleted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.parentIds ? { parentIds: row.parentIds as CategoryId[] } : {}),
    ...(row.parentId ? { parentId: row.parentId as CategoryId } : {}),
    ...(row.color ? { color: row.color } : {}),
    ...(row.icon ? { icon: row.icon } : {}),
    ...(row.monthlyBudget ? { monthlyBudget: row.monthlyBudget } : {}),
    ...(row.isSystem ? { isSystem: row.isSystem } : {}),
  }
}

async function list(userId: string): Promise<Category[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeCategories)
    .where(
      and(
        eq(financeCategories.userId, userId),
        eq(financeCategories.isDeleted, false),
      ),
    )
    .orderBy(desc(financeCategories.createdAt))

  return rows.map(drizzleRowToCategory)
}

async function getById(id: string): Promise<Category | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeCategories)
    .where(eq(financeCategories.convexId, id))
    .get()

  return row ? drizzleRowToCategory(row) : null
}

async function create(
  data: Omit<Category, 'createdAt' | 'updatedAt' | 'id'>,
): Promise<WriteResult<Category>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeCategories).values({
    ...(data as unknown as typeof financeCategories.$inferInsert),
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const category: Category = {
    ...data,
    id: recordId as Category['id'],
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_categories',
    recordId,
    payload: category as unknown as Record<string, unknown>,
  })

  return { data: category, queued: true, recordId }
}

async function update(
  id: string,
  data: Partial<Omit<Category, 'createdAt' | 'updatedAt' | 'id'>>,
): Promise<WriteResult<Category>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeCategories)
    .where(eq(financeCategories.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Category not found: ${id}`)
  }

  const previous = drizzleRowToCategory(existing)

  await db
    .update(financeCategories)
    .set({ ...data, updatedAt: now } as unknown as typeof financeCategories.$inferInsert)
    .where(eq(financeCategories.convexId, id))

  const updated: Category = { ...previous, ...data, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_categories',
    recordId: existing.convexId ?? String(existing.id),
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function softDelete(id: string): Promise<WriteResult<Category>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeCategories)
    .where(eq(financeCategories.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Category not found: ${id}`)
  }

  const previous = drizzleRowToCategory(existing)

  await db
    .update(financeCategories)
    .set({ isDeleted: true, updatedAt: now })
    .where(eq(financeCategories.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_categories',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id), deletedAt: now },
  })

  return { data: previous, queued: true }
}

export const categoryRepository = { list, getById, create, update, softDelete }
