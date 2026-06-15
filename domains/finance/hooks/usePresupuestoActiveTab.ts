import { useCallback, useEffect, useState } from 'react';

import { getItem, setItem } from '@/lib/mmkv';

export type PresupuestoActiveTab = 'bubbles' | 'planning' | 'accounts';

const TAB_KEY = 'finance:presupuesto:active-tab';

function coerceTab(value: unknown): PresupuestoActiveTab {
  if (value === 'planning' || value === 'accounts' || value === 'bubbles') {
    return value;
  }
  return 'bubbles';
}

/**
 * MMKV-backed sub-tab state for PresupuestoScreen.
 *
 *   - Burbujas (the budget engine)
 *   - Planificación (recurring rows, loan rows)
 *   - Cuentas (account list)
 *
 * Default behavior:
 *   - If the user has no accounts, the default tab is `accounts`.
 *   - Otherwise, default tab is `bubbles`.
 *   - The chosen tab persists across app restarts.
 */
export function usePresupuestoActiveTab(hasAccounts: boolean): {
  tab: PresupuestoActiveTab;
  setTab: (next: PresupuestoActiveTab) => void;
} {
  const initial: PresupuestoActiveTab = (() => {
    if (!hasAccounts) return 'accounts';
    const stored = getItem<PresupuestoActiveTab>(TAB_KEY);
    return coerceTab(stored);
  })();

  const [tab, setTabState] = useState<PresupuestoActiveTab>(initial);

  useEffect(() => {
    setItem<PresupuestoActiveTab>(TAB_KEY, tab);
  }, [tab]);

  // If the user clears all accounts while the bubbles tab is active,
  // fall back to accounts. This keeps the UI in a sensible state
  // without surprising the user.
  useEffect(() => {
    if (!hasAccounts && tab !== 'accounts') {
      setTabState('accounts');
    }
  }, [hasAccounts, tab]);

  const setTab = useCallback((next: PresupuestoActiveTab) => {
    setTabState(next);
  }, []);

  return { tab, setTab };
}
