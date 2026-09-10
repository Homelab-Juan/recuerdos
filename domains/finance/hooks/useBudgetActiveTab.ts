import { useCallback } from 'react';

import { createTabState } from '@/shared/navigation/tabState';
import { useUrlTab } from '@/shared/navigation/useUrlTab';

export type PresupuestoActiveTab = 'bubbles' | 'templates';

const BUDGET_TABS = createTabState({
  slugs: ['bubbles', 'templates'],
  defaultSlug: 'bubbles',
});

/** `?view=` is owned by `useBudgetViewMode`; a tab change must preserve it. */
const KEEP_PARAMS = ['view'] as const;

/**
 * URL-backed sub-tab state for BudgetScreen: `?tab=bubbles|templates`.
 *
 *   - Burbujas (the budget engine)
 *   - Plantillas (budget rules)
 *
 * Recurring plans / loans live on their own `/finance/recurrentes`
 * route (navbar), not as a budget sub-tab.
 */
export function useBudgetActiveTab(): {
  tab: PresupuestoActiveTab;
  setTab: (next: PresupuestoActiveTab) => void;
  activeIndex: number;
  onChangeTab: (index: number) => void;
} {
  const { activeSlug, activeIndex, handleChangeTab } = useUrlTab(BUDGET_TABS, '/finance/budget', {
    keepParams: KEEP_PARAMS,
  });

  const setTab = useCallback(
    (next: PresupuestoActiveTab) => handleChangeTab(BUDGET_TABS.indexOf(next)),
    [handleChangeTab],
  );

  return { tab: activeSlug, setTab, activeIndex, onChangeTab: handleChangeTab };
}
