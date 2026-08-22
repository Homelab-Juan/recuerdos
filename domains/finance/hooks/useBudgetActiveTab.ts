import { useCallback, useState } from 'react';

export type PresupuestoActiveTab = 'bubbles' | 'plantillas';

/**
 * Sub-tab state for BudgetScreen.
 *
 *   - Burbujas (the budget engine)
 *   - Plantillas (budget rules)
 *
 * Recurring plans / loans live on their own `/finance/recurrentes`
 * route (navbar), not as a budget sub-tab.
 *
 * Intentionally NOT persisted via `@/lib/kvStore`: the swipe-based design always
 * starts from the default tab so that navigation feels predictable.
 */
export function useBudgetActiveTab(): {
  tab: PresupuestoActiveTab;
  setTab: (next: PresupuestoActiveTab) => void;
} {
  const [tab, setTabState] = useState<PresupuestoActiveTab>('bubbles');

  const setTab = useCallback((next: PresupuestoActiveTab) => {
    setTabState(next);
  }, []);

  return { tab, setTab };
}
