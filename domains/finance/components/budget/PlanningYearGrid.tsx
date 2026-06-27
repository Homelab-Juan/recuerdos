import { useCallback, useMemo, useState } from 'react';
import {
  LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react-native';
import { t } from '@/i18n';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api, type Id } from '@/lib/convex/queries';
import { Body, Caption, Micro } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';
import type { BudgetYearGrid } from '../../hooks/useBudgetYearGrid';
import type { RecurringYearGrid } from '../../hooks/useRecurringYearGrid';
import { useFinanceScope } from '../../hooks/useFinanceScope';
import { useBudgetRuleForm } from '../../hooks/useBudgetRuleForm';
import { useGoalForm } from '../../hooks/useGoalForm';
import { useYearGridCreate } from '../../hooks/useYearGridCreate';
import { formatCellAmount, flattenCategoryTree, formatFinanceMonthLabel } from '../../utils';
import { BudgetRuleFormModal } from '../create/BudgetRuleFormModal';
import { GoalFormModal } from '../create/GoalFormModal';
import { RuleTypePickerModal } from '../create/RuleTypePickerModal';
import { EditableBudgetCell } from './EditableBudgetCell';
import { buildRowLayout } from './yearGridLayout';
import { PILLAR_COLORS, PILLAR_ORDER, type Pillar } from './pillarColors';

const DEFAULT_CELL_WIDTH = 86;
const MIN_CELL_WIDTH = 72;
const MIN_NAME_WIDTH = 180;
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

export type PlanningYearGridProps = {
  year: number;
  grid: BudgetYearGrid;
  recurring: RecurringYearGrid | undefined;
  showDeviation: boolean;
};

export function PlanningYearGrid({ year, grid, recurring, showDeviation }: PlanningYearGridProps) {
  const { colors } = useTheme();

  const [collapsedPillars, setCollapsedPillars] = useState<Set<Pillar>>(new Set());
  const togglePillar = useCallback((pillar: Pillar) => {
    setCollapsedPillars((prev) => {
      const next = new Set(prev);
      if (next.has(pillar)) next.delete(pillar);
      else next.add(pillar);
      return next;
    });
  }, []);

  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(new Set());
  const toggleParent = useCallback((categoryId: string) => {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) next.delete(categoryId);
      else next.add(categoryId);
      return next;
    });
  }, []);

  const [scrollX, setScrollX] = useState(0);
  const onScroll = useCallback(
    (e: { nativeEvent: { contentOffset: { x: number } } }) => {
      setScrollX(e.nativeEvent.contentOffset.x);
    },
    [],
  );

  const { width: windowWidth } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState(windowWidth);
  const onContainerLayout = useCallback((e: LayoutChangeEvent) => {
    setContainerWidth(e.nativeEvent.layout.width);
  }, []);
  const availableWidth = containerWidth - SCROLL_PADDING;
  const idealCellWidth = containerWidth > 0 ? (availableWidth - MIN_NAME_WIDTH) / 13 : 0;
  const cellWidth = containerWidth > 0 ? Math.max(MIN_CELL_WIDTH, Math.floor(idealCellWidth)) : MIN_CELL_WIDTH;
  const nameWidth = containerWidth > 0 && cellWidth > MIN_CELL_WIDTH ? availableWidth - cellWidth * 13 : MIN_NAME_WIDTH;

  // ── Pillar-scoped `+` create flow ─────────────────────────────────
  // NOTE: all hooks MUST sit before the early-return branch below so
  // the hook call-count stays stable across renders.
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );
  const create = useYearGridCreate();

  const categories = useCachedQuery(
    api['finance/categories'].listCategories,
    scopeQueryParams,
  ) as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[]; isLeaf: boolean }[] | undefined;

  const categoryTree = useMemo(
    () => flattenCategoryTree(
      (categories ?? []) as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[] }[],
    ),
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

  // Shape month: the month with the most planned categories.
  let shapeTree = grid.byMonth[grid.months[0]];
  let shapeNodes: BudgetTreeNode[] = [];
  let maxCount = 0;
  for (const m of grid.months) {
    const tree = grid.byMonth[m];
    if (!tree) continue;
    const visible = tree.nodes.filter((n) => n.planned !== 0 || n.realized !== 0);
    if (visible.length > maxCount) {
      maxCount = visible.length;
      shapeTree = tree;
      shapeNodes = visible;
    }
  }

  if (shapeNodes.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Body color="subtext">{t('finance.year_grid_empty')}</Body>
      </View>
    );
  }

  const shapeByCategoryId: Record<string, BudgetTreeNode> = {};
  for (const n of shapeNodes) shapeByCategoryId[n.categoryId] = n;

  type SectionRows = {
    pillar: Pillar;
    nodes: { node: BudgetTreeNode; depth: number }[];
  };

  const sections: SectionRows[] = PILLAR_ORDER.map((pillar) => {
    const pillarNodes = shapeNodes.filter((n) => n.pillar === pillar);
    return {
      pillar,
      nodes: buildRowLayout(
        pillarNodes,
        shapeByCategoryId,
        collapsedParents as any,
      ),
    };
  });

  const currentMonthKey = grid.today.slice(0, 7);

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

  return (
    <View style={styles.container} onLayout={onContainerLayout}>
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
              <Caption color="subtext">
                {t('finance.year_grid_title')}
              </Caption>
            </View>
            {sections.map((section) => {
              const expanded = !collapsedPillars.has(section.pillar);
              return (
                <View key={section.pillar}>
                  <Pressable
                    onPress={() => togglePillar(section.pillar)}
                    style={[
                      styles.sectionHeader,
                      {
                        height: SECTION_HEADER_HEIGHT,
                        width: nameWidth,
                        backgroundColor: colors.cardAlt ?? colors.card,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={styles.sectionHeaderInner}>
                      <View
                        style={[
                          styles.sectionDot,
                          { backgroundColor: PILLAR_COLORS[section.pillar] },
                        ]}
                      />
                    <Body
                      style={styles.sectionHeaderText}
                      numberOfLines={1}
                    >
                      {expanded ? '\u25BE' : '\u25B8'} {pillarSectionLabel(section.pillar)}
                    </Body>
                  </View>
                  <Pressable
                    onPress={() => create.openPillarScoped(section.pillar)}
                    hitSlop={8}
                    style={styles.sectionHeaderAdd}
                    accessibilityRole="button"
                    accessibilityLabel={t(
                      `finance.year_grid_add_aria_${section.pillar}`,
                    )}
                  >
                    <Plus
                      size={18}
                      color={PILLAR_COLORS[section.pillar]}
                    />
                  </Pressable>
                  </Pressable>
                  {expanded
                    ? section.nodes.map(({ node, depth }, idx) => {
                        const stripeBg = idx % 2 === 1 ? '#EBE8E0' : colors.card;
                        const isParent = node.childIds.length > 0;
                        const isCollapsed = collapsedParents.has(node.categoryId);

                        let chevron: React.ReactNode = null;
                        let handlePress: (() => void) | undefined;
                        if (isParent) {
                          chevron = isCollapsed ? (
                            <ChevronRight size={16} color={colors.subtext} style={styles.nameCellChevron} />
                          ) : (
                            <ChevronDown size={16} color={colors.subtext} style={styles.nameCellChevron} />
                          );
                          handlePress = () => toggleParent(node.categoryId);
                        }

                        return (
                          <View key={node.categoryId}>
                            <Pressable
                              onPress={handlePress}
                              disabled={!handlePress}
                              style={[
                                styles.nameCell,
                                {
                                  height: CELL_HEIGHT,
                                  width: nameWidth,
                                  borderColor: colors.border,
                                  backgroundColor: stripeBg,
                                },
                              ]}
                            >
                              <View
                                style={[
                                  styles.nameCellColor,
                                  { backgroundColor: node.color ?? PILLAR_COLORS[section.pillar] },
                                ]}
                              />
                              <View style={{ width: depth * 16, flexShrink: 0 }} />
                              <Body
                                numberOfLines={1}
                                style={[
                                  styles.nameCellText,
                                  isParent ? styles.nameCellTextParent : null,
                                ]}
                              >
                                {node.name}
                              </Body>
                              {chevron}
                            </Pressable>
                          </View>
                        );
                      })
                    : null}
                  {expanded ? (
                    <SubtotalRow
                      pillar={section.pillar}
                      grid={grid}
                      collapsedParents={collapsedParents}
                      width={nameWidth}
                    />
                  ) : null}
                </View>
              );
            })}
          </View>

          {/* Right pane: month columns + total */}
          <View style={styles.monthColumns}>
            {/* Month header row */}
            <View style={styles.monthHeaderRow}>
              {grid.months.map((m) => {
                const isCurrent = m === currentMonthKey;
                const qEnd = isQuarterEnd(m);
                return (
                  <View
                    key={m}
                    style={[
                      styles.monthHeaderCell,
                      {
                        width: cellWidth,
                        height: HEADER_HEIGHT,
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                        borderRightWidth: qEnd ? 2.5 : 1,
                      },
                    ]}
                  >
                    {isCurrent ? (
                      <View
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          right: 0,
                          bottom: 0,
                          backgroundColor: colors.primary,
                          opacity: 0.1,
                          pointerEvents: 'none',
                        }}
                      />
                    ) : null}
                    <Caption
                      color={isCurrent ? 'primary' : 'subtext'}
                      align="center"
                      style={isCurrent ? { fontWeight: '700' } : undefined}
                    >
                      {shortMonthLabel(m)}
                    </Caption>
                  </View>
                );
              })}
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
                <Micro align="center">
                  {t('finance.year_grid_year_total')}
                </Micro>
              </View>
            </View>

            {/* Section rows */}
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
                  {expanded
                    ? section.nodes.map(({ node }, idx) => (
                        <PlannedRow
                          key={node.categoryId}
                          node={node}
                          grid={grid}
                          currentMonthKey={currentMonthKey}
                          cellWidth={cellWidth}
                          showDeviation={showDeviation}
                          stripeBg={idx % 2 === 1 ? '#EBE8E0' : undefined}
                        />
                      ))
                    : null}
                  {expanded ? (
                    <PillarSubtotalCells
                      pillar={section.pillar}
                      grid={grid}
                      collapsedParents={collapsedParents}
                      cellWidth={cellWidth}
                      showDeviation={showDeviation}
                    />
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>
      </ScrollView>

      {create.step.kind === 'type' ? (
        <RuleTypePickerModal
          visible
          pillar={create.step.pillar}
          onClose={create.close}
          onPick={create.chooseType}
        />
      ) : null}

      {activeBudgetForm ? (
        <BudgetRuleFormModal
          visible
          onClose={create.close}
          onSuccess={create.close}
          form={activeBudgetForm}
          categories={categoryTree.map((c) => ({ id: c.id, name: c.name, depth: c.depth }))}
        />
      ) : null}

      {activeGoalForm && create.step.kind === 'goal-form' ? (
        <GoalFormModal
          visible
          onClose={create.close}
          onSuccess={create.close}
          form={activeGoalForm}
          initialPillar={
            create.step.pillar === 'savings' || create.step.pillar === 'investment'
              ? create.step.pillar
              : 'savings'
          }
        />
      ) : null}
    </View>
  );
}

// ── Deviation helper ──────────────────────────────────────────────────

type Deviation = 'favorable' | 'unfavorable' | 'onPlan' | 'noData' | 'future';

function getDeviation(
  planned: number,
  actual: number | undefined,
  pillar: Pillar,
  monthKey: string,
  currentMonthKey: string,
): Deviation {
  if (monthKey > currentMonthKey) return 'future';
  const absPlanned = Math.abs(planned);
  const absActual = Math.abs(actual ?? 0);
  if (absPlanned === 0 && absActual === 0) return 'noData';
  if (absActual === absPlanned) return 'onPlan';
  const favorableOnAbove = pillar !== 'expense';
  if (absActual > absPlanned) return favorableOnAbove ? 'favorable' : 'unfavorable';
  return favorableOnAbove ? 'unfavorable' : 'favorable';
}

// ── Deviation Cell ────────────────────────────────────────────────────

function DeviationCell({
  amount,
  deviation,
  width,
  showDeviation,
  stripeBg,
}: {
  amount: number;
  deviation: Deviation;
  width: number;
  height?: number;
  showDeviation: boolean;
  stripeBg?: string;
}) {
  const { colors } = useTheme();
  const isBadge = showDeviation && (deviation === 'favorable' || deviation === 'unfavorable');

  return (
    <View style={[styles.cell, styles.annualTotalCell, { width, height: CELL_HEIGHT, backgroundColor: stripeBg ?? colors.card, borderColor: colors.border }]}>
      {isBadge ? (
        <View style={[styles.badge, { backgroundColor: deviation === 'favorable' ? colors.success + '24' : colors.danger + '1F' }]}>
          <Text style={[styles.deviationArrow, { color: deviation === 'favorable' ? colors.success : colors.danger }]}>
            {deviation === 'favorable' ? '\u2197' : '\u2198'}
          </Text>
          <Body align="center" numberOfLines={1} style={{ color: deviation === 'favorable' ? colors.success : colors.danger, fontWeight: '600', fontVariant: ['tabular-nums'] as any }}>
            {formatCellAmount(amount)}
          </Body>
        </View>
      ) : (
        <Body align="center" color="subtext" numberOfLines={1} style={{ fontVariant: ['tabular-nums'] as any }}>
          {formatCellAmount(amount)}
        </Body>
      )}
    </View>
  );
}

// ── Planned Row ───────────────────────────────────────────────────────

function PlannedRow({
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

  let yearPlanned = 0;
  let yearActual = 0;
  const monthData = grid.months.map((m) => {
    const monthNode = grid.byMonth[m]?.byCategoryId[node.categoryId];
    const planned = monthNode?.planned ?? 0;
    const actual = monthNode?.actualRealized;
    yearPlanned += planned;
    yearActual += actual ?? 0;
    return { monthKey: m, planned, actual };
  });

  return (
    <View style={styles.row}>
      {monthData.map(({ monthKey, planned, actual }) => (
        <EditableBudgetCell
          key={monthKey}
          categoryId={node.categoryId}
          monthKey={monthKey}
          pillar={pillar}
          liveAmount={planned}
          isCurrentMonth={monthKey === currentMonthKey}
          deviation={getDeviation(planned, actual, pillar, monthKey, currentMonthKey)}
          showDeviation={showDeviation}
          stripeBg={stripeBg}
          quarterEnd={isQuarterEnd(monthKey)}
          width={cellWidth}
        />
      ))}
      <DeviationCell
        amount={yearPlanned}
        deviation={getDeviation(yearPlanned, yearActual, pillar, currentMonthKey, currentMonthKey)}
        width={cellWidth}
        showDeviation={showDeviation}
        stripeBg={stripeBg}
      />
    </View>
  );
}

// ── Subtotal Row (name column) ────────────────────────────────────────

function SubtotalRow({
  width,
}: {
  pillar: Pillar;
  grid: BudgetYearGrid;
  collapsedParents: ReadonlySet<string>;
  width: number;
}) {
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

// ── Pillar subtotal cells (right pane) ────────────────────────────────

function PillarSubtotalCells({
  pillar,
  grid,
  collapsedParents,
  cellWidth = DEFAULT_CELL_WIDTH,
  showDeviation,
}: {
  pillar: Pillar;
  grid: BudgetYearGrid;
  collapsedParents: ReadonlySet<string>;
  cellWidth?: number;
  showDeviation: boolean;
}) {
  const { colors } = useTheme();
  const currentMonthKey = grid.today.slice(0, 7);

  const monthData = useMemo(() => {
    return grid.months.map((m) => {
      const tree = grid.byMonth[m];
      if (!tree) return { plannedSum: 0, actualSum: 0 };
      let plannedSum = 0;
      let actualSum = 0;
      const visit = (node: BudgetTreeNode) => {
        if (node.childIds.length > 0) {
          if (collapsedParents.has(node.categoryId)) {
            plannedSum += node.planned;
            actualSum += node.actualRealized ?? 0;
            return;
          }
          for (const childId of node.childIds) {
            const child = tree.byCategoryId[childId];
            if (child) visit(child);
          }
          return;
        }
        plannedSum += node.planned;
        actualSum += node.actualRealized ?? 0;
      };
      for (const n of tree.nodes) {
        if (n.pillar !== pillar) continue;
        const parentId = n.parentId;
        const parentInTree =
          parentId !== undefined && tree.byCategoryId[parentId] !== undefined;
        if (parentInTree) continue;
        visit(n);
      }
      return { plannedSum, actualSum };
    });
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

// ── Subtotal value cell ───────────────────────────────────────────────

function SubtotalValueCell({
  amount,
  deviation,
  width,
  showDeviation,
}: {
  amount: number;
  deviation: Deviation;
  width: number;
  showDeviation: boolean;
}) {
  const { colors } = useTheme();
  const isBadge = showDeviation && (deviation === 'favorable' || deviation === 'unfavorable');

  return (
    <View style={[styles.cell, styles.subtotalCell, { width, height: SUBTOTAL_ROW_HEIGHT, backgroundColor: colors.cardAlt ?? colors.card, borderColor: colors.border }]}>
      {isBadge ? (
        <View style={[styles.badge, styles.badgeSubtotal, { backgroundColor: deviation === 'favorable' ? colors.success + '3D' : colors.danger + '38', borderColor: deviation === 'favorable' ? colors.success + '26' : colors.danger + '26' }]}>
          <Text style={[styles.deviationArrow, { color: deviation === 'favorable' ? colors.success : colors.danger }]}>
            {deviation === 'favorable' ? '\u2197' : '\u2198'}
          </Text>
          <Text numberOfLines={1} style={{ color: deviation === 'favorable' ? colors.success : colors.danger, fontWeight: '700', fontSize: 13, fontVariant: ['tabular-nums'] as any }}>
            {formatCellAmount(amount)}
          </Text>
        </View>
      ) : (
        <Text numberOfLines={1} style={{ color: colors.subtext, fontSize: 13, fontVariant: ['tabular-nums'] as any }}>
          {formatCellAmount(amount)}
        </Text>
      )}
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────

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
  sectionHeader: {
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionHeaderAdd: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeaderInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  sectionHeaderText: {
    fontWeight: '600',
  },
  sectionDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  nameCell: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderRightWidth: 1,
    paddingLeft: 0,
    paddingRight: 8,
  },
  nameCellColor: {
    width: 4,
    height: '70%',
    marginRight: 8,
    borderRadius: 2,
  },
  nameCellText: {
    flex: 1,
  },
  nameCellTextParent: {
    fontWeight: '600',
  },
  nameCellChevron: {
    marginLeft: 6,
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
  cellText: {
    fontVariant: ['tabular-nums'],
  },
  annualTotalCell: {
    borderLeftWidth: 2,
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
