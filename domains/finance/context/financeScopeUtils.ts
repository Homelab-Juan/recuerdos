import type { Id } from '@/lib/convex/queries';

import type { FinanceScope, FinanceScopeState } from '../types/finance.types';

export type FinanceScopeQueryParams = {
  scope: FinanceScope;
  groupId?: Id<'finance_groups'>;
};

export const DEFAULT_FINANCE_SCOPE_STATE: FinanceScopeState = {
  scope: 'personal',
};

function isFinanceScope(value: unknown): value is FinanceScope {
  return value === 'personal' || value === 'group' || value === 'all' || value === 'shared';
}

export function normalizeStoredState(value: unknown): FinanceScopeState {
  if (!value || typeof value !== 'object') return DEFAULT_FINANCE_SCOPE_STATE;

  const candidate = value as Partial<FinanceScopeState>;
  if (!isFinanceScope(candidate.scope)) return DEFAULT_FINANCE_SCOPE_STATE;

  if (candidate.scope === 'group') {
    return candidate.groupId ? { scope: 'group', groupId: candidate.groupId } : DEFAULT_FINANCE_SCOPE_STATE;
  }

  return {
    scope: candidate.scope,
    ...(candidate.groupId ? { groupId: candidate.groupId } : {}),
  };
}

export function normalizeWithGroups(state: FinanceScopeState, groups: Array<{ id: Id<'finance_groups'> }>): FinanceScopeState {
  if (state.scope !== 'group') return state;

  if (groups.length === 0) {
    return DEFAULT_FINANCE_SCOPE_STATE;
  }

  if (!state.groupId) {
    return { scope: 'group', groupId: groups[0].id };
  }

  const hasGroup = groups.some((group) => group.id === state.groupId);
  if (!hasGroup) {
    return DEFAULT_FINANCE_SCOPE_STATE;
  }

  return state;
}

export function toScopeQueryParams(state: FinanceScopeState): FinanceScopeQueryParams {
  if (state.scope === 'group') {
    if (!state.groupId) return { scope: 'personal' };
    return {
      scope: 'group',
      groupId: state.groupId,
    };
  }

  if (state.scope === 'shared') {
    return { scope: 'shared' };
  }

  return {
    scope: state.scope,
  };
}
