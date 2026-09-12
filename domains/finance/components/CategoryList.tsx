import { t } from '@/i18n';
import { Button, EmptyState, Micro } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import { Share2 } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

export type CategoryListRow = {
  id: string;
  name: string;
  parentIds?: string[];
  color?: string;
  icon?: string;
  isLeaf: boolean;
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
  // useTheme remainder: category.color is a dynamic per-row data color;
  // colors.primary is only the fallback string for DataCard leadingColor,
  // which takes a string prop (not a className).
  const { colors } = useTheme();
  const categoryTint = category.color?.trim() || colors.primary;
  const subtitle = childCount > 0
    ? `${childCount} ${t('finance.subcategories')}`
    : undefined;

  return (
    <DataCard
      title={category.name}
      subtitle={subtitle}
      leadingColor={categoryTint}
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
  // Categories whose parentIds point to a parent that IS in the
  // list are children of that parent. Categories with no parents
  // (or whose parents are missing from the list) are treated as
  // roots. The "parent missing" case matters in the
  // account-sharing scenario: the owner of a shared account
  // sees a grantee's categories (which may have parents that
  // belong to the grantee's private account, not visible to
  // the owner) and would otherwise see them as missing from
  // the categories view.
  const knownParentIds = new Set(
    categories.map((c) => c.id),
  );
  const rootCategories = categories.filter((cat) => {
    const parents = cat.parentIds ?? [];
    if (parents.length === 0) return true;
    return !knownParentIds.has(parents[0]);
  });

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
