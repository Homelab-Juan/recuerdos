import { eq, and, desc, inArray, ne, or, sql } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeCategories, financeTransactions } from '@/lib/db/schema'
import type { Category } from '@/lib/types/finance'
import type { CategoryId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import { getVisibleAccountIds, getVisibleCategoryIds } from './grantRepository'

function drizzleRowToCategory(row: typeof financeCategories.$inferSelect): Category {
  return {
    id: row.convexId as Category['id'],
    userId: row.userId as Category['userId'],
    name: row.name,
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

async function expandCategoryAncestors(
  db: Awaited<ReturnType<typeof getDb>>,
  ids: string[],
): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await db.select().from(financeCategories)
  const byId = new Map<string, { convexId: string | null; parentIds: unknown }>()
  for (const r of rows) byId.set(r.convexId ?? String(r.id), r)
  const result = new Set<string>()
  const stack = [...ids]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (result.has(id)) continue
    result.add(id)
    const cat = byId.get(id)
    if (!cat) continue
    for (const p of (cat.parentIds as string[]) ?? []) {
      if (!result.has(p)) stack.push(p)
    }
  }
  return Array.from(result)
}

async function list(userId: string): Promise<Category[]> {
  const db = await getDb()
  const sharedAccountIds = await getVisibleAccountIds(userId)
  const sharedCategoryGrantIds = await getVisibleCategoryIds(userId)

  const sharedCatIds = sharedAccountIds.length > 0
    ? await db
        .select()
        .from(financeTransactions)
        .where(
          and(
            inArray(financeTransactions.accountId, sharedAccountIds),
            sql`${financeTransactions.categoryId} IS NOT NULL`,
          ),
        )
        .then(rows => [...new Set(rows.map(r => r.categoryId).filter(Boolean))] as string[])
    : []

  // Expand with ancestors so a shared container parent (e.g. "Calderon")
  // — referenced only via a child's `parentIds` — surfaces in the list.
  const allSharedCatIds = await expandCategoryAncestors(db, [
    ...sharedCatIds,
    ...sharedCategoryGrantIds,
  ])
  const hasSharedCats = allSharedCatIds.length > 0

  const catCondition = hasSharedCats
    ? or(
        eq(financeCategories.userId, userId),
        inArray(financeCategories.convexId, allSharedCatIds),
        // Categories synced via cascade (owned by another user, synced via
        // account share) that haven't been materialized in a local transaction
        // yet. Without this, the owner would never see a grantee's category
        // used on a shared account until a transaction referencing it exists
        // locally.
        and(ne(financeCategories.userId, userId), sql`${financeCategories.convexId} IS NOT NULL`),
      )!
    : eq(financeCategories.userId, userId)

  const rows = await db
    .select()
    .from(financeCategories)
    .where(catCondition)
    .orderBy(desc(financeCategories.createdAt))

  return rows.map(drizzleRowToCategory)
}

/**
 * Load ALL categories from local SQLite without a userId filter,
 * filtering out system categories.
 *
 * This mirrors the Convex `listCategories` query which loads owned +
 * shared categories (via grants). In the local-first path, shared
 * categories are already synced to the local DB by `userId`, so
 * loading everything gives us the same set.
 *
 * `loadCategories` in `budgetEngineRepository` already does the same
 * (loads all without filter) — this function exists as a typed entry
 * point for hooks that need the full category set.
 */
async function listAll(): Promise<Category[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeCategories)
    .orderBy(desc(financeCategories.createdAt))

  return rows
    .filter((r) => !r.isSystem)
    .map(drizzleRowToCategory)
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

  // Strategy 16-A: resolve the parent-category self-reference(s) so a child
  // created after its parent round-tripped links to the real Convex `_id`.
  const parentId = await resolveFkField('finance_categories', data.parentId)
  const rawParentIds = data.parentIds
  const parentIds = Array.isArray(rawParentIds)
    ? await Promise.all(rawParentIds.map((pid) => resolveFkField('finance_categories', pid)))
    : rawParentIds

  await db.insert(financeCategories).values({
    ...(data as unknown as typeof financeCategories.$inferInsert),
    ...(parentId ? { parentId: parentId as CategoryId } : {}),
    ...(parentIds ? { parentIds: parentIds as CategoryId[] } : {}),
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const category: Category = {
    ...data,
    id: recordId as Category['id'],
    ...(parentId ? { parentId: parentId as CategoryId } : {}),
    ...(parentIds ? { parentIds: parentIds as CategoryId[] } : {}),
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

async function deleteCategory(id: string): Promise<WriteResult<Category>> {
  const db = await getDb()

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
    .delete(financeCategories)
    .where(eq(financeCategories.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_categories',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id) },
  })

  return { data: previous, queued: true }
}

export const categoryRepository = { list, listAll, getById, create, update, deleteCategory }
