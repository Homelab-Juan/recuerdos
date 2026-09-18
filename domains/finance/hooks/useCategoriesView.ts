import { useMemo } from 'react';

import { useBudgetScreenData } from './useBudgetScreenData';
import { useFinancePlanningData } from './useFinanceScreenData';
import { useMonthDetail } from './useMonthDetail';

export type CategoryViewRow = {
  id: string;
  name: string;
  parentIds?: string[];
  color?: string;
  icon?: string;
  isLeaf: boolean;
  /** Planned amount for the current month from active budget rules (fixed / one-month). */
  budget?: number;
  /** Actual expense total for the current month from the engine monthly summary. */
  actual?: number;
};

/**
 * The categories-surface view hook (plan §2.2, finance slice 02-D).
 *
 * Composes the shared read primitives (each keeps its own write scope, so a
 * single-entity write only refetches the read it belongs to):
 *   - the planning categories read (shared prewarm job,
 *     `finance_categories` + `share_grants`);
 *   - the budget-screen rules read (`finance_budgets` / `finance_budget_rules`
 *     + `finance_categories` + `share_grants`) — per-category planned amount;
 *   - the month-detail summaries read (`finance_monthly_summaries` + the
 *     tables that feed it) — per-category actuals from the engine-derived
 *     row.
 *
 * Budget-vs-actual is computed in the hook from those reads: planned sums
 * the active rules that apply to the current month (fixed monthly rules +
 * one-month rules pinned to it); actuals come from the engine-owned monthly
 * summary — no new derived tables, triggers, or math.
 */
export function useCategoriesView() {
  const planning = useFinancePlanningData();
  const { rules } = useBudgetScreenData();
  const monthKey = planning.monthKey;
  const { summary } = useMonthDetail(monthKey);

  const budgetByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const rule of rules) {
      if (!rule.isActive) continue;
      const appliesThisMonth =
        rule.kind === 'fixed' || (rule.kind === 'one_month' && rule.monthKey === monthKey);
      if (!appliesThisMonth) continue;
      const amount = rule.amount ?? 0;
      if (amount === 0) continue;
      map.set(rule.categoryId, (map.get(rule.categoryId) ?? 0) + amount);
    }
    return map;
  }, [rules, monthKey]);

  const actualByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of summary?.categoryTotals ?? []) {
      map.set(entry.categoryId, entry.amount);
    }
    return map;
  }, [summary]);

  const rows: CategoryViewRow[] = useMemo(
    () =>
      planning.categories.map((cat) => {
        const budget = budgetByCategory.get(cat.id);
        const actual = actualByCategory.get(cat.id);
        return {
          id: cat.id,
          name: cat.name,
          parentIds: cat.parentIds,
          color: cat.color,
          icon: cat.icon,
          isLeaf: cat.isLeaf,
          budget,
          actual,
        };
      }),
    [planning.categories, budgetByCategory, actualByCategory],
  );

  return {
    rows,
    monthKey,
    monthLabel: planning.monthLabel,
    isLoading: planning.isLoading,
    isRefreshing: planning.isRefreshing,
    hasData: planning.categories !== undefined,
  };
}
