import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Button, Caption, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Plus } from 'lucide-react-native';

export type CategoryListRow = {
  id: string;
  name: string;
  parentIds?: string[];
  color?: string;
  icon?: string;
  isLeaf: boolean;
  userId: string;
  monthlyBudget?: number;
};

type CategoryListProps = {
  categories: CategoryListRow[];
  currentUserId: string | null;
  onEdit: (category: CategoryListRow) => void;
  onShare: (category: CategoryListRow) => void;
  onAddCategory: () => void;
};

function CategoryRow({
  category,
  isShared,
  onEdit,
  onShare,
}: {
  category: CategoryListRow;
  isShared: boolean;
  onEdit: () => void;
  onShare: () => void;
}) {
  const { colors } = useTheme();
  return (
    <ThemedCard style={styles.rowCard}>
      <View style={styles.rowInner}>
        {category.color ? (
          <View
            style={[
              styles.swatch,
              { backgroundColor: category.color },
            ]}
          />
        ) : (
          <View
            style={[
              styles.swatch,
              { backgroundColor: colors.border },
            ]}
          />
        )}
        <View style={styles.text}>
          <Body style={styles.name}>{category.name}</Body>
          {isShared ? (
            <Caption color="primary" style={styles.sharedTag}>
              {t('finance.shared_badge')}
            </Caption>
          ) : null}
        </View>
        <View style={styles.actions}>
          {category.isLeaf ? null : (
            <Caption color="subtext" style={styles.leafHint}>
              {t('finance.category_leaf')}
            </Caption>
          )}
          <Button
            label={t('common.edit')}
            variant="secondary"
            fullWidth={false}
            onPress={onEdit}
          />
          <Button
            label={t('common.share')}
            variant="secondary"
            fullWidth={false}
            onPress={onShare}
          />
        </View>
      </View>
    </ThemedCard>
  );
}

export function CategoryList({
  categories,
  currentUserId,
  onEdit,
  onShare,
  onAddCategory,
}: CategoryListProps) {
  return (
    <View>
      <View style={styles.header}>
        <Body style={styles.headerTitle}>{t('finance.categories')}</Body>
        <Button
          label={`+ ${t('finance.add_category')}`}
          variant="secondary"
          fullWidth={false}
          onPress={onAddCategory}
        />
      </View>

      {categories.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Body color="subtext">{t('finance.no_categories')}</Body>
          <Button
            label={t('finance.add_category')}
            variant="primary"
            fullWidth={false}
            onPress={onAddCategory}
            leftIcon={<Plus size={16} color="#fff" />}
          />
        </View>
      ) : (
        <View>
          {categories.map((category) => {
            const isOwned =
              currentUserId !== null && category.userId === currentUserId;
            return (
            <CategoryRow
              key={category.id}
              category={category}
              isShared={!isOwned}
              onEdit={() => onEdit(category)}
              onShare={() => onShare(category)}
            />
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  headerTitle: {
    fontWeight: '700',
    fontSize: 16,
  },
  rowCard: {
    marginHorizontal: 16,
    marginVertical: 4,
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  swatch: {
    width: 14,
    height: 14,
    borderRadius: 4,
  },
  text: {
    flex: 1,
  },
  name: {
    fontWeight: '600',
  },
  sharedTag: {
    marginTop: 2,
    fontSize: 10,
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  leafHint: {
    fontSize: 10,
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 32,
    alignItems: 'center',
    gap: 12,
  },
});
