import { t } from '@/i18n';
import { Body, ThemedFrame, TitleL } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { View } from 'react-native';
import { AddFriendCard } from './components/AddFriendCard';
import { FriendsListCard } from './components/FriendsListCard';
import { PendingRequestsCard } from './components/PendingRequestsCard';
import { useSocialHub } from './hooks/useSocialHub';

export function SocialHubScreen() {
  const { colors } = useTheme();
  const {
    isLoading,
    myUserId,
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
  } = useSocialHub();

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <Stack space={16}>
        <View>
          <TitleL>{t('social.title')}</TitleL>
          <Body color="subtext">{t('social.subtitle')}</Body>
        </View>

        {isLoading ? (
          <ThemedFrame>
            <View style={{ minHeight: 84, alignItems: 'center', justifyContent: 'center' }}>
              <Body style={{ color: colors.subtext }}>{t('social.loading_hub')}</Body>
            </View>
          </ThemedFrame>
        ) : null}

        {inviteRedemptionMessage ? (
          <ThemedFrame>
            <Body style={{ color: colors.subtext }}>{inviteRedemptionMessage}</Body>
          </ThemedFrame>
        ) : null}

        <AddFriendCard
          myUserId={myUserId}
          copyUserIdMessage={copyUserIdMessage}
          targetUserId={targetUserId}
          setTargetUserId={setTargetUserId}
          isSending={isSending}
          sendError={sendError}
          sendSuccess={sendSuccess}
          onCopyMyUserId={() => void copyMyUserId()}
          onSubmit={() => void submitFriendRequest()}
        />

        <PendingRequestsCard
          incomingRows={incomingRows}
          outgoingRows={outgoingRows}
          isLoading={isLoading}
          requestActionError={requestActionError}
          activeRequestActionId={activeRequestActionId}
          onAccept={(requestId) => void acceptRequest(requestId)}
          onReject={(requestId) => void rejectRequest(requestId)}
        />

        <FriendsListCard
          friendRows={friendRows}
          isLoading={isLoading}
          onRemoveFriend={(friendUserId) => removeFriend(friendUserId)}
          activeActionId={activeRequestActionId}
        />
      </Stack>
    </Screen>
  );
}
