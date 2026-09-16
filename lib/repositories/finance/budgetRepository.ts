import { eq, desc, or, inArray } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeBudgets } from '@/lib/db/schema'
import { userPreferencesRepository } from '@/lib/repositories/finance/userPreferencesRepository'
import { budgetRuleRepository } from './budgetRuleRepository'
import { recurringRepository } from './recurringRepository'
import { getVisibleBudgetIds } from './grantRepository'
import type { Budget, BudgetRule } from '@/lib/types/finance'
import type { BudgetId, BudgetRuleId, CategoryId, RecurringId, UserId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { setStringItem, getStringItem, removeItem } from '@/lib/kvStore'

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

  // 2. Fallback to kvStore (localStorage on web) for backward compat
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

  // 2. Persist to kvStore (localStorage on web) for fast page-refresh recovery
  setStringItem(ACTIVE_BUDGET_KEY, budgetId)

}

/**
 * Local-first port of the Convex `syncBudgetWithRecurrings` mutation
 * (`convex/finance/budgets.ts:550`) — the BudgetSwitcher sync/refresh button
 * (doc 11 Component 4, migrated here in doc 21).
 *
 * Iterates every active recurring the user can see (own + shared-account, via
 * `recurringRepository.list`) and, per recurring, runs the same three-way
 * decision tree as the server:
 *
 *  1. **leave-and-sync** — `budgetRuleId` exists, is active, and is on this
 *     budget → keep it, patch amount/frequency/monthOfYear to match.
 *  2. **move-and-sync** — `budgetRuleId` exists and is active but on a
 *     different budget → patch `budgetId` to this budget, then sync
 *     amount/frequency/monthOfYear (two writes, mirroring the server's two
 *     `ctx.db.patch` calls).
 *  3. **create-and-link** — no `budgetRuleId`, or the linked rule is missing /
 *     inactive → create a fixed rule for the recurring's category on this
 *     budget, then link the recurring's `budgetRuleId` back to the new rule.
 *
 * Ordering is load-bearing: a create+link enqueues the `finance_budget_rules`
 * INSERT before the `finance_recurring` UPDATE within the same batch, so Phase
 * 2e's same-batch FK remap (`finance_recurring.budgetRuleId` →
 * `finance_budget_rules` insertIdMap) resolves server-side. See doc 11's risk
 * notes and consolidated-debt item #2.
 *
 * Ownership gate: NOT mirrored locally (same policy as `setBudgetForMonth`,
 * doc 20) — `lib/repositories/` never imports from `convex/` and the full
 * share/group grant graph isn't on-device, so unauthorized writes rely on
 * `applyChanges`' server-side validation to be rejected after the fact. The
 * budget-existence check IS mirrored ('Presupuesto no encontrado').
 */
async function syncWithRecurrings(userId: string, budgetId: string): Promise<void> {
  const budget = await getById(budgetId)
  if (!budget) {
    throw new Error('Presupuesto no encontrado')
  }

  const recurrings = (await recurringRepository.list(userId)).filter((r) => r.isActive)
  const budgetRules = await budgetRuleRepository.listByBudget(budgetId)

  // Sum the scheduled monthly amount per (category, pillar) so a category
  // with several monthly recurrings (e.g. two+ loans) is budgeted for the
  // whole scheduled spend, not just the last recurring created (which was
  // the previous overwrite-at-a-time behavior).
  const monthlySumByCatPillar = new Map<string, number>()
  for (const r of recurrings) {
    if (r.frequency !== 'monthly') continue
    if (r.kind !== 'income' && r.kind !== 'expense') continue
    const key = `${r.categoryId}::${r.kind === 'income' ? 'income' : 'expense'}`
    monthlySumByCatPillar.set(key, (monthlySumByCatPillar.get(key) ?? 0) + Math.abs(r.amount ?? 0))
  }

  for (const recurring of recurrings) {
    let ruleId: string | undefined = recurring.budgetRuleId as string | undefined

    if (ruleId) {
      const rule = await budgetRuleRepository.getById(ruleId)
      if (!rule || !rule.isActive) {
        ruleId = undefined
      } else {
        // The recurring may store the local rule id while the rule repository
        // exposes the durable Convex id. Use the canonical id for all writes.
        ruleId = rule.id
        if (rule.budgetId !== budgetId) {
          // Move the existing rule onto this budget (server's first patch).
          await budgetRuleRepository.update(ruleId, { budgetId: budgetId as BudgetId })
        }
      }
    }

    // Older data can contain a stale recurring->rule link while an equivalent
    // active rule already exists in the selected budget. Adopt that rule
    // instead of creating another planned amount on every refresh.
    if (!ruleId) {
      const matchingRule = budgetRules.find(
        (candidate) =>
          candidate.isActive &&
          candidate.kind === 'fixed' &&
          candidate.categoryId === recurring.categoryId &&
          candidate.pillar === (recurring.kind === 'income' ? 'income' : 'expense'),
      )
      if (matchingRule) ruleId = matchingRule.id
    }

    if (!ruleId) {
      const pillar: BudgetRule['pillar'] = recurring.kind === 'income' ? 'income' : 'expense'
      const scheduled = monthlySumByCatPillar.get(`${recurring.categoryId}::${pillar}`) ?? recurring.amount
      const created = await budgetRuleRepository.create({
        userId: userId as UserId,
        categoryId: recurring.categoryId as CategoryId,
        budgetId: budgetId as BudgetId,
        pillar,
        kind: 'fixed',
        amount: scheduled,
        frequency: recurring.frequency,
        ...(recurring.monthOfYear !== undefined ? { monthOfYear: recurring.monthOfYear } : {}),
        isActive: true,
      })
      // Rule INSERT enqueued above (inside create) — before the recurring
      // UPDATE below, so the same-batch FK remap resolves server-side.
      await recurringRepository.update(recurring.id as RecurringId, {
        budgetRuleId: created.id as BudgetRuleId,
      })
    } else {
      // Leave-and-sync / move-and-sync second patch: sync amount/frequency/monthOfYear.
      // Amount uses the schedule-sum (capped at max with the existing amount so a
      // manual budget is never reduced) instead of this single recurring's amount.
      const pillar: BudgetRule['pillar'] = recurring.kind === 'income' ? 'income' : 'expense'
      const scheduled = monthlySumByCatPillar.get(`${recurring.categoryId}::${pillar}`) ?? recurring.amount
      const existingRule = await budgetRuleRepository.getById(ruleId)
      const amount = Math.max(existingRule?.amount ?? 0, scheduled)
      await budgetRuleRepository.update(ruleId, {
        amount,
        frequency: recurring.frequency,
        ...(recurring.monthOfYear !== undefined ? { monthOfYear: recurring.monthOfYear } : {}),
      })
    }
  }
}

/**
 * Finding #7 (`docs/architecture/FULL_UI_AUDIT_FINDINGS.md` §4.7): the
 * budget engine derives a live implicit plan from active recurrings even
 * when no Budget row exists, so the Presupuesto tab shows a plan while
 * Configuración shows a fake "no budgets" empty state.
 *
 * When the user has no Budget rows at all but does have active
 * recurring-derived planning data, create a default budget, mark it
 * active, and run `syncWithRecurrings` against it so Configuración shows
 * the existing plan (with working rename/archive) instead of the
 * empty-state CTA. Genuinely new accounts (no active recurrings) get
 * `{ created: false, budget: null }` and zero writes, so the empty-state
 * CTA only ever renders for them. Accounts that already have a budget
 * are left untouched — this never duplicates the implicit plan.
 *
 * The display name is a parameter (not an i18n lookup) because
 * `lib/repositories/` owns persistence, not UI strings; callers pass
 * `t('finance.budget_default_name')`.
 *
 * Concurrent callers for the same user share one in-flight promise so a
 * double-mount (e.g. StrictMode) cannot create two default budgets.
 */
const ensureDefaultBudgetInflight = new Map<string, Promise<{ created: boolean; budget: Budget | null }>>()

async function ensureDefaultBudget(
  userId: string,
  name: string,
): Promise<{ created: boolean; budget: Budget | null }> {
  const pending = ensureDefaultBudgetInflight.get(userId)
  if (pending) return pending

  const run = (async (): Promise<{ created: boolean; budget: Budget | null }> => {
    const existing = await list(userId)
    if (existing.length > 0) {
      const active = await getActive(userId)
      return { created: false, budget: active ?? existing[0] ?? null }
    }

    const planningRecurrings = (await recurringRepository.list(userId)).filter(
      (r) => r.isActive && (r.kind === 'income' || r.kind === 'expense'),
    )
    if (planningRecurrings.length === 0) {
      return { created: false, budget: null }
    }

    const result = await create({ userId: userId as Budget['userId'], name })
    await setActive(userId, result.data.id)
    await syncWithRecurrings(userId, result.data.id)
    return { created: true, budget: result.data }
  })()

  ensureDefaultBudgetInflight.set(userId, run)
  try {
    return await run
  } finally {
    if (ensureDefaultBudgetInflight.get(userId) === run) {
      ensureDefaultBudgetInflight.delete(userId)
    }
  }
}

export const budgetRepository = {
  list,
  getById,
  create,
  update,
  deleteBudget,
  getActive,
  setActive,
  syncWithRecurrings,
  ensureDefaultBudget,
}
