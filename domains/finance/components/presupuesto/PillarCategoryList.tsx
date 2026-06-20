import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import { formatFinanceAmount } from '../../utils';
import { PillarRowItem, PILLAR_COLORS } from './PillarRowItem';

export type PillarCategoryListProps = {
  tree: BudgetTree;
  pillar: 'income' | 'expense' | 'savings' | 'investment';
  /**
   * The pillar-scoped R, computed by the parent via
   * `computeRealizedForPillar(pillar, ...)` — the SAME function
   * the bubble view uses. This is the total shown in the header.
   */
  pillarR: number;
  /**
   * Per-leaf R overrides, computed by the parent via
   * `computeRealizedForCategoryPillar` — the SAME function the
   * bubble view uses. Applied to each row so the flat view's
   * row R matches the bubble view's bubble R.
   */
  leafROverrides: Record<string, number>;
  onBack: () => void;
  /**
   * Called with the LIST's pillar (not the node's classified
   * pillar) so the popup opens on the correct side — e.g.
   * tapping alquiler in the Ingresos list opens the income
   * popup, not the expense one.
   */
  onRowPress: (
    node: BudgetTreeNode,
    listPillar: 'income' | 'expense' | 'savings' | 'investment',
  ) => void;
  parentFilter?: {
    parentId: string;
    childCategoryIds: string[];
  };
  parentFilterName?: string;
};

function pillarLabel(pillar: 'income' | 'expense' | 'savings' | 'investment'): string {
  switch (pillar) {
    case 'income':
      return t('finance.income');
    case 'expense':
      return t('finance.expense');
    case 'savings':
      return t('finance.budget_savings');
    case 'investment':
      return t('finance.budget_investments');
  }
}

export function PillarCategoryList({
  tree,
  pillar,
  pillarR,
  leafROverrides,
  onBack,
  onRowPress,
  parentFilter,
  parentFilterName,
}: PillarCategoryListProps) {
  const { colors } = useTheme();
  const accent = PILLAR_COLORS[pillar];

  // Filter the tree's nodes to this pillar's categories. For
  // income/expense, use the engine's `incomeCategoryIds` /
  // `expenseCategoryIds` sets — these include EVERY category
  // that has at least one item of that pillar, even categories
  // whose classified pillar is the other one (e.g. alquiler
  // has a +50 income tx but is classified as expense because
  // its most-recent tx is a -5 expense; the Ingresos list must
  // still show alquiler with its income items). For
  // savings/investment, filter by `n.pillar` (goals don't have
  // the mixed-pillar issue). Same filtering logic as the
  // bubble view's Ingresos popup uses `tree.incomeCategoryIds`.
  const pillarCategoryIds =
    pillar === 'income'
      ? new Set(tree.incomeCategoryIds)
      : pillar === 'expense'
        ? new Set(tree.expenseCategoryIds)
        : null;
  const leafNodes = tree.nodes.filter((n) => {
    if (n.isContainer) return false;
    if (parentFilter) {
      // Drilled into a parent: show only its direct children.
      if (!parentFilter.childCategoryIds.includes(n.categoryId)) return false;
    } else {
      // Root level: only show top-level categories (parent is
      // a container or no parent) — same as the bubble view's
      // `dataNodesInPillar` logic. Children of non-container
      // nodes are NOT shown at the root; they're reached by
      // drilling into their parent.
      if (pillarCategoryIds) {
        if (!pillarCategoryIds.has(n.categoryId)) return false;
      } else {
        if (n.pillar !== pillar) return false;
      }
      if (n.parentId) {
        const parent = tree.byCategoryId[n.parentId];
        if (parent && !parent.isContainer) return false;
      }
    }
    return true;
  });

  // Totals: planned is the sum of the filtered leaf nodes'
  // planned. R is the pillar-scoped total passed by the parent
  // (computed via `computeRealizedForPillar` — the same function
  // the bubble view uses). This includes mixed-pillar categories'
  // matching side, so the header matches the card and the bubble
  // view's Ingresos anchor.
  const totalPlanned = leafNodes.reduce((s, n) => s + n.planned, 0);
  const totalRealized = pillarR;

  const title = parentFilterName ?? pillarLabel(pillar);

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Pressable
          onPress={onBack}
          hitSlop={8}
          style={styles.backButton}
          accessibilityLabel={t('finance.list_view_back_to_pillars')}
        >
          <Body style={[styles.backChevron, { color: colors.primary }]}>{'‹'}</Body>
        </Pressable>
        <View style={styles.headerTitleBlock}>
          <Body style={styles.headerTitle}>{title}</Body>
          <Caption color="subtext" style={styles.headerSubtitle}>
            {`${formatFinanceAmount(totalRealized)} / ${formatFinanceAmount(totalPlanned)} `}
            · {t('finance.list_view_categories_count').replace('{n}', String(leafNodes.length))}
          </Caption>
        </View>
      </View>

      {leafNodes.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Body color="subtext" style={styles.emptyText}>
            {t('finance.list_view_no_categories_for_pillar').replace('{pillar}', title)}
          </Body>
        </View>
      ) : (
        <View>
          {leafNodes.map((node) => {
            // Apply the leaf R override for THIS pillar (same
            // as the bubble view's `applyLeafROverride`) so the
            // row R matches the pillar-scoped R. E.g. alquiler
            // in the Ingresos list shows its income R (+50),
            // not its expense R (-10).
            const r = leafROverrides[node.categoryId];
            const displayNode = r !== undefined ? { ...node, realized: r } : node;
            return (
              <PillarRowItem
                key={node.categoryId}
                node={displayNode}
                accentColor={accent}
                onPress={(n) => onRowPress(n, pillar)}
              />
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 12,
    paddingBottom: 24,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    marginBottom: 8,
  },
  backButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backChevron: {
    fontSize: 24,
    fontWeight: '700',
  },
  headerTitleBlock: {
    flex: 1,
    paddingLeft: 4,
  },
  headerTitle: {
    fontWeight: '700',
    fontSize: 18,
  },
  headerSubtitle: {
    marginTop: 2,
    fontSize: 12,
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyText: {
    textAlign: 'center',
  },
});
