import { getLocale, t } from '@/i18n';
import { Body, EmptyState, Micro } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import { Circle, CircleCheck, Info, Trash2, User } from 'lucide-react-native';
import { Image, Pressable, ScrollView, View } from 'react-native';

import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import type { CascadeSourceInfo, FriendVisibilityInfo } from '../../hooks/useFinanceSharing';
import { useShareAccountModal, type FriendRow, type UseShareAccountModalReturn } from '../../hooks/useShareAccountModal';
import { useShareBudgetModal, type UseShareBudgetModalReturn } from '../../hooks/useShareBudgetModal';
import { useShareCategoryModal, type UseShareCategoryModalReturn } from '../../hooks/useShareCategoryModal';
import { useShareStoreModal, type UseShareStoreModalReturn } from '../../hooks/useShareStoreModal';

type Id<T extends string> = string & { __tableName: T };

type ShareEntityTarget = {
  id: string;
  name: string;
};

type ShareEntityType = 'account' | 'budget' | 'category' | 'store';

type ShareEntityState = (UseShareAccountModalReturn | UseShareBudgetModalReturn | UseShareCategoryModalReturn | UseShareStoreModalReturn) & {
  entityVisibility: FriendVisibilityInfo[];
  friendVisibilityMap: Record<string, FriendVisibilityInfo>;
};

type FriendSelectorVisibility = 'none' | 'direct' | 'cascade';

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
  visibilityState,
  cascadeSources,
  onSelect,
}: {
  friend: FriendRow;
  isSelected: boolean;
  visibilityState: FriendSelectorVisibility;
  cascadeSources: CascadeSourceInfo[];
  onSelect: () => void;
}) {
  // useTheme remainder: lucide icon `color` props take plain strings, not classNames.
  const { colors } = useTheme();

  const isDisabled = visibilityState !== 'none';
  const cascadeLabel =
    visibilityState === 'cascade' && cascadeSources.length > 0
      ? t('finance.visible_via', {
          name: cascadeSources.map((s) => s.rootEntityName).join(', '),
        })
      : undefined;

  return (
    <Pressable
      onPress={isDisabled ? undefined : onSelect}
      className={
        isSelected
          ? 'bg-primary-soft border-primary'
          : visibilityState === 'cascade'
            ? 'bg-card border-accent'
            : 'bg-card border-border'
      }
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: 10,
          borderWidth: 1.5,
          paddingHorizontal: 12,
          paddingVertical: 10,
          opacity: pressed && !isDisabled ? 0.75 : isDisabled ? 0.65 : 1,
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
          className="bg-primary-soft border-primary"
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            marginRight: 10,
          }}
        >
          <User size={18} color={colors.primary} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Body
          numberOfLines={1}
          style={{ fontWeight: '600' }}
        >
          {getFriendDisplayName(friend)}
        </Body>
        {cascadeLabel && (
          <Micro color="subtext" style={{ marginTop: 2 }}>
            {cascadeLabel}
          </Micro>
        )}
      </View>
      <View style={{ minWidth: 28, alignItems: 'center', justifyContent: 'center' }}>
        {visibilityState === 'direct' ? (
          <CircleCheck size={22} color={colors.primary} fill={colors.primary} fillOpacity={0.2} />
        ) : visibilityState === 'cascade' ? (
          <Info size={22} color={colors.subtext} />
        ) : isSelected ? (
          <CircleCheck size={22} color={colors.primary} fill={colors.primary} fillOpacity={0.2} />
        ) : (
          <Circle size={22} color={colors.border} />
        )}
      </View>
    </Pressable>
  );
}

function CascadedGrantRow({
  friendName,
  cascadeSources,
}: {
  friendName: string;
  cascadeSources: CascadeSourceInfo[];
}) {
  // useTheme remainder: lucide icon `color` prop takes a plain string, not a className.
  const { colors } = useTheme();
  const subtitle = cascadeSources
    .map((s) => s.rootEntityName)
    .join(', ');

  return (
    <DataCard
      density="compact"
      title={friendName}
      subtitle={t('finance.visible_via', { name: subtitle })}
      trailing={<Info size={16} color={colors.subtext} />}
      accessibilityLabel={`${friendName} — ${t('finance.visible_via', { name: subtitle })}`}
    />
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
      subtitle={formatGrantDate(grant.createdAt)}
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
            {shareState.friends.map((friend) => {
              const vis = shareState.friendVisibilityMap[friend.friendUserId];
              const visibilityState: FriendSelectorVisibility =
                vis?.hasDirectGrant ? 'direct'
                : vis?.effectiveAccess ? 'cascade'
                : 'none';
              return (
                <FriendSelectorItem
                  key={friend.friendUserId}
                  friend={friend}
                  isSelected={shareState.selectedFriendId === friend.friendUserId}
                  visibilityState={visibilityState}
                  cascadeSources={vis?.cascadeSources ?? []}
                  onSelect={() => {
                    shareState.setSelectedFriendId(friend.friendUserId);
                    shareState.clearMessages();
                  }}
                />
              );
            })}
          </ScrollView>
        )}
      </SheetSection>

      <SheetSection label={t('finance.active_grants')}>
        {shareState.isLoading ? (
          <Body>{t('common.loading')}</Body>
        ) : (
          (() => {
            const directGrants = shareState.activeGrants;
            const cascadedEntries = shareState.entityVisibility
              .filter((v) => !v.hasDirectGrant && v.effectiveAccess)
              .map((v) => ({
                friendUserId: v.friendUserId,
                cascadeSources: v.cascadeSources,
              }));
            const hasAny =
              directGrants.length > 0 || cascadedEntries.length > 0;

            if (!hasAny) {
              return (
                <EmptyState
                  title={t('finance.no_active_grants')}
                  description={t('finance.no_active_grants_description')}
                />
              );
            }

            return (
              <View style={{ gap: 10 }}>
                {directGrants.map((grant) => (
                  <GrantRow
                    key={grant.grantId}
                    grant={grant}
                    granteeNames={shareState.granteeNames}
                    isRevoking={shareState.revokingGrantId === grant.grantId}
                    onRevoke={() => void shareState.revokeGrant(grant.grantId)}
                  />
                ))}
                {cascadedEntries.map((entry) => {
                  const name =
                    shareState.granteeNames[entry.friendUserId] ??
                    shareState.friends.find(
                      (f) => f.friendUserId === entry.friendUserId,
                    )?.name ??
                    entry.friendUserId;
                  return (
                    <CascadedGrantRow
                      key={`cascade-${entry.friendUserId}`}
                      friendName={name}
                      cascadeSources={entry.cascadeSources}
                    />
                  );
                })}
              </View>
            );
          })()
        )}
      </SheetSection>
    </Sheet>
  );
}
