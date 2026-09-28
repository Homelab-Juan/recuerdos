import { useCallback, useMemo, useState } from 'react';
import {
  LayoutChangeEvent,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { t } from '@/i18n';
import { Body, Caption, Micro } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { shadow } from '@/shared/ui/theme/shadow';
import { type Id } from '@/lib/convex/queries';

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';
import type { BudgetYearGrid } from '../../hooks/useBudgetYearGrid';

import type { YearlyLoansSummary } from '../../hooks/useRecurringsView';
import { useBudgetRuleForm } from '../../hooks/useBudgetRuleForm';
import { useGoalForm } from '../../hooks/useGoalForm';
import { useYearGridCreate } from '../../hooks/useYearGridCreate';
import { formatCellAmount, flattenCategoryTree, formatFinanceMonthLabel } from '../../utils';
import { EditableBudgetCell } from './EditableBudgetCell';
import { SummaryBlock } from './SummaryBlock';
import { PILLAR_ORDER, type Pillar } from './pillarColors';
import { asCategoryId } from './categoryId';
import { buildRowLayout } from './yearGridLayout';
import { computePillarSubtotals } from './yearGridSubtotals';
import {
  YearGridCreateModals,
  YearGridMonthHeader,
  YearGridNameCell,
  YearGridSectionHeader,
} from './yearGridPrimitives';

const DEFAULT_CELL_WIDTH = 86;
const MIN_CELL_WIDTH = 72;
const MIN_NAME_WIDTH = 180;
const NAME_COLUMN_WIDTH = 200;
const SUBTOTAL_ROW_HEIGHT = 36;
const HEADER_HEIGHT = 40;
const SECTION_HEADER_HEIGHT = 44;
const SCROLL_PADDING = 0;

function shortMonthLabel(monthKey: string): string {
  return formatFinanceMonthLabel(monthKey, 'short');
}

function isQuarterEnd(monthKey: string): boolean {
  const m = monthKey.split('-')[1];
  return m === '03' || m === '06' || m === '09';
}

function pillarSectionLabel(pillar: Pillar): string {
  switch (pillar) {
    case 'income':
      return t('finance.year_grid_section_income');
    case 'expense':
      return t('finance.year_grid_section_expense');
    case 'savings':
      return t('finance.year_grid_section_savings');
    case 'investment':
      return t('finance.year_grid_section_investment');
  }
}

type YearGridCategory = {
  id: Id<'finance_categories'>;
  name: string;
  parentIds?: Id<'finance_categories'>[];
  isLeaf: boolean;
};

export type YearGridProps = {
  year: number;
  grid: BudgetYearGrid;
  categories: YearGridCategory[];
  showDeviation?: boolean;
  responsiveColumns?: boolean;
  summaryLoans?: YearlyLoansSummary;
  loading?: boolean;
};

export function YearGrid({
  year: _year,
  grid,
  categories,
  showDeviation = false,
  responsiveColumns = true,
  summaryLoans,
  loading,
}: YearGridProps) {
  // useTheme remainder: sticky-column shadowColor uses the shadow token
  // (RN default is black when undefined, same as the legacy literal).
  const { colors } = useTheme();

  // Disclosure state
  const [collapsedPillars, setCollapsedPillars] = useState<Set<Pillar>>(new Set());
  const togglePillar = useCallback((pillar: Pillar) => {
    setCollapsedPillars((prev) => {
      const next = new Set(prev);
      if (next.has(pillar)) next.delete(pillar);
      else next.add(pillar);
      return next;
    });
  }, []);

  const [collapsedParents, setCollapsedParents] = useState<Set<Id<'finance_categories'>>>(new Set());
  const toggleParent = useCallback((categoryId: Id<'finance_categories'>) => {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
  }, []);

  // Scroll state for sticky-column shadow
  const [scrollX, setScrollX] = useState(0);
  const onScroll = useCallback(
    (e: { nativeEvent: { contentOffset: { x: number } } }) => {
      setScrollX(e.nativeEvent.contentOffset.x);
    },
    [],
  );

  // Responsive sizing
  const { width: windowWidth } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState(windowWidth);
  const onContainerLayout = useCallback((e: LayoutChangeEvent) => {
    setContainerWidth(e.nativeEvent.layout.width);
  }, []);

  const { cellWidth, nameWidth } = useMemo(() => {
    if (!responsiveColumns) {
      return { cellWidth: DEFAULT_CELL_WIDTH, nameWidth: NAME_COLUMN_WIDTH };
    }
    const availableWidth = containerWidth - SCROLL_PADDING;
    const idealCellWidth = containerWidth > 0 ? (availableWidth - MIN_NAME_WIDTH) / 13 : 0;
    const computedCellWidth =
      containerWidth > 0
        ? Math.max(MIN_CELL_WIDTH, Math.floor(idealCellWidth))
        : MIN_CELL_WIDTH;
    const computedNameWidth =
      containerWidth > 0 && computedCellWidth > MIN_CELL_WIDTH
        ? availableWidth - computedCellWidth * 13
        : MIN_NAME_WIDTH;
    return { cellWidth: computedCellWidth, nameWidth: computedNameWidth };
  }, [containerWidth, responsiveColumns]);

  // Create flow — hooks must stay before any early return
  const create = useYearGridCreate();

  const categoryTree = useMemo(
    () =>
      flattenCategoryTree(
        (categories ?? []) as unknown as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[] }[],
      ).map((c) => ({ id: c.id, name: c.name, depth: c.depth })),
    [categories],
  );

  const firstLeafId = useMemo(
    () => (categories ?? []).find((c) => c.isLeaf)?.id,
    [categories],
  );

  const incomeForm = useBudgetRuleForm('income', { preselectedCategoryId: firstLeafId });
  const expenseForm = useBudgetRuleForm('expense', { preselectedCategoryId: firstLeafId });
  const savingsForm = useBudgetRuleForm('savings', { preselectedCategoryId: firstLeafId });
  const investmentForm = useBudgetRuleForm('investment', { preselectedCategoryId: firstLeafId });
  const goalSavingsForm = useGoalForm('savings');

  const activeBudgetForm =
    create.step.kind === 'fixed-form'
      ? create.step.pillar === 'income'
        ? incomeForm
        : create.step.pillar === 'expense'
          ? expenseForm
          : create.step.pillar === 'savings'
            ? savingsForm
            : investmentForm
      : null;
  const activeGoalForm =
    create.step.kind === 'goal-form'
      ? create.step.pillar === 'savings'
        ? goalSavingsForm
        : null
      : null;

  // Shape month: the month with the most visible categories.
  const { shapeNodes, shapeByCategoryId, hasAnyData } = useMemo(() => {
    let bestNodes: BudgetTreeNode[] = [];
    for (const m of grid.months) {
      const tree = grid.byMonth[m];
      if (!tree) continue;
      const visible = tree.nodes.filter((n) => n.planned !== 0 || n.realized !== 0);
      if (visible.length > bestNodes.length) {
        bestNodes = visible;
      }
    }
    const map: Record<string, BudgetTreeNode> = {};
    for (const n of bestNodes) map[n.categoryId] = n;
    return { shapeNodes: bestNodes, shapeByCategoryId: map, hasAnyData: bestNodes.length > 0 };
  }, [grid]);

  const currentMonthKey = grid.today.slice(0, 7);

  // Build sections from the shape month.
  const sections = useMemo(() => {
    return PILLAR_ORDER.map((pillar) => {
      const pillarNodes = shapeNodes.filter((n) => n.pillar === pillar);
      return {
        pillar,
        nodes: buildRowLayout(pillarNodes, shapeByCategoryId, collapsedParents),
      };
    }).filter((s) => s.nodes.length > 0);
  }, [shapeNodes, shapeByCategoryId, collapsedParents]);

  if (loading) {
    return (
      <View style={styles.emptyContainer}>
        <Body color="subtext">{t('finance.year_grid_loading')}</Body>
      </View>
    );
  }

  if (!hasAnyData) {
    return (
      <View style={styles.emptyContainer}>
        <Body color="subtext">{t('finance.year_grid_empty')}</Body>
      </View>
    );
  }

  return (
    <View style={styles.container} onLayout={responsiveColumns ? onContainerLayout : undefined}>
      {summaryLoans ? <SummaryBlock grid={grid} loans={summaryLoans} /> : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={styles.matrix}>
          {/* Sticky left column */}
          <View
            style={
              scrollX > 8
                ? {
                    ...shadow({
                      color: colors.shadow,
                      opacity: 0.12,
                      offsetX: 2,
                      radius: 4,
                      elevation: 2,
                    }),
                    zIndex: 1,
                  }
                : undefined
            }
          >
            <View
              className="bg-card border-border"
              style={[
                styles.cornerCell,
                {
                  height: HEADER_HEIGHT,
                  width: nameWidth,
                },
              ]}
            >
              <Caption color="subtext">{t('finance.year_grid_title')}</Caption>
            </View>
            {sections.map((section) => {
              const expanded = !collapsedPillars.has(section.pillar);
              return (
                <View key={section.pillar}>
                  <YearGridSectionHeader
                    pillar={section.pillar}
                    expanded={expanded}
                    width={nameWidth}
                    onToggle={() => togglePillar(section.pillar)}
                    onAdd={() => create.openPillarScoped(section.pillar)}
                  />
                  {expanded &&
                    section.nodes.map(({ node, depth }, idx) => {
                      const isParent = node.childIds.length > 0;
                      const isCollapsed = collapsedParents.has(asCategoryId(node.categoryId));
                      return (
                        <YearGridNameCell
                          key={node.categoryId}
                          node={node}
                          depth={depth}
                          width={nameWidth}
                          sectionPillar={section.pillar}
                          stripeBg={idx % 2 === 1 ? 'bg-card-alt' : 'bg-card'}
                          isCollapsed={isCollapsed}
                          onToggleParent={
                            isParent ? () => toggleParent(asCategoryId(node.categoryId)) : undefined
                          }
                        />
                      );
                    })}
                  {expanded && (
                    <SubtotalNameRow width={nameWidth} />
                  )}
                </View>
              );
            })}
          </View>

          {/* Right pane */}
          <View style={styles.monthColumns}>
            <View style={styles.monthHeaderRow}>
              {grid.months.map((m) => (
                <YearGridMonthHeader
                  key={m}
                  monthKey={m}
                  width={cellWidth}
                  isCurrent={m === currentMonthKey}
                  isQuarterEnd={isQuarterEnd(m)}
                  highlightStyle="overlay"
                  shortMonthLabel={shortMonthLabel}
                />
              ))}
              <View
                className="bg-card-alt border-border"
                style={[
                  styles.monthHeaderCell,
                  {
                    width: cellWidth,
                    height: HEADER_HEIGHT,
                  },
                ]}
              >
                <Micro align="center">{t('finance.year_grid_year_total')}</Micro>
              </View>
            </View>

            {sections.map((section) => {
              const expanded = !collapsedPillars.has(section.pillar);
              return (
                <View key={section.pillar}>
                  <View
                    className="bg-card-alt border-border"
                    style={[
                      styles.sectionHeaderMonths,
                      {
                        height: SECTION_HEADER_HEIGHT,
                      },
                    ]}
                  >
                    <Caption color="subtext" align="center">
                      {pillarSectionLabel(section.pillar)}
                    </Caption>
                  </View>
                  {expanded &&
                    section.nodes.map(({ node }, idx) => (
                      <DataRow
                        key={node.categoryId}
                        node={node}
                        grid={grid}
                        currentMonthKey={currentMonthKey}
                        cellWidth={cellWidth}
                        showDeviation={showDeviation}
                        stripeBg={idx % 2 === 1 ? 'bg-card-alt' : undefined}
                      />
                    ))}
                  {expanded && (                      <PillarSubtotalCells
                      pillar={section.pillar}
                      grid={grid}
                      collapsedParents={collapsedParents}
                      cellWidth={cellWidth}
                      showDeviation={showDeviation}
                    />
                  )}
                </View>
              );
            })}
          </View>
        </View>
      </ScrollView>

      <YearGridCreateModals
        create={create}
        activeBudgetForm={activeBudgetForm}
        activeGoalForm={activeGoalForm}
        categoryTree={categoryTree}
      />
    </View>
  );
}

function SubtotalNameRow({ width }: { width: number }) {
  return (
    <View
      className="bg-card-alt border-border"
      style={[
        styles.subtotalName,
        {
          height: SUBTOTAL_ROW_HEIGHT,
          width,
        },
      ]}
    >
      <Micro>{t('finance.year_grid_subtotal')}</Micro>
    </View>
  );
}

type DeviationStatus = 'favorable' | 'unfavorable' | 'onPlan' | 'noData' | 'future';

function getDeviation(
  planned: number,
  actual: number | undefined,
  pillar: Pillar,
  monthKey: string,
  currentMonthKey: string,
): DeviationStatus {
  if (monthKey > currentMonthKey) return 'future';
  const absPlanned = Math.abs(planned);
  const absActual = Math.abs(actual ?? 0);
  if (absPlanned === 0 && absActual === 0) return 'noData';
  if (absActual === absPlanned) return 'onPlan';
  const favorableOnAbove = pillar !== 'expense';
  if (absActual > absPlanned) return favorableOnAbove ? 'favorable' : 'unfavorable';
  return favorableOnAbove ? 'unfavorable' : 'favorable';
}

function DataRow({
  node,
  grid,
  currentMonthKey,
  cellWidth,
  showDeviation,
  stripeBg,
}: {
  node: BudgetTreeNode;
  grid: BudgetYearGrid;
  currentMonthKey: string;
  cellWidth: number;
  showDeviation: boolean;
  stripeBg?: string;
}) {
  const pillar = (node.pillar ?? 'expense') as Pillar;

  return (
    <View style={styles.row}>
      {grid.months.map((m) => {
        const monthNode = grid.byMonth[m]?.byCategoryId[node.categoryId];
        const planned = monthNode?.planned ?? 0;
        const actual = monthNode?.actualRealized;
        return (
          <EditableBudgetCell
            key={m}
            categoryId={node.categoryId}
            monthKey={m}
            pillar={pillar}
            liveAmount={planned}
            isCurrentMonth={m === currentMonthKey}
            deviation={getDeviation(planned, actual, pillar, m, currentMonthKey)}
            showDeviation={showDeviation}
            stripeBg={stripeBg}
            quarterEnd={isQuarterEnd(m)}
            width={cellWidth}
          />
        );
      })}
    </View>
  );
}

function PillarSubtotalCells({
  pillar,
  grid,
  collapsedParents,
  cellWidth = DEFAULT_CELL_WIDTH,
  showDeviation,
}: {
  pillar: Pillar;
  grid: BudgetYearGrid;
  collapsedParents: ReadonlySet<Id<'finance_categories'>>;
  cellWidth?: number;
  showDeviation: boolean;
}) {
  const currentMonthKey = grid.today.slice(0, 7);

  const monthData = useMemo(() => {
    const subtotals = computePillarSubtotals(grid, pillar, collapsedParents);
    return subtotals.planned.map((plannedSum, i) => ({
      plannedSum,
      actualSum: subtotals.actualRealized[i] ?? 0,
    }));
  }, [grid, pillar, collapsedParents]);

  const yearPlanned = useMemo(() => monthData.reduce((acc, d) => acc + d.plannedSum, 0), [monthData]);
  const yearActual = useMemo(() => monthData.reduce((acc, d) => acc + d.actualSum, 0), [monthData]);

  return (
    <View style={styles.row}>
      {monthData.map((d, i) => {
        const monthKey = grid.months[i];
        const deviation = getDeviation(d.plannedSum, d.actualSum, pillar, monthKey, currentMonthKey);
        return (
          <SubtotalValueCell
            key={monthKey}
            amount={d.plannedSum}
            deviation={deviation}
            width={cellWidth}
            showDeviation={showDeviation}
          />
        );
      })}
      <SubtotalValueCell
        amount={yearPlanned}
        deviation={getDeviation(yearPlanned, yearActual, pillar, currentMonthKey, currentMonthKey)}
        width={cellWidth}
        showDeviation={showDeviation}
      />
    </View>
  );
}

function SubtotalValueCell({
  amount,
  deviation,
  width,
  showDeviation,
}: {
  amount: number;
  deviation: DeviationStatus;
  width: number;
  showDeviation: boolean;
}) {
  // useTheme remainder: subtotal badges are translucent success/danger token
  // blends (alpha suffixes) with per-status text colors — no single bridge
  // var, and raw <Text> cannot take the Typography color prop.
  const { colors } = useTheme();
  const isBadge = showDeviation && (deviation === 'favorable' || deviation === 'unfavorable');

  return (
    <View
      className="bg-card-alt border-border"
      style={[
        styles.cell,
        styles.subtotalCell,
        {
          width,
          height: SUBTOTAL_ROW_HEIGHT,
        },
      ]}
    >
      {isBadge ? (
        <View
          style={[
            styles.badge,
            styles.badgeSubtotal,
            {
              backgroundColor:
                deviation === 'favorable' ? colors.success + '3D' : colors.danger + '38',
              borderColor:
                deviation === 'favorable' ? colors.success + '26' : colors.danger + '26',
            },
          ]}
        >
          <Text
            style={[
              styles.deviationArrow,
              { color: deviation === 'favorable' ? colors.success : colors.danger },
            ]}
          >
            {deviation === 'favorable' ? '\u2197' : '\u2198'}
          </Text>
          <Text
            numberOfLines={1}
            style={{
              color: deviation === 'favorable' ? colors.success : colors.danger,
              fontWeight: '700',
              fontSize: 13,
              fontVariant: ['tabular-nums'] as any,
            }}
          >
            {formatCellAmount(amount)}
          </Text>
        </View>
      ) : (
        <Text
          numberOfLines={1}
          style={{ color: colors.subtext, fontSize: 13, fontVariant: ['tabular-nums'] as any }}
        >
          {formatCellAmount(amount)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 0,
  },
  matrix: {
    flexDirection: 'row',
  },
  emptyContainer: {
    paddingVertical: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cornerCell: {
    borderWidth: 1,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  monthColumns: {
    flexDirection: 'column',
  },
  monthHeaderRow: {
    flexDirection: 'row',
  },
  monthHeaderCell: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderRightWidth: 1,
    borderLeftWidth: 1,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
  },
  cell: {
    borderBottomWidth: 1,
    borderRightWidth: 1,
    borderLeftWidth: 1,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  deviationArrow: {
    fontSize: 12,
    marginRight: 4,
  },
  badgeSubtotal: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderWidth: 1,
  },
  sectionHeaderMonths: {
    borderWidth: 1,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  subtotalName: {
    borderWidth: 1,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  subtotalCell: {
    borderTopWidth: 0,
  },
});
