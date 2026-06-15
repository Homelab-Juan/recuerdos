import { useCallback, useEffect, useState } from 'react';

import { getItem, setItem } from '@/lib/mmkv';

const FLAG_KEY = 'finance:goal-engine:enabled';

/**
 * Local feature flag for the goal-oriented engine UI.
 *
 * Default: enabled. Users can opt-out by tapping the toggle in
 * PresupuestoScreen's header (a small "engine" badge). The flag is
 * persisted with `lib/mmkv` so the choice survives app restarts.
 *
 * The flag is read-only from the data layer's perspective: turning
 * it off does NOT roll back the schema or the engine; it just makes
 * PresupuestoScreen render the legacy view. This is intentional —
 * rollback should be possible at the UI layer only, because the
 * new data model is already in place and is being written to.
 */
export function useBudgetFeatureFlag(): {
  enabled: boolean;
  setEnabled: (next: boolean) => void;
  toggle: () => void;
} {
  const [enabled, setEnabledState] = useState<boolean>(() => {
    const stored = getItem<boolean>(FLAG_KEY);
    return stored === undefined ? true : stored;
  });

  useEffect(() => {
    setItem<boolean>(FLAG_KEY, enabled);
  }, [enabled]);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
  }, []);

  const toggle = useCallback(() => {
    setEnabledState((prev) => !prev);
  }, []);

  return { enabled, setEnabled, toggle };
}
