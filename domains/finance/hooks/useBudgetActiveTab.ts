import { useCallback, useEffect, useState } from 'react';

import { getItem, setItem } from '@/lib/mmkv';

export type PresupuestoActiveTab = 'bubbles' | 'recurrentes' | 'prestamos' | 'plantillas';

const TAB_KEY = 'finance:presupuesto:active-tab:v3';

function coerceTab(value: unknown): PresupuestoActiveTab {
  if (value === 'recurrentes' || value === 'bubbles' || value === 'prestamos' || value === 'plantillas') {
    return value;
  }
  return 'bubbles';
}

/**
 * MMKV-backed sub-tab state for BudgetScreen.
 *
 *   - Burbujas (the budget engine)
 *   - Planificación (recurring rows, loan rows)
 *
 * The `accounts` subtab has moved to ConfigurationScreen, so the hook
 * no longer tracks it. The MMKV key was bumped (`v2`) so users whose
 * last-selected tab was `accounts` fall back to `bubbles` cleanly
 * instead of being stuck on a missing subtab.
 */
export function useBudgetActiveTab(): {
  tab: PresupuestoActiveTab;
  setTab: (next: PresupuestoActiveTab) => void;
} {
  const stored = getItem<PresupuestoActiveTab>(TAB_KEY);
  const [tab, setTabState] = useState<PresupuestoActiveTab>(coerceTab(stored));

  useEffect(() => {
    setItem<PresupuestoActiveTab>(TAB_KEY, tab);
  }, [tab]);

  const setTab = useCallback((next: PresupuestoActiveTab) => {
    setTabState(next);
  }, []);

  return { tab, setTab };
}
