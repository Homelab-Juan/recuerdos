import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { t } from '@/i18n';
import { useCurrentUserId } from '@/lib/auth';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { grantRepository } from '@/lib/repositories/finance/grantRepository';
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
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['share_grants', 'finance_categories']);
  const [selectedFriendId, setSelectedFriendId] = useState<Id<'users'> | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [revokingGrantId, setRevokingGrantId] = useState<Id<'share_grants'> | null>(null);

  // Social queries still on Convex (no local social tables)
  const rawFriends = useCachedQuery(api.social.friendships.listFriends, visible ? {} : 'skip');

  // Grants read from local repo
  const [activeGrants, setActiveGrants] = useState<FinanceGrantListItem[]>([]);
  const [isGrantsLoading, setIsGrantsLoading] = useState(false);

  useEffect(() => {
    if (!visible) {
      setActiveGrants([]);
      setIsGrantsLoading(false);
      return;
    }
    let cancelled = false;
    setIsGrantsLoading(true);
    grantRepository.listGrantsForEntity('category', categoryId).then((data) => {
      if (cancelled) return;
      setActiveGrants(data as unknown as FinanceGrantListItem[]);
      setIsGrantsLoading(false);
    }).catch((e) => {
      if (cancelled) return;
      console.error('[useShareCategoryModal] failed to load grants', e);
      setActiveGrants([]);
      setIsGrantsLoading(false);
    });
    return () => { cancelled = true; };
  }, [categoryId, visible, writeCount]);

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

  const isLoading = rawFriends === undefined || isVisibilityLoading || isGrantsLoading;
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
    if (!selectedFriendId || !userId) {
      setValidationError(t('finance.share_grantee_required'));
      return false;
    }

    setIsSubmitting(true);
    setValidationError(null);
    setActionError(null);

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await grantRepository.createGrant({
        ownerId: userId as any,
        granteeId: selectedFriendId as any,
        domain: 'finance',
        resourceType: 'category',
        resourceId: categoryId as any,
      });
      setSelectedFriendId(null);
      // Refresh grants list
      const data = await grantRepository.listGrantsForEntity('category', categoryId);
      setActiveGrants(data as unknown as FinanceGrantListItem[]);
      return true;
    } catch (error) {
      setActionError(extractErrorMessage(error, t('finance.share_grant_failed')));
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [categoryId, selectedFriendId, userId]);

  const revokeGrant = useCallback(
    async (grantId: Id<'share_grants'>) => {
      setActionError(null);
      setRevokingGrantId(grantId);

      try {
        await grantRepository.revokeGrant(grantId as string);
        // Refresh grants list
        const data = await grantRepository.listGrantsForEntity('category', categoryId);
        setActiveGrants(data as unknown as FinanceGrantListItem[]);
      } catch (error) {
        setActionError(extractErrorMessage(error, t('finance.share_revoke_failed')));
      } finally {
        setRevokingGrantId(null);
      }
    },
    [categoryId],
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
