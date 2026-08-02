import { useCallback } from 'react';
import { useCurrentUserId } from '@/lib/auth';
import { budgetRuleRepository } from '@/lib/repositories/finance/budgetRuleRepository';
import type { FinancePillar } from '@/lib/types/finance';

export type SetBudgetForMonthArgs = {
  categoryId: string;
  monthKey: string;
  pillar: FinancePillar;
  amount: number;
};

/**
 * Local-first replacement for the Convex optimistic `setBudgetForMonth`
 * mutation call the year-grid cell used (Component 4 of the UI migration —
 * doc 20). The old call wrote directly to Convex and rewrote the
 * `listBudgetRules` query cache via `localStore`; this hook has no cache to
 * manipulate.
 *
 * Calls `budgetRuleRepository.setBudgetForMonth`, which writes the
 * `one_month` override into local SQLite and enqueues it to `sync_queue`.
 * The repository's `enqueueWrite` bumps the global write counter, which the
 * `useSwipeableTab` `writeCount` reactivity feeds back into
 * `useBudgetYearGrid` / `useBudgetTree` / `useBudgetScreenData` — so the year
 * grid and the bubble view's pencil-icon rule list re-read from SQLite without
 * the old optimistic Convex cache manipulation. There is no cache to roll back
 * on failure: the local DB write either happened or threw, so the caller only
 * needs to clear its in-flight marker to revert to the live value.
 */
export function useSetBudgetForMonth() {
  const userId = useCurrentUserId();

  return useCallback(
    async (args: SetBudgetForMonthArgs) => {
      if (!userId) throw new Error('Not authenticated');
      return budgetRuleRepository.setBudgetForMonth(userId, args);
    },
    [userId],
  );
}
