import { getItem, setItem } from '@/lib/kvStore';
import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { FinanceScope, FinanceScopeState } from '../types/finance.types';
import {
    DEFAULT_FINANCE_SCOPE_STATE,
    normalizeStoredState,
    toScopeQueryParams,
    type FinanceScopeQueryParams,
} from './financeScopeUtils';

const FINANCE_SCOPE_STORAGE_KEY = 'finance.scope';

export type FinanceScopeContextValue = {
  scope: FinanceScope;
  setScope: (scope: FinanceScope) => void;
  isPersonal: boolean;
  isGroup: boolean;
  isAll: boolean;
  isShared: boolean;
  groups: { id: string; name: string }[];
  hasGroups: boolean;
  getScopeQueryParams: () => FinanceScopeQueryParams;
};

export const FinanceScopeContext = createContext<FinanceScopeContextValue | null>(null);

function sameScopeState(a: FinanceScopeState, b: FinanceScopeState): boolean {
  return a.scope === b.scope;
}

type FinanceScopeProviderProps = {
  children: ReactNode;
};

export function FinanceScopeProvider({ children }: FinanceScopeProviderProps) {
  // Group-based sharing has been retired; the scope model is Mine / All.
  const groups: { id: string; name: string }[] = [];

  const [state, setState] = useState<FinanceScopeState>(DEFAULT_FINANCE_SCOPE_STATE);

  useEffect(() => {
    const stored = getItem<FinanceScopeState>(FINANCE_SCOPE_STORAGE_KEY);
    if (!stored) return;

    const next = normalizeStoredState(stored);
    setState((prev) => (sameScopeState(prev, next) ? prev : next));
  }, []);

  useEffect(() => {
    setItem(FINANCE_SCOPE_STORAGE_KEY, state);
  }, [state]);

  const setScope = useCallback(
    (nextScope: FinanceScope) => {
      setState({ scope: nextScope === 'group' ? 'personal' : nextScope });
    },
    [],
  );

  const getScopeQueryParams = useCallback((): FinanceScopeQueryParams => {
    return toScopeQueryParams(state);
  }, [state]);

  const value = useMemo<FinanceScopeContextValue>(
    () => ({
      scope: state.scope,
      setScope,
      isPersonal: state.scope === 'personal',
      isGroup: false,
      isAll: state.scope === 'all',
      isShared: state.scope === 'shared',
      groups,
      hasGroups: false,
      getScopeQueryParams,
    }),
    [getScopeQueryParams, setScope, state.scope],
  );

  return <FinanceScopeContext.Provider value={value}>{children}</FinanceScopeContext.Provider>;
}
