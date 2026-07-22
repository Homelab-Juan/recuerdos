import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import { applyLeafROverride, formatFinanceAmount } from '../../utils';
import {
  getDrillInRows,
  type PillarKind,
} from './pillarListLogic';
import { PillarRowItem, PILLAR_COLORS } from './PillarRowItem';

export type PillarCategoryListProps = {
  tree: BudgetTree;
  pillar: PillarKind;
  /**
   * The drill-in path. Empty at the pillar root; otherwise
   * each entry is a categoryId representing one level of
   * drill-in. E.g. `[coche]` = drilled into coche, showing
   * coche as the base row + its direct children. Mirrors the
   * bubble view's `path` state.
   */
  path: string[];
  /**
   * The pillar-scoped R, computed by the parent via
   * `computeRealizedForPillar(pillar, ...)` — the SAME function
   * the bubble view uses. Used in the header at the pillar
   * root. At a drill-in view, the header shows the current
   * node's aggregate R instead.
   */
  pillarR: number;
  /**
   * Per-leaf R overrides, computed by the parent via
   * `computeRealizedForCategoryPillar` — the SAME function the
   * bubble view uses. Applied to child rows only: real leaves
   * (no children) use the override, self-aggregated leaves
   * (own data + subcategories) use the engine's `node.realized`
   * directly. The BASE row of a drill-in view bypasses this
   * helper and uses the engine's R directly.
   */
  leafROverrides: Record<string, number>;
  onBack: () => void;
  /**
   * Called with the LIST's pillar (not the node's classified
   * pillar) so the popup opens on the correct side — e.g.
   * tapping alquiler in the Ingresos list opens the income
   * popup, not the expense one. The `role` ('base' vs
   * 'child') tells the parent whether the row is the anchor
   * of the current drill-in or a child row.
   */
  onRowPress: (
    node: BudgetTreeNode,
    listPillar: PillarKind,
    role: 'base' | 'child',
  ) => void;
};

function pillarLabel(pillar: PillarKind): string {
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
  path,
  pillarR,
  leafROverrides,
  onBack,
  onRowPress,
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
  const { base, children: rows } = getDrillInRows(
    tree,
    path,
    pillar,
    pillarCategoryIds ?? undefined,
  );

  // Header:
  // - At the pillar root: title = pillar label, R = pillar R,
  //   planned = sum of visible leaves' planned, count = leaves.
  // - At a drill-in view: title = current node's name, R =
  //   current node's aggregate R, planned = current node's
  //   planned, count = number of direct children (base excluded,
  //   per the user-requested "children only" count).
  const headerTitle = base ? base.name : pillarLabel(pillar);
  const headerR = base ? base.realized : pillarR;
  const headerPlanned = base
    ? base.planned
    : rows.reduce((s, n) => s + n.planned, 0);
  const headerCount = rows.length;

  const isEmpty = base === undefined && rows.length === 0;
  const emptyText = t('finance.list_view_no_categories_for_pillar').replace(
    '{pillar}',
    headerTitle,
  );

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
          <Body style={styles.headerTitle}>{headerTitle}</Body>
          <Caption color="subtext" style={styles.headerSubtitle}>
            {`${formatFinanceAmount(headerR)} / ${formatFinanceAmount(headerPlanned)} `}
            ·{' '}
            {t('finance.list_view_categories_count').replace(
              '{n}',
              String(headerCount),
            )}
          </Caption>
        </View>
      </View>

      {isEmpty ? (
        <View style={styles.emptyContainer}>
          <Body color="subtext" style={styles.emptyText}>
            {emptyText}
          </Body>
        </View>
      ) : (
        <View>
          {base ? (
            // BASE ROW: the current node of the drill. Renders
            // the engine's per-node R (aggregate over
            // descendants + own) directly — no override, since
            // the engine already gives the right number. Tapping
            // opens the aggregated TransactionsSheet (matches
            // the bubble view's center tap behavior).
            <PillarRowItem
              key={base.categoryId}
              node={base}
              accentColor={accent}
              onPress={(n) => onRowPress(n, pillar, 'base')}
            />
          ) : null}
          {rows.map((node) => {
            // CHILD ROWS: real leaves use the per-pillar R
            // override (so a mixed-pillar leaf like "alquiler"
            // shows its income R in the Ingresos list, not its
            // expense R); self-aggregated leaves (nodes with
            // children) skip the override and use the engine's
            // R directly. See `applyLeafROverride` for the full
            // rule. Tapping drills in (if has children) or opens
            // the single-category popup (if a real leaf).
            const displayNode = applyLeafROverride(
              node,
              node.categoryId,
              node.childIds.length > 0,
              leafROverrides,
              'realized',
            );
            return (
              <PillarRowItem
                key={node.categoryId}
                node={displayNode}
                accentColor={accent}
                onPress={(n) => onRowPress(n, pillar, 'child')}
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
