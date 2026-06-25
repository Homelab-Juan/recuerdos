import { useCallback, useEffect, useState } from 'react';

import { getItem, setItem } from '@/lib/mmkv';

export type PresupuestoViewMode = 'bubble' | 'list' | 'table';

const VIEW_MODE_KEY = 'finance:presupuesto:view-mode:v1';

function coerceViewMode(value: unknown): PresupuestoViewMode {
  if (value === 'bubble' || value === 'list' || value === 'table') {
    return value;
  }
  return 'bubble';
}

/**
 * MMKV-backed view-mode state for the PresupuestoScreen. Three
 * modes:
 *   - `bubble`: the existing bubbles canvas (default).
 *   - `list`:   the existing pillar list view.
 *   - `grid`:   the new year-shaped grid (web and tablet only).
 *
 * The MMKV key was bumped to `v1` so users who previously had
 * no view-mode persistence (the old `useState` in
 * PresupuestoScreen) start fresh with the default.
 */
export function usePresupuestoViewMode(): {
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
