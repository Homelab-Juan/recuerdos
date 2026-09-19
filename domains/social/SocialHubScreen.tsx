import { t } from '@/i18n';
import { Body, ScreenHeader, ThemedFrame } from '@/shared/ui/components';
import { Screen, Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { StyleSheet, View } from 'react-native';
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

  // Desktop renders the full hub in a two-column layout (friends |
  // pending); narrow viewports render the stacked mobile summary
  // (friends list capped + Ver todo drill-in). Large-font mode keeps
  // the full stacked content on either width.
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;
  const isSummary = !wide && !singleColumn;

  const friendsCard = (
    <FriendsListCard
      friendRows={friendRows}
      isLoading={isLoading}
      onRemoveFriend={(friendUserId) => removeFriend(friendUserId)}
      activeActionId={activeRequestActionId}
      isSummary={isSummary}
    />
  );

  const pendingCard = (
    <PendingRequestsCard
      incomingRows={incomingRows}
      outgoingRows={outgoingRows}
      isLoading={isLoading}
      requestActionError={requestActionError}
      activeRequestActionId={activeRequestActionId}
      onAccept={(requestId) => void acceptRequest(requestId)}
      onReject={(requestId) => void rejectRequest(requestId)}
    />
  );

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <Stack space={16}>
        <ScreenHeader title={t('social.title')} subtitle={t('social.subtitle')} />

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

        {isDesktop ? (
          <View style={styles.desktopRow}>
            <View style={styles.desktopColumn}>{friendsCard}</View>
            <View style={styles.desktopColumn}>{pendingCard}</View>
          </View>
        ) : (
          <>
            {friendsCard}
            {pendingCard}
          </>
        )}
      </Stack>
    </Screen>
  );
}

const styles = StyleSheet.create({
  desktopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  desktopColumn: {
    flex: 1,
  },
});
