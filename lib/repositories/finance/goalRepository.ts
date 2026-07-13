import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeGoals } from '@/lib/db/schema'
import type { FinanceGoal } from '@/lib/types/finance'
import type { GoalId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

export interface GoalListOptions {
  active?: boolean
  pillar?: 'savings' | 'investment'
}

function drizzleRowToGoal(row: typeof financeGoals.$inferSelect): FinanceGoal {
  return {
    userId: row.userId as FinanceGoal['userId'],
    name: row.name,
    pillar: row.pillar as FinanceGoal['pillar'],
    categoryId: row.categoryId as FinanceGoal['categoryId'],
    targetAmount: row.targetAmount,
    startDayKey: row.startDayKey,
    estimatedGoalDayKey: row.estimatedGoalDayKey ?? undefined,
    userMonthlyPace: row.userMonthlyPace ?? undefined,
    isActive: row.isActive,
    isDeleted: row.isDeleted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function list(userId: string, opts?: GoalListOptions): Promise<FinanceGoal[]> {
  const db = await getDb()
  const conditions = [
    eq(financeGoals.userId, userId),
    eq(financeGoals.isDeleted, false),
  ]
  if (opts?.active !== undefined) {
    conditions.push(eq(financeGoals.isActive, opts.active))
  }
  if (opts?.pillar) {
    conditions.push(eq(financeGoals.pillar, opts.pillar))
  }
  const rows = await db
    .select()
    .from(financeGoals)
    .where(and(...conditions))
    .orderBy(desc(financeGoals.createdAt))

  return rows.map(drizzleRowToGoal)
}

async function getById(id: GoalId): Promise<FinanceGoal | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeGoals)
    .where(eq(financeGoals.convexId, id))
    .get()

  return row ? drizzleRowToGoal(row) : null
}

async function create(
  data: Omit<FinanceGoal, 'createdAt' | 'updatedAt'>,
): Promise<WriteResult<FinanceGoal>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeGoals).values({
    id: recordId,
    userId: data.userId,
    name: data.name,
    pillar: data.pillar,
    categoryId: data.categoryId ?? null,
    targetAmount: data.targetAmount,
    startDayKey: data.startDayKey,
    estimatedGoalDayKey: data.estimatedGoalDayKey ?? null,
    userMonthlyPace: data.userMonthlyPace ?? null,
    isActive: data.isActive,
    isDeleted: data.isDeleted,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const goal: FinanceGoal = {
    ...data,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_goals',
    recordId,
    payload: goal as unknown as Record<string, unknown>,
  })

  return { data: goal, queued: true }
}

async function update(
  id: GoalId,
  patch: Partial<Omit<FinanceGoal, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<FinanceGoal>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeGoals)
    .where(eq(financeGoals.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Goal not found: ${id}`)
  }

  const previous = drizzleRowToGoal(existing)

  await db
    .update(financeGoals)
    .set({
      ...patch,
      categoryId: patch.categoryId ?? existing.categoryId,
      estimatedGoalDayKey: patch.estimatedGoalDayKey ?? existing.estimatedGoalDayKey,
      userMonthlyPace: patch.userMonthlyPace ?? existing.userMonthlyPace,
      updatedAt: now,
    } as unknown as typeof financeGoals.$inferInsert)
    .where(eq(financeGoals.convexId, id))

  const updated: FinanceGoal = { ...previous, ...patch, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_goals',
    recordId: existing.convexId ?? existing.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function softDelete(id: GoalId): Promise<WriteResult<FinanceGoal>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeGoals)
    .where(eq(financeGoals.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Goal not found: ${id}`)
  }

  const previous = drizzleRowToGoal(existing)

  await db
    .update(financeGoals)
    .set({ isDeleted: true, updatedAt: now })
    .where(eq(financeGoals.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_goals',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id, deletedAt: now },
  })

  return { data: previous, queued: true }
}

export const goalRepository = { list, getById, create, update, softDelete }
