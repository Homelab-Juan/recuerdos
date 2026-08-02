import { and, eq } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeBudgetRules } from '@/lib/db/schema'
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
    if (existing.amount !== args.amount) patch.amount = args.amount
    if (existing.frequency !== args.frequency) patch.frequency = args.frequency
    if (args.monthOfYear !== undefined && existing.monthOfYear !== args.monthOfYear) {
      patch.monthOfYear = args.monthOfYear
    }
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
