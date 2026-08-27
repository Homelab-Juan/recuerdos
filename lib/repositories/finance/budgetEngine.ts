// ── Budget engine — pure computations (shared for Convex + local) ─────────
//
// Pure computation functions ported from `convex/finance/budgetEngine.ts` and
// `convex/finance/budgetTree.ts`. These accept plain JS objects (no Convex
// Doc types) so they work in both environments.

import type { FinancePillar } from '@/lib/types/finance'
import type { RecurringFrequency } from '@/lib/finance/budgetMath'
import { getMonthlyAmount, expectedOccurrencesInMonth, isBudgetedTransaction } from '@/lib/finance/budgetMath'

// Re-export so consumers (e.g. recurringRepository) can import from this module.
export { getMonthlyAmount, expectedOccurrencesInMonth, isBudgetedTransaction }

export type { RecurringFrequency }

// ── Types ─────────────────────────────────────────────────────────────────

export type GoalAllocation = {
  ruleId: string
  amount: number
  order?: number
}

export type ExpandedLine = {
  id: string
  parentId: string
  splitItemId?: string
  amount: number
  categoryId?: string
  savingId?: string
  accountId: string
  toAccountId?: string
  kind: 'income' | 'expense' | 'transfer' | 'initial_balance'
  dayKey: string
  occurredAt: number
  pillar?: FinancePillar
  goalAllocations?: GoalAllocation[]
  isSplitChild: boolean
  parentName?: string
  name?: string
  loanId?: string
  recurringId?: string
  storeId?: string
  splitGroupId?: string
  splitStatus?: 'draft' | 'final'
  excludeFromBudget?: boolean
}

export type PillarRow = {
  id: string
  name: string
  pillar: FinancePillar
  color?: string
  categoryId?: string
  goalId?: string
  ruleId?: string
  planned: number
  realized: number
  pending: number
  monthsUntilTarget?: number
  goalStatus?: 'on_track' | 'behind' | 'ahead'
  isContainer?: boolean
  ruleKind?: 'fixed' | 'goal' | 'one_month'
  frequency?: string
  monthKey?: string
  isShared?: boolean
  ownerId?: string
}

export type PillarBubbleView = {
  monthKey: string
  today: string
  rows: PillarRow[]
  totalsByPillar: Record<FinancePillar, { planned: number; realized: number; pending: number }>
  isEmpty: boolean
}

export type PillarScopedAmounts = {
  planned: number
  realized: number
}

export type BudgetTreeNode = {
  categoryId: string
  parentId: string | undefined
  name: string
  color: string | undefined
  icon: string | undefined
  isLeaf: boolean
  pillar: FinancePillar | undefined
  planned: number
  realized: number
  actualRealized?: number
  childIds: string[]
  isContainer: boolean
  /** Pillar-scoped planned/realized aggregates over this node's
   *  descendants. `planned`/`realized` are the SIGNED cross-pillar
   *  sum; the view layers use `byPillar[listPillar]` so a
   *  mixed-pillar parent (e.g. an expense parent with an income
   *  subcategory) shows only the side the user is browsing. */
  byPillar: Record<FinancePillar, PillarScopedAmounts>
}

export type BudgetTree = {
  monthKey: string
  today: string
  nodes: BudgetTreeNode[]
  byCategoryId: Record<string, BudgetTreeNode>
  incomeCategoryIds: string[]
  expenseCategoryIds: string[]
  isEmpty: boolean
}

export type BudgetYearGrid = {
  year: number
  today: string
  months: string[]
  byMonth: Record<string, BudgetTree>
}

const PILLARS: readonly FinancePillar[] = ['income', 'expense', 'savings', 'investment']

// ── Goal math ────────────────────────────────────────────────────────────

export type GoalStatus = 'on_track' | 'behind' | 'ahead'

export type GoalInputs = {
  targetAmount: number
  startDayKey: string
  estimatedGoalDayKey?: string
  userMonthlyPace?: number
}

export type GoalComputation = {
  plannedMonthly: number
  monthsLeft: number
  status: GoalStatus
  remaining: number
  percentComplete: number
  expectedByToday: number
}

function parseDayKey(dayKey: string): Date {
  const [y, m, d] = dayKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function monthsBetween(from: Date, to: Date): number {
  const yearDiff = to.getUTCFullYear() - from.getUTCFullYear()
  const monthDiff = to.getUTCMonth() - from.getUTCMonth()
  const dayAdjust = to.getUTCDate() >= from.getUTCDate() ? 0 : -1
  return yearDiff * 12 + monthDiff + dayAdjust
}

function classifyNoDeadlineStatus(
  savedSoFar: number,
  plannedMonthly: number,
  monthsElapsed: number,
): GoalStatus {
  if (plannedMonthly <= 0 || monthsElapsed <= 0) {
    return savedSoFar > 0 ? 'ahead' : 'on_track'
  }
  const expected = plannedMonthly * monthsElapsed
  if (savedSoFar >= expected * 1.05) return 'ahead'
  if (savedSoFar < expected * 0.95) return 'behind'
  return 'on_track'
}

function classifyWithPace(
  savedSoFar: number,
  pace: number,
  monthsElapsed: number,
): GoalStatus {
  if (pace <= 0 || monthsElapsed <= 0) {
    return savedSoFar > 0 ? 'ahead' : 'on_track'
  }
  const expected = pace * monthsElapsed
  if (savedSoFar >= expected * 1.05) return 'ahead'
  if (savedSoFar < expected * 0.95) return 'behind'
  return 'on_track'
}

function classifyWithDeadline(
  savedSoFar: number,
  expectedByToday: number,
): GoalStatus {
  if (savedSoFar < expectedByToday * 0.95) return 'behind'
  if (savedSoFar > expectedByToday * 1.05) return 'ahead'
  return 'on_track'
}

export function planMonthlyContribution(
  goal: GoalInputs,
  savedSoFar: number,
  today: Date,
): GoalComputation {
  const start = parseDayKey(goal.startDayKey)
  const deadline = goal.estimatedGoalDayKey
    ? parseDayKey(goal.estimatedGoalDayKey)
    : undefined

  const remaining = Math.max(0, goal.targetAmount - savedSoFar)
  const percentComplete =
    goal.targetAmount > 0 ? (savedSoFar / goal.targetAmount) * 100 : 0

  if (!deadline) {
    const planned = goal.userMonthlyPace ?? 0
    const monthsElapsed = Math.max(0, monthsBetween(start, today))
    const status = classifyNoDeadlineStatus(savedSoFar, planned, monthsElapsed)
    return {
      plannedMonthly: planned,
      monthsLeft: 0,
      status,
      remaining,
      percentComplete,
      expectedByToday: 0,
    }
  }

  const monthsLeft = Math.max(0, monthsBetween(today, deadline))
  const totalMonths = Math.max(1, monthsBetween(start, deadline))
  const monthsElapsed = Math.max(0, monthsBetween(start, today))
  const expectedByToday =
    goal.targetAmount * (monthsElapsed / totalMonths)

  if (typeof goal.userMonthlyPace === 'number' && goal.userMonthlyPace > 0) {
    const status = classifyWithPace(
      savedSoFar,
      goal.userMonthlyPace,
      monthsElapsed,
    )
    return {
      plannedMonthly: goal.userMonthlyPace,
      monthsLeft,
      status,
      remaining,
      percentComplete,
      expectedByToday,
    }
  }

  const plannedMonthly = monthsLeft > 0 ? remaining / monthsLeft : remaining
  const status = classifyWithDeadline(savedSoFar, expectedByToday)

  return {
    plannedMonthly,
    monthsLeft,
    status,
    remaining,
    percentComplete,
    expectedByToday,
  }
}

export function realizedForRule(
  ruleId: string,
  transactions: Array<{ goalAllocations?: GoalAllocation[] }>,
): number {
  let total = 0
  for (const tx of transactions) {
    if (!tx.goalAllocations) continue
    for (const alloc of tx.goalAllocations) {
      if (alloc.ruleId === ruleId) total += alloc.amount
    }
  }
  return total
}

// (getMonthlyAmount, expectedOccurrencesInMonth, isBudgetedTransaction are
// canonical source: lib/finance/budgetMath.ts)

// ── Month key helpers ────────────────────────────────────────────────────

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number)
  const total = y * 12 + (m - 1) + delta
  const newYear = Math.floor(total / 12)
  const newMonth = total % 12 + 1
  return `${newYear}-${String(newMonth).padStart(2, '0')}`
}

export function enumerateMonths(startInclusive: string, endExclusive: string): string[] {
  const out: string[] = []
  let cur = startInclusive
  while (cur < endExclusive) {
    out.push(cur)
    cur = shiftMonth(cur, 1)
  }
  return out
}

export function monthDayKeyRange(monthKey: string): {
  startDayKey: string
  endDayKeyExclusive: string
} {
  const [y, m] = monthKey.split('-')
  const startDayKey = `${monthKey}-01`
  const endDayKeyExclusive =
    m === '12'
      ? `${Number(y) + 1}-01-01`
      : `${y}-${String(Number(m) + 1).padStart(2, '0')}-01`
  return { startDayKey, endDayKeyExclusive }
}

export function transactionsInMonth(
  allTransactions: ExpandedLine[],
  monthKey: string,
): ExpandedLine[] {
  const [y, m] = monthKey.split('-')
  if (!y || !m) return []
  const startKey = `${y}-${m}-01`
  const nextMonth =
    m === '12'
      ? `${Number(y) + 1}-01-01`
      : `${y}-${String(Number(m) + 1).padStart(2, '0')}-01`
  return allTransactions.filter(
    (t) => t.dayKey >= startKey && t.dayKey < nextMonth,
  )
}

// ── computePlannedForRule (pure) ─────────────────────────────────────────

export function computePlannedForRule(
  r: {
    kind: string
    amount?: number
    frequency?: string
    goalId?: string
    monthKey?: string
    monthOfYear?: number
    createdAt: number
  },
  goalById: Map<string, { targetAmount: number; startDayKey: string; estimatedGoalDayKey?: string; userMonthlyPace?: number }>,
  today: Date,
  monthKey: string,
): number {
  if (r.kind === 'fixed' && r.amount != null && r.frequency) {
    const freq = r.frequency as RecurringFrequency
    if (freq === 'yearly' || freq === 'intervalYears') {
      const ruleMonth =
        r.monthOfYear ?? new Date(r.createdAt).getUTCMonth() + 1
      const currentMonth = Number(monthKey.slice(5, 7))
      if (ruleMonth !== currentMonth) return 0
      return r.amount
    }
    return getMonthlyAmount({
      frequency: freq,
      amount: r.amount,
      interval: undefined,
    })
  }
  if (r.kind === 'goal' && r.goalId) {
    const goal = goalById.get(r.goalId)
    if (!goal) return 0
    const computation = planMonthlyContribution(
      {
        targetAmount: goal.targetAmount,
        startDayKey: goal.startDayKey,
        ...(goal.estimatedGoalDayKey
          ? { estimatedGoalDayKey: goal.estimatedGoalDayKey }
          : {}),
        ...(goal.userMonthlyPace != null
          ? { userMonthlyPace: goal.userMonthlyPace }
          : {}),
      },
      0,
      today,
    )
    return computation.plannedMonthly
  }
  if (r.kind === 'one_month' && r.amount != null) {
    if (r.monthKey === monthKey) return r.amount
  }
  return 0
}

// ── Build pillar bubble view ────────────────────────────────────────────

export function buildPillarBubbleView(
  args: {
    monthKey: string
    today: Date
    todayKey: string
    rules: Array<Record<string, unknown>>
    goals: Array<Record<string, unknown>>
    transactions: ExpandedLine[]
    accounts: Array<Record<string, unknown>>
    categories: Array<Record<string, unknown>>
    recurrings: Array<Record<string, unknown>>
    sharedRules: Array<Record<string, unknown>>
    sharedGoals: Array<Record<string, unknown>>
    sharedCategories: Array<Record<string, unknown>>
    sharedTransactions: ExpandedLine[]
  },
): PillarBubbleView {
  const { monthKey, today, todayKey, rules, goals, transactions, accounts, categories, recurrings } = args
  const { sharedRules, sharedGoals, sharedCategories, sharedTransactions } = args

  const sharedMonthTxs = sharedTransactions.filter(
    (t) => t.dayKey.slice(0, 7) === monthKey && t.kind !== 'transfer' && t.kind !== 'initial_balance',
  )

  const monthTxs: ExpandedLine[] = [
    ...transactions,
    ...sharedMonthTxs,
  ]

  const ownRuleIds = new Set<string>()
  for (const rule of rules) ownRuleIds.add(rule.id as string ?? rule._id as string)
  const seenSharedRuleIds = new Set<string>()
  const sharedRulesToRender: Array<Record<string, unknown>> = []
  for (const rule of sharedRules) {
    if (!rule.isActive) continue
    const rid = rule._id as string ?? rule.id as string
    if (ownRuleIds.has(rid)) continue
    if (seenSharedRuleIds.has(rid)) continue
    seenSharedRuleIds.add(rid)
    sharedRulesToRender.push(rule)
  }

  const categoryById = new Map<string, Record<string, unknown>>()
  for (const c of categories) {
    const id = (c.convexId as string) ?? (c.id as string) ?? (c._id as string)
    categoryById.set(id, c)
  }
  for (const c of sharedCategories) {
    const id = (c.convexId as string) ?? (c.id as string) ?? (c._id as string)
    categoryById.set(id, c)
  }
  for (const r of [...rules, ...sharedRulesToRender]) {
    const cid = r.categoryId as string | undefined
    if (cid && !categoryById.has(cid)) {
      const rec = recurrings.find((rec) => rec.categoryId === cid)
      const tx = monthTxs.find((t) => t.categoryId === cid)
      const fallbackName = (r.name as string) || (rec?.name as string) || tx?.name || 'Sin categoría'
      categoryById.set(cid, {
        convexId: cid,
        id: cid,
        name: fallbackName,
      })
    }
  }
  for (const r of recurrings) {
    const cid = r.categoryId as string | undefined
    if (cid && !categoryById.has(cid)) {
      const tx = monthTxs.find((t) => t.categoryId === cid)
      const fallbackName = (r.name as string) || tx?.name || 'Sin categoría'
      categoryById.set(cid, {
        convexId: cid,
        id: cid,
        name: fallbackName,
      })
    }
  }
  for (const tx of monthTxs) {
    const cid = tx.categoryId
    if (cid && !categoryById.has(cid)) {
      categoryById.set(cid, {
        convexId: cid,
        id: cid,
        name: tx.name || 'Sin categoría',
      })
    }
  }

  const goalById = new Map<string, Record<string, unknown>>()
  for (const g of goals) {
    const id = (g.convexId as string) ?? (g.id as string) ?? (g._id as string)
    goalById.set(id, g)
  }
  for (const g of sharedGoals) {
    const id = (g.convexId as string) ?? (g.id as string) ?? (g._id as string)
    goalById.set(id, g)
  }

  const accountTypeMap = new Map<string, string>()
  for (const a of accounts) {
    const aid = (a.convexId as string) ?? (a.id as string) ?? (a._id as string)
    accountTypeMap.set(aid, a.type as string)
  }

  const realizedByRule = new Map<string, number>()
  for (const rule of rules) {
    if (rule.kind !== 'goal') continue
    realizedByRule.set(rule.id as string ?? rule._id as string, realizedForRule(rule.id as string ?? rule._id as string, monthTxs))
  }
  for (const rule of sharedRulesToRender) {
    if (!rule.isActive) continue
    if (rule.kind !== 'goal') continue
    realizedByRule.set(rule._id as string ?? rule.id as string, realizedForRule(rule._id as string ?? rule.id as string, monthTxs))
  }

  const realizedByCategory = new Map<string, number>()
  for (const tx of monthTxs) {
    if (!isBudgetedTransaction(tx)) continue
    if (!tx.categoryId) continue
    const signed = tx.kind === 'income' ? tx.amount : -tx.amount
    const key = `${tx.pillar ?? 'expense'}::${tx.categoryId}`
    realizedByCategory.set(key, (realizedByCategory.get(key) ?? 0) + signed)
  }

  const pendingByCategory = new Map<string, number>()
  for (const tx of monthTxs) {
    if (tx.dayKey <= todayKey) continue
    if (!isBudgetedTransaction(tx)) continue
    if (!tx.categoryId) continue
    const signed = tx.kind === 'income' ? tx.amount : -tx.amount
    const key = `${tx.pillar ?? 'expense'}::${tx.categoryId}`
    pendingByCategory.set(key, (pendingByCategory.get(key) ?? 0) + signed)
  }

  const pendingByRecurringKey = new Map<string, number>()
  for (const r of recurrings) {
    if (!r.isActive) continue
    if (r.kind !== 'income' && r.kind !== 'expense') continue
    if (!accountTypeMap.has(r.accountId as string)) continue
    const monthExpected = expectedOccurrencesInMonth(
      r as { frequency: string; dayOfMonth: number; daysOfMonth?: number[]; dayOfWeek?: number },
      monthKey,
      today,
    )
    if (monthExpected === 0) continue
    if (r.kind === 'income') {
      pendingByRecurringKey.set(`income::${r.categoryId}`, (r.amount as number) * monthExpected)
    } else {
      pendingByRecurringKey.set(`expense::${r.categoryId}`, -(r.amount as number) * monthExpected)
    }
  }

  const rows: PillarRow[] = []
  const totals: Record<FinancePillar, { planned: number; realized: number; pending: number }> = {
    income: { planned: 0, realized: 0, pending: 0 },
    expense: { planned: 0, realized: 0, pending: 0 },
    savings: { planned: 0, realized: 0, pending: 0 },
    investment: { planned: 0, realized: 0, pending: 0 },
  }

  function processRule(rule: Record<string, unknown>, isShared: boolean) {
    const ruleId = rule._id as string ?? rule.id as string
    const category = categoryById.get(rule.categoryId as string)
    const catName = (category?.name as string) ?? 'Sin categoría'

    let planned = 0
    let realized = 0
    let pending = 0
    let monthsUntilTarget: number | undefined
    let goalStatus: 'on_track' | 'behind' | 'ahead' | undefined

    if (rule.kind === 'fixed' && rule.amount != null && rule.frequency) {
      const freq = rule.frequency as RecurringFrequency
      if (freq === 'yearly' || freq === 'intervalYears') {
        const ruleMonth = (rule.monthOfYear as number) ?? new Date(rule.createdAt as number).getUTCMonth() + 1
        const currentMonth = Number(monthKey.slice(5, 7))
        planned = ruleMonth === currentMonth ? (rule.amount as number) : 0
      } else {
        const monthly = getMonthlyAmount({
          frequency: freq,
          amount: rule.amount as number,
          interval: undefined,
        })
        planned = monthly
      }
      realized = realizedByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0
      pending =
        (pendingByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0) +
        (pendingByRecurringKey.get(`${rule.pillar}::${rule.categoryId}`) ?? 0)
    } else if (rule.kind === 'goal' && rule.goalId) {
      const goal = goalById.get(rule.goalId as string)
      if (!goal) return
      const saved = realizedByRule.get(ruleId) ?? 0
      const computation = planMonthlyContribution(
        {
          targetAmount: goal.targetAmount as number,
          startDayKey: goal.startDayKey as string,
          ...(goal.estimatedGoalDayKey
            ? { estimatedGoalDayKey: goal.estimatedGoalDayKey as string }
            : {}),
          ...(goal.userMonthlyPace != null
            ? { userMonthlyPace: goal.userMonthlyPace as number }
            : {}),
        },
        saved,
        today,
      )
      planned = computation.plannedMonthly
      realized = saved
      monthsUntilTarget = computation.monthsLeft
      goalStatus = computation.status
      pending = 0
    } else if (rule.kind === 'one_month' && rule.amount != null) {
      if (rule.monthKey === monthKey) {
        planned = rule.amount as number
        realized = realizedByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0
        pending = pendingByCategory.get(`${rule.pillar}::${rule.categoryId}`) ?? 0
      }
    }

    if (planned === 0 && realized === 0 && pending === 0) return

    rows.push({
      id: ruleId,
      name: catName,
      pillar: rule.pillar as FinancePillar,
      ...(category?.color ? { color: category.color as string } : {}),
      categoryId: rule.categoryId as string,
      ruleId,
      ...(rule.kind === 'goal' && rule.goalId ? { goalId: rule.goalId as string } : {}),
      planned,
      realized,
      pending,
      ...(monthsUntilTarget !== undefined ? { monthsUntilTarget } : {}),
      ...(goalStatus ? { goalStatus } : {}),
      ruleKind: rule.kind as 'fixed' | 'goal' | 'one_month',
      ...(rule.frequency ? { frequency: rule.frequency as string } : {}),
      ...(rule.monthKey ? { monthKey: rule.monthKey as string } : {}),
      ...(isShared ? { isShared: true, ownerId: rule.userId as string } : {}),
    })

    const t = totals[rule.pillar as FinancePillar]
    t.planned += planned
    t.realized += realized
    t.pending += pending
  }

  for (const rule of rules) {
    processRule(rule, false)
  }

  // Synthetic parent rows
  const childKeysByParent = new Map<string, Array<{ categoryId: string; pillar: FinancePillar }>>()
  for (const cat of categoryById.values()) {
    const parentIds = cat.parentIds as string[] | undefined
    const parentId = parentIds?.[0]
    if (!parentId) continue

    const pillars = new Set<FinancePillar>()
    for (const rule of rules) {
      if (!rule.isActive) continue
      if (rule.categoryId === ((cat.convexId as string) ?? (cat.id as string) ?? (cat._id as string))) {
        pillars.add(rule.pillar as FinancePillar)
      }
    }
    for (const [key] of realizedByCategory) {
      const sep = key.indexOf('::')
      const pillar = key.slice(0, sep) as FinancePillar
      const cid = key.slice(sep + 2)
      if (cid === ((cat.convexId as string) ?? (cat.id as string) ?? (cat._id as string))) pillars.add(pillar)
    }
    for (const [key] of pendingByCategory) {
      const sep = key.indexOf('::')
      const pillar = key.slice(0, sep) as FinancePillar
      const cid = key.slice(sep + 2)
      if (cid === ((cat.convexId as string) ?? (cat.id as string) ?? (cat._id as string))) pillars.add(pillar)
    }
    if (pillars.size === 0) continue

    for (const pillar of pillars) {
      const list = childKeysByParent.get(parentId) ?? []
      if (!list.some((c) => c.categoryId === ((cat.convexId as string) ?? (cat.id as string) ?? (cat._id as string)) && c.pillar === pillar)) {
        list.push({ categoryId: (cat.convexId as string) ?? (cat.id as string) ?? (cat._id as string), pillar })
      }
      childKeysByParent.set(parentId, list)
    }
  }

  for (const [parentId, childKeys] of childKeysByParent) {
    const parentCategory = categoryById.get(parentId)
    if (!parentCategory) continue
    const byPillar = new Map<FinancePillar, string[]>()
    for (const ck of childKeys) {
      const arr = byPillar.get(ck.pillar) ?? []
      arr.push(ck.categoryId)
      byPillar.set(ck.pillar, arr)
    }
    for (const [pillar, childCategoryIds] of byPillar) {
      let planned = 0
      let realized = 0
      let pending = 0
      for (const cid of childCategoryIds) {
        const key = `${pillar}::${cid}`
        realized += realizedByCategory.get(key) ?? 0
        pending += pendingByCategory.get(key) ?? 0
      }
      for (const rule of rules) {
        if (!rule.isActive) continue
        if (rule.pillar !== pillar) continue
        if (!childCategoryIds.includes(rule.categoryId as string)) continue
        if (rule.kind === 'fixed' && rule.amount != null && rule.frequency) {
          const freq = rule.frequency as RecurringFrequency
          if (freq === 'yearly' || freq === 'intervalYears') {
            const ruleMonth = (rule.monthOfYear as number) ?? new Date(rule.createdAt as number).getUTCMonth() + 1
            const currentMonth = Number(monthKey.slice(5, 7))
            if (ruleMonth === currentMonth) {
              planned += rule.amount as number
            }
          } else {
            const monthly = getMonthlyAmount({
              frequency: freq,
              amount: rule.amount as number,
              interval: undefined,
            })
            planned += monthly
          }
        } else if (rule.kind === 'goal') {
          continue
        } else if (rule.kind === 'one_month' && rule.amount != null) {
          if (rule.monthKey === monthKey) {
            planned += rule.amount as number
          }
        }
      }
      if (planned === 0 && realized === 0 && pending === 0) continue
      rows.push({
        id: `__parent__::${parentId}::${pillar}`,
        name: parentCategory.name as string,
        pillar,
        categoryId: parentId,
        planned,
        realized,
        pending,
        isContainer: true,
      })
    }
  }

  for (const rule of sharedRulesToRender) {
    processRule(rule, true)
  }

  const sharedChildKeysByParent = new Map<string, Array<{ categoryId: string; pillar: FinancePillar }>>()
  for (const rule of sharedRulesToRender) {
    if (!rule.isActive) continue
    const childCategory = categoryById.get(rule.categoryId as string)
    if (!childCategory) continue
    const parentIds = childCategory.parentIds as string[] | undefined
    const parentId = parentIds?.[0]
    if (!parentId) continue
    const list = sharedChildKeysByParent.get(parentId) ?? []
    if (!list.some((c) => c.categoryId === (rule.categoryId as string) && c.pillar === (rule.pillar as FinancePillar))) {
      list.push({ categoryId: rule.categoryId as string, pillar: rule.pillar as FinancePillar })
    }
    sharedChildKeysByParent.set(parentId, list)
  }
  for (const [parentId, childKeys] of sharedChildKeysByParent) {
    const parentCategory = categoryById.get(parentId)
    if (!parentCategory) continue
    const byPillar = new Map<FinancePillar, string[]>()
    for (const ck of childKeys) {
      const arr = byPillar.get(ck.pillar) ?? []
      arr.push(ck.categoryId)
      byPillar.set(ck.pillar, arr)
    }
    for (const [pillar, childCategoryIds] of byPillar) {
      let planned = 0
      let realized = 0
      let pending = 0
      for (const cid of childCategoryIds) {
        const key = `${pillar}::${cid}`
        realized += realizedByCategory.get(key) ?? 0
        pending += pendingByCategory.get(key) ?? 0
      }
      rows.push({
        id: `__shared_parent__::${parentId}::${pillar}`,
        name: parentCategory.name as string,
        pillar,
        categoryId: parentId,
        planned,
        realized,
        pending,
        isContainer: true,
        isShared: true,
      })
    }
  }

  for (const pillar of ['savings', 'investment'] as const) {
    const hasChildren = rows.some((r) => r.pillar === pillar)
    if (!hasChildren) continue
    const t = totals[pillar]
    rows.unshift({
      id: `__container__::${pillar}`,
      name: `pillar.${pillar}`,
      pillar,
      planned: t.planned,
      realized: t.realized,
      pending: t.pending,
      isContainer: true,
    })
  }

  return {
    monthKey,
    today: todayKey,
    rows,
    totalsByPillar: totals,
    isEmpty: rows.length === 0,
  }
}

// ── Build budget tree for month ──────────────────────────────────────────

export function buildTreeForMonth(
  data: {
    rules: Array<Record<string, unknown>>
    goals: Array<Record<string, unknown>>
    allTransactions: ExpandedLine[]
    accounts: Array<Record<string, unknown>>
    categories: Array<Record<string, unknown>>
    recurrings: Array<Record<string, unknown>>
    sharedRules: Array<Record<string, unknown>>
    sharedGoals: Array<Record<string, unknown>>
    sharedCategories: Array<Record<string, unknown>>
    sharedRecurring: Array<Record<string, unknown>>
  },
  monthKey: string,
  today: Date,
  todayKey: string,
): BudgetTree {
  const transactions = transactionsInMonth(data.allTransactions, monthKey)

  const seenRuleIds = new Set<string>()
  const allRules: Array<Record<string, unknown>> = []
  for (const r of [...data.rules, ...data.sharedRules]) {
    const rid = r._id as string ?? r.id as string
    if (seenRuleIds.has(rid)) continue
    seenRuleIds.add(rid)
    allRules.push(r)
  }

  const seenRecurringIds = new Set<string>()
  const allRecurrings: Array<Record<string, unknown>> = []
  for (const r of [...data.recurrings, ...data.sharedRecurring]) {
    const rid = r._id as string ?? r.id as string
    if (seenRecurringIds.has(rid)) continue
    seenRecurringIds.add(rid)
    allRecurrings.push(r)
  }

  const categoryById = new Map<string, Record<string, unknown>>()
  for (const c of data.categories) {
    const id = (c.convexId as string) ?? (c.id as string) ?? (c._id as string)
    categoryById.set(id, c)
  }
  for (const c of data.sharedCategories) {
    const id = (c.convexId as string) ?? (c.id as string) ?? (c._id as string)
    categoryById.set(id, c)
  }
  for (const r of allRules) {
    const cid = r.categoryId as string | undefined
    if (cid && !categoryById.has(cid)) {
      const rec = allRecurrings.find((rec) => rec.categoryId === cid)
      const tx = transactions.find((t) => t.categoryId === cid)
      const fallbackName = (r.name as string) || (rec?.name as string) || tx?.name || 'Sin categoría'
      categoryById.set(cid, {
        convexId: cid,
        id: cid,
        name: fallbackName,
      })
    }
  }
  for (const r of allRecurrings) {
    const cid = r.categoryId as string | undefined
    if (cid && !categoryById.has(cid)) {
      const tx = transactions.find((t) => t.categoryId === cid)
      const fallbackName = (r.name as string) || tx?.name || 'Sin categoría'
      categoryById.set(cid, {
        convexId: cid,
        id: cid,
        name: fallbackName,
      })
    }
  }
  for (const tx of transactions) {
    const cid = tx.categoryId
    if (cid && !categoryById.has(cid)) {
      categoryById.set(cid, {
        convexId: cid,
        id: cid,
        name: tx.name || 'Sin categoría',
      })
    }
  }

  const goalById = new Map<string, Record<string, unknown>>()
  for (const g of data.goals) {
    const id = (g.convexId as string) ?? (g.id as string) ?? (g._id as string)
    goalById.set(id, g)
  }
  for (const g of data.sharedGoals) {
    const id = (g.convexId as string) ?? (g.id as string) ?? (g._id as string)
    goalById.set(id, g)
  }

  const realizedByRule = new Map<string, number>()
  for (const rule of allRules) {
    if (!rule.isActive) continue
    if (rule.kind !== 'goal') continue
    realizedByRule.set(rule._id as string ?? rule.id as string, realizedForRule(rule._id as string ?? rule.id as string, transactions))
  }

  const realizedByCategory = new Map<string, number>()
  const realizedByCategoryByPillar = new Map<string, Partial<Record<FinancePillar, number>>>()
  for (const tx of transactions) {
    if (!isBudgetedTransaction(tx)) continue
    if (!tx.categoryId) continue
    const magnitude = Math.abs(tx.amount)
    const signed = tx.kind === 'income' ? magnitude : -magnitude
    realizedByCategory.set(
      tx.categoryId,
      (realizedByCategory.get(tx.categoryId) ?? 0) + signed,
    )
    const pillar = tx.kind === 'income' ? 'income' : 'expense'
    const byPillar = realizedByCategoryByPillar.get(tx.categoryId) ?? {}
    byPillar[pillar] = (byPillar[pillar] ?? 0) + signed
    realizedByCategoryByPillar.set(tx.categoryId, byPillar)
  }

  const recurringLinkedRuleIds = new Set<string>()
  for (const r of allRecurrings) {
    if (r.budgetRuleId) recurringLinkedRuleIds.add(r.budgetRuleId as string)
  }
  const currentYear = today.getUTCFullYear()
  const targetYear = Number(monthKey.slice(0, 4))

  const overriddenPairs = new Set<string>()
  for (const r of allRules) {
    if (!r.isActive) continue
    if (r.kind === 'one_month' && r.monthKey === monthKey) {
      overriddenPairs.add(`${r.categoryId}::${r.pillar}`)
    }
  }

  const pillarByCategory = new Map<string, FinancePillar>()
  for (const r of allRules) {
    if (!r.isActive) continue
    if (pillarByCategory.has(r.categoryId as string)) continue
    pillarByCategory.set(r.categoryId as string, r.pillar as FinancePillar)
  }
  const mostRecentTxByCategory = new Map<string, { dayKey: string; kind: FinancePillar }>()
  for (const tx of transactions) {
    if (!isBudgetedTransaction(tx)) continue
    if (!tx.categoryId) continue
    if (pillarByCategory.has(tx.categoryId)) continue
    const existing = mostRecentTxByCategory.get(tx.categoryId)
    if (!existing || tx.dayKey > existing.dayKey) {
      mostRecentTxByCategory.set(tx.categoryId, {
        dayKey: tx.dayKey,
        kind: tx.kind as FinancePillar,
      })
    }
  }
  for (const [catId, { kind }] of mostRecentTxByCategory) {
    if (!pillarByCategory.has(catId)) {
      pillarByCategory.set(catId, kind)
    }
  }

  const plannedByCategory = new Map<string, number>()
  const plannedByCategoryByPillar = new Map<string, Partial<Record<FinancePillar, number>>>()
  for (const r of allRules) {
    if (!r.isActive) continue
    if (r.kind !== 'one_month' && overriddenPairs.has(`${r.categoryId}::${r.pillar}`)) {
      continue
    }
    if (r.kind === 'fixed' && targetYear < currentYear && r._id && recurringLinkedRuleIds.has(r._id as string)) {
      continue
    }
    const planned = computePlannedForRule(
      r as { kind: string; amount?: number; frequency?: string; goalId?: string; monthKey?: string; monthOfYear?: number; createdAt: number },
      goalById as Map<string, { targetAmount: number; startDayKey: string; estimatedGoalDayKey?: string; userMonthlyPace?: number }>,
      today,
      monthKey,
    )
    if (planned > 0) {
      const sign = r.pillar === 'expense' ? -1 : 1
      plannedByCategory.set(
        r.categoryId as string,
        (plannedByCategory.get(r.categoryId as string) ?? 0) + planned * sign,
      )
      const pillar = r.pillar as FinancePillar
      const byPillar = plannedByCategoryByPillar.get(r.categoryId as string) ?? {}
      byPillar[pillar] = (byPillar[pillar] ?? 0) + planned * sign
      plannedByCategoryByPillar.set(r.categoryId as string, byPillar)
    }
  }

  const accountTypeMap = new Map<string, string>()
  for (const a of data.accounts) {
    const aid = (a.convexId as string) ?? (a.id as string) ?? (a._id as string)
    accountTypeMap.set(aid, 'type' in a ? a.type as string : 'checking')
  }

  // Reconcile a category's planned amount with its actual scheduled
  // monthly recurrings. A budget rule that was overwritten by the last
  // loan/recurring created in a category under-counts when the category
  // has several monthly recurrings (e.g. two+ loans in the same
  // category). Derive the scheduled monthly amount from the recurrings
  // themselves, then take the max with the rule amount — so a manual
  // budget is never reduced while multi-recurring categories (loans)
  // show their full planned spend. Keeps planned consistent with the
  // realized/pending totals the bubble already derives from recurrings.
  const recurringMonthlyByCategoryPillar = new Map<string, Partial<Record<'income' | 'expense', number>>>()
  for (const r of allRecurrings) {
    if (!r.isActive) continue
    if (r.kind !== 'income' && r.kind !== 'expense') continue
    if (r.frequency !== 'monthly') continue
    if (!accountTypeMap.has(r.accountId as string)) continue
    const pillar = r.kind === 'income' ? 'income' : 'expense'
    const byPillar = recurringMonthlyByCategoryPillar.get(r.categoryId as string) ?? {}
    byPillar[pillar] = (byPillar[pillar] ?? 0) + Math.abs(r.amount as number)
    recurringMonthlyByCategoryPillar.set(r.categoryId as string, byPillar)
  }
  for (const [catId, byPillar] of recurringMonthlyByCategoryPillar) {
    const existing = plannedByCategoryByPillar.get(catId) ?? {}
    for (const pillar of ['income', 'expense'] as const) {
      const recurring = byPillar[pillar]
      if (!recurring) continue
      const sign = pillar === 'expense' ? -1 : 1
      const current = Math.abs(existing[pillar] ?? 0)
      if (recurring > current) existing[pillar] = recurring * sign
    }
    plannedByCategoryByPillar.set(catId, existing)
  }
  // Rebuild the aggregate planned-by-category so node.planned matches the
  // reconciled per-pillar totals (which feed the bubble/popup via byPillar).
  plannedByCategory.clear()
  for (const [catId, byPillar] of plannedByCategoryByPillar) {
    let total = 0
    for (const p of PILLARS) {
      const v = byPillar[p]
      if (v) total += v
    }
    if (total !== 0) plannedByCategory.set(catId, total)
  }

  const materializedByRecurring = new Set<string>()
  for (const tx of transactions) {
    if (tx.recurringId && tx.dayKey.slice(0, 7) === monthKey) {
      materializedByRecurring.add(tx.recurringId)
    }
  }

  for (const r of allRecurrings) {
    if (!r.isActive) continue
    if (pillarByCategory.has(r.categoryId as string)) continue
    if (!accountTypeMap.has(r.accountId as string)) continue
    if (materializedByRecurring.has((r.convexId as string) ?? (r._id as string) ?? (r.id as string))) continue
    if (r.kind !== 'income' && r.kind !== 'expense') continue
    pillarByCategory.set(r.categoryId as string, r.kind as FinancePillar)
  }

  const pendingByCategory = new Map<string, number>()
  const pendingByCategoryByPillar = new Map<string, Partial<Record<FinancePillar, number>>>()
  for (const r of allRecurrings) {
    if (!r.isActive) continue
    if (r.kind !== 'income' && r.kind !== 'expense') continue
    if (!accountTypeMap.has(r.accountId as string)) continue
    if (materializedByRecurring.has((r.convexId as string) ?? (r._id as string) ?? (r.id as string))) continue
    const amount = r.kind === 'income' ? (r.amount as number) : -(r.amount as number)
    pendingByCategory.set(
      r.categoryId as string,
      (pendingByCategory.get(r.categoryId as string) ?? 0) + amount,
    )
    const pillar = r.kind === 'income' ? 'income' : 'expense'
    const byPillar = pendingByCategoryByPillar.get(r.categoryId as string) ?? {}
    byPillar[pillar] = (byPillar[pillar] ?? 0) + amount
    pendingByCategoryByPillar.set(r.categoryId as string, byPillar)
  }

  const childIdByParent = new Map<string, string[]>()
  for (const c of categoryById.values()) {
    const parentIds = c.parentIds as string[] | undefined
    const parentId = parentIds?.[0] ?? (c.parentId as string | undefined)
    if (!parentId) continue
    const list = childIdByParent.get(parentId) ?? []
    list.push((c.convexId as string) ?? (c.id as string) ?? (c._id as string))
    childIdByParent.set(parentId, list)
  }
  const descendantsByCategory = new Map<string, Set<string>>()
  for (const c of categoryById.values()) {
    const cid = (c.convexId as string) ?? (c.id as string) ?? (c._id as string)
    const set = new Set<string>()
    const stack = [cid]
    while (stack.length > 0) {
      const id = stack.pop()!
      set.add(id)
      const kids = childIdByParent.get(id)
      if (kids) for (const k of kids) if (!set.has(k)) stack.push(k)
    }
    descendantsByCategory.set(cid, set)
  }

  const nodes: BudgetTreeNode[] = []
  for (const c of categoryById.values()) {
    const cid = (c.convexId as string) ?? (c.id as string) ?? (c._id as string)
    const descendants = descendantsByCategory.get(cid) ?? new Set([cid])
    let planned = 0
    let realized = 0
    let actualRealized = 0
    let pillar: FinancePillar | undefined
    const byPillar: Record<FinancePillar, PillarScopedAmounts> = {
      income: { planned: 0, realized: 0 },
      expense: { planned: 0, realized: 0 },
      savings: { planned: 0, realized: 0 },
      investment: { planned: 0, realized: 0 },
    }
    for (const d of descendants) {
      planned += plannedByCategory.get(d) ?? 0
      actualRealized += realizedByCategory.get(d) ?? 0
      realized += realizedByCategory.get(d) ?? 0
      realized += pendingByCategory.get(d) ?? 0
      if (!pillar) pillar = pillarByCategory.get(d)
      const plannedByPillar = plannedByCategoryByPillar.get(d)
      if (plannedByPillar) {
        for (const p of PILLARS) {
          const amount = plannedByPillar[p]
          if (amount) byPillar[p].planned += amount
        }
      }
      const realizedByPillar = realizedByCategoryByPillar.get(d)
      const pendingByPillar = pendingByCategoryByPillar.get(d)
      for (const p of ['income', 'expense'] as const) {
        const rAmount = realizedByPillar?.[p]
        const pAmount = pendingByPillar?.[p]
        if (rAmount) byPillar[p].realized += rAmount
        if (pAmount) byPillar[p].realized += pAmount
      }
    }
    const childIds = childIdByParent.get(cid) ?? []
    const ownPlanned = plannedByCategory.get(cid) ?? 0
    const ownRealized =
      (realizedByCategory.get(cid) ?? 0) +
      (pendingByCategory.get(cid) ?? 0)
    const color = c.color as string | undefined
    const icon = c.icon as string | undefined
    nodes.push({
      categoryId: cid,
      parentId: (c.parentIds as string[] | undefined)?.[0] ?? (c.parentId as string | undefined),
      name: c.name as string,
      ...(color ? { color } : { color: undefined }),
      ...(icon ? { icon } : { icon: undefined }),
      isLeaf: childIds.length === 0,
      pillar,
      planned,
      realized,
      actualRealized,
      childIds,
      isContainer: ownPlanned === 0 && ownRealized === 0,
      byPillar,
    })
  }

  const byCategoryId: Record<string, BudgetTreeNode> = {}
  for (const n of nodes) byCategoryId[n.categoryId] = n

  const incomeCategoryIds = new Set<string>()
  const expenseCategoryIds = new Set<string>()
  for (const tx of transactions) {
    if (!isBudgetedTransaction(tx)) continue
    if (!tx.categoryId) continue
    if (tx.kind === 'income') {
      incomeCategoryIds.add(tx.categoryId)
    } else {
      expenseCategoryIds.add(tx.categoryId)
    }
  }
  for (const r of allRecurrings) {
    if (!r.isActive) continue
    if (!accountTypeMap.has(r.accountId as string)) continue
    if (materializedByRecurring.has((r.convexId as string) ?? (r._id as string) ?? (r.id as string))) continue
    if (r.kind === 'income') {
      incomeCategoryIds.add(r.categoryId as string)
    } else if (r.kind === 'expense') {
      expenseCategoryIds.add(r.categoryId as string)
    }
  }
  for (const r of allRules) {
    if (!r.isActive) continue
    if (r.kind === 'goal') continue
    if (r.kind === 'one_month' && r.monthKey !== monthKey) continue
    if (r.pillar === 'income') {
      incomeCategoryIds.add(r.categoryId as string)
    } else if (r.pillar === 'expense') {
      expenseCategoryIds.add(r.categoryId as string)
    }
  }

  return {
    monthKey,
    today: todayKey,
    nodes,
    byCategoryId,
    incomeCategoryIds: Array.from(incomeCategoryIds),
    expenseCategoryIds: Array.from(expenseCategoryIds),
    isEmpty: nodes.length === 0,
  }
}

// ── Empty view helpers ───────────────────────────────────────────────────

export function emptyPillarView(monthKey: string): PillarBubbleView {
  return {
    monthKey,
    today: new Date().toISOString().slice(0, 10),
    rows: [],
    totalsByPillar: {
      income: { planned: 0, realized: 0, pending: 0 },
      expense: { planned: 0, realized: 0, pending: 0 },
      savings: { planned: 0, realized: 0, pending: 0 },
      investment: { planned: 0, realized: 0, pending: 0 },
    },
    isEmpty: true,
  }
}

export function emptyBudgetTree(monthKey: string): BudgetTree {
  return {
    monthKey,
    today: new Date().toISOString().slice(0, 10),
    nodes: [],
    byCategoryId: {},
    incomeCategoryIds: [],
    expenseCategoryIds: [],
    isEmpty: true,
  }
}
