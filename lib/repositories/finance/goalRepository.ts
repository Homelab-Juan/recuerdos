import { eq, and, desc, isNotNull } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeGoals, financeBudgetRules, financeTransactions, financeWealthAllocations } from '@/lib/db/schema'
import type { FinanceGoal } from '@/lib/types/finance'
import type { WealthAllocationLine } from '@/lib/types/wealth'
import type { GoalId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import { mergeGoalRealized } from './goalProgress'
import { transactionRepository } from './transactionRepository'
import { wealthRepository } from './wealthRepository'
import type { EmergencyFundAccountBalance, EmergencyFundAccountSelection } from '@/lib/types/finance'
import { toDayKey } from '@/shared/utils/dateUtils'

export interface GoalWithProgress {
  goalId: string
  name: string
  targetAmount: number
  currentValue: number
}

export interface GoalListOptions {
  active?: boolean
  pillar?: 'savings' | 'investment'
}

function drizzleRowToGoal(row: typeof financeGoals.$inferSelect): FinanceGoal {
  return {
    id: (row.convexId ?? row.id) as GoalId,
    userId: row.userId as FinanceGoal['userId'],
    name: row.name,
    pillar: row.pillar as FinanceGoal['pillar'],
    categoryId: row.categoryId as FinanceGoal['categoryId'],
    purpose: (row.purpose as FinanceGoal['purpose']) ?? undefined,
    recurringId: row.recurringId ?? undefined,
    targetAmount: row.targetAmount,
    startDayKey: row.startDayKey,
    estimatedGoalDayKey: row.estimatedGoalDayKey ?? undefined,
    userMonthlyPace: row.userMonthlyPace ?? undefined,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function list(userId: string, opts?: GoalListOptions): Promise<FinanceGoal[]> {
  const db = await getDb()
  const conditions = [
    eq(financeGoals.userId, userId),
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
  data: Omit<FinanceGoal, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<WriteResult<FinanceGoal>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  // Strategy 16-A: resolve the parent category FK so a goal created after its
  // category round-tripped links to the real Convex `_id`.
  const categoryId = await resolveFkField('finance_categories', data.categoryId)

  await db.insert(financeGoals).values({
    id: recordId,
    userId: data.userId,
    name: data.name,
    pillar: data.pillar,
    categoryId: (categoryId ?? null) as string | null,
    purpose: (data.purpose ?? 'goal') as string,
    recurringId: (data.recurringId ?? null) as string | null,
    targetAmount: data.targetAmount,
    startDayKey: data.startDayKey,
    estimatedGoalDayKey: data.estimatedGoalDayKey ?? null,
    userMonthlyPace: data.userMonthlyPace ?? null,
    isActive: data.isActive,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const goal: FinanceGoal = {
    id: recordId as GoalId,
    ...data,
    ...(categoryId ? { categoryId: categoryId as FinanceGoal['categoryId'] } : {}),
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
  patch: Partial<Omit<FinanceGoal, 'id' | 'createdAt' | 'updatedAt' | 'estimatedGoalDayKey' | 'userMonthlyPace'>> & {
    estimatedGoalDayKey?: string | null
    userMonthlyPace?: number | null
  },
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
      categoryId: patch.categoryId !== undefined ? patch.categoryId : existing.categoryId,
      purpose: patch.purpose !== undefined ? patch.purpose : existing.purpose,
      recurringId: patch.recurringId !== undefined ? patch.recurringId : existing.recurringId,
      estimatedGoalDayKey: patch.estimatedGoalDayKey !== undefined ? patch.estimatedGoalDayKey : existing.estimatedGoalDayKey,
      userMonthlyPace: patch.userMonthlyPace !== undefined ? patch.userMonthlyPace : existing.userMonthlyPace,
      updatedAt: now,
    } as unknown as typeof financeGoals.$inferInsert)
    .where(eq(financeGoals.convexId, id))

  const updated: FinanceGoal = {
    ...previous,
    ...patch,
    estimatedGoalDayKey: patch.estimatedGoalDayKey === null ? undefined : patch.estimatedGoalDayKey ?? previous.estimatedGoalDayKey,
    userMonthlyPace: patch.userMonthlyPace === null ? undefined : patch.userMonthlyPace ?? previous.userMonthlyPace,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_goals',
    recordId: existing.convexId ?? existing.id,
    payload: updated as unknown as Record<string, unknown>,
  })

  return { data: updated, queued: true }
}

async function deleteGoal(id: GoalId): Promise<WriteResult<FinanceGoal>> {
  const db = await getDb()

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
    .delete(financeGoals)
    .where(eq(financeGoals.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_goals',
    recordId: existing.convexId ?? existing.id,
    payload: { id: existing.convexId ?? existing.id },
  })

  return { data: previous, queued: true }
}

async function listWithProgress(
  userId: string,
  pillar?: 'savings' | 'investment',
): Promise<GoalWithProgress[]> {
  const db = await getDb()

  // Load goals for the user
  const goalRows = await db
    .select()
    .from(financeGoals)
    .where(
      and(
        eq(financeGoals.userId, userId),
        eq(financeGoals.isActive, true),
        ...(pillar ? [eq(financeGoals.pillar, pillar)] : []),
      ),
    )

  if (goalRows.length === 0) return []

  // Load budget rules of kind 'goal' to map ruleId → goalId
  const ruleRows = await db
    .select({ id: financeBudgetRules.id, goalId: financeBudgetRules.goalId })
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, userId),
        eq(financeBudgetRules.kind, 'goal'),
        eq(financeBudgetRules.isActive, true),
        isNotNull(financeBudgetRules.goalId),
      ),
    )

  const ruleIdToGoalId = new Map<string, string>()
  for (const r of ruleRows) {
    if (r.goalId) ruleIdToGoalId.set(r.id, r.goalId)
  }

  // Load transactions with goalAllocations to compute realized amounts
  const txRows = await db
    .select({ id: financeTransactions.id, goalAllocations: financeTransactions.goalAllocations })
    .from(financeTransactions)
    .where(
      and(
        eq(financeTransactions.userId, userId),
        isNotNull(financeTransactions.goalAllocations),
      ),
    )

  const transactionsWithLegacy = new Set(txRows.map((tx) => String(tx.id)))
  const legacyByGoal = new Map<string, number>()
  for (const tx of txRows) {
    const allocations: Array<{ ruleId: string; amount: number }> =
      (tx.goalAllocations as unknown as Array<{ ruleId: string; amount: number }>) ?? []
    for (const alloc of allocations) {
      const goalId = ruleIdToGoalId.get(alloc.ruleId)
      if (!goalId) continue
      legacyByGoal.set(
        goalId,
        (legacyByGoal.get(goalId) ?? 0) + alloc.amount,
      )
    }
  }

  // The wealth-allocation system records signed lines with a direct
  // goalId. Merge them in per transaction, skipping transactions that
  // already contribute through legacy goalAllocations so nothing is
  // double counted. Negative lines (withdrawals) reduce progress.
  const wealthRows = await db
    .select()
    .from(financeWealthAllocations)
    .where(eq(financeWealthAllocations.userId, userId))
  const wealthByTransaction = new Map<string, WealthAllocationLine[]>()
  for (const row of wealthRows) {
    const lines = wealthByTransaction.get(row.transactionId) ?? []
    lines.push({
      pillar: row.pillar as WealthAllocationLine['pillar'],
      purpose: row.purpose as WealthAllocationLine['purpose'],
      amount: row.amount,
      ...(row.goalId ? { goalId: row.goalId } : {}),
      order: row.order,
    })
    wealthByTransaction.set(row.transactionId, lines)
  }

  const realizedByGoal = mergeGoalRealized(legacyByGoal, transactionsWithLegacy, wealthByTransaction)

  return goalRows.map((g) => ({
    goalId: g.convexId ?? g.id,
    name: g.name,
    targetAmount: g.targetAmount,
    currentValue: realizedByGoal.get(g.id) ?? 0,
  }))
}

async function contributeToGeneralSavings(params: {
  userId: string
  goalName: string
  amount: number
  selection: EmergencyFundAccountSelection
  accounts: EmergencyFundAccountBalance[]
}): Promise<void> {
  if (!Number.isFinite(params.amount) || params.amount <= 0) throw new Error('General savings contribution must be positive')
  const selectedIds = params.selection.scope === 'selected' ? (params.selection.accountIds ?? []) : null
  const available = selectedIds === null
    ? params.accounts
    : params.accounts.filter((account) => selectedIds.some((id) => String(id) === String(account.accountId)))
  if (available.length === 0 || params.amount > available.reduce((sum, account) => sum + account.balance, 0) + 0.0001) {
    throw new Error('General savings contribution exceeds available balance')
  }
  let remaining = params.amount
  const ordered = [...available].sort((a, b) => String(a.accountId).localeCompare(String(b.accountId)))
  for (const account of ordered) {
    if (remaining <= 0) break
    const contribution = Math.min(account.balance, remaining)
    if (contribution <= 0) continue
    await transactionRepository.create({
      userId: params.userId as never,
      accountId: account.accountId,
      name: `Aportación a ${params.goalName}`,
      amount: contribution,
      kind: 'expense',
      pillar: 'savings',
      occurredAt: Date.now(),
      dayKey: toDayKey(new Date()),
      source: 'general_savings_contribution',
      excludeFromBudget: true,
    })
    remaining -= contribution
  }
  if (remaining > 0.0001) throw new Error('General savings contribution exceeds available balance')
}

async function contributeFromAccounts(params: {
  userId: string
  goalId: GoalId
  goalName: string
  amount: number
  selection: EmergencyFundAccountSelection
  accounts: EmergencyFundAccountBalance[]
}): Promise<void> {
  if (!Number.isFinite(params.amount) || params.amount <= 0) throw new Error('Goal contribution must be positive')
  const selectedIds = params.selection.scope === 'selected' ? (params.selection.accountIds ?? []) : null
  const available = selectedIds === null
    ? params.accounts
    : params.accounts.filter((account) => selectedIds.some((id) => String(id) === String(account.accountId)))
  if (available.length === 0 || params.amount > available.reduce((sum, account) => sum + account.balance, 0) + 0.0001) {
    throw new Error('Goal contribution exceeds available balance')
  }
  let remaining = params.amount
  const ordered = [...available].sort((a, b) => String(a.accountId).localeCompare(String(b.accountId)))
  for (const account of ordered) {
    if (remaining <= 0) break
    const contribution = Math.min(account.balance, remaining)
    if (contribution <= 0) continue
    const dayKey = toDayKey(new Date())
    const result = await transactionRepository.create({
      userId: params.userId as never,
      accountId: account.accountId,
      name: `Aportación a ${params.goalName}`,
      amount: contribution,
      kind: 'expense',
      pillar: 'savings',
      occurredAt: Date.now(),
      dayKey,
      source: 'goal_contribution',
      excludeFromBudget: true,
    })
    await wealthRepository.replaceAllocations(params.userId, result.id, [{ pillar: 'savings', purpose: 'goal', amount: contribution, goalId: params.goalId, order: 0 }])
    remaining -= contribution
  }
  if (remaining > 0.0001) throw new Error('Goal contribution exceeds available balance')
}

export const goalRepository = { list, getById, create, update, deleteGoal, listWithProgress, contributeFromAccounts, contributeToGeneralSavings }
