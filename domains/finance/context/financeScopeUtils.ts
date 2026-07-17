import type { FinanceScope, FinanceScopeState } from '../types/finance.types';

export type FinanceScopeQueryParams = {
  scope: FinanceScope;
};

export const DEFAULT_FINANCE_SCOPE_STATE: FinanceScopeState = {
  scope: 'all',
};

function isFinanceScope(value: unknown): value is FinanceScope {
  return value === 'personal' || value === 'group' || value === 'all' || value === 'shared';
}

export function normalizeStoredState(value: unknown): FinanceScopeState {
  if (!value || typeof value !== 'object') return DEFAULT_FINANCE_SCOPE_STATE;

  const candidate = value as Partial<FinanceScopeState>;
  if (!isFinanceScope(candidate.scope)) return DEFAULT_FINANCE_SCOPE_STATE;

  // Retired scopes fall back to "personal"; "all" and "personal" are
  // the only persisted states in the Mine/All model.
  if (candidate.scope === 'group' || candidate.scope === 'shared') {
    return { scope: 'personal' };
  }

  return { scope: candidate.scope };
}

export function normalizeWithGroups(state: FinanceScopeState, groups: { id: string }[]): FinanceScopeState {
  if (state.scope !== 'group') return state;

  if (groups.length === 0) {
    return DEFAULT_FINANCE_SCOPE_STATE;
  }

  return DEFAULT_FINANCE_SCOPE_STATE;
}

export function toScopeQueryParams(state: FinanceScopeState): FinanceScopeQueryParams {
  if (state.scope === 'group' || state.scope === 'shared') {
    return { scope: 'personal' };
  }

  return { scope: state.scope };
}
