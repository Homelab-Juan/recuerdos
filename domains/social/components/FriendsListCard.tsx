import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, EmptyState, ThemedCard, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { View } from 'react-native';

type FriendRow = {
  friendUserId: Id<'users'>;
  nickname: string | null;
  friendSinceLabel: string;
};

type FriendsListCardProps = {
  friendRows: FriendRow[];
  isLoading: boolean;
};

export function FriendsListCard({ friendRows, isLoading }: FriendsListCardProps) {
  const { colors, tokens } = useTheme();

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

        {friendRows.map((friend) => (
          <View
            key={friend.friendUserId}
            style={{
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: tokens.radius.md,
              paddingHorizontal: 12,
              paddingVertical: 12,
              backgroundColor: colors.card,
              gap: 5,
            }}
          >
            <Body>
              {friend.nickname
                ? t('social.friend_display_name').replace('{nickname}', friend.nickname).replace('{userId}', friend.friendUserId)
                : friend.friendUserId}
            </Body>
            <Body color="subtext">{t('social.friend_since').replace('{date}', friend.friendSinceLabel)}</Body>
          </View>
        ))}
      </Stack>
    </ThemedCard>
  );
}
