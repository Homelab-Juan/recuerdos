import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { t } from '@/i18n';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

import { useEntityVisibility, type FinanceGrantListItem, type FriendVisibilityInfo } from './useFinanceSharing';

type UseShareCategoryModalArgs = {
  categoryId: Id<'finance_categories'>;
  visible: boolean;
};

export type FriendRow = {
  friendUserId: Id<'users'>;
  name: string | null;
  nickname: string | null;
  image: string | null;
};

export type UseShareCategoryModalReturn = {
  selectedFriendId: Id<'users'> | null;
  setSelectedFriendId: (id: Id<'users'> | null) => void;
  friends: FriendRow[];
  activeGrants: FinanceGrantListItem[];
  granteeNames: Record<string, string | null>;
  isLoading: boolean;
  isSubmitting: boolean;
  revokingGrantId: Id<'share_grants'> | null;
  validationError: string | null;
  actionError: string | null;
  submitGrant: () => Promise<boolean>;
  revokeGrant: (grantId: Id<'share_grants'>) => Promise<void>;
  clearMessages: () => void;
  reset: () => void;
  entityVisibility: FriendVisibilityInfo[];
  friendVisibilityMap: Record<string, FriendVisibilityInfo>;
};

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return resolveErrorMessage(error);
  }

  return fallback;
}

export function useShareCategoryModal({ categoryId, visible }: UseShareCategoryModalArgs): UseShareCategoryModalReturn {
  const [selectedFriendId, setSelectedFriendId] = useState<Id<'users'> | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [revokingGrantId, setRevokingGrantId] = useState<Id<'share_grants'> | null>(null);

  const createGrantMutation = useConvexMutation(api['finance/grants'].createShareGrant);
  const revokeGrantMutation = useConvexMutation(api['finance/grants'].revokeShareGrant);

  const queryArgs = useMemo(
    () => ({ resourceType: 'category' as const, resourceId: categoryId }),
    [categoryId],
  );
  const grants = useCachedQuery(
    api['finance/grants'].listGrantsForEntity,
    visible ? queryArgs : 'skip',
  );

  const rawFriends = useCachedQuery(api.social.friendships.listFriends, visible ? {} : 'skip');

  const friendIds = useMemo(
    () => (rawFriends ?? []).map((f) => f.friendUserId),
    [rawFriends],
  );

  const friendProfiles = useCachedQuery(
    api.users.getUsersPublicProfiles,
    visible && friendIds.length > 0 ? { userIds: friendIds } : 'skip',
  );

  const {
    entityVisibility,
    friendVisibilityMap,
    isLoading: isVisibilityLoading,
  } = useEntityVisibility('category', categoryId, visible);

  const activeGrants = useMemo(() => (grants ?? []) as FinanceGrantListItem[], [grants]);
  const granteeIds = useMemo(
    () => activeGrants.map((g) => g.granteeId),
    [activeGrants],
  );

  const granteeProfiles = useCachedQuery(
    api.users.getUsersPublicProfiles,
    visible && granteeIds.length > 0 ? { userIds: granteeIds } : 'skip',
  );

  const friends = useMemo<FriendRow[]>(() => {
    if (!rawFriends) return [];
    return rawFriends.map((f) => ({
      friendUserId: f.friendUserId,
      name: friendProfiles?.[f.friendUserId]?.name ?? null,
      nickname: f.profile?.nickname ?? null,
      image: friendProfiles?.[f.friendUserId]?.image ?? null,
    }));
  }, [rawFriends, friendProfiles]);

  const granteeNames = useMemo<Record<string, string | null>>(() => {
    const names: Record<string, string | null> = {};
    for (const g of activeGrants) {
      const profile = granteeProfiles?.[g.granteeId];
      names[g.granteeId] = profile?.name ?? null;
    }
    return names;
  }, [activeGrants, granteeProfiles]);

  const isLoading = grants === undefined || rawFriends === undefined || isVisibilityLoading;
  const isFriendProfilesLoading = visible && friendIds.length > 0 && friendProfiles === undefined;

  const reset = useCallback(() => {
    setSelectedFriendId(null);
    setValidationError(null);
    setActionError(null);
    setRevokingGrantId(null);
  }, []);

  const clearMessages = useCallback(() => {
    setValidationError(null);
    setActionError(null);
  }, []);

  useEffect(() => {
    if (!visible) {
      reset();
    }
  }, [reset, visible]);

  useEffect(() => {
    if (visible) {
      reset();
    }
  }, [categoryId, reset, visible]);

  const submitGrant = useCallback(async () => {
    if (!selectedFriendId) {
      setValidationError(t('finance.share_grantee_required'));
      return false;
    }

    setIsSubmitting(true);
    setValidationError(null);
    setActionError(null);

    try {
      await createGrantMutation({
        granteeId: selectedFriendId,
        resourceType: 'category',
        resourceId: categoryId,
      });
      setSelectedFriendId(null);
      return true;
    } catch (error) {
      setActionError(extractErrorMessage(error, t('finance.share_grant_failed')));
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [categoryId, createGrantMutation, selectedFriendId]);

  const revokeGrant = useCallback(
    async (grantId: Id<'share_grants'>) => {
      setActionError(null);
      setRevokingGrantId(grantId);

      try {
        await revokeGrantMutation({ grantId });
      } catch (error) {
        setActionError(extractErrorMessage(error, t('finance.share_revoke_failed')));
      } finally {
        setRevokingGrantId(null);
      }
    },
    [revokeGrantMutation],
  );

  return {
    selectedFriendId,
    setSelectedFriendId,
    friends,
    activeGrants,
    granteeNames,
    isLoading: isLoading || isFriendProfilesLoading,
    isSubmitting,
    revokingGrantId,
    validationError,
    actionError,
    submitGrant,
    revokeGrant,
    clearMessages,
    reset,
    entityVisibility,
    friendVisibilityMap,
  };
}
