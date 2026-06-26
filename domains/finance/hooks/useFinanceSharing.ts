import { useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api, type Id } from '@/lib/convex/queries';

import type { FinanceAccount } from '../types/finance.types';
import { useFinanceScope } from './useFinanceScope';

export type FinanceGrantRoot = {
  domainId: 'finance';
  entityType: 'account';
  entityId: Id<'finance_accounts'>;
};

export type FinanceGrantListItem = {
  grantId: Id<'social_share_grants'>;
  ownerId: Id<'users'>;
  granterId: Id<'users'>;
  granteeId: Id<'users'>;
  root: FinanceGrantRoot;
  isActive: true;
  grantedAt: number;
};

function buildGrantRoot(accountId: Id<'finance_accounts'>): FinanceGrantRoot {
  return {
    domainId: 'finance',
    entityType: 'account',
    entityId: accountId,
  };
}

export function useVisibleAccounts() {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const accounts = useCachedQuery(api['finance/visibility'].listVisibleAccounts, scopeQueryParams);

  return {
    accounts: (accounts ?? []) as FinanceAccount[],
    isLoading: accounts === undefined,
  };
}

export function useSharedAccounts() {
  const accounts = useCachedQuery(api['finance/visibility'].listVisibleAccounts, {
    scope: 'shared',
  });

  return {
    accounts: (accounts ?? []) as FinanceAccount[],
    isLoading: accounts === undefined,
  };
}

export function useGrantsForAccount(accountId: Id<'finance_accounts'>) {
  const queryArgs = useMemo(
    () => ({
      root: buildGrantRoot(accountId),
    }),
    [accountId],
  );
  const grants = useCachedQuery(api['social/grants'].listGrantsForFinanceEntity, queryArgs);

  return {
    grants: (grants ?? []) as FinanceGrantListItem[],
    isLoading: grants === undefined,
  };
}

export function useMyIssuedGrants() {
  const grants = useCachedQuery(api['social/grants'].listGrantsCreatedByUser, {});

  return {
    grants: (grants ?? []) as FinanceGrantListItem[],
    isLoading: grants === undefined,
  };
}
