import { eq, and, desc, or } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeBudgetRules } from '@/lib/db/schema'
import type { BudgetRule } from '@/lib/types/finance'
import type { FinancePillar } from '@/lib/types/finance'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import { budgetRepository } from '@/lib/repositories/finance/budgetRepository'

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
    .where(
      or(
        eq(financeBudgetRules.convexId, id),
        eq(financeBudgetRules.id, id),
      ),
    )
    .get()

  return row ? drizzleRowToBudgetRule(row) : null
}

async function create(
  data: Omit<BudgetRule, 'createdAt' | 'updatedAt'>,
  opts?: { deferPush?: boolean },
): Promise<WriteResult<BudgetRule> & { id: string }> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  // Strategy 16-A: resolve the parent budget/category/goal FKs so a rule
  // created after its parents round-tripped links to real Convex ids.
  const [budgetId, categoryId, goalId] = await Promise.all([
    resolveFkField('finance_budgets', data.budgetId),
    resolveFkField('finance_categories', data.categoryId),
    resolveFkField('finance_goals', data.goalId),
  ])

  await db.insert(financeBudgetRules).values({
    id: recordId,
    userId: data.userId,
    categoryId: categoryId as string,
    budgetId: (budgetId ?? null) as string | null,
    pillar: data.pillar,
    kind: data.kind,
    amount: data.amount ?? null,
    frequency: data.frequency ?? null,
    goalId: (goalId ?? null) as string | null,
    monthKey: data.monthKey ?? null,
    monthOfYear: data.monthOfYear ?? null,
    isActive: data.isActive,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const budgetRule: BudgetRule = {
    ...data,
    ...(budgetId ? { budgetId: budgetId as BudgetRule['budgetId'] } : {}),
    ...(categoryId ? { categoryId: categoryId as BudgetRule['categoryId'] } : {}),
    ...(goalId ? { goalId: goalId as BudgetRule['goalId'] } : {}),
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_budget_rules',
    recordId,
    payload: budgetRule as unknown as Record<string, unknown>,
    ...(opts?.deferPush ? { deferPush: true } : {}),
  })

  return { data: budgetRule, id: recordId, queued: true }
}

async function update(
  id: string,
  data: Partial<Omit<BudgetRule, 'createdAt' | 'updatedAt'>>,
  opts?: { deferPush?: boolean },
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
    ...(opts?.deferPush ? { deferPush: true } : {}),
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

/**
 * Local-first port of the Convex `setBudgetForMonth` mutation
 * (`convex/finance/budgetRules.ts:482`) — the year-grid cell edit.
 *
 * Writes a `kind: "one_month"` override anchored to a single month for
 * (user, category, pillar) inside the user's ACTIVE budget. If an active
 * one_month rule already exists for that shape, its amount is patched
 * (and a legacy unbudgeted rule is adopted into the active budget by
 * setting its `budgetId`); otherwise a new rule is inserted. Validation
 * mirrors the server: monthKey shape, non-negative finite amount, and
 * pillar restricted to income/expense (savings/investment are goal-only
 * per `PILLAR_KIND_COMBOS`).
 *
 * Ownership gate: intentionally NOT mirrored locally. The local repositories
 * never import from `convex/`, and the full share/group grant graph is not
 * available on-device, so this method validates shape and scoping only and
 * relies on `applyChanges`' server-side ownership validation to reject any
 * unauthorized write after the fact — the same policy every other migrated
 * finance write follows. See
 * `docs/history/local-first-audit/fixes/19-ui-migration-component-4-budget-cell.md` for
 * the full decision.
 */
async function setBudgetForMonth(
  userId: string,
  args: { categoryId: string; monthKey: string; pillar: FinancePillar; amount: number },
): Promise<{ ruleId: string; created: boolean }> {
  validateMonthKeyShape(args.monthKey)
  if (!(args.amount >= 0) || !Number.isFinite(args.amount)) {
    throw new Error('Importe invalido')
  }
  if (args.pillar !== 'income' && args.pillar !== 'expense') {
    throw new Error('one_month solo aplica a income/expense')
  }

  const activeBudget = await budgetRepository.getActive(userId)
  if (!activeBudget) {
    throw new Error('No tienes un presupuesto activo. Activa uno antes de editar.')
  }
  const budgetId = activeBudget.id

  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, userId),
        eq(financeBudgetRules.pillar, args.pillar),
        eq(financeBudgetRules.isActive, true),
        eq(financeBudgetRules.kind, 'one_month'),
        eq(financeBudgetRules.monthKey, args.monthKey),
      ),
    )
    .all()
  // Mirrors the server's find: an existing rule scoped to the active budget
  // OR a legacy unbudgeted rule (budgetId null locally ≈ undefined on Convex)
  // that must be adopted into the active budget.
  const existing = rows.find(
    (r) =>
      r.categoryId === args.categoryId &&
      (r.budgetId === null || r.budgetId === budgetId),
  )

  const now = Date.now()

  if (existing) {
    const patch: Record<string, unknown> = { amount: args.amount, updatedAt: now }
    if (existing.budgetId == null) {
      patch.budgetId = budgetId
    }
    await db
      .update(financeBudgetRules)
      .set(patch as unknown as typeof financeBudgetRules.$inferInsert)
      .where(eq(financeBudgetRules.convexId, existing.convexId ?? existing.id))

    await enqueueWrite({
      operation: 'update',
      tableName: 'finance_budget_rules',
      recordId: existing.convexId ?? existing.id,
      payload: patch,
    })

    return { ruleId: existing.convexId ?? existing.id, created: false }
  }

  const recordId = generateId()
  await db.insert(financeBudgetRules).values({
    id: recordId,
    userId,
    categoryId: args.categoryId,
    budgetId,
    pillar: args.pillar,
    kind: 'one_month',
    amount: args.amount,
    frequency: null,
    goalId: null,
    monthKey: args.monthKey,
    monthOfYear: null,
    isActive: true,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const budgetRule: BudgetRule = {
    userId: userId as BudgetRule['userId'],
    categoryId: args.categoryId as BudgetRule['categoryId'],
    budgetId: budgetId as BudgetRule['budgetId'],
    pillar: args.pillar,
    kind: 'one_month',
    amount: args.amount,
    monthKey: args.monthKey,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_budget_rules',
    recordId,
    payload: budgetRule as unknown as Record<string, unknown>,
  })

  return { ruleId: recordId, created: true }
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

/** Remove a month-specific override so the recurring rule applies again. */
async function restoreBudgetRuleForMonth(
  userId: string,
  args: { categoryId: string; pillar: FinancePillar; monthKey: string },
): Promise<boolean> {
  validateMonthKeyShape(args.monthKey)
  const activeBudget = await budgetRepository.getActive(userId)
  if (!activeBudget) return false

  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, userId),
        eq(financeBudgetRules.budgetId, activeBudget.id),
        eq(financeBudgetRules.categoryId, args.categoryId),
        eq(financeBudgetRules.pillar, args.pillar),
        eq(financeBudgetRules.kind, 'one_month'),
        eq(financeBudgetRules.monthKey, args.monthKey),
        eq(financeBudgetRules.isActive, true),
      ),
    )
    .all()

  if (rows.length === 0) return false
  for (const row of rows) {
    const recordId = row.convexId ?? row.id
    await db.delete(financeBudgetRules).where(eq(financeBudgetRules.convexId, recordId))
    await enqueueWrite({
      operation: 'delete',
      tableName: 'finance_budget_rules',
      recordId,
      payload: { id: recordId },
    })
  }
  return true
}

export const budgetRuleRepository = {
  listByBudget,
  listByUser,
  listByPillar,
  getById,
  create,
  update,
  deleteBudgetRule,
  setBudgetForMonth,
  listGoalRulesForUser,
  archiveBudgetRuleFromMonth,
  restoreBudgetRuleForMonth,
}
