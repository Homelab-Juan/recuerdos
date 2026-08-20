import type { WealthAllocationLine } from '@/lib/types/wealth'

/**
 * Merges goal progress from the two storage representations.
 *
 * Legacy goal progress lives in `finance_transactions.goalAllocations`
 * (ruleId → amount). The wealth-allocation system stores signed
 * `finance_wealth_allocations` lines with a direct `goalId`. A
 * transaction is counted exactly once: when it has legacy
 * `goalAllocations` it contributes through those (so past behavior is
 * preserved), otherwise through its signed wealth goal lines. Negative
 * wealth lines (withdrawals) therefore reduce the goal's saved amount.
 */
export function mergeGoalRealized(
  legacyByGoal: ReadonlyMap<string, number>,
  transactionsWithLegacy: ReadonlySet<string>,
  wealthByTransaction: ReadonlyMap<string, WealthAllocationLine[]>,
): Map<string, number> {
  const result = new Map<string, number>(legacyByGoal)
  for (const [transactionId, lines] of wealthByTransaction) {
    if (transactionsWithLegacy.has(transactionId)) continue
    for (const line of lines) {
      if (line.purpose !== 'goal' || !line.goalId) continue
      result.set(line.goalId, (result.get(line.goalId) ?? 0) + line.amount)
    }
  }
  return result
}