import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeBudgetRules } from '@/lib/db/schema'
import type { BudgetRule } from '@/lib/types/finance'
import type { FinancePillar } from '@/lib/types/finance'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

function drizzleRowToBudgetRule(row: typeof financeBudgetRules.$inferSelect): BudgetRule {
  return {
    userId: row.userId as BudgetRule['userId'],
    categoryId: row.categoryId as BudgetRule['categoryId'],
    budgetId: row.budgetId as BudgetRule['budgetId'],
    pillar: row.pillar as FinancePillar,
    kind: row.kind as BudgetRule['kind'],
    amount: row.amount ?? undefined,
    frequency: row.frequency as BudgetRule['frequency'],
    goalId: row.goalId as BudgetRule['goalId'],
    monthKey: row.monthKey ?? undefined,
    monthOfYear: row.monthOfYear ?? undefined,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function listByBudget(budgetId: string): Promise<BudgetRule[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(eq(financeBudgetRules.budgetId, budgetId))
    .orderBy(desc(financeBudgetRules.createdAt))

  return rows.map(drizzleRowToBudgetRule)
}

async function listByUser(userId: string): Promise<BudgetRule[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(eq(financeBudgetRules.userId, userId))
    .orderBy(desc(financeBudgetRules.createdAt))

  return rows.map(drizzleRowToBudgetRule)
}

async function listByPillar(userId: string, pillar: FinancePillar): Promise<BudgetRule[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, userId),
        eq(financeBudgetRules.pillar, pillar),
      ),
    )
    .orderBy(desc(financeBudgetRules.createdAt))

  return rows.map(drizzleRowToBudgetRule)
}

async function getById(id: string): Promise<BudgetRule | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeBudgetRules)
    .where(eq(financeBudgetRules.convexId, id))
    .get()

  return row ? drizzleRowToBudgetRule(row) : null
}

async function create(
  data: Omit<BudgetRule, 'createdAt' | 'updatedAt'>,
): Promise<WriteResult<BudgetRule> & { id: string }> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  await db.insert(financeBudgetRules).values({
    id: recordId,
    userId: data.userId,
    categoryId: data.categoryId,
    budgetId: data.budgetId ?? null,
    pillar: data.pillar,
    kind: data.kind,
    amount: data.amount ?? null,
    frequency: data.frequency ?? null,
    goalId: data.goalId ?? null,
    monthKey: data.monthKey ?? null,
    monthOfYear: data.monthOfYear ?? null,
    isActive: data.isActive,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const budgetRule: BudgetRule = {
    ...data,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_budget_rules',
    recordId,
    payload: budgetRule as unknown as Record<string, unknown>,
  })

  return { data: budgetRule, id: recordId, queued: true }
}

async function update(
  id: string,
  data: Partial<Omit<BudgetRule, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<BudgetRule>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeBudgetRules)
    .where(eq(financeBudgetRules.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Budget rule not found: ${id}`)
  }

  const previous = drizzleRowToBudgetRule(existing)

  await db
    .update(financeBudgetRules)
    .set({ ...data, updatedAt: now } as unknown as typeof financeBudgetRules.$inferInsert)
    .where(eq(financeBudgetRules.convexId, id))

  const updated: BudgetRule = { ...previous, ...data, updatedAt: now }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_budget_rules',
    recordId: existing.convexId ?? existing.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function deleteBudgetRule(id: string): Promise<WriteResult<BudgetRule>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeBudgetRules)
    .where(eq(financeBudgetRules.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Budget rule not found: ${id}`)
  }

  const previous = drizzleRowToBudgetRule(existing)

  await db
    .delete(financeBudgetRules)
    .where(eq(financeBudgetRules.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_budget_rules',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })

  return { data: previous, queued: true }
}

async function listGoalRulesForUser(
  userId: string,
  pillar?: string,
): Promise<Array<{ ruleId: string; categoryId: string; pillar: string; goalId?: string }>> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, userId),
        eq(financeBudgetRules.kind, 'goal'),
        eq(financeBudgetRules.isActive, true),
        ...(pillar ? [eq(financeBudgetRules.pillar, pillar)] : []),
      ),
    )

  return rows.map((r) => ({
    ruleId: r.id,
    categoryId: r.categoryId,
    pillar: r.pillar,
    goalId: r.goalId ?? undefined,
  }))
}

export const budgetRuleRepository = { listByBudget, listByUser, listByPillar, getById, create, update, deleteBudgetRule, listGoalRulesForUser }
