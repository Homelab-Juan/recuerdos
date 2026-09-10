import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect } from 'react';

import { getItem, setItem } from '@/lib/kvStore';
import { buildQueryHref } from '@/shared/navigation/tabState';

export type PresupuestoViewMode = 'bubble' | 'list' | 'table' | 'funding';

const VIEW_MODE_KEY = 'finance:presupuesto:view-mode:v1';
const BUDGET_PATH = '/finance/budget';

function coerceViewMode(value: unknown): PresupuestoViewMode {
  if (value === 'bubble' || value === 'list' || value === 'table' || value === 'funding') {
    return value;
  }
  return 'bubble';
}

/**
 * View-mode state for the BudgetScreen.
 *
 * `?view=` is authoritative when present (deep link, reload, Back/Forward); a
 * missing param falls back to the last visited mode (`@/lib/kvStore`) and then
 * to `bubble`. A change pushes exactly one history entry and preserves
 * `?tab=`, so switching view never resets the active sub-tab.
 */
export function useBudgetViewMode(): {
  viewMode: PresupuestoViewMode;
  setViewMode: (next: PresupuestoViewMode) => void;
} {
  const router = useRouter();
  const params = useGlobalSearchParams();
  const viewParam = Array.isArray(params.view) ? params.view[0] : params.view;
  const stored = getItem<PresupuestoViewMode>(VIEW_MODE_KEY);
  const viewMode =
    typeof viewParam === 'string' && viewParam.length > 0
      ? coerceViewMode(viewParam)
      : coerceViewMode(stored);

  useEffect(() => {
    setItem<PresupuestoViewMode>(VIEW_MODE_KEY, viewMode);
  }, [viewMode]);

  const setViewMode = useCallback(
    (next: PresupuestoViewMode) => {
      if (next === viewMode) return;
      router.push(buildQueryHref(BUDGET_PATH, { tab: params.tab, view: next }));
    },
    [params.tab, router, viewMode],
  );

  return { viewMode, setViewMode };
}
