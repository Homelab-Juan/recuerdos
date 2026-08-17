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
  financeSplitItems,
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
  try {
    const budget = await db
      .select()
      .from(financeBudgetRules)
      .where(
        and(eq(financeBudgetRules.userId, userId), eq(financeBudgetRules.budgetId, '')),
      )
      .get()
    if (budget && budget.budgetId) return budget.budgetId
  } catch (e) {
    // If the budget rules table doesn't exist (e.g. partial web migration),
    // treat it as no active budget instead of failing the whole budget view.
    console.warn('[budgetEngineRepository] getActiveBudgetId fallback failed:', e)
  }
  return null
}

// ── Local data helpers ───────────────────────────────────────────────────

function getAccountId(row: { convexId?: string | null; id: number | string }): string {
  return row.convexId ?? String(row.id)
}

function buildCategoryIdMap(
  categories: Array<Record<string, unknown>>,
): Map<string, string> {
  const map = new Map<string, string>()
  for (const c of categories) {
    const localId = String(c.id as number | string)
    const convexId = (c.convexId as string | undefined) ?? localId
    map.set(localId, convexId)
  }
  return map
}

function normalizeCategoryId(
  categoryId: string | undefined,
  categoryIdMap: Map<string, string>,
): string | undefined {
  if (!categoryId) return undefined
  return categoryIdMap.get(categoryId) ?? categoryId
}

function normalizeRuleCategoryIds(
  rules: Array<Record<string, unknown>>,
  categoryIdMap: Map<string, string>,
): Array<Record<string, unknown>> {
  return rules.map((r) => {
    const categoryId = r.categoryId as string | undefined
    if (!categoryId) return r
    const normalized = normalizeCategoryId(categoryId, categoryIdMap)
    return normalized === categoryId ? r : { ...r, categoryId: normalized }
  })
}

function normalizeRecurringCategoryIds(
  recurrings: Array<Record<string, unknown>>,
  categoryIdMap: Map<string, string>,
): Array<Record<string, unknown>> {
  return recurrings.map((r) => {
    const categoryId = r.categoryId as string | undefined
    if (!categoryId) return r
    const normalized = normalizeCategoryId(categoryId, categoryIdMap)
    return normalized === categoryId ? r : { ...r, categoryId: normalized }
  })
}

function normalizeEntities(
  entities: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return entities.map((e) => {
    const convexId = getAccountId(e as { convexId?: string | null; id: number | string })
    if (convexId === String(e.id)) return e
    return { ...e, id: convexId }
  })
}

// Helper to swallow "no such table" errors. On the web the in-memory DB
// can lag behind the latest migration (e.g. only migrations 0000/0001 are
// present), so every budget-engine table must be optional.
async function safeSelect<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (message.toLowerCase().includes('no such table')) {
      return [] as T
    }
    throw e
  }
}

async function loadRules(userId: string, budgetId: string | null) {
  const db = await getDb()
  const rows = await safeSelect(() =>
    db
      .select()
      .from(financeBudgetRules)
      .where(
        and(
          eq(financeBudgetRules.userId, userId),
          eq(financeBudgetRules.isActive, true),
        ),
      ),
  )
  // When no budget is active, don't show any budget rules. This lets the
  // tree still render categories with transactions (realized) even when
  // the user hasn't set up a budget yet.
  if (!budgetId) return []
  const visibleRows = rows.filter(
    (r) =>
      r.budgetId === budgetId ||
      (r.budgetId === null && r.kind !== 'one_month'),
  )

  // A legacy sync path could create the same fixed rule repeatedly. Prefer
  // budget-scoped rules over legacy unbudgeted rules, then collapse exact
  // duplicates so they cannot inflate planned totals.
  const scopedKeys = new Set(
    visibleRows
      .filter((r) => r.budgetId === budgetId)
      .map((r) => `${r.categoryId}|${r.pillar}|${r.kind}|${r.monthKey ?? ''}`),
  )
  const deduped = new Map<string, (typeof visibleRows)[number]>()
  for (const row of visibleRows) {
    const semanticKey = `${row.categoryId}|${row.pillar}|${row.kind}|${row.monthKey ?? ''}`
    if (row.budgetId === null && scopedKeys.has(semanticKey)) continue
    const exactKey = [
      semanticKey,
      row.budgetId ?? '',
      row.amount ?? '',
      row.frequency ?? '',
      row.goalId ?? '',
      row.monthOfYear ?? '',
    ].join('|')
    const current = deduped.get(exactKey)
    if (!current || (row.updatedAt ?? 0) > (current.updatedAt ?? 0)) {
      deduped.set(exactKey, row)
    }
  }
  return [...deduped.values()]
}

async function loadGoals(userId: string) {
  const db = await getDb()
  return await safeSelect(() =>
    db
      .select()
      .from(financeGoals)
      .where(
        and(
          eq(financeGoals.userId, userId),
          eq(financeGoals.isActive, true),
        ),
      ),
  )
}

async function loadCategories(userId: string) {
  const db = await getDb()
  return await safeSelect(() => db.select().from(financeCategories))
}

async function loadAccounts(userId: string) {
  const db = await getDb()
  // Own accounts
  const ownedAccounts = await safeSelect(() =>
    db
      .select()
      .from(financeAccounts)
      .where(eq(financeAccounts.userId, userId)),
  )

  // Accounts the user can see as a grantee (account-type share grants)
  const accountGrants = await safeSelect(() =>
    db
      .select()
      .from(shareGrants)
      .where(
        and(
          eq(shareGrants.granteeId, userId),
          eq(shareGrants.domain, 'finance'),
          eq(shareGrants.resourceType, 'account'),
        ),
      ),
  )
  if (accountGrants.length === 0) return ownedAccounts

  const grantedAccountIds = accountGrants.map((g) => g.resourceId)
  const grantedAccounts = await safeSelect(() =>
    db
      .select()
      .from(financeAccounts)
      .where(inArray(financeAccounts.convexId, grantedAccountIds)),
  )

  // Merge, dedup by id (seed seen from owned first)
  const seen = new Set<number>(ownedAccounts.map((a) => a.id))
  const all = [...ownedAccounts]
  for (const a of grantedAccounts) {
    if (!seen.has(a.id)) {
      seen.add(a.id)
      all.push(a)
    }
  }
  return all
}

async function loadRecurring(userId: string) {
  const db = await getDb()
  const rows = await safeSelect(() =>
    db
      .select()
      .from(financeRecurring)
      .where(
        and(
          eq(financeRecurring.userId, userId),
          eq(financeRecurring.isActive, true),
        ),
      ),
  )
  // Also load recurrings on the user's visible accounts
  const accounts = await loadAccounts(userId)
  const accountIds = new Set(accounts.map((a) => getAccountId(a)))
  const accountRecurring = await safeSelect(() =>
    db
      .select()
      .from(financeRecurring),
  )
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
  categoryIdMap: Map<string, string>,
): ExpandedLine {
  return {
    id: getAccountId(t),
    parentId: getAccountId(t),
    amount: t.amount,
    accountId: t.accountId,
    kind: t.kind as ExpandedLine['kind'],
    dayKey: t.dayKey,
    occurredAt: t.occurredAt,
    isSplitChild: false,
    ...(t.categoryId ? { categoryId: normalizeCategoryId(t.categoryId, categoryIdMap) } : {}),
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
  categoryIdMap: Map<string, string>,
): Promise<ExpandedLine[]> {
  const db = await getDb()
  // Load all visible accounts (owned + granted) once — reused for both
  // the account-ID set and the recurring loader below.
  const visibleAccounts = await loadAccounts(userId)
  const visibleAccountIds = new Set(visibleAccounts.map((a) => getAccountId(a)))

  // Own transactions in range
  const ownTxs = await safeSelect(() =>
    db
      .select()
      .from(financeTransactions)
      .where(
        and(
          eq(financeTransactions.userId, userId),
        ),
      ),
  )
  const inRange = ownTxs.filter(
    (t) => t.dayKey >= startDayKey && t.dayKey < endDayKeyExclusive,
  )

  // Transactions on shared accounts (different userId, but account is visible)
  const allTxs = await safeSelect(() =>
    db.select().from(financeTransactions),
  )
  const sharedTxs = allTxs.filter(
    (t) =>
      t.userId !== userId &&
      t.dayKey >= startDayKey &&
      t.dayKey < endDayKeyExclusive &&
      visibleAccountIds.has(t.accountId),
  )

  const merged = [...inRange, ...sharedTxs]
  const seen = new Set<number>()
  const deduped = merged.filter((t) => {
    if (seen.has(t.id)) return false
    seen.add(t.id)
    return true
  })

  // Expand split transactions: replace each split parent with its child lines.
  // Each child carries its own `categoryId` and `amount`, matching the Convex
  // `expandSplits` pattern in `convex/finance/splitExpansion.ts`.
  const splitParents = deduped.filter((t) => t.isSplit === true)
  const nonSplit = deduped.filter((t) => t.isSplit !== true)

  if (splitParents.length === 0) {
    return nonSplit.map((t) => txToExpandedLine(t, categoryIdMap))
  }

  const parentIds = splitParents.map((t) => getAccountId(t))
  const splitItemRows = await safeSelect(() =>
    db
      .select()
      .from(financeSplitItems)
      .where(inArray(financeSplitItems.transactionId, parentIds))
      .orderBy(financeSplitItems.order),
  )

  const itemsByParent = new Map<string, Array<typeof financeSplitItems.$inferSelect>>()
  for (const row of splitItemRows) {
    const tid = row.transactionId
    if (!itemsByParent.has(tid)) itemsByParent.set(tid, [])
    itemsByParent.get(tid)!.push(row)
  }

  const result: ExpandedLine[] = nonSplit.map((t) => txToExpandedLine(t, categoryIdMap))

  for (const parent of splitParents) {
    const items = itemsByParent.get(getAccountId(parent)) ?? []
    if (items.length === 0) continue

    const common = {
      accountId: parent.accountId,
      ...(parent.toAccountId ? { toAccountId: parent.toAccountId } : {}),
      kind: parent.kind as ExpandedLine['kind'],
      dayKey: parent.dayKey,
      occurredAt: parent.occurredAt,
      ...(parent.pillar ? { pillar: parent.pillar as ExpandedLine['pillar'] } : {}),
      ...(parent.goalAllocations
        ? { goalAllocations: parent.goalAllocations as GoalAllocation[] }
        : {}),
      ...(parent.loanId ? { loanId: parent.loanId } : {}),
      ...(parent.recurringId ? { recurringId: parent.recurringId } : {}),
      ...(parent.storeId ? { storeId: parent.storeId } : {}),
      ...(parent.splitGroupId ? { splitGroupId: parent.splitGroupId } : {}),
      ...(parent.splitStatus
        ? { splitStatus: parent.splitStatus as 'draft' | 'final' }
        : {}),
      ...(parent.excludeFromBudget != null
        ? { excludeFromBudget: parent.excludeFromBudget }
        : {}),
      ...(parent.savingId ? { savingId: parent.savingId } : {}),
    }

    for (const item of items) {
      result.push({
        id: `${getAccountId(parent)}::${item.id}`,
        parentId: getAccountId(parent),
        splitItemId: item.id,
        amount: item.amount,
        ...(item.categoryId
          ? { categoryId: normalizeCategoryId(item.categoryId, categoryIdMap) }
          : {}),
        ...(item.savingId ? { savingId: item.savingId } : {}),
        ...common,
        ...(parent.name ? { parentName: parent.name } : {}),
        isSplitChild: true,
      })
    }
  }

  return result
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

export async function loadSharedBudgetData(
  userId: string,
): Promise<{
  sharedRules: Array<Record<string, unknown>>
  sharedGoals: Array<Record<string, unknown>>
  sharedRecurring: Array<Record<string, unknown>>
}> {
  const db = await getDb()

  // Find all finance share grants where this user is the grantee
  const grants = await safeSelect(() =>
    db
      .select()
      .from(shareGrants)
      .where(
        and(eq(shareGrants.granteeId, userId), eq(shareGrants.domain, 'finance')),
      ),
  )

  if (grants.length === 0) {
    return { sharedRules: [], sharedGoals: [], sharedRecurring: [] }
  }

  // Unique owner IDs from the grants
  const ownerIds = [...new Set(grants.map((g) => g.ownerId))]

  // Load active budget rules, goals, and recurring owned by the grant
  // owners. We still load at the owner level, then apply grant-type-aware
  // filtering in JS to match Convex's scoping rules:
  //   - account grant  → all rules/goals for that owner; recurring on that account
  //   - category grant → rules/goals for that category + descendants
  //   - budget grant   → rules/goals for that budget
  //   - store grant    → no budget data
  const [
    sharedRulesRows,
    sharedGoalsRows,
    sharedCategoriesRows,
    sharedRecurringRows,
  ] = await Promise.all([
    safeSelect(() =>
      db
        .select()
        .from(financeBudgetRules)
        .where(
          and(
            inArray(financeBudgetRules.userId, ownerIds),
            eq(financeBudgetRules.isActive, true),
          ),
        ),
    ),
    safeSelect(() =>
      db
        .select()
        .from(financeGoals)
        .where(
          and(
            inArray(financeGoals.userId, ownerIds),
            eq(financeGoals.isActive, true),
          ),
        ),
    ),
    safeSelect(() =>
      db
        .select()
        .from(financeCategories)
        .where(inArray(financeCategories.userId, ownerIds)),
    ),
    safeSelect(() =>
      db
        .select()
        .from(financeRecurring)
        .where(
          and(
            inArray(financeRecurring.userId, ownerIds),
            eq(financeRecurring.isActive, true),
          ),
        ),
    ),
  ])

  const allowedRuleIds = new Set<string | number>()
  const allowedGoalIds = new Set<string | number>()
  const allowedRecurringIds = new Set<string | number>()

  for (const grant of grants) {
    if (grant.resourceType === 'account') {
      // Account grant exposes the owner's entire budget plan, but only
      // recurring scheduled on the granted account.
      for (const rule of sharedRulesRows) {
        if (rule.userId === grant.ownerId) allowedRuleIds.add(rule.id)
      }
      for (const goal of sharedGoalsRows) {
        if (goal.userId === grant.ownerId) allowedGoalIds.add(goal.id)
      }
      for (const r of sharedRecurringRows) {
        if (r.userId === grant.ownerId && r.accountId === grant.resourceId) {
          allowedRecurringIds.add(r.id)
        }
      }
    } else if (grant.resourceType === 'category') {
      // Category grant exposes rules/goals for the granted category and
      // any descendants; recurring is not included.
      const allowedCategoryIds = getCategoryClosureIds(
        sharedCategoriesRows,
        grant.resourceId,
      )
      for (const rule of sharedRulesRows) {
        if (
          rule.userId === grant.ownerId &&
          allowedCategoryIds.has(rule.categoryId)
        ) {
          allowedRuleIds.add(rule.id)
        }
      }
      for (const goal of sharedGoalsRows) {
        if (
          goal.userId === grant.ownerId &&
          goal.categoryId &&
          allowedCategoryIds.has(goal.categoryId)
        ) {
          allowedGoalIds.add(goal.id)
        }
      }
    } else if (grant.resourceType === 'budget') {
      // Budget grant exposes rules belonging to that budget and goals
      // reachable through those rules.
      for (const rule of sharedRulesRows) {
        if (
          rule.userId === grant.ownerId &&
          rule.budgetId === grant.resourceId
        ) {
          allowedRuleIds.add(rule.id)
        }
      }
      const budgetGoalIds = new Set<string | number>(
        sharedRulesRows
          .filter(
            (r) =>
              r.userId === grant.ownerId &&
              r.budgetId === grant.resourceId &&
              r.goalId,
          )
          .map((r) => r.goalId as string | number),
      )
      for (const goal of sharedGoalsRows) {
        if (
          goal.userId === grant.ownerId &&
          budgetGoalIds.has(goal.id)
        ) {
          allowedGoalIds.add(goal.id)
        }
      }
    }
    // store grant → no budget data is shared
  }

  const sharedRules = sharedRulesRows.filter((r) => allowedRuleIds.has(r.id))
  const sharedGoals = sharedGoalsRows.filter((g) => allowedGoalIds.has(g.id))
  const sharedRecurring = sharedRecurringRows.filter((r) =>
    allowedRecurringIds.has(r.id),
  )

  return {
    sharedRules: sharedRules as unknown as Array<Record<string, unknown>>,
    sharedGoals: sharedGoals as unknown as Array<Record<string, unknown>>,
    sharedRecurring: sharedRecurring as unknown as Array<Record<string, unknown>>,
  }
}

function getCategoryClosureIds(
  categories: Array<
    Pick<typeof financeCategories.$inferSelect, 'convexId' | 'parentIds'>
  >,
  rootConvexId: string,
): Set<string> {
  const result = new Set<string>()
  const byConvexId = new Map<string, string[]>()
  for (const cat of categories) {
    if (!cat.convexId) continue
    byConvexId.set(cat.convexId, (cat.parentIds as string[]) ?? [])
  }

  // Closure = the granted category + its descendants + its ancestors.
  // Sharing a child must also expose the parent chain, and sharing a
  // parent must expose all children. The `result.has` guard terminates
  // the recursion even on malformed cyclic parent pointers.
  function add(id: string) {
    if (result.has(id)) return
    result.add(id)
    for (const parentId of byConvexId.get(id) ?? []) {
      add(parentId)
    }
    for (const [convexId, parentIds] of byConvexId.entries()) {
      if (parentIds.includes(id)) add(convexId)
    }
  }

  if (byConvexId.has(rootConvexId)) add(rootConvexId)
  return result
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

  const [rules, goals, categories, accounts, recurrings, sharedBudgetData] = await Promise.all([
    loadRules(userId, budgetId),
    loadGoals(userId),
    loadCategories(userId),
    loadAccounts(userId),
    loadRecurring(userId),
    loadSharedBudgetData(userId),
  ])

  const categoryIdMap = buildCategoryIdMap(categories as unknown as Array<Record<string, unknown>>)
  const normalizedRules = normalizeRuleCategoryIds(rules as unknown as Array<Record<string, unknown>>, categoryIdMap)
  const normalizedSharedRules = normalizeRuleCategoryIds(sharedBudgetData.sharedRules, categoryIdMap)
  const normalizedRecurrings = normalizeRecurringCategoryIds(recurrings as unknown as Array<Record<string, unknown>>, categoryIdMap)
  const normalizedSharedRecurring = normalizeRecurringCategoryIds(sharedBudgetData.sharedRecurring, categoryIdMap)
  const normalizedCategories = normalizeEntities(categories as unknown as Array<Record<string, unknown>>)
  const normalizedAccounts = normalizeEntities(accounts as unknown as Array<Record<string, unknown>>)

  const { startDayKey, endDayKeyExclusive } = await import('./budgetEngine').then(
    (m) => m.monthDayKeyRange(monthKey),
  )
  const transactions = await loadTransactionsInRange(userId, startDayKey, endDayKeyExclusive, categoryIdMap)

  return buildPillarBubbleView({
    monthKey,
    today,
    todayKey,
    rules: normalizedRules,
    goals: goals as unknown as Array<Record<string, unknown>>,
    transactions: transactions.filter(
      (t) => t.dayKey.slice(0, 7) === monthKey,
    ),
    accounts: normalizedAccounts,
    categories: normalizedCategories,
    recurrings: normalizedRecurrings,
    sharedRules: normalizedSharedRules,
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

  const [rules, goals, categories, accounts, recurrings, sharedBudgetData] = await Promise.all([
    loadRules(userId, budgetId),
    loadGoals(userId),
    loadCategories(userId),
    loadAccounts(userId),
    loadRecurring(userId),
    loadSharedBudgetData(userId),
  ])

  const categoryIdMap = buildCategoryIdMap(categories as unknown as Array<Record<string, unknown>>)
  const normalizedRules = normalizeRuleCategoryIds(rules as unknown as Array<Record<string, unknown>>, categoryIdMap)
  const normalizedSharedRules = normalizeRuleCategoryIds(sharedBudgetData.sharedRules, categoryIdMap)
  const normalizedRecurrings = normalizeRecurringCategoryIds(recurrings as unknown as Array<Record<string, unknown>>, categoryIdMap)
  const normalizedSharedRecurring = normalizeRecurringCategoryIds(sharedBudgetData.sharedRecurring, categoryIdMap)
  const normalizedCategories = normalizeEntities(categories as unknown as Array<Record<string, unknown>>)
  const normalizedAccounts = normalizeEntities(accounts as unknown as Array<Record<string, unknown>>)

  const { startDayKey, endDayKeyExclusive } = await import('./budgetEngine').then(
    (m) => m.monthDayKeyRange(monthKey),
  )
  const allTransactions = await loadTransactionsInRange(
    userId,
    startDayKey,
    endDayKeyExclusive,
    categoryIdMap,
  )

  const result = buildTreeForMonth(
    {
      rules: normalizedRules,
      goals: goals as unknown as Array<Record<string, unknown>>,
      allTransactions,
      accounts: normalizedAccounts,
      categories: normalizedCategories,
      recurrings: normalizedRecurrings,
      sharedRules: normalizedSharedRules,
      sharedGoals: sharedBudgetData.sharedGoals,
      sharedCategories: [],
      sharedRecurring: normalizedSharedRecurring,
    },
    monthKey,
    today,
    todayKey,
  )

  return result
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

  const [rules, goals, categories, accounts, recurrings, sharedBudgetData] = await Promise.all([
    loadRules(userId, budgetId),
    loadGoals(userId),
    loadCategories(userId),
    loadAccounts(userId),
    loadRecurring(userId),
    loadSharedBudgetData(userId),
  ])

  const categoryIdMap = buildCategoryIdMap(categories as unknown as Array<Record<string, unknown>>)
  const normalizedRules = normalizeRuleCategoryIds(rules as unknown as Array<Record<string, unknown>>, categoryIdMap)
  const normalizedSharedRules = normalizeRuleCategoryIds(sharedBudgetData.sharedRules, categoryIdMap)
  const normalizedRecurrings = normalizeRecurringCategoryIds(recurrings as unknown as Array<Record<string, unknown>>, categoryIdMap)
  const normalizedSharedRecurring = normalizeRecurringCategoryIds(sharedBudgetData.sharedRecurring, categoryIdMap)
  const normalizedCategories = normalizeEntities(categories as unknown as Array<Record<string, unknown>>)
  const normalizedAccounts = normalizeEntities(accounts as unknown as Array<Record<string, unknown>>)

  const allTransactions = await loadTransactionsInRange(
    userId,
    `${year}-01-01`,
    `${year + 1}-01-01`,
    categoryIdMap,
  )

  const byMonth: Record<string, BudgetTree> = {}
  for (const monthKey of months) {
    byMonth[monthKey] = buildTreeForMonth(
      {
        rules: normalizedRules,
        goals: goals as unknown as Array<Record<string, unknown>>,
        allTransactions,
        accounts: normalizedAccounts,
        categories: normalizedCategories,
        recurrings: normalizedRecurrings,
        sharedRules: normalizedSharedRules,
        sharedGoals: sharedBudgetData.sharedGoals,
        sharedCategories: [],
        sharedRecurring: normalizedSharedRecurring,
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
