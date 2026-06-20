import { t } from '@/i18n';
import { Button, EmptyState, Micro, TitleM } from '@/ui/components';
import { DataCard } from '@/ui/components/DataCard';
import { useTheme } from '@/ui/theme';
import { Share2 } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { formatFinanceAmount } from '../utils';

export type CategoryListRow = {
  id: string;
  name: string;
  parentIds?: string[];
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
  const categoryTint = category.color?.trim() || colors.primary;

  const meta: { label: string; value: string; valueColor?: 'text' | 'subtext' | 'primary' | 'danger' | 'success' }[] = [];
  if (category.monthlyBudget != null && category.monthlyBudget > 0) {
    meta.push({ label: t('finance.budget_view_planned').toUpperCase(), value: `${formatFinanceAmount(category.monthlyBudget)}/mes` });
  } else {
    meta.push({ label: t('finance.category_leaf').toUpperCase(), value: '—' });
  }
  if (childCount > 0) {
    meta.push({
      label: t('finance.subcategories').toUpperCase(),
      value: String(childCount),
      valueColor: 'primary',
    });
  }

  return (
    <DataCard
      title={category.name}
      leadingColor={categoryTint}
      meta={meta}
      onPress={onEdit}
      accessibilityLabel={category.name}
      actions={isOwned ? [
        {
          icon: <Share2 size={16} />,
          tone: 'neutral',
          onPress: () => onShare(),
          accessibilityLabel: t('finance.share_category'),
        },
      ] : []}
    />
  );
}

export function CategoryList({
  categories,
  currentUserId,
  onEdit,
  onShare,
  onAddCategory,
}: CategoryListProps) {
  const rootCategories = categories.filter((cat) => !cat.parentIds || cat.parentIds.length === 0);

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
          const childCount = categories.filter((c) => c.parentIds && c.parentIds.includes(cat.id)).length;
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
    gap: 8,
  },
});
