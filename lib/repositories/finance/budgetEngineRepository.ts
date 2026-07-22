// ── Budget engine repository — local reads + pure computation ────────────
//
// Reads entities from the local Drizzle DB, passes them through the
// shared computation module (`budgetEngine.ts`), and returns the shaped
// payload. Replaces the Convex `getPillarBubbleView` / `getBudgetTree` /
// `getBudgetTreeForYear` queries.

import { eq, and, inArray } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  financeBudgetRules,
  financeGoals,
  financeCategories,
  financeTransactions,
  financeAccounts,
  financeRecurring,
  shareGrants,
} from '@/lib/db/schema'
import {
  buildPillarBubbleView,
  buildTreeForMonth,
  emptyPillarView,
  emptyBudgetTree,
  enumerateMonths,
  type PillarBubbleView,
  type BudgetTree,
  type BudgetYearGrid,
  type ExpandedLine,
  type GoalAllocation,
} from './budgetEngine'

// ── Active budget lookup ─────────────────────────────────────────────────

async function getActiveBudgetId(userId: string): Promise<string | null> {
  const db = await getDb()
  // Try syncMeta first
  const { syncMeta } = await import('@/lib/db/schema')
  const meta = await db
    .select()
    .from(syncMeta)
    .where(eq(syncMeta.key, 'activeBudgetId'))
    .get()
  if (meta?.value) return meta.value

  // Fallback: find the first non-deleted budget for the user
  const budget = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(eq(financeBudgetRules.userId, userId), eq(financeBudgetRules.budgetId, '')),
    )
    .get()
  if (budget && budget.budgetId) return budget.budgetId
  return null
}

// ── Local data helpers ───────────────────────────────────────────────────

function getAccountId(row: { convexId?: string | null; id: number | string }): string {
  return row.convexId ?? String(row.id)
}

async function loadRules(userId: string, budgetId: string) {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, userId),
        eq(financeBudgetRules.isActive, true),
      ),
    )
  return rows.filter(
    (r) =>
      r.budgetId === budgetId ||
      (r.budgetId === null && r.kind !== 'one_month'),
  )
}

async function loadGoals(userId: string) {
  const db = await getDb()
  return await db
    .select()
    .from(financeGoals)
    .where(
      and(
        eq(financeGoals.userId, userId),
        eq(financeGoals.isActive, true),
      ),
    )
}

async function loadCategories(userId: string) {
  const db = await getDb()
  return await db
    .select()
    .from(financeCategories)
}

async function loadAccounts(userId: string) {
  const db = await getDb()
  return await db
    .select()
    .from(financeAccounts)
    .where(
      and(
        eq(financeAccounts.userId, userId),
      ),
    )
}

async function loadRecurring(userId: string) {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeRecurring)
    .where(
      and(
        eq(financeRecurring.userId, userId),
        eq(financeRecurring.isActive, true),
      ),
    )
  // Also load recurrings on the user's visible accounts
  const accounts = await loadAccounts(userId)
  const accountIds = new Set(accounts.map((a) => getAccountId(a)))
  const accountRecurring = await db
    .select()
    .from(financeRecurring)
  const all = [...rows]
  for (const r of accountRecurring) {
    if (r.userId !== userId && accountIds.has(r.accountId)) {
      all.push(r)
    }
  }
  // Dedup
  const seen = new Set<number>()
  return all.filter((r) => {
    if (seen.has(r.id)) return false
    seen.add(r.id)
    return true
  })
}

function txToExpandedLine(
  t: typeof financeTransactions.$inferSelect,
): ExpandedLine {
  return {
    id: getAccountId(t),
    parentId: getAccountId(t),
    amount: t.amount,
    accountId: t.accountId,
    kind: t.kind as ExpandedLine['kind'],
    dayKey: t.dayKey,
    occurredAt: t.occurredAt,
    isSplitChild: t.isSplit === true,
    ...(t.categoryId ? { categoryId: t.categoryId } : {}),
    ...(t.toAccountId ? { toAccountId: t.toAccountId } : {}),
    ...(t.loanId ? { loanId: t.loanId } : {}),
    ...(t.recurringId ? { recurringId: t.recurringId } : {}),
    ...(t.storeId ? { storeId: t.storeId } : {}),
    ...(t.splitGroupId ? { splitGroupId: t.splitGroupId } : {}),
    ...(t.splitStatus ? { splitStatus: t.splitStatus as 'draft' | 'final' } : {}),
    ...(t.excludeFromBudget != null ? { excludeFromBudget: t.excludeFromBudget } : {}),

    ...(t.savingId ? { savingId: t.savingId } : {}),
    ...(t.pillar ? { pillar: t.pillar as ExpandedLine['pillar'] } : {}),
    ...(t.goalAllocations
      ? { goalAllocations: t.goalAllocations as GoalAllocation[] }
      : {}),
  }
}

async function loadTransactionsInRange(
  userId: string,
  startDayKey: string,
  endDayKeyExclusive: string,
): Promise<ExpandedLine[]> {
  const db = await getDb()
  const all = await db
    .select()
    .from(financeTransactions)
    .where(
      and(
      eq(financeTransactions.userId, userId),
      ),
    )
  const inRange = all.filter(
    (t) => t.dayKey >= startDayKey && t.dayKey < endDayKeyExclusive,
  )
  // Also load transactions on visible accounts (shared)
  const accounts = await loadAccounts(userId)
  const accountIds = new Set(accounts.map((a) => getAccountId(a)))
  const sharedTxs = all.filter(
    (t) => t.userId !== userId && accountIds.has(t.accountId),
  )
  const merged = [...inRange, ...sharedTxs]
  const seen = new Set<number>()
  return merged.filter((t) => {
    if (seen.has(t.id)) return false
    seen.add(t.id)
    return true
  }).map(txToExpandedLine)
}

// ── Shared budget data (grantee-side) ────────────────────────────────────
//
// The Convex path uses `loadSharedFinanceSnapshots` + `collectSharedDocs` to
// gather budget rules, goals, categories, and recurring owned by other users
// who have granted the current user access via `share_grants`.
//
// The local-first path has `share_grants` synced to SQLite (via
// `grantRepository`), and all finance tables are also synced with a `userId`
// column. This function replicates the Convex logic: find all finance-domain
// grants where the current user is the grantee, collect the unique owner IDs,
// and load those owners' active budget rules, goals, and recurring.
//
// `sharedCategories` is intentionally empty — the existing `loadCategories`
// already loads ALL categories from local SQLite without a `userId` filter, so
// shared categories are already present in the `categories` array.
//
// `sharedTransactions` is intentionally empty — matching the Convex behavior
// where `SharedFinanceSnapshot.transactions` is always `[]` (transactions on
// shared accounts flow through the unified account-id transaction loaders, not
// through the shared snapshot path).

async function loadSharedBudgetData(
  userId: string,
): Promise<{
  sharedRules: Array<Record<string, unknown>>
  sharedGoals: Array<Record<string, unknown>>
  sharedRecurring: Array<Record<string, unknown>>
}> {
  const db = await getDb()

  // Find all finance share grants where this user is the grantee
  const grants = await db
    .select()
    .from(shareGrants)
    .where(
      and(eq(shareGrants.granteeId, userId), eq(shareGrants.domain, 'finance')),
    )

  if (grants.length === 0) {
    return { sharedRules: [], sharedGoals: [], sharedRecurring: [] }
  }

  // Unique owner IDs from the grants
  const ownerIds = [...new Set(grants.map((g) => g.ownerId))]

  // Load active budget rules, goals, and recurring owned by the grant
  // owners. Using `inArray` pushes the owner-ID filter into the SQL query
  // instead of loading the full table and filtering in JS. The dataset is
  // small (personal finance app, at most a handful of shared users), but
  // `inArray` is cleaner and avoids loading unrelated rows.
  const [sharedRulesRows, sharedGoalsRows, sharedRecurringRows] = await Promise.all([
    db
      .select()
      .from(financeBudgetRules)
      .where(
        and(
          inArray(financeBudgetRules.userId, ownerIds),
          eq(financeBudgetRules.isActive, true),
        ),
      ),
    db
      .select()
      .from(financeGoals)
      .where(
        and(
          inArray(financeGoals.userId, ownerIds),
          eq(financeGoals.isActive, true),
        ),
      ),
    db
      .select()
      .from(financeRecurring)
      .where(
        and(
          inArray(financeRecurring.userId, ownerIds),
          eq(financeRecurring.isActive, true),
        ),
      ),
  ])

  return {
    sharedRules: sharedRulesRows as unknown as Array<Record<string, unknown>>,
    sharedGoals: sharedGoalsRows as unknown as Array<Record<string, unknown>>,
    sharedRecurring: sharedRecurringRows as unknown as Array<Record<string, unknown>>,
  }
}

// ── Repository methods ───────────────────────────────────────────────────

async function getPillarBubbleView(
  userId: string,
  monthKey: string,
  budgetIdArg?: string,
): Promise<PillarBubbleView> {
  if (!userId) return emptyPillarView(monthKey)

  const today = new Date()
  const todayKey = today.toISOString().slice(0, 10)

  const budgetId = budgetIdArg ?? (await getActiveBudgetId(userId))
  if (!budgetId) return emptyPillarView(monthKey)

  const [rules, goals, categories, accounts, recurrings, sharedBudgetData] = await Promise.all([
    loadRules(userId, budgetId),
    loadGoals(userId),
    loadCategories(userId),
    loadAccounts(userId),
    loadRecurring(userId),
    loadSharedBudgetData(userId),
  ])

  const { startDayKey, endDayKeyExclusive } = await import('./budgetEngine').then(
    (m) => m.monthDayKeyRange(monthKey),
  )
  const transactions = await loadTransactionsInRange(userId, startDayKey, endDayKeyExclusive)

  return buildPillarBubbleView({
    monthKey,
    today,
    todayKey,
    rules: rules as unknown as Array<Record<string, unknown>>,
    goals: goals as unknown as Array<Record<string, unknown>>,
    transactions: transactions.filter(
      (t) => t.dayKey.slice(0, 7) === monthKey,
    ),
    accounts: accounts as unknown as Array<Record<string, unknown>>,
    categories: categories as unknown as Array<Record<string, unknown>>,
    recurrings: recurrings as unknown as Array<Record<string, unknown>>,
    sharedRules: sharedBudgetData.sharedRules,
    sharedGoals: sharedBudgetData.sharedGoals,
    sharedCategories: [],
    sharedTransactions: [],
  })
}

async function getBudgetTree(
  userId: string,
  monthKey: string,
  budgetIdArg?: string,
): Promise<BudgetTree> {
  if (!userId) return emptyBudgetTree(monthKey)

  const today = new Date()
  const todayKey = today.toISOString().slice(0, 10)

  const budgetId = budgetIdArg ?? (await getActiveBudgetId(userId))
  if (!budgetId) return emptyBudgetTree(monthKey)

  const [rules, goals, categories, accounts, recurrings, sharedBudgetData] = await Promise.all([
    loadRules(userId, budgetId),
    loadGoals(userId),
    loadCategories(userId),
    loadAccounts(userId),
    loadRecurring(userId),
    loadSharedBudgetData(userId),
  ])

  const { startDayKey, endDayKeyExclusive } = await import('./budgetEngine').then(
    (m) => m.monthDayKeyRange(monthKey),
  )
  const allTransactions = await loadTransactionsInRange(
    userId,
    startDayKey,
    endDayKeyExclusive,
  )

  return buildTreeForMonth(
    {
      rules: rules as unknown as Array<Record<string, unknown>>,
      goals: goals as unknown as Array<Record<string, unknown>>,
      allTransactions,
      accounts: accounts as unknown as Array<Record<string, unknown>>,
      categories: categories as unknown as Array<Record<string, unknown>>,
      recurrings: recurrings as unknown as Array<Record<string, unknown>>,
      sharedRules: sharedBudgetData.sharedRules,
      sharedGoals: sharedBudgetData.sharedGoals,
      sharedCategories: [],
      sharedRecurring: sharedBudgetData.sharedRecurring,
    },
    monthKey,
    today,
    todayKey,
  )
}

async function getBudgetTreeForYear(
  userId: string,
  year: number,
  budgetIdArg?: string,
): Promise<BudgetYearGrid> {
  const today = new Date()
  const todayKey = today.toISOString().slice(0, 10)

  if (!userId) {
    const months = enumerateMonths(`${year}-01`, `${year + 1}-01`)
    return {
      year,
      today: todayKey,
      months,
      byMonth: Object.fromEntries(months.map((m) => [m, emptyBudgetTree(m)])),
    }
  }

  const budgetId = budgetIdArg ?? (await getActiveBudgetId(userId))
  const months = enumerateMonths(`${year}-01`, `${year + 1}-01`)

  if (!budgetId) {
    return {
      year,
      today: todayKey,
      months,
      byMonth: Object.fromEntries(months.map((m) => [m, emptyBudgetTree(m)])),
    }
  }

  const [rules, goals, categories, accounts, recurrings, sharedBudgetData] = await Promise.all([
    loadRules(userId, budgetId),
    loadGoals(userId),
    loadCategories(userId),
    loadAccounts(userId),
    loadRecurring(userId),
    loadSharedBudgetData(userId),
  ])

  const allTransactions = await loadTransactionsInRange(
    userId,
    `${year}-01-01`,
    `${year + 1}-01-01`,
  )

  const byMonth: Record<string, BudgetTree> = {}
  for (const monthKey of months) {
    byMonth[monthKey] = buildTreeForMonth(
      {
        rules: rules as unknown as Array<Record<string, unknown>>,
        goals: goals as unknown as Array<Record<string, unknown>>,
        allTransactions,
        accounts: accounts as unknown as Array<Record<string, unknown>>,
        categories: categories as unknown as Array<Record<string, unknown>>,
        recurrings: recurrings as unknown as Array<Record<string, unknown>>,
        sharedRules: sharedBudgetData.sharedRules,
        sharedGoals: sharedBudgetData.sharedGoals,
        sharedCategories: [],
        sharedRecurring: sharedBudgetData.sharedRecurring,
      },
      monthKey,
      today,
      todayKey,
    )
  }

  return {
    year,
    today: todayKey,
    months,
    byMonth,
  }
}

export const budgetEngineRepository = {
  getPillarBubbleView,
  getBudgetTree,
  getBudgetTreeForYear,
}
