import { t } from '@/i18n';
import { Button, EmptyState, Micro } from '@/ui/components';
import { DataCard } from '@/ui/components/DataCard';
import { useTheme } from '@/ui/theme';
import { StyleSheet, View } from 'react-native';

export type StoreListRow = {
  id: string;
  name: string;
  userId?: string;
};

type StoreListProps = {
  stores: StoreListRow[];
  currentUserId: string | null;
  onEdit: (store: StoreListRow) => void;
  onAddStore: () => void;
};

function StoreRowItem({
  store,
  isOwned,
  onEdit,
}: {
  store: StoreListRow;
  isOwned: boolean;
  onEdit: () => void;
}) {
  const { colors } = useTheme();

  return (
    <DataCard
      title={store.name}
      leadingColor={colors.primary}
      onPress={onEdit}
      accessibilityLabel={store.name}
    />
  );
}

export function StoreList({
  stores,
  currentUserId,
  onEdit,
  onAddStore,
}: StoreListProps) {
  return (
    <>
      <View style={styles.sectionHeader}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.stores').toUpperCase()}</Micro>
        <Button label={`+ ${t('finance.add_store')}`} variant="secondary" fullWidth={false} onPress={onAddStore} />
      </View>

      {stores.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState title={t('finance.no_stores')} actionLabel={t('finance.add_store')} onAction={onAddStore} />
        </View>
      )}

      <View style={styles.storeGrid}>
        {stores.map((store) => {
          const isOwned = !store.userId || store.userId === currentUserId;
          return (
            <StoreRowItem
              key={store.id}
              store={store}
              isOwned={isOwned}
              onEdit={() => onEdit(store)}
            />
          );
        })}
      </View>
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
});
