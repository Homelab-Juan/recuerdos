import { useCallback, useEffect, useState } from 'react';

import { getItem, setItem } from '@/lib/kvStore';

export type PresupuestoViewMode = 'bubble' | 'list' | 'table' | 'funding';

const VIEW_MODE_KEY = 'finance:presupuesto:view-mode:v1';

function coerceViewMode(value: unknown): PresupuestoViewMode {
  if (value === 'bubble' || value === 'list' || value === 'table' || value === 'funding') {
    return value;
  }
  return 'bubble';
}

/**
 * Persisted view-mode state for the BudgetScreen (via `@/lib/kvStore`). Three
 * modes:
 *   - `bubble`: the existing bubbles canvas (default).
 *   - `list`:   the existing pillar list view.
 *   - `grid`:   the new year-shaped grid (web and tablet only).
 *
 * The storage key was bumped to `v1` so users who previously had
 * no view-mode persistence (the old `useState` in
 * BudgetScreen) start fresh with the default.
 */
export function useBudgetViewMode(): {
  viewMode: PresupuestoViewMode;
  setViewMode: (next: PresupuestoViewMode) => void;
} {
  const stored = getItem<PresupuestoViewMode>(VIEW_MODE_KEY);
  const [viewMode, setViewModeState] = useState<PresupuestoViewMode>(
    coerceViewMode(stored),
  );

  useEffect(() => {
    setItem<PresupuestoViewMode>(VIEW_MODE_KEY, viewMode);
  }, [viewMode]);

  const setViewMode = useCallback((next: PresupuestoViewMode) => {
    setViewModeState(next);
  }, []);

  return { viewMode, setViewMode };
}
