import { getLocale, t } from '@/i18n';
import { Id } from '@/lib/convex/queries';
import { Body, Button, EmptyState, Micro, SharedEditorModal, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Circle, CircleCheck, Share2, User } from 'lucide-react-native';
import { Image, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useShareCategoryModal, type FriendRow, type UseShareCategoryModalReturn } from '../../hooks/useShareCategoryModal';

type ShareCategoryTarget = {
  id: Id<'finance_categories'>;
  name: string;
};

type ShareCategoryModalProps = {
  visible: boolean;
  onClose: () => void;
  category: ShareCategoryTarget | null;
};

function getDateFormatter() {
  const locale = getLocale() === 'en' ? 'en-US' : 'es-ES';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function formatGrantDate(timestamp: number): string {
  return getDateFormatter().format(new Date(timestamp));
}

function getFriendDisplayName(friend: FriendRow): string {
  if (friend.name) return friend.name;
  if (friend.nickname) return friend.nickname;
  return friend.friendUserId;
}

function getGranteeDisplayName(
  granteeId: Id<'users'>,
  granteeNames: Record<string, string | null>,
): string {
  return granteeNames[granteeId] ?? granteeId;
}

function FriendSelectorItem({
  friend,
  isSelected,
  onSelect,
}: {
  friend: FriendRow;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const { colors } = useTheme();

  return (
    <Pressable
      onPress={onSelect}
      style={({ pressed }) => [
        styles.friendRow,
        {
          backgroundColor: isSelected ? colors.primarySoft : colors.card,
          borderColor: isSelected ? colors.primary : colors.border,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <View style={styles.friendRowContent}>
        {friend.image ? (
          <Image
            source={{ uri: friend.image }}
            style={styles.avatarImage}
            resizeMode="cover"
          />
        ) : (
          <View
            style={[
              styles.avatarPlaceholder,
              { backgroundColor: colors.primarySoft, borderColor: colors.primary },
            ]}
          >
            <User size={18} color={colors.primary} />
          </View>
        )}
        <View style={styles.friendInfo}>
          <Body numberOfLines={1} style={styles.friendName}>
            {getFriendDisplayName(friend)}
          </Body>
        </View>
        <View style={styles.checkbox}>
          {isSelected ? (
            <CircleCheck size={22} color={colors.primary} fill={colors.primary} fillOpacity={0.2} />
          ) : (
            <Circle size={22} color={colors.border} />
          )}
        </View>
      </View>
    </Pressable>
  );
}

function GrantRow({
  grant,
  granteeNames,
  isRevoking,
  onRevoke,
}: {
  grant: UseShareCategoryModalReturn['activeGrants'][number];
  granteeNames: Record<string, string | null>;
  isRevoking: boolean;
  onRevoke: () => void;
}) {
  const { colors } = useTheme();

  return (
    <ThemedCard style={styles.grantRow}>
      <View style={styles.grantInfo}>
        <Body numberOfLines={1} style={styles.granteeName}>
          {getGranteeDisplayName(grant.granteeId, granteeNames)}
        </Body>
        <Micro color="subtext" style={{ color: colors.subtext }}>
          {formatGrantDate(grant.grantedAt)}
        </Micro>
      </View>
      <Button
        label={isRevoking ? t('common.loading') : t('finance.revoke_grant')}
        variant="danger"
        fullWidth={false}
        onPress={onRevoke}
        disabled={isRevoking}
      />
    </ThemedCard>
  );
}

export function ShareCategoryModal({ visible, onClose, category }: ShareCategoryModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const shareState = useShareCategoryModal({
    categoryId: category?.id ?? ('0' as Id<'finance_categories'>),
    visible: visible && category !== null,
  });

  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(620, Math.max(340, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(420, windowHeight - 24);

  const handleClose = () => {
    shareState.reset();
    onClose();
  };

  const handleSubmit = async () => {
    const ok = await shareState.submitGrant();
    if (ok) {
      shareState.reset();
    }
  };

  const selectedFriend = shareState.selectedFriendId
    ? shareState.friends.find((f) => f.friendUserId === shareState.selectedFriendId) ?? null
    : null;

  if (!category) {
    return null;
  }

  return (
    <SharedEditorModal
      visible={visible}
      title={t('finance.share_category')}
      subtitle={category.name}
      onClose={handleClose}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      horizontalPadding={horizontalPadding}
      verticalPadding={verticalPadding}
      bodyContentContainerStyle={{ gap: 14 }}
      footer={(
        <View style={styles.footer}>
          <View style={styles.footerButton}>
            <Button label={t('common.cancel')} variant="secondary" onPress={handleClose} fullWidth />
          </View>
          <View style={styles.footerButton}>
            <Button
              label={
                shareState.isSubmitting
                  ? t('common.loading')
                  : selectedFriend
                    ? `${t('finance.add_grantee')} ${getFriendDisplayName(selectedFriend)}`
                    : t('finance.add_grantee')
              }
              variant="primary"
              onPress={() => void handleSubmit()}
              disabled={shareState.isSubmitting || shareState.isLoading || !shareState.selectedFriendId}
              fullWidth
            />
          </View>
        </View>
      )}
    >
      <View style={styles.section}>
        <Micro color="subtext" style={styles.sectionLabel}>
          {t('finance.select_friend').toUpperCase()}
        </Micro>

        {shareState.isLoading ? (
          <View style={styles.loadingState}>
            <Body>{t('common.loading')}</Body>
          </View>
        ) : shareState.friends.length === 0 ? (
          <EmptyState
            title={t('finance.no_friends_to_share')}
            description={t('finance.no_friends_to_share_description')}
          />
        ) : (
          <ScrollView
            style={styles.friendList}
            contentContainerStyle={styles.friendListContent}
            showsVerticalScrollIndicator={false}
          >
            {shareState.friends.map((friend) => (
              <FriendSelectorItem
                key={friend.friendUserId}
                friend={friend}
                isSelected={shareState.selectedFriendId === friend.friendUserId}
                onSelect={() => {
                  shareState.setSelectedFriendId(friend.friendUserId);
                  shareState.clearMessages();
                }}
              />
            ))}
          </ScrollView>
        )}

        {shareState.actionError ? <Body color="danger">{shareState.actionError}</Body> : null}
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Micro color="subtext" style={styles.sectionLabel}>
            {t('finance.active_grants').toUpperCase()}
          </Micro>
          <View style={styles.sectionIcon}>
            <Share2 size={16} color={colors.subtext} />
          </View>
        </View>

        {shareState.isLoading ? (
          <View style={styles.loadingState}>
            <Body>{t('common.loading')}</Body>
          </View>
        ) : shareState.activeGrants.length === 0 ? (
          <EmptyState
            title={t('finance.no_active_grants')}
            description={t('finance.no_active_grants_description')}
          />
        ) : (
          <View style={styles.grantsList}>
            {shareState.activeGrants.map((grant) => (
              <GrantRow
                key={grant.grantId}
                grant={grant}
                granteeNames={shareState.granteeNames}
                isRevoking={shareState.revokingGrantId === grant.grantId}
                onRevoke={() => void shareState.revokeGrant(grant.grantId)}
              />
            ))}
          </View>
        )}
      </View>
    </SharedEditorModal>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    letterSpacing: 1,
  },
  sectionIcon: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendList: {
    maxHeight: 240,
  },
  friendListContent: {
    gap: 8,
  },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1.5,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  friendRowContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatarPlaceholder: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  avatarImage: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  friendInfo: {
    flex: 1,
  },
  friendName: {
    fontWeight: '600',
  },
  checkbox: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grantsList: {
    gap: 10,
  },
  grantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  grantInfo: {
    flex: 1,
    gap: 4,
  },
  granteeName: {
    fontWeight: '700',
  },
  loadingState: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
  },
  footerButton: {
    flex: 1,
  },
});
