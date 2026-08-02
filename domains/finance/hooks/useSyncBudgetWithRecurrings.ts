import { useCallback } from 'react';
import { useCurrentUserId } from '@/lib/auth';
import { budgetRepository } from '@/lib/repositories/finance/budgetRepository';
import type { BudgetId } from '@/lib/types/branded';

/**
 * Local-first replacement for the Convex `syncBudgetWithRecurrings` mutation
 * call in `BudgetSwitcher` (Component 5 of the UI migration — doc 21).
 *
 * Calls `budgetRepository.syncWithRecurrings(userId, budgetId)`, which iterates
 * all active recurrings visible to the user and leave-syncs / move-syncs /
 * create-and-links their budget rules into the given budget, enqueuing every
 * budget-rule write and recurring `budgetRuleId` link write to `sync_queue`.
 *
 * The active budget id passed in (`active._id` from `useActiveBudgetRow`) is
 * the local budget id — equal to the Convex `_id` once synced — matching the
 * `budgetId` argument the legacy mutation expected.
 */
export function useSyncBudgetWithRecurrings() {
  const userId = useCurrentUserId();

  return useCallback(
    async (args: { budgetId: BudgetId }) => {
      if (!userId) throw new Error('Not authenticated');
      await budgetRepository.syncWithRecurrings(userId, args.budgetId);
    },
    [userId],
  );
}
