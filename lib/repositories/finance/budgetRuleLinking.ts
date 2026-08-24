import { and, eq } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeBudgetRules, financeRecurring } from '@/lib/db/schema'
import { budgetRepository } from '@/lib/repositories/finance/budgetRepository'
import { budgetRuleRepository } from '@/lib/repositories/finance/budgetRuleRepository'
import type { BudgetId, CategoryId, UserId } from '@/lib/types/branded'
import type { RecurringFrequency } from '@/lib/types/finance'

// Strategy 15-A / 15-B — shared budget-rule auto-linking helper.
//
// Legacy `createLoan` (`convex/finance/loans.ts`, git `9586728~1`) read
// `user.activeBudgetId` and, when set, either re-used the existing active rule
// for the loan's category (patching `budgetId`/`amount` when they differed) or
// inserted a fixed monthly expense rule, then patched the loan's recurring
// `budgetRuleId`. Legacy `createRecurring` (`824182a~1`) did the same with the
// pillar derived from the recurring's kind, and it additionally guarded reuse
// on a pillar match. Both behaviors collapsed into one helper so the loan and
// recurring write paths select rules identically.
//
// Returns `null` (silently — mirroring the legacy "if set" guard) when the
// user has no active budget. Otherwise returns the linked rule's local id and
// whether a fresh rule was created (vs. re-used), so the caller can:
//   • set the child row's `budgetRuleId`,
//   • enqueue everything in the right order (rule INSERT before the child
//     that references it, via `deferPush` when the caller is batching).
//
// `deferPush` is threaded through to `budgetRuleRepository.create/update` so
// the rule lands in the caller's deferred push batch (Strategy 16-D ordering),
// not a separate immediate push.
export async function resolveOrCreateBudgetRule(
  userId: string,
  args: {
    categoryId: string
    pillar: 'income' | 'expense'
    amount: number
    frequency: RecurringFrequency
    monthOfYear?: number
  },
  opts?: { deferPush?: boolean },
): Promise<{ ruleId: string; created: boolean } | null> {
  const activeBudget = await budgetRepository.getActive(userId)
  if (!activeBudget) return null

  const db = await getDb()
  const rows = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, userId),
        eq(financeBudgetRules.categoryId, args.categoryId),
        eq(financeBudgetRules.isActive, true),
      ),
    )
    .all()

  // Prefer an active rule for (category, pillar) already on the active budget;
  // fall back to any active matching-pillar rule (adopting it onto the active
  // budget via the patch below, mirroring legacy createLoan's budgetId patch).
  const existing =
    rows.find(
      (r) =>
        r.pillar === args.pillar &&
        (r.budgetId === null || r.budgetId === activeBudget.id),
    ) ?? rows.find((r) => r.pillar === args.pillar)

  if (existing) {
    const ruleId = existing.convexId ?? existing.id
    const patch: Record<string, unknown> = {}
    if (existing.budgetId !== activeBudget.id) patch.budgetId = activeBudget.id
    if (existing.frequency !== args.frequency) patch.frequency = args.frequency
    if (args.monthOfYear !== undefined && existing.monthOfYear !== args.monthOfYear) {
      patch.monthOfYear = args.monthOfYear
    }
    // NOTE: the amount is intentionally NOT patched here. The caller's
    // recurring is written right after (so it can be summed below), and
    // `recomputeCategoryRuleAmount` reconciles the rule to the category's
    // scheduled monthly recurrings. Overwriting with a single amount was the
    // source of the multi-loan under-plan bug (a category with two+ loans
    // kept only the last loan's amount).
    if (Object.keys(patch).length > 0) {
      await budgetRuleRepository.update(ruleId, patch as never, { deferPush: opts?.deferPush })
    }
    return { ruleId, created: false }
  }

  const created = await budgetRuleRepository.create(
    {
      userId: userId as UserId,
      categoryId: args.categoryId as CategoryId,
      budgetId: activeBudget.id as BudgetId,
      pillar: args.pillar,
      kind: 'fixed',
      amount: args.amount,
      frequency: args.frequency,
      ...(args.monthOfYear !== undefined ? { monthOfYear: args.monthOfYear } : {}),
      isActive: true,
    },
    { deferPush: opts?.deferPush },
  )

  return { ruleId: created.id, created: true }
}

/**
 * Reconcile a category's budget-rule amount to its scheduled monthly
 * recurrings.
 *
 * A budget rule is derived from the recurrings/loans that target its
 * category. `resolveOrCreateBudgetRule` used to overwrite the rule with
 * the *last* recurring created, so a category with several monthly
 * recurrings (e.g. two+ loans, or any multi-recurring category) kept only
 * that last amount and under-counted the planned budget.
 *
 * This sets the rule amount to the **max** of its current value and the sum
 * of the category's active monthly recurrings for the given pillar — so it
 * never reduces a (possibly manual) budget while reliably raising it to the
 * actual scheduled spend. Call it after the recurring's insert/update/delete
 * (i.e. once the recurring is part of the local DB) so the sum is accurate.
 *
 * Returns the reconciled amount, or `null` when the user has no active
 * budget / no matching rule (mirroring `resolveOrCreateBudgetRule`'s "if
 * no active budget" guard).
 */
export async function recomputeCategoryRuleAmount(
  userId: string,
  categoryId: string,
  pillar: 'income' | 'expense',
  opts?: { deferPush?: boolean },
): Promise<number | null> {
  const activeBudget = await budgetRepository.getActive(userId)
  if (!activeBudget) return null

  const db = await getDb()
  const rule = await db
    .select()
    .from(financeBudgetRules)
    .where(
      and(
        eq(financeBudgetRules.userId, userId),
        eq(financeBudgetRules.categoryId, categoryId),
        eq(financeBudgetRules.isActive, true),
        eq(financeBudgetRules.pillar, pillar),
      ),
    )
    .get()
  if (!rule) return null

  const recurrings = await db
    .select()
    .from(financeRecurring)
    .where(
      and(
        eq(financeRecurring.userId, userId),
        eq(financeRecurring.categoryId, categoryId),
        eq(financeRecurring.isActive, true),
      ),
    )
    .all()

  let sum = 0
  for (const r of recurrings) {
    if (r.kind !== 'income' && r.kind !== 'expense') continue
    if (r.kind === 'income' && pillar !== 'income') continue
    if (r.kind === 'expense' && pillar !== 'expense') continue
    if (r.frequency !== 'monthly') continue
    sum += Math.abs(r.amount ?? 0)
  }

  const current = Math.abs(rule.amount ?? 0)
  const best = Math.max(current, sum)
  if (best !== current) {
    const ruleId = rule.convexId ?? String(rule.id)
    await budgetRuleRepository.update(ruleId, { amount: best } as never, {
      deferPush: opts?.deferPush,
    })
  }
  return best
}
