import { eq, desc, or, inArray } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeBudgets } from '@/lib/db/schema'
import { userPreferencesRepository } from '@/lib/repositories/finance/userPreferencesRepository'
import { getVisibleBudgetIds } from './grantRepository'
import type { Budget } from '@/lib/types/finance'
import type { BudgetId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { bumpWriteCount } from '@/lib/repositories/writeCounter'
import { setStringItem, getStringItem, removeItem } from '@/lib/mmkv'

const ACTIVE_BUDGET_KEY = 'activeBudgetId'

function drizzleRowToBudget(row: typeof financeBudgets.$inferSelect): Budget {
  return {
    id: (row.convexId ?? row.id) as BudgetId,
    userId: row.userId as Budget['userId'],
    name: row.name,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function list(userId: string): Promise<Budget[]> {
  const db = await getDb()
  const visibleBudgetIds = await getVisibleBudgetIds(userId)
  const rows = await db
    .select()
    .from(financeBudgets)
    .where(
      or(
        eq(financeBudgets.userId, userId),
        inArray(financeBudgets.convexId, visibleBudgetIds),
      ),
    )
    .orderBy(desc(financeBudgets.createdAt))

  return rows.map(drizzleRowToBudget)
}

async function getById(id: string): Promise<Budget | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeBudgets)
    .where(eq(financeBudgets.convexId, id))
    .get()

  return row ? drizzleRowToBudget(row) : null
}

async function create(
  data: Omit<Budget, 'createdAt' | 'updatedAt' | 'id'>,
): Promise<WriteResult<Budget>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeBudgets).values({
    id: recordId,
    userId: data.userId,
    name: data.name,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const budget: Budget = {
    id: recordId as BudgetId,
    ...data,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_budgets',
    recordId,
    payload: budget as unknown as Record<string, unknown>,
  })

  return { data: budget, queued: true }
}

async function update(
  id: string,
  data: Partial<Omit<Budget, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<Budget>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeBudgets)
    .where(eq(financeBudgets.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Budget not found: ${id}`)
  }

  const previous = drizzleRowToBudget(existing)

  await db
    .update(financeBudgets)
    .set({ ...data, updatedAt: now } as unknown as typeof financeBudgets.$inferInsert)
    .where(eq(financeBudgets.convexId, id))

  const updated: Budget = { ...previous, ...data, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_budgets',
    recordId: existing.convexId ?? existing.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function deleteBudget(id: string): Promise<WriteResult<Budget>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeBudgets)
    .where(eq(financeBudgets.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Budget not found: ${id}`)
  }

  const previous = drizzleRowToBudget(existing)

  await db
    .delete(financeBudgets)
    .where(eq(financeBudgets.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_budgets',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })

  return { data: previous, queued: true }
}

async function getActive(userId: string): Promise<Budget | null> {
  const db = await getDb()

  // 1. Read from user_preferences (synced table — source of truth)
  let budgetId: string | null = await userPreferencesRepository.get(ACTIVE_BUDGET_KEY, userId)

  // 2. Fallback to mmkv storage (localStorage on web) for backward compat
  //    and offline resilience
  if (!budgetId) {
    budgetId = getStringItem(ACTIVE_BUDGET_KEY) ?? null
  }

  if (!budgetId) return null

  // Budget ID might be a local UUID (before insertIdMap processed) or a
  // Convex _id (after sync).  Resolve by checking convexId first, then id.
  const row = await db
    .select()
    .from(financeBudgets)
    .where(eq(financeBudgets.convexId, budgetId))
    .get()

  // Fallback to id column (local UUID not yet resolved by insertIdMap)
  const rowById = !row
    ? await db
        .select()
        .from(financeBudgets)
        .where(eq(financeBudgets.id, budgetId))
        .get()
    : null

  const found = row ?? rowById

  if (!found) {
    // Stale reference — clean up
    removeItem(ACTIVE_BUDGET_KEY)
    return null
  }

  return drizzleRowToBudget(found)
}

async function setActive(userId: string, budgetId: string): Promise<void> {
  // 1. Write to user_preferences (triggers sync queue → Convex → other devices)
  await userPreferencesRepository.set(ACTIVE_BUDGET_KEY, budgetId, userId)

  // 2. Persist to mmkv (localStorage on web) for fast page-refresh recovery
  setStringItem(ACTIVE_BUDGET_KEY, budgetId)

  bumpWriteCount()
}

export const budgetRepository = { list, getById, create, update, deleteBudget, getActive, setActive }
