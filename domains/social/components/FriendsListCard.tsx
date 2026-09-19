import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, EmptyState, ThemedCard, TitleM } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { Trash2, User } from 'lucide-react-native';
import { useState } from 'react';
import { Image, View } from 'react-native';

type FriendRow = {
  friendUserId: Id<'users'>;
  name: string | null;
  nickname: string | null;
  image: string | null;
  friendSinceLabel: string;
};

type FriendsListCardProps = {
  friendRows: FriendRow[];
  isLoading: boolean;
  onRemoveFriend: (friendUserId: Id<'users'>) => void;
  activeActionId: string | null;
  /** Narrow viewports render a summarized list (first rows + Ver todo toggle). */
  isSummary?: boolean;
};

const SUMMARY_VISIBLE_COUNT = 3;

function getFriendDisplayName(friend: FriendRow): string {
  if (friend.name) return friend.name;
  if (friend.nickname) return friend.nickname;
  return friend.friendUserId;
}

function FriendAvatar({ friend }: { friend: FriendRow }) {
  const { colors } = useTheme();
  if (friend.image) {
    return (
      <Image
        source={{ uri: friend.image }}
        style={{ width: 36, height: 36, borderRadius: 18 }}
        resizeMode="cover"
      />
    );
  }
  return (
    <View
      style={{
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: colors.primarySoft,
        borderWidth: 1,
        borderColor: colors.primary,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <User size={18} color={colors.primary} />
    </View>
  );
}

export function FriendsListCard({ friendRows, isLoading, onRemoveFriend, activeActionId, isSummary = false }: FriendsListCardProps) {
  const [showAll, setShowAll] = useState(false);
  const visibleRows = isSummary && !showAll ? friendRows.slice(0, SUMMARY_VISIBLE_COUNT) : friendRows;
  return (
    <ThemedCard>
      <Stack space={12}>
        <TitleM>{t('social.friends_title')}</TitleM>

        {isLoading ? <Body color="subtext">{t('common.loading')}</Body> : null}

        {!isLoading && friendRows.length === 0 ? (
          <EmptyState
            title={t('social.friends_empty_title')}
            description={t('social.friends_empty_description')}
          />
        ) : null}

        {visibleRows.map((friend) => {
          const isRemoving = activeActionId === friend.friendUserId;
          const displayName = getFriendDisplayName(friend);

          return (
            <DataCard
              key={friend.friendUserId}
              density="compact"
              title={displayName}
              subtitle={t('social.friend_since').replace('{date}', friend.friendSinceLabel)}
              leading={<FriendAvatar friend={friend} />}
              actions={[
                {
                  icon: <Trash2 size={16} />,
                  tone: 'danger',
                  onPress: () => onRemoveFriend(friend.friendUserId),
                  accessibilityLabel: isRemoving ? t('common.loading') : t('social.remove_friend_short'),
                },
              ]}
              accessibilityLabel={displayName}
            />
          );
        })}

        {isSummary && !isLoading && friendRows.length > SUMMARY_VISIBLE_COUNT ? (
          <Button
            label={showAll ? t('social.friends_view_less') : t('social.friends_view_all')}
            variant="secondary"
            fullWidth={false}
            onPress={() => setShowAll((current) => !current)}
            accessibilityLabel={showAll ? t('social.friends_view_less') : t('social.friends_view_all')}
          />
        ) : null}
      </Stack>
    </ThemedCard>
  );
}
