import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';
import { formatFinanceAmount } from '../../utils';
import { type DrillInRows, type PillarKind } from './pillarListLogic';
import { PillarRowItem, PILLAR_COLORS } from './PillarRowItem';

export type PillarCategoryListProps = {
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
   * Drill-in rows factory from the shared budget view data hook.
   * It already applies the per-pillar R override to child rows,
   * so the component does not duplicate that logic.
   */
  getDrillInRows: (pillar: PillarKind, path: string[]) => DrillInRows;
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
  pillar,
  path,
  pillarR,
  getDrillInRows,
  onBack,
  onRowPress,
}: PillarCategoryListProps) {
  const { colors } = useTheme();
  const accent = PILLAR_COLORS[pillar];

  // The shared hook owns the filter logic; it already applies
  // the per-pillar R override to child rows so this component
  // only renders what it receives.
  const { base, children: rows } = getDrillInRows(pillar, path);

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
          {rows.map((node) => (
            <PillarRowItem
              key={node.categoryId}
              node={node}
              accentColor={accent}
              onPress={(n) => onRowPress(n, pillar, 'child')}
            />
          ))}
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
