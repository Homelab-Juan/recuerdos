import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useViewer } from '@/shared/hooks/useViewer';
import { getLocale, t } from '@/i18n';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';

function getDateFormatter() {
  const locale = getLocale() === 'en' ? 'en-US' : 'es-ES';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function formatDate(timestamp: number): string {
  return getDateFormatter().format(new Date(timestamp));
}

function extractMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return t('social.operation_failed_fallback');
}

export function useSocialHub() {
  const viewer = useViewer();
  const router = useRouter();
  const inviteParams = useLocalSearchParams<{ inviteToken?: string | string[] }>();
  const [targetUserId, setTargetUserId] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendSuccess, setSendSuccess] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [copyUserIdMessage, setCopyUserIdMessage] = useState<string | null>(null);
  const [inviteRedemptionMessage, setInviteRedemptionMessage] = useState<string | null>(null);

  const [requestActionError, setRequestActionError] = useState<string | null>(null);
  const [activeRequestActionId, setActiveRequestActionId] = useState<string | null>(null);
  const processedInviteTokenRef = useRef<string | null>(null);

  const friends = useCachedQuery(api.social.friendships.listFriends, {});
  const pendingIncoming = useCachedQuery(api.social.friendships.listPendingIncomingRequests, {});
  const pendingOutgoing = useCachedQuery(api.social.friendships.listPendingOutgoingRequests, {});
  const normalizedTargetUserId = useCachedQuery(
    api.users.normalizeUserId,
    targetUserId.trim().length > 0 ? { userId: targetUserId.trim() } : 'skip',
  );

  const sendFriendRequest = useConvexMutation(api.social.friendRequests.sendFriendRequest);
  const acceptFriendRequest = useConvexMutation(api.social.friendRequests.acceptFriendRequest);
  const rejectFriendRequest = useConvexMutation(api.social.friendRequests.rejectFriendRequest);
  const removeFriendMutation = useConvexMutation(api.social.friendRequests.removeFriend);
  const redeemGroupInviteToken = useConvexMutation(api.social.groups.redeemGroupInviteToken);

  const friendIds = useMemo(
    () => (friends ?? []).map((f) => f.friendUserId),
    [friends],
  );

  const friendProfiles = useCachedQuery(
    api.users.getUsersPublicProfiles,
    friendIds.length > 0 ? { userIds: friendIds } : 'skip',
  );

  const inviteToken = Array.isArray(inviteParams.inviteToken)
    ? inviteParams.inviteToken[0]
    : inviteParams.inviteToken;

  useEffect(() => {
    if (!inviteToken || processedInviteTokenRef.current === inviteToken) {
      return;
    }

    processedInviteTokenRef.current = inviteToken;
    setInviteRedemptionMessage(t('social.invite_redeeming'));

    void (async () => {
      try {
        await redeemGroupInviteToken({ token: inviteToken });
        setInviteRedemptionMessage(t('social.invite_redeemed'));
      } catch (error) {
        setInviteRedemptionMessage(extractMessage(error));
      } finally {
        router.replace('/social');
      }
    })();
  }, [inviteToken, redeemGroupInviteToken, router]);

  const isLoading = friends === undefined || pendingIncoming === undefined || pendingOutgoing === undefined;

  const friendRows = useMemo(
    () =>
      (friends ?? []).map((friend) => ({
        friendUserId: friend.friendUserId,
        nickname: friend.profile?.nickname ?? null,
        friendSinceLabel: formatDate(friend.friendSince),
        name: friendProfiles?.[friend.friendUserId]?.name ?? null,
        image: friendProfiles?.[friend.friendUserId]?.image ?? null,
      })),
    [friends, friendProfiles],
  );

  const incomingRows = useMemo(
    () =>
      (pendingIncoming ?? []).map((request) => ({
        requestId: request.requestId,
        userId: request.fromUserId,
        createdAtLabel: formatDate(request.createdAt),
        expiresAtLabel: formatDate(request.expiresAt),
      })),
    [pendingIncoming],
  );

  const outgoingRows = useMemo(
    () =>
      (pendingOutgoing ?? []).map((request) => ({
        requestId: request.requestId,
        userId: request.toUserId,
        createdAtLabel: formatDate(request.createdAt),
        expiresAtLabel: formatDate(request.expiresAt),
      })),
    [pendingOutgoing],
  );

  const submitFriendRequest = useCallback(async () => {
    const trimmed = targetUserId.trim();
    setSendError(null);
    setSendSuccess(null);

    if (!trimmed) {
      setSendError(t('social.friend_id_required'));
      return;
    }

    if (!normalizedTargetUserId) {
      setSendError(t('social.friend_id_required'));
      return;
    }

    setIsSending(true);
    try {
      const result = await sendFriendRequest({ toUserId: normalizedTargetUserId });
      if (result.created) {
        setSendSuccess(t('social.friend_request_sent'));
      } else {
        setSendSuccess(t('social.friend_request_already_pending'));
      }
      setTargetUserId('');
    } catch (error) {
      setSendError(extractMessage(error));
    } finally {
      setIsSending(false);
    }
  }, [normalizedTargetUserId, sendFriendRequest, targetUserId]);

  const acceptRequest = useCallback(
    async (requestId: Id<'social_friend_requests'>) => {
      setRequestActionError(null);
      setActiveRequestActionId(requestId);
      try {
        await acceptFriendRequest({ requestId });
      } catch (error) {
        setRequestActionError(extractMessage(error));
      } finally {
        setActiveRequestActionId(null);
      }
    },
    [acceptFriendRequest],
  );

  const rejectRequest = useCallback(
    async (requestId: Id<'social_friend_requests'>) => {
      setRequestActionError(null);
      setActiveRequestActionId(requestId);
      try {
        await rejectFriendRequest({ requestId });
      } catch (error) {
        setRequestActionError(extractMessage(error));
      } finally {
        setActiveRequestActionId(null);
      }
    },
    [rejectFriendRequest],
  );

  const removeFriend = useCallback(
    (friendUserId: Id<'users'>) => {
      Alert.alert(
        t('social.remove_friend_title'),
        t('social.remove_friend_confirm'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('social.remove_friend_action'),
            style: 'destructive',
            onPress: async () => {
              setRequestActionError(null);
              setActiveRequestActionId(friendUserId);
              try {
                await removeFriendMutation({ friendUserId });
              } catch (error) {
                setRequestActionError(extractMessage(error));
              } finally {
                setActiveRequestActionId(null);
              }
            },
          },
        ],
      );
    },
    [removeFriendMutation],
  );

  const copyMyUserId = useCallback(async () => {
    if (!viewer?._id) return;
    await Clipboard.setStringAsync(viewer._id);
    setCopyUserIdMessage(t('social.my_id_copied'));
    setTimeout(() => setCopyUserIdMessage(null), 2500);
  }, [viewer?._id]);

  return {
    isLoading,
    myUserId: viewer?._id ?? null,
    copyUserIdMessage,
    inviteRedemptionMessage,
    targetUserId,
    setTargetUserId,
    sendError,
    sendSuccess,
    isSending,
    requestActionError,
    activeRequestActionId,
    friendRows,
    incomingRows,
    outgoingRows,
    copyMyUserId,
    submitFriendRequest,
    acceptRequest,
    rejectRequest,
    removeFriend,
  };
}
