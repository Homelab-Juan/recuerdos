import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api, type Id } from '@/lib/convex/queries';
import { getItem, setItem } from '@/lib/mmkv';
import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { FinanceScope, FinanceScopeState } from '../types/finance.types';

const FINANCE_SCOPE_STORAGE_KEY = 'finance.scope';

type FinanceGroup = {
  id: Id<'finance_groups'>;
  name: string;
  ownerId: Id<'users'>;
  memberIds: Id<'users'>[];
  createdAt: number;
};

type FinanceScopeQueryParams = {
  scope: FinanceScope;
  groupId?: Id<'finance_groups'>;
};

export type FinanceScopeContextValue = {
  scope: FinanceScope;
  groupId?: Id<'finance_groups'>;
  setScope: (scope: FinanceScope) => void;
  setGroupId: (groupId: Id<'finance_groups'>) => void;
  isPersonal: boolean;
  isGroup: boolean;
  isAll: boolean;
  groups: FinanceGroup[];
  hasGroups: boolean;
  getScopeQueryParams: () => FinanceScopeQueryParams;
};

export const FinanceScopeContext = createContext<FinanceScopeContextValue | null>(null);

const DEFAULT_STATE: FinanceScopeState = {
  scope: 'personal',
};

function isFinanceScope(value: unknown): value is FinanceScope {
  return value === 'personal' || value === 'group' || value === 'all';
}

function normalizeStoredState(value: unknown): FinanceScopeState {
  if (!value || typeof value !== 'object') return DEFAULT_STATE;

  const candidate = value as Partial<FinanceScopeState>;
  if (!isFinanceScope(candidate.scope)) return DEFAULT_STATE;

  if (candidate.scope === 'group') {
    return candidate.groupId ? { scope: 'group', groupId: candidate.groupId } : DEFAULT_STATE;
  }

  return {
    scope: candidate.scope,
    ...(candidate.groupId ? { groupId: candidate.groupId } : {}),
  };
}

function sameScopeState(a: FinanceScopeState, b: FinanceScopeState): boolean {
  return a.scope === b.scope && a.groupId === b.groupId;
}

function normalizeWithGroups(state: FinanceScopeState, groups: FinanceGroup[]): FinanceScopeState {
  if (groups.length === 0) {
    return DEFAULT_STATE;
  }

  if (state.scope !== 'group') return state;

  if (!state.groupId) {
    return { scope: 'group', groupId: groups[0].id };
  }

  const hasGroup = groups.some((group) => group.id === state.groupId);
  if (!hasGroup) {
    return DEFAULT_STATE;
  }

  return state;
}

type FinanceScopeProviderProps = {
  children: ReactNode;
};

export function FinanceScopeProvider({ children }: FinanceScopeProviderProps) {
  const groupsResult = useCachedQuery(api["finance/groups"].listUserGroups, {});
  const groups = useMemo(() => (groupsResult ?? []) as FinanceGroup[], [groupsResult]);

  const [state, setState] = useState<FinanceScopeState>(DEFAULT_STATE);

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
          if (groups.length === 0) return DEFAULT_STATE;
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
    if (state.scope === 'group') {
      if (!state.groupId) return { scope: 'personal' };
      return {
        scope: 'group',
        groupId: state.groupId,
      };
    }

    return {
      scope: state.scope,
    };
  }, [state.groupId, state.scope]);

  const value = useMemo<FinanceScopeContextValue>(
    () => ({
      scope: state.scope,
      groupId: state.groupId,
      setScope,
      setGroupId,
      isPersonal: state.scope === 'personal',
      isGroup: state.scope === 'group',
      isAll: state.scope === 'all',
      groups,
      hasGroups: groups.length > 0,
      getScopeQueryParams,
    }),
    [getScopeQueryParams, groups, setGroupId, setScope, state.groupId, state.scope],
  );

  return <FinanceScopeContext.Provider value={value}>{children}</FinanceScopeContext.Provider>;
}
