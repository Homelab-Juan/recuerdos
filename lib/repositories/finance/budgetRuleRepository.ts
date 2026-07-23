import { eq, and, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeBudgetRules } from '@/lib/db/schema'
import type { BudgetRule } from '@/lib/types/finance'
import type { FinancePillar } from '@/lib/types/finance'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'

export type BudgetRuleWithId = BudgetRule & { id: string }

function drizzleRowToBudgetRule(row: typeof financeBudgetRules.$inferSelect): BudgetRuleWithId {
  return {
    id: row.convexId ?? row.id,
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

async function listByBudget(budgetId: string): Promise<BudgetRuleWithId[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(eq(financeBudgetRules.budgetId, budgetId))
    .orderBy(desc(financeBudgetRules.createdAt))

  return rows.map(drizzleRowToBudgetRule)
}

async function listByUser(userId: string): Promise<BudgetRuleWithId[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(eq(financeBudgetRules.userId, userId))
    .orderBy(desc(financeBudgetRules.createdAt))

  return rows.map(drizzleRowToBudgetRule)
}

async function listByPillar(userId: string, pillar: FinancePillar): Promise<BudgetRuleWithId[]> {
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

async function getById(id: string): Promise<BudgetRuleWithId | null> {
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

const MAX_PAST_MONTHS_TO_PRESERVE = 60

function validateMonthKeyShape(monthKey: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) {
    throw new Error(`monthKey inválido: ${monthKey}`)
  }
}

function shiftMonth(monthKey: string, delta: number): string {
  const [yStr, mStr] = monthKey.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  if (!y || !m) throw new Error(`monthKey inválido: ${monthKey}`)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function enumerateMonths(startInclusive: string, endExclusive: string): string[] {
  const out: string[] = []
  let cur = startInclusive
  while (cur < endExclusive) {
    out.push(cur)
    cur = shiftMonth(cur, 1)
  }
  return out
}

function enumerateYearlyMonths(
  startInclusive: string,
  endExclusive: string,
  monthOfYear: number,
): string[] {
  const out: string[] = []
  let cur = startInclusive
  while (cur < endExclusive) {
    if (Number(cur.slice(5, 7)) === monthOfYear) {
      out.push(cur)
    }
    cur = shiftMonth(cur, 1)
  }
  return out
}

async function archiveBudgetRuleFromMonth(
  ruleId: string,
  fromMonthKey: string,
  fromAmount: number = 0,
): Promise<{ ok: boolean; detached: boolean; pastPreserved: number }> {
  validateMonthKeyShape(fromMonthKey)

  const db = await getDb()
  const existing = await db
    .select()
    .from(financeBudgetRules)
    .where(eq(financeBudgetRules.convexId, ruleId))
    .get()

  if (!existing) {
    throw new Error('Regla no encontrada')
  }

  const rule = drizzleRowToBudgetRule(existing)

  if (rule.kind === 'one_month') {
    await db.delete(financeBudgetRules).where(eq(financeBudgetRules.convexId, ruleId))
    await enqueueWrite({
      operation: 'delete',
      tableName: 'finance_budget_rules',
      recordId: rule.id,
      payload: { id: rule.id },
    })
    return { ok: true, detached: false, pastPreserved: 0 }
  }

  if (rule.kind === 'goal') {
    throw new Error('No se puede eliminar un mes específico de una regla-meta')
  }

  if (rule.amount == null) {
    throw new Error('La regla no tiene importe')
  }

  if (rule.pillar !== 'income' && rule.pillar !== 'expense') {
    throw new Error('La detonación solo aplica a reglas de income/expense')
  }

  if (fromAmount < 0) {
    throw new Error('fromAmount debe ser >= 0')
  }

  const startDate = new Date(rule.createdAt)
  const startMonthKey = `${startDate.getUTCFullYear()}-${String(startDate.getUTCMonth() + 1).padStart(2, '0')}`

  if (startMonthKey > fromMonthKey) {
    throw new Error(
      `El mes ${fromMonthKey} es anterior a la creación de la regla (${startMonthKey})`,
    )
  }

  const isYearly = rule.frequency === 'yearly' || rule.frequency === 'intervalYears'
  let pastMonthKeys: string[]
  if (isYearly) {
    if (rule.monthOfYear === undefined) {
      const fallbackMonth = new Date(rule.createdAt).getUTCMonth() + 1
      pastMonthKeys = enumerateYearlyMonths(startMonthKey, fromMonthKey, fallbackMonth)
    } else {
      pastMonthKeys = enumerateYearlyMonths(startMonthKey, fromMonthKey, rule.monthOfYear)
    }
  } else {
    pastMonthKeys = enumerateMonths(startMonthKey, fromMonthKey)
  }

  if (pastMonthKeys.length > MAX_PAST_MONTHS_TO_PRESERVE) {
    pastMonthKeys = pastMonthKeys.slice(-MAX_PAST_MONTHS_TO_PRESERVE)
  }

  const allActive = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, rule.userId),
        eq(financeBudgetRules.pillar, rule.pillar),
        eq(financeBudgetRules.isActive, true),
      ),
    )

  const conflicting = allActive.find(
    (r) =>
      r.convexId !== rule.id &&
      r.categoryId === rule.categoryId &&
      r.kind === 'one_month' &&
      r.monthKey !== null &&
      (pastMonthKeys.includes(r.monthKey) || r.monthKey === fromMonthKey),
  )

  if (conflicting) {
    throw new Error(
      `Ya existe una regla puntual para ${conflicting.monthKey}; archívala primero`,
    )
  }

  const now = Date.now()
  const budgetId = rule.budgetId ?? null

  const insertRule = async (monthKey: string, amount: number) => {
    const recordId = generateId()
    await db.insert(financeBudgetRules).values({
      id: recordId,
      userId: rule.userId,
      categoryId: rule.categoryId,
      budgetId,
      pillar: rule.pillar,
      kind: 'one_month',
      amount,
      monthKey,
      isActive: true,
      convexId: recordId,
      createdAt: now,
      updatedAt: now,
    })
    await enqueueWrite({
      operation: 'insert',
      tableName: 'finance_budget_rules',
      recordId,
      payload: {
        id: recordId,
        userId: rule.userId,
        categoryId: rule.categoryId,
        budgetId,
        pillar: rule.pillar,
        kind: 'one_month',
        amount,
        monthKey,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    })
  }

  for (const pastMonthKey of pastMonthKeys) {
    await insertRule(pastMonthKey, rule.amount)
  }
  await insertRule(fromMonthKey, fromAmount)

  await db.delete(financeBudgetRules).where(eq(financeBudgetRules.convexId, ruleId))
  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_budget_rules',
    recordId: rule.id,
    payload: { id: rule.id },
  })

  return { ok: true, detached: true, pastPreserved: pastMonthKeys.length }
}

export const budgetRuleRepository = {
  listByBudget,
  listByUser,
  listByPillar,
  getById,
  create,
  update,
  deleteBudgetRule,
  listGoalRulesForUser,
  archiveBudgetRuleFromMonth,
}
