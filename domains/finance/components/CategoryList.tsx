import { t } from '@/i18n';
import { Button, Caption, EmptyState, IconButton, Micro, ThemedCard, TitleM } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Share2 } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import type { FinanceCategoryType } from '../types/finance.types';
import { formatFinanceAmount } from '../utils';
import { getFinanceCategoryTypeLabel } from '../utils/categoryTypes';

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
  const categoryTint = category.color?.trim() || colors.primary;
  const palette = {
    income: {
      bubbleBackground: colors.successSoft,
      bubbleBorder: colors.successSoft,
      accentText: colors.success,
      icon: '↗',
    },
    expense: {
      bubbleBackground: colors.dangerSoft,
      bubbleBorder: colors.dangerSoft,
      accentText: colors.danger,
      icon: '↘',
    },
    saving: {
      bubbleBackground: colors.primarySoft,
      bubbleBorder: colors.primarySoft,
      accentText: colors.primary,
      icon: '🐷',
    },
    loan: {
      bubbleBackground: colors.accentSoft ?? colors.primarySoft,
      bubbleBorder: colors.accentSoft ?? colors.primarySoft,
      accentText: colors.accent ?? colors.primary,
      icon: '↺',
    },
    investment: {
      bubbleBackground: colors.accentSoft ?? colors.primarySoft,
      bubbleBorder: colors.accentSoft ?? colors.primarySoft,
      accentText: colors.accent ?? colors.primary,
      icon: '📈',
    },
  }[category.type];

  return (
    <Pressable
      onPress={onEdit}
      style={({ pressed }) => [styles.categoryPressable, pressed && styles.categoryPressablePressed]}
    >
      <ThemedCard style={[styles.categoryCard, { borderColor: categoryTint }]} contentStyle={styles.categoryCardContent}>
        <View style={styles.categoryTopRow}>
          <View style={styles.categoryTitleBlock}>
            <TitleM numberOfLines={2} style={styles.categoryName}>{category.name}</TitleM>
            <Caption style={[styles.categoryType, { color: palette.accentText }]} numberOfLines={1}>
              {getFinanceCategoryTypeLabel(category.type)}
            </Caption>
          </View>

          {isOwned ? (
            <IconButton
              icon={<Share2 size={16} />}
              tone="primary"
              onPress={(e: any) => {
                e?.stopPropagation?.();
                onShare();
              }}
              accessibilityLabel={t('finance.share_category')}
            />
          ) : (
            <View style={styles.categoryHeaderSpacer} />
          )}
        </View>

        <View style={styles.categoryFooter}>
          {category.monthlyBudget != null && category.monthlyBudget > 0 ? (
            <Caption color="subtext" numberOfLines={1}>
              {formatFinanceAmount(category.monthlyBudget)}/mes
            </Caption>
          ) : (
            <Caption color="subtext" style={styles.categoryLeafHint}>{t('finance.category_leaf')}</Caption>
          )}

          {childCount > 0 ? (
            <View style={[styles.categorySubcategoryPill, { backgroundColor: palette.bubbleBackground }]}>
              <Caption style={[styles.categorySubcategoryCount, { color: palette.accentText }]}>
                {childCount} {childCount === 1 ? t('finance.subcategory_singular') : t('finance.subcategories')}
              </Caption>
            </View>
          ) : null}
        </View>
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
    gap: 8,
  },
  categoryPressable: {
    flexBasis: '49%',
    flex: 1,
    minWidth: 145,
  },
  categoryPressablePressed: {
    opacity: 0.92,
    transform: [{ scale: 0.99 }],
  },
  categoryCard: {
    minHeight: 112,
    borderRadius: 16,
    overflow: 'hidden',
  },
  categoryCardContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  categoryTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  categoryTitleBlock: {
    flex: 1,
  },
  categoryType: {
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: 0.3,
    marginTop: 3,
  },
  categoryHeaderSpacer: {
    width: 36,
    height: 36,
  },
  categoryName: {
    lineHeight: 22,
  },
  categoryFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  categorySubcategoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  categorySubcategoryCount: {
    marginBottom: 0,
    fontWeight: '700',
    fontSize: 11,
    lineHeight: 13,
  },
  categoryLeafHint: {
    flex: 1,
  },
});
