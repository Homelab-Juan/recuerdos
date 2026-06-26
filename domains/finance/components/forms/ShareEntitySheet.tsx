import { getLocale, t } from '@/i18n';
import { Body, EmptyState, Micro } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import { Circle, CircleCheck, Trash2, User } from 'lucide-react-native';
import { Image, Pressable, ScrollView, View } from 'react-native';

import { useShareAccountModal, type FriendRow, type UseShareAccountModalReturn } from '../../hooks/useShareAccountModal';
import { useShareBudgetModal, type UseShareBudgetModalReturn } from '../../hooks/useShareBudgetModal';
import { useShareCategoryModal, type UseShareCategoryModalReturn } from '../../hooks/useShareCategoryModal';
import { useShareStoreModal, type UseShareStoreModalReturn } from '../../hooks/useShareStoreModal';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';

type Id<T extends string> = string & { __tableName: T };

type ShareEntityTarget = {
  id: string;
  name: string;
};

type ShareEntityType = 'account' | 'budget' | 'category' | 'store';

type ShareEntityState = UseShareAccountModalReturn | UseShareBudgetModalReturn | UseShareCategoryModalReturn | UseShareStoreModalReturn;

type ShareEntitySheetProps = {
  visible: boolean;
  onClose: () => void;
  entity: ShareEntityTarget | null;
  entityType: ShareEntityType;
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
        {
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: 10,
          borderWidth: 1.5,
          paddingHorizontal: 12,
          paddingVertical: 10,
          backgroundColor: isSelected ? colors.primarySoft : colors.card,
          borderColor: isSelected ? colors.primary : colors.border,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      {friend.image ? (
        <Image
          source={{ uri: friend.image }}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            marginRight: 10,
          }}
          resizeMode="cover"
        />
      ) : (
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            backgroundColor: colors.primarySoft,
            borderColor: colors.primary,
            marginRight: 10,
          }}
        >
          <User size={18} color={colors.primary} />
        </View>
      )}
      <Body
        numberOfLines={1}
        style={{ flex: 1, fontWeight: '600' }}
      >
        {getFriendDisplayName(friend)}
      </Body>
      <View style={{ minWidth: 28, alignItems: 'center', justifyContent: 'center' }}>
        {isSelected ? (
          <CircleCheck size={22} color={colors.primary} fill={colors.primary} fillOpacity={0.2} />
        ) : (
          <Circle size={22} color={colors.border} />
        )}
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
  grant: UseShareAccountModalReturn['activeGrants'][number];
  granteeNames: Record<string, string | null>;
  isRevoking: boolean;
  onRevoke: () => void;
}) {
  const displayName = granteeNames[grant.granteeId] ?? grant.granteeId;
  return (
    <DataCard
      density="compact"
      title={displayName}
      subtitle={formatGrantDate(grant.grantedAt)}
      actions={[
        {
          icon: <Trash2 size={16} />,
          tone: 'danger',
          onPress: onRevoke,
          accessibilityLabel: t('finance.revoke_grant'),
        },
      ]}
      accessibilityLabel={displayName}
    />
  );
}

export function ShareEntitySheet({ visible, onClose, entity, entityType }: ShareEntitySheetProps) {
  const { colors } = useTheme();

  // Use the appropriate hook based on entity type. The hooks accept
  // slightly different args but expose the same return shape, so we
  // route through a small wrapper to keep the body type-uniform.
  const shareState: ShareEntityState =
    entityType === 'account'
      ? useShareAccountModal({
          accountId: (entity?.id ?? '0') as Id<'finance_accounts'>,
          visible: visible && entity !== null,
        })
      : entityType === 'budget'
        ? useShareBudgetModal({
            budgetId: (entity?.id ?? '0') as Id<'finance_budgets'>,
            visible: visible && entity !== null,
          })
      : entityType === 'category'
        ? useShareCategoryModal({
            categoryId: (entity?.id ?? '0') as Id<'finance_categories'>,
            visible: visible && entity !== null,
          })
        : useShareStoreModal({
            storeId: (entity?.id ?? '0') as Id<'finance_stores'>,
            visible: visible && entity !== null,
          });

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

  if (!entity) {
    return null;
  }

  const title =
    entityType === 'account'
      ? t('finance.share_account')
      : entityType === 'budget'
        ? t('finance.share_budget')
      : entityType === 'category'
        ? t('finance.share_category')
        : t('finance.share_store');
  const combinedError = shareState.validationError ?? shareState.actionError ?? null;
  const friendlyError = combinedError ? (combinedError.startsWith('Selecciona') ? combinedError : combinedError) : null;

  return (
    <Sheet
      visible={visible}
      onClose={handleClose}
      mode="edit"
      title={title}
      subtitle={entity.name}
      error={friendlyError}
      footerActions={{
        cancel: { onPress: handleClose },
        save: {
          onPress: () => void handleSubmit(),
          label: shareState.isSubmitting ? t('common.loading') : t('finance.share_action'),
          disabled: shareState.isSubmitting || shareState.isLoading || !shareState.selectedFriendId,
        },
      }}
    >
      <SheetSection label={t('finance.select_friend')}>
        {shareState.isLoading ? (
          <Body>{t('common.loading')}</Body>
        ) : shareState.friends.length === 0 ? (
          <EmptyState
            title={t('finance.no_friends_to_share')}
            description={t('finance.no_friends_to_share_description')}
          />
        ) : (
          <ScrollView
            style={{ maxHeight: 240 }}
            contentContainerStyle={{ gap: 8 }}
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
      </SheetSection>

      <SheetSection label={t('finance.active_grants')}>
        {shareState.isLoading ? (
          <Body>{t('common.loading')}</Body>
        ) : shareState.activeGrants.length === 0 ? (
          <EmptyState
            title={t('finance.no_active_grants')}
            description={t('finance.no_active_grants_description')}
          />
        ) : (
          <View style={{ gap: 10 }}>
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
      </SheetSection>
    </Sheet>
  );
}
