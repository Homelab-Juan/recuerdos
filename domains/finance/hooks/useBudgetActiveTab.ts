import { useCallback, useState } from 'react';

export type PresupuestoActiveTab = 'bubbles' | 'recurrentes' | 'plantillas';

/**
 * Sub-tab state for BudgetScreen.
 *
 *   - Burbujas (the budget engine)
 *   - Planificación (recurring rows, loan rows)
 *
 * Intentionally NOT persisted via MMKV: the swipe-based design always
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
