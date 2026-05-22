import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Button, EmptyState, ThemedCard, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { Trash2, User } from 'lucide-react-native';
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
};

function getFriendDisplayName(friend: FriendRow): string {
  if (friend.name) return friend.name;
  if (friend.nickname) return friend.nickname;
  return friend.friendUserId;
}

export function FriendsListCard({ friendRows, isLoading, onRemoveFriend, activeActionId }: FriendsListCardProps) {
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

        {friendRows.map((friend) => {
          const isRemoving = activeActionId === friend.friendUserId;
          const displayName = getFriendDisplayName(friend);

          return (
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
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                {friend.image ? (
                  <Image
                    source={{ uri: friend.image }}
                    style={{ width: 40, height: 40, borderRadius: 20 }}
                    resizeMode="cover"
                  />
                ) : (
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: colors.primarySoft,
                      borderWidth: 1,
                      borderColor: colors.primary,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <User size={20} color={colors.primary} />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Body numberOfLines={1} style={{ fontWeight: '600' }}>
                    {displayName}
                  </Body>
                  <Body color="subtext">{t('social.friend_since').replace('{date}', friend.friendSinceLabel)}</Body>
                </View>
                <Button
                  label={isRemoving ? t('common.loading') : t('social.remove_friend_short')}
                  variant="danger"
                  fullWidth={false}
                  onPress={() => onRemoveFriend(friend.friendUserId)}
                  disabled={isRemoving}
                  leftIcon={<Trash2 size={16} color={colors.danger} />}
                />
              </View>
            </View>
          );
        })}
      </Stack>
    </ThemedCard>
  );
}
