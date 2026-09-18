import type { BudgetId } from '@/lib/types/branded';

import { useBudgetScreenData } from './useBudgetScreenData';
import { useBudgetTree } from './useBudgetTree';
import { useBudgetYearGrid } from './useBudgetYearGrid';
import { useEnsureDefaultBudget } from './useEnsureDefaultBudget';
import { useMonthlyPlanning } from './useMonthlyPlanning';
import { useSetBudgetForMonth } from './useSetBudgetForMonth';
import { useSyncBudgetWithRecurrings } from './useSyncBudgetWithRecurrings';

/**
 * The budget-surface view hook (plan §2.2, finance slice 02-C).
 *
 * One month- + year-keyed composition of the shared budget reads, so
 * `BudgetScreen` stays a thin consumer instead of fanning out to a dozen
 * hooks:
 *   - the active budget's month tree (`useBudgetTree`, engine-owned);
 *   - the year-shaped grid (`useBudgetYearGrid`);
 *   - the active budget's rules + categories (`useBudgetScreenData`), with
 *     the archive/restore-for-month mutations;
 *   - the month's funding plan (`useMonthlyPlanning`, shared across slices);
 *   - the ensure-default-budget side effect; plus the per-cell
 *     `setBudgetForMonth` + `syncBudgetWithRecurrings` view mutations.
 *
 * `budgetId` is the active budget id (from `useActiveBudgetRow`); every
 * shared read resolves the active budget internally, so the composition
 * always tracks the budget the user has switched to. Each read keeps its
 * own write scope; repository mutations bump `finance_budget_rules` and
 * invalidate the shared entries once.
 */
export function useBudgetView(
  budgetId: BudgetId | null,
  monthKey: string,
  year?: number,
) {
  const treeRead = useBudgetTree(monthKey);
  const yearGrid = useBudgetYearGrid(year);
  const screenData = useBudgetScreenData();
  const planning = useMonthlyPlanning(monthKey);
  useEnsureDefaultBudget();
  const setBudgetForMonth = useSetBudgetForMonth();
  const syncBudgetWithRecurrings = useSyncBudgetWithRecurrings();

  const {
    rules,
    categories,
    isLoading: screenDataLoading,
    archiveFromMonth,
    restoreFromMonth,
  } = screenData;

  return {
    budgetId,
    monthKey,
    tree: treeRead.tree,
    treeLoading: treeRead.isLoading,
    treeRefreshing: treeRead.isRefreshing,
    treeError: treeRead.error,
    yearGrid: yearGrid.grid,
    yearGridLoading: yearGrid.isLoading,
    year: yearGrid.year,
    rules,
    categories,
    screenDataLoading,
    archiveFromMonth,
    restoreFromMonth,
    planning,
    setBudgetForMonth,
    syncBudgetWithRecurrings,
    isLoading: treeRead.isLoading || screenDataLoading,
    isRefreshing: Boolean(treeRead.isRefreshing || planning.isLoading),
    hasData: treeRead.tree !== undefined && !screenDataLoading,
    error: treeRead.error,
  };
}
