import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api, type Id } from '@/lib/convex/queries';
import { getItem, setItem } from '@/lib/mmkv';
import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { FinanceScope, FinanceScopeState } from '../types/finance.types';
import {
    DEFAULT_FINANCE_SCOPE_STATE,
    normalizeStoredState,
    normalizeWithGroups,
    toScopeQueryParams,
    type FinanceScopeQueryParams,
} from './financeScopeUtils';

const FINANCE_SCOPE_STORAGE_KEY = 'finance.scope';

type FinanceGroup = {
  id: Id<'finance_groups'>;
  name: string;
  ownerId: Id<'users'>;
  memberIds: Id<'users'>[];
  createdAt: number;
};

export type FinanceScopeContextValue = {
  scope: FinanceScope;
  groupId?: Id<'finance_groups'>;
  setScope: (scope: FinanceScope) => void;
  setGroupId: (groupId: Id<'finance_groups'>) => void;
  isPersonal: boolean;
  isGroup: boolean;
  isAll: boolean;
  isShared: boolean;
  groups: FinanceGroup[];
  hasGroups: boolean;
  getScopeQueryParams: () => FinanceScopeQueryParams;
};

export const FinanceScopeContext = createContext<FinanceScopeContextValue | null>(null);

function sameScopeState(a: FinanceScopeState, b: FinanceScopeState): boolean {
  return a.scope === b.scope && a.groupId === b.groupId;
}

type FinanceScopeProviderProps = {
  children: ReactNode;
};

export function FinanceScopeProvider({ children }: FinanceScopeProviderProps) {
  const groupsResult = useCachedQuery(api["finance/groups"].listUserGroups, {});
  const groups = useMemo(() => (groupsResult ?? []) as FinanceGroup[], [groupsResult]);

  const [state, setState] = useState<FinanceScopeState>(DEFAULT_FINANCE_SCOPE_STATE);

  useEffect(() => {
    const stored = getItem<FinanceScopeState>(FINANCE_SCOPE_STORAGE_KEY);
    if (!stored) return;

    const next = normalizeStoredState(stored);
    setState((prev) => (sameScopeState(prev, next) ? prev : next));
  }, []);

  useEffect(() => {
    if (groupsResult === undefined) return;

    setState((prev) => {
      const next = normalizeWithGroups(prev, groups);
      return sameScopeState(prev, next) ? prev : next;
    });
  }, [groups, groupsResult]);

  useEffect(() => {
    setItem(FINANCE_SCOPE_STORAGE_KEY, state);
  }, [state]);

  const setScope = useCallback(
    (nextScope: FinanceScope) => {
      setState((prev) => {
        if (nextScope === 'group') {
          if (groups.length === 0) return DEFAULT_FINANCE_SCOPE_STATE;
          const hasCurrentGroup = prev.groupId ? groups.some((group) => group.id === prev.groupId) : false;
          return {
            scope: 'group',
            groupId: hasCurrentGroup ? prev.groupId : groups[0].id,
          };
        }

        return {
          scope: nextScope,
          ...(prev.groupId ? { groupId: prev.groupId } : {}),
        };
      });
    },
    [groups],
  );

  const setGroupId = useCallback(
    (nextGroupId: Id<'finance_groups'>) => {
      setState((prev) => {
        if (prev.scope !== 'group') return prev;
        const isValidGroup = groups.some((group) => group.id === nextGroupId);
        if (!isValidGroup) return prev;
        return {
          ...prev,
          groupId: nextGroupId,
        };
      });
    },
    [groups],
  );

  const getScopeQueryParams = useCallback((): FinanceScopeQueryParams => {
    return toScopeQueryParams(state);
  }, [state]);

  const value = useMemo<FinanceScopeContextValue>(
    () => ({
      scope: state.scope,
      groupId: state.groupId,
      setScope,
      setGroupId,
      isPersonal: state.scope === 'personal',
      isGroup: state.scope === 'group',
      isAll: state.scope === 'all',
      isShared: state.scope === 'shared',
      groups,
      hasGroups: groups.length > 0,
      getScopeQueryParams,
    }),
    [getScopeQueryParams, groups, setGroupId, setScope, state.groupId, state.scope],
  );

  return <FinanceScopeContext.Provider value={value}>{children}</FinanceScopeContext.Provider>;
}
