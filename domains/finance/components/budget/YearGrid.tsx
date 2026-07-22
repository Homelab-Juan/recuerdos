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
import { type Id } from '@/lib/convex/queries';

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';
import type { BudgetYearGrid } from '../../hooks/useBudgetYearGrid';
import type { RecurringYearGrid } from '../../hooks/useRecurringYearGrid';
import type { YearlyLoansSummary } from '../../hooks/useFinanceLoansSummary';
import { useBudgetRuleForm } from '../../hooks/useBudgetRuleForm';
import { useGoalForm } from '../../hooks/useGoalForm';
import { useYearGridCreate } from '../../hooks/useYearGridCreate';
import { formatCellAmount, flattenCategoryTree, formatFinanceMonthLabel } from '../../utils';
import { EditableBudgetCell } from './EditableBudgetCell';
import { SummaryBlock } from './SummaryBlock';
import { PILLAR_ORDER, type Pillar } from './pillarColors';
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
const CELL_HEIGHT = 44;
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

const asCategoryId = (id: string): Id<'finance_categories'> =>
  id as Id<'finance_categories'>;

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

type YearGridRule = {
  id: string;
  categoryId: string;
  kind: 'fixed' | 'goal' | 'one_month';
  monthKey?: string;
};

type YearGridCategory = {
  id: Id<'finance_categories'>;
  name: string;
  parentIds?: Id<'finance_categories'>[];
  isLeaf: boolean;
};

export type YearGridProps = {
  year: number;
  grid: BudgetYearGrid;
  recurring?: RecurringYearGrid;
  categories: YearGridCategory[];
  showDeviation?: boolean;
  responsiveColumns?: boolean;
  enableKeyboardNav?: boolean;
  enableOneMonthPencil?: boolean;
  enableLeafEdit?: boolean;
  /** Show the recurring reference sub-line inside each data cell. Default false to match the old PlanningYearGrid behavior. */
  showRecurringSubline?: boolean;
  onEditCategory?: (categoryId: Id<'finance_categories'>) => void;
  onEditOneMonth?: (ruleId: Id<'finance_budget_rules'>) => void;
  rules?: YearGridRule[];
  summaryLoans?: YearlyLoansSummary;
  loading?: boolean;
};

export function YearGrid({
  year: _year,
  grid,
  recurring,
  categories,
  showDeviation = false,
  responsiveColumns = true,
  enableKeyboardNav = false,
  enableOneMonthPencil = false,
  enableLeafEdit = false,
  showRecurringSubline = false,
  onEditCategory,
  onEditOneMonth,
  rules,
  summaryLoans,
  loading,
}: YearGridProps) {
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

  const incomeForm = useBudgetRuleForm('income', firstLeafId);
  const expenseForm = useBudgetRuleForm('expense', firstLeafId);
  const savingsForm = useBudgetRuleForm('savings', firstLeafId);
  const investmentForm = useBudgetRuleForm('investment', firstLeafId);
  const goalSavingsForm = useGoalForm('savings');
  const goalInvestmentForm = useGoalForm('investment');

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
        : goalInvestmentForm
      : null;

  // Optional one-month pencil support
  const oneMonthByCategoryMonth = useMemo(() => {
    const map = new Map<string, Set<string>>();
    if (!enableOneMonthPencil || !rules) return map;
    for (const r of rules) {
      if (r.kind !== 'one_month' || !r.monthKey) continue;
      let set = map.get(r.categoryId);
      if (!set) {
        set = new Set();
        map.set(r.categoryId, set);
      }
      set.add(r.monthKey);
    }
    return map;
  }, [enableOneMonthPencil, rules]);

  const oneMonthRuleIdByCategoryMonth = useMemo(() => {
    const map = new Map<string, Map<string, string>>();
    if (!enableOneMonthPencil || !rules) return map;
    for (const r of rules) {
      if (r.kind !== 'one_month' || !r.monthKey) continue;
      let inner = map.get(r.categoryId);
      if (!inner) {
        inner = new Map();
        map.set(r.categoryId, inner);
      }
      inner.set(r.monthKey, r.id);
    }
    return map;
  }, [enableOneMonthPencil, rules]);

  const categoriesWithRules = useMemo(() => {
    const set = new Set<string>();
    if (!enableLeafEdit || !rules) return set;
    for (const r of rules) set.add(r.categoryId);
    return set;
  }, [enableLeafEdit, rules]);

  // Keyboard navigation state
  const [focusedCell, setFocusedCell] = useState<{ row: string; col: string } | null>(null);
  const [, setEnterTick] = useState(0);
  const onEnter = useCallback((cell: { row: string; col: string }) => {
    setFocusedCell(cell);
    setEnterTick((t) => t + 1);
  }, []);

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

  const visibleRowOrder = useMemo(() => {
    if (!enableKeyboardNav || !hasAnyData) return [];
    const order: string[] = [];
    const visit = (node: BudgetTreeNode) => {
      order.push(node.categoryId);
      if (collapsedParents.has(asCategoryId(node.categoryId))) return;
      for (const childId of node.childIds) {
        const child = shapeByCategoryId[childId];
        if (child) visit(child);
      }
    };
    for (const pillar of PILLAR_ORDER) {
      const pillarNodes = shapeNodes.filter((n) => n.pillar === pillar);
      for (const node of pillarNodes) {
        const parentInShape = node.parentId && shapeByCategoryId[node.parentId];
        if (parentInShape) continue;
        visit(node);
      }
    }
    return order;
  }, [enableKeyboardNav, hasAnyData, shapeNodes, shapeByCategoryId, collapsedParents]);

  const onMove = useCallback(
    (direction: 'left' | 'right' | 'up' | 'down', from: { row: string; col: string }) => {
      if (direction === 'left' || direction === 'right') {
        const idx = grid.months.indexOf(from.col);
        const next = direction === 'left' ? idx - 1 : idx + 1;
        if (next < 0 || next >= grid.months.length) return;
        setFocusedCell({ row: from.row, col: grid.months[next] });
        return;
      }
      const rowIdx = visibleRowOrder.indexOf(from.row);
      if (rowIdx < 0) return;
      const nextRow = direction === 'up' ? rowIdx - 1 : rowIdx + 1;
      if (nextRow < 0 || nextRow >= visibleRowOrder.length) return;
      setFocusedCell({ row: visibleRowOrder[nextRow], col: from.col });
    },
    [grid.months, visibleRowOrder],
  );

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
                    shadowColor: '#000',
                    shadowOpacity: 0.12,
                    shadowRadius: 4,
                    shadowOffset: { width: 2, height: 0 },
                    elevation: 2,
                    zIndex: 1,
                  }
                : undefined
            }
          >
            <View
              style={[
                styles.cornerCell,
                {
                  height: HEADER_HEIGHT,
                  width: nameWidth,
                  backgroundColor: colors.card,
                  borderColor: colors.border,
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
                      const hasRule = categoriesWithRules.has(node.categoryId);
                      return (
                        <YearGridNameCell
                          key={node.categoryId}
                          node={node}
                          depth={depth}
                          width={nameWidth}
                          sectionPillar={section.pillar}
                          stripeBg={idx % 2 === 1 ? '#EBE8E0' : colors.card}
                          isCollapsed={isCollapsed}
                          onToggleParent={
                            isParent ? () => toggleParent(asCategoryId(node.categoryId)) : undefined
                          }
                          enableLeafEdit={enableLeafEdit}
                          hasRule={hasRule}
                          onEditCategory={
                            enableLeafEdit && hasRule && onEditCategory
                              ? () => onEditCategory(asCategoryId(node.categoryId))
                              : undefined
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
                style={[
                  styles.monthHeaderCell,
                  {
                    width: cellWidth,
                    height: HEADER_HEIGHT,
                    backgroundColor: colors.cardAlt ?? colors.card,
                    borderColor: colors.border,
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
                    style={[
                      styles.sectionHeaderMonths,
                      {
                        height: SECTION_HEADER_HEIGHT,
                        backgroundColor: colors.cardAlt ?? colors.card,
                        borderColor: colors.border,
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
                        recurring={recurring}
                        currentMonthKey={currentMonthKey}
                        cellWidth={cellWidth}
                        showDeviation={showDeviation}
                        stripeBg={idx % 2 === 1 ? '#EBE8E0' : undefined}
                        oneMonthByCategoryMonth={oneMonthByCategoryMonth}
                        oneMonthRuleIdByCategoryMonth={oneMonthRuleIdByCategoryMonth}
                        onEditOneMonth={onEditOneMonth}
                        enableOneMonthPencil={enableOneMonthPencil}
                        showRecurringSubline={showRecurringSubline}
                        enableKeyboardNav={enableKeyboardNav}
                        focusedCell={focusedCell}
                        onMove={onMove}
                        onEnter={onEnter}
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
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.subtotalName,
        {
          height: SUBTOTAL_ROW_HEIGHT,
          width,
          backgroundColor: colors.cardAlt ?? colors.card,
          borderColor: colors.border,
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
  recurring,
  currentMonthKey,
  cellWidth,
  showDeviation,
  stripeBg,
  oneMonthByCategoryMonth,
  oneMonthRuleIdByCategoryMonth,
  onEditOneMonth,
  enableOneMonthPencil,
  showRecurringSubline = false,
  enableKeyboardNav,
  focusedCell,
  onMove,
  onEnter,
}: {
  node: BudgetTreeNode;
  grid: BudgetYearGrid;
  recurring: RecurringYearGrid | undefined;
  currentMonthKey: string;
  cellWidth: number;
  showDeviation: boolean;
  stripeBg?: string;
  oneMonthByCategoryMonth: Map<string, Set<string>>;
  oneMonthRuleIdByCategoryMonth: Map<string, Map<string, string>>;
  onEditOneMonth?: (ruleId: Id<'finance_budget_rules'>) => void;
  enableOneMonthPencil: boolean;
  showRecurringSubline?: boolean;
  enableKeyboardNav: boolean;
  focusedCell: { row: string; col: string } | null;
  onMove: (direction: 'left' | 'right' | 'up' | 'down', from: { row: string; col: string }) => void;
  onEnter: (cell: { row: string; col: string }) => void;
}) {
  const pillar = (node.pillar ?? 'expense') as Pillar;
  const hasOneMonthFor = (monthKey: string) =>
    oneMonthByCategoryMonth.get(node.categoryId)?.has(monthKey) ?? false;

  return (
    <View style={styles.row}>
      {grid.months.map((m) => {
        const monthNode = grid.byMonth[m]?.byCategoryId[node.categoryId];
        const planned = monthNode?.planned ?? 0;
        const actual = monthNode?.actualRealized;
        const recurringAmount = recurring?.byCategoryMonth[node.categoryId]?.[m] ?? 0;
        const hasOneMonth = hasOneMonthFor(m);
        const cellKey = { row: node.categoryId, col: m };
        const handlePencilEdit = () => {
          const ruleId = oneMonthRuleIdByCategoryMonth.get(node.categoryId)?.get(m);
          if (ruleId && onEditOneMonth) {
            onEditOneMonth(ruleId as Id<'finance_budget_rules'>);
          }
        };
        return (
          <EditableBudgetCell
            key={m}
            categoryId={node.categoryId}
            monthKey={m}
            pillar={pillar}
            liveAmount={planned}
        recurringAmount={showRecurringSubline ? recurringAmount : undefined}
        hasOneMonth={enableOneMonthPencil && hasOneMonth}
            onPencilEdit={enableOneMonthPencil && hasOneMonth ? handlePencilEdit : undefined}
            isCurrentMonth={m === currentMonthKey}
            deviation={getDeviation(planned, actual, pillar, m, currentMonthKey)}
            showDeviation={showDeviation}
            stripeBg={stripeBg}
            quarterEnd={isQuarterEnd(m)}
            width={cellWidth}
            isFocused={
              enableKeyboardNav &&
              focusedCell?.row === cellKey.row &&
              focusedCell?.col === cellKey.col
            }
            onMove={enableKeyboardNav ? (direction) => onMove(direction, cellKey) : undefined}
            onEnter={enableKeyboardNav ? () => onEnter(cellKey) : undefined}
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
  const { colors } = useTheme();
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
  const { colors } = useTheme();
  const isBadge = showDeviation && (deviation === 'favorable' || deviation === 'unfavorable');

  return (
    <View
      style={[
        styles.cell,
        styles.subtotalCell,
        {
          width,
          height: SUBTOTAL_ROW_HEIGHT,
          backgroundColor: colors.cardAlt ?? colors.card,
          borderColor: colors.border,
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
