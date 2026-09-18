import { t } from '@/i18n';
import { formatFinanceAmount } from '../utils';
import { Button, Caption, EmptyState, Micro } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { useTheme } from '@/shared/ui/theme';
import { Pencil, Share2 } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

export type StoreListRow = {
  id: string;
  name: string;
  userId?: string;
  spend?: number;
};

type StoreListProps = {
  stores: StoreListRow[];
  currentUserId: string | null;
  onSelect: (store: StoreListRow) => void;
  onEdit: (store: StoreListRow) => void;
  onShare?: (store: StoreListRow) => void;
  onAddStore: () => void;
};

function StoreRowItem({
  store,
  isOwned,
  onSelect,
  onEdit,
  onShare,
  style,
}: {
  store: StoreListRow;
  isOwned: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onShare?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  // useTheme remainder: DataCard leadingColor takes a string prop
  // (not a className), so the theme token is passed through as a string.
  const { colors } = useTheme();

  return (
    <DataCard
      title={store.name}
      subtitle={store.spend !== undefined ? formatFinanceAmount(store.spend) : undefined}
      leadingColor={colors.primary}
      onPress={onSelect}
      accessibilityLabel={store.name}
      style={style}
      actions={[
        {
          icon: <Pencil size={16} />,
          tone: 'neutral' as const,
          onPress: onEdit,
          accessibilityLabel: t('finance.edit_store'),
        },
        ...(isOwned && onShare
          ? [
              {
                icon: <Share2 size={16} />,
                tone: 'neutral' as const,
                onPress: onShare,
                accessibilityLabel: t('finance.share_store'),
              },
            ]
          : []),
      ]}
    />
  );
}

export function StoreList({
  stores,
  currentUserId,
  onSelect,
  onEdit,
  onShare,
  onAddStore,
}: StoreListProps) {
  // LA3 (FULL_UI_AUDIT_FINDINGS.md §6.2, proposal §6.8): desktop renders a
  // two-column row grid; narrow viewports render the mobile summary
  // (header + count, first 3 rows, Ver todo → full list). "+ Añadir" stays
  // visible in both. Large-font mode keeps the single-column full list.
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;
  const isSummary = !wide && !singleColumn;
  const [showFull, setShowFull] = useState(false);
  const visibleStores = isSummary && !showFull ? stores.slice(0, 3) : stores;

  return (
    <>
      <View style={styles.sectionHeader}>
        <View style={{ gap: 2 }}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.stores').toUpperCase()}</Micro>
          {isSummary ? (
            <Caption color="subtext">{t('finance.store_count', { count: stores.length })}</Caption>
          ) : null}
        </View>
        <Button label={`+ ${t('finance.add_store')}`} variant="secondary" fullWidth={false} onPress={onAddStore} />
      </View>

      {stores.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState title={t('finance.no_stores')} actionLabel={t('finance.add_store')} onAction={onAddStore} />
        </View>
      )}

      <View style={styles.storeGrid}>
        {visibleStores.map((store) => {
          const isOwned = !store.userId || store.userId === currentUserId;
          return (
            <StoreRowItem
              key={store.id}
              store={store}
              isOwned={isOwned}
              onSelect={() => onSelect(store)}
              onEdit={() => onEdit(store)}
              {...(onShare ? { onShare: () => onShare(store) } : {})}
              style={isDesktop ? { width: '48.5%' } : undefined}
            />
          );
        })}
      </View>

      {isSummary && stores.length > 3 ? (
        <View style={styles.toggleRow}>
          <Button
            label={showFull ? t('finance.view_less') : t('finance.view_all')}
            variant="secondary"
            onPress={() => setShowFull((current) => !current)}
            accessibilityLabel={showFull ? t('finance.view_less') : t('finance.view_all')}
          />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  sectionTitle: {
    letterSpacing: 1,
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  storeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    gap: 8,
  },
  toggleRow: {
    paddingHorizontal: 20,
    marginTop: 10,
  },
});
