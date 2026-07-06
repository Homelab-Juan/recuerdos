import { useMemo } from 'react';

import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

import type { FinanceAccount } from '../types/finance.types';
import { useFinanceScope } from './useFinanceScope';

export type FinanceResourceType = 'account' | 'category' | 'store' | 'budget';

export type FinanceGrantListItem = {
  grantId: Id<'share_grants'>;
  ownerId: Id<'users'>;
  granteeId: Id<'users'>;
  resourceType: FinanceResourceType;
  resourceId: string;
  createdAt: number;
};

export function useVisibleAccounts() {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const accounts = useCachedQuery(api['finance/accounts'].listAccounts, scopeQueryParams);

  return {
    accounts: (accounts ?? []) as FinanceAccount[],
    isLoading: accounts === undefined,
  };
}

export function useSharedAccounts() {
  const accounts = useCachedQuery(api['finance/accounts'].listAccounts, {
    scope: 'all',
  });

  return {
    accounts: (accounts ?? []) as FinanceAccount[],
    isLoading: accounts === undefined,
  };
}

export function useGrantsForAccount(accountId: Id<'finance_accounts'>) {
  const queryArgs = useMemo(
    () => ({ resourceType: 'account' as const, resourceId: accountId }),
    [accountId],
  );
  const grants = useCachedQuery(api['finance/grants'].listGrantsForEntity, queryArgs);

  return {
    grants: (grants ?? []) as FinanceGrantListItem[],
    isLoading: grants === undefined,
  };
}

export function useMyIssuedGrants() {
  const grants = useCachedQuery(api['finance/grants'].listMyGrants, {});

  return {
    grants: (grants ?? []) as FinanceGrantListItem[],
    isLoading: grants === undefined,
  };
}

// ── Entity visibility (which friends this entity is shared with) ────────

export type CascadeSourceInfo = {
  grantId: Id<'share_grants'>;
  rootEntityType: string;
  rootEntityId: string;
  rootEntityName: string;
};

export type FriendVisibilityInfo = {
  friendUserId: Id<'users'>;
  hasDirectGrant: boolean;
  directGrantId?: Id<'share_grants'>;
  cascadeSources: CascadeSourceInfo[];
  effectiveAccess: boolean;
};

type EntityType = FinanceResourceType;

export function useEntityVisibility(
  entityType: EntityType,
  entityId: string | undefined,
  visible: boolean,
) {
  const queryArgs = useMemo(
    () =>
      entityId
        ? { resourceType: entityType, resourceId: entityId }
        : ('skip' as const),
    [entityType, entityId],
  );
  const grants = useCachedQuery(
    api['finance/grants'].listGrantsForEntity,
    visible && entityId ? queryArgs : 'skip',
  );

  const friendVisibilityMap = useMemo(() => {
    const map: Record<string, FriendVisibilityInfo> = {};
    for (const grant of grants ?? []) {
      map[grant.granteeId] = {
        friendUserId: grant.granteeId,
        hasDirectGrant: true,
        directGrantId: grant.grantId,
        cascadeSources: [],
        effectiveAccess: true,
      };
    }
    return map;
  }, [grants]);

  return {
    entityVisibility: Object.values(friendVisibilityMap) as FriendVisibilityInfo[],
    friendVisibilityMap,
    isLoading: grants === undefined,
  };
}
