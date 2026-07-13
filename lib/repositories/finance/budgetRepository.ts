import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeBudgets, syncMeta } from '@/lib/db/schema'
import type { Budget } from '@/lib/types/finance'
import type { BudgetId, UserId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

function drizzleRowToBudget(row: typeof financeBudgets.$inferSelect): Budget {
  return {
    id: (row.convexId ?? row.id) as BudgetId,
    userId: row.userId as Budget['userId'],
    name: row.name,
    isDeleted: row.isDeleted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function list(userId: string): Promise<Budget[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgets)
    .where(
      and(
        eq(financeBudgets.userId, userId),
        eq(financeBudgets.isDeleted, false),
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
    isDeleted: false,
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

async function softDelete(id: string): Promise<WriteResult<Budget>> {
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
    .set({ isDeleted: true, updatedAt: now })
    .where(eq(financeBudgets.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_budgets',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id, deletedAt: now },
  })

  return { data: previous, queued: true }
}

async function getActive(userId: string): Promise<Budget | null> {
  const db = await getDb()
  const meta = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'activeBudgetId'))
    .get()

  if (!meta) return null

  const row = await db
    .select()
    .from(financeBudgets)
    .where(
      and(
        eq(financeBudgets.convexId, meta.value),
        eq(financeBudgets.isDeleted, false),
      ),
    )
    .get()

  return row ? drizzleRowToBudget(row) : null
}

async function setActive(userId: string, budgetId: string): Promise<void> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'activeBudgetId'))
    .get()

  if (existing) {
    await db
      .update(syncMeta)
      .set({ value: budgetId })
      .where(eq(syncMeta.key, 'activeBudgetId'))
  } else {
    await db
      .insert(syncMeta)
      .values({ key: 'activeBudgetId', value: budgetId })
  }
}

export const budgetRepository = { list, getById, create, update, softDelete, getActive, setActive }
