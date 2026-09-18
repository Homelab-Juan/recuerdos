import { t } from '@/i18n';
import { formatFinanceAmount } from '../utils';
import { Button, Caption, EmptyState, Micro } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { useTheme } from '@/shared/ui/theme';
import { Share2 } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

export type CategoryListRow = {
  id: string;
  name: string;
  parentIds?: string[];
  color?: string;
  icon?: string;
  isLeaf: boolean;
  userId?: string;
  budget?: number;
  actual?: number;
};

type CategoryListProps = {
  categories: CategoryListRow[];
  currentUserId: string | null;
  onEdit: (category: CategoryListRow) => void;
  onShare: (category: CategoryListRow) => void;
  onAddCategory: () => void;
  query?: string;
};

function CategoryRowItem({
  category,
  childCount,
  isOwned,
  onEdit,
  onShare,
  style,
}: {
  category: CategoryListRow;
  childCount: number;
  isOwned: boolean;
  onEdit: () => void;
  onShare: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  // useTheme remainder: category.color is a dynamic per-row data color;
  // colors.primary is only the fallback string for DataCard leadingColor,
  // which takes a string prop (not a className).
  const { colors } = useTheme();
  const categoryTint = category.color?.trim() || colors.primary;
  const subtitleParts: string[] = [];
  if (childCount > 0) subtitleParts.push(`${childCount} ${t('finance.subcategories')}`);
  if (category.budget !== undefined || category.actual !== undefined) {
    subtitleParts.push(
      t('finance.budget_breadcrumb_total_summary', {
        spent: formatFinanceAmount(category.actual ?? 0),
        planned: formatFinanceAmount(category.budget ?? 0),
      }),
    );
  }
  const subtitle = subtitleParts.length > 0 ? subtitleParts.join(' · ') : undefined;

  return (
    <DataCard
      title={category.name}
      subtitle={subtitle}
      leadingColor={categoryTint}
      onPress={onEdit}
      accessibilityLabel={category.name}
      style={style}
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
  query,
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

  // LA3 (FULL_UI_AUDIT_FINDINGS.md §6.2, proposal §6.7): desktop renders a
  // two-column row grid; narrow viewports render the mobile summary
  // (header + count, first 4 rows, Ver todo → full list). "+ Añadir" stays
  // visible in both. Large-font mode keeps the single-column full list.
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;
  const isSummary = !wide && !singleColumn;
  const [showFull, setShowFull] = useState(false);
  const queryText = (query ?? '').trim().toLowerCase();
  let visibleCategories: CategoryListRow[];
  if (queryText.length > 0) {
    visibleCategories = categories.filter((cat) => cat.name.toLowerCase().includes(queryText));
  } else {
    visibleCategories = isSummary && !showFull ? rootCategories.slice(0, 4) : rootCategories;
  }
  const isSearching = queryText.length > 0;

  return (
    <>
      <View style={styles.sectionHeader}>
        <View style={{ gap: 2 }}>
          <Micro color="subtext" style={styles.sectionTitle}>{t('finance.categories').toUpperCase()}</Micro>
          {isSummary ? (
            <Caption color="subtext">{t('finance.category_count', { count: rootCategories.length })}</Caption>
          ) : null}
        </View>
        <Button label={`+ ${t('finance.add_category')}`} variant="secondary" fullWidth={false} onPress={onAddCategory} />
      </View>

      {categories.length === 0 && !isSearching && (
        <View style={styles.emptyContainer}>
          <EmptyState title={t('finance.no_categories')} actionLabel={t('finance.add_category')} onAction={onAddCategory} />
        </View>
      )}

      {isSearching && visibleCategories.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Caption color="subtext">{t('finance.category_search_no_results')}</Caption>
        </View>
      ) : null}

      <View style={styles.categoryGrid}>
        {visibleCategories.map((cat) => {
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
              style={isDesktop ? { width: '48.5%' } : undefined}
            />
          );
        })}
      </View>

      {isSummary && !isSearching && rootCategories.length > 4 ? (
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
  categoryGrid: {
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
