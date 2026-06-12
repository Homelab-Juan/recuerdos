import { Share2 } from 'lucide-react-native';
import { t } from '@/i18n';
import { Body, Button, Caption, EmptyState, IconButton, Micro, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Pressable, StyleSheet, View } from 'react-native';

import type { FinanceCategoryType } from '../types/finance.types';
import { formatFinanceAmount } from '../utils';

export type CategoryListRow = {
  id: string;
  name: string;
  type: FinanceCategoryType;
  parentId?: string;
  color?: string;
  icon?: string;
  isLeaf: boolean;
  monthlyBudget?: number;
  userId?: string;
};

type CategoryListProps = {
  categories: CategoryListRow[];
  currentUserId: string | null;
  onEdit: (category: CategoryListRow) => void;
  onShare: (category: CategoryListRow) => void;
  onAddCategory: () => void;
};

function CategoryRowItem({
  category,
  childCount,
  isOwned,
  onEdit,
  onShare,
}: {
  category: CategoryListRow;
  childCount: number;
  isOwned: boolean;
  onEdit: () => void;
  onShare: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onEdit}>
      <ThemedCard style={styles.categoryChip}>
        <View style={styles.categoryChipTop}>
          <Caption color="subtext" style={styles.categoryType}>{category.type}</Caption>
          <View style={styles.categoryChipActions}>
            {childCount > 0 && (
              <Caption style={{ color: colors.accent }}>
                {childCount} {childCount === 1 ? t('finance.subcategory_singular') : t('finance.subcategories')}
              </Caption>
            )}
            {isOwned && (
              <IconButton
                icon={<Share2 size={16} />}
                tone="primary"
                onPress={(e: any) => {
                  e?.stopPropagation?.();
                  onShare();
                }}
                accessibilityLabel={t('finance.share_category')}
              />
            )}
          </View>
        </View>
        <Body style={styles.categoryName}>{category.name}</Body>
        {category.monthlyBudget != null && category.monthlyBudget > 0 && (
          <View style={styles.budgetBadge}>
            <Caption style={{ color: colors.subtext }}>
              {formatFinanceAmount(category.monthlyBudget)}/mes
            </Caption>
          </View>
        )}
      </ThemedCard>
    </Pressable>
  );
}

export function CategoryList({
  categories,
  currentUserId,
  onEdit,
  onShare,
  onAddCategory,
}: CategoryListProps) {
  const rootCategories = categories.filter((cat) => !cat.parentId);

  return (
    <>
      <View style={styles.sectionHeader}>
        <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
        <Button label={`+ ${t('finance.add_category')}`} variant="secondary" fullWidth={false} onPress={onAddCategory} />
      </View>

      {categories.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState title={t('finance.no_categories')} actionLabel={t('finance.add_category')} onAction={onAddCategory} />
        </View>
      )}

      <View style={styles.categoryGrid}>
        {rootCategories.map((cat) => {
          const childCount = categories.filter((c) => c.parentId === cat.id).length;
          const isOwned = !cat.userId || cat.userId === currentUserId;
          return (
            <CategoryRowItem
              key={cat.id}
              category={cat}
              childCount={childCount}
              isOwned={isOwned}
              onEdit={() => onEdit(cat)}
              onShare={() => onShare(cat)}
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
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
  },
  categoryChip: {
    flex: 1,
    minWidth: 140,
    marginHorizontal: 6,
    marginVertical: 5,
  },
  categoryChipTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  categoryChipActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  categoryType: {
    marginBottom: 0,
  },
  categoryName: {
    fontWeight: '700',
  },
  budgetBadge: {
    marginTop: 4,
  },
});