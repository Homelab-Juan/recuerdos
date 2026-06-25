import { useCallback, useMemo, useState } from 'react';
import {
  LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { t } from '@/i18n';
import { Body, Caption, Micro } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';
import type { BudgetYearGrid } from '../../hooks/useBudgetYearGrid';
import type { RecurringYearGrid } from '../../hooks/useRecurringYearGrid';
import { formatCellAmount, formatFinanceMonthLabel } from '../../utils';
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
const SCROLL_PADDING = 0; // inner ScrollView contentContainerStyle has no padding

function shortMonthLabel(monthKey: string): string {
  return formatFinanceMonthLabel(monthKey, 'short');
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
};

export function PlanningYearGrid({ year, grid, recurring }: PlanningYearGridProps) {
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

  const [collapsedParents, setCollapsedParents] = useState<
    Set<string>
  >(new Set());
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

  // Shape month: the month with the most non-container nodes.
  let shapeNodes: BudgetTreeNode[] = [];
  for (const m of grid.months) {
    const tree = grid.byMonth[m];
    if (!tree) continue;
    const visible = tree.nodes.filter(
      (n) => n.planned > 0 || n.realized !== 0,
    );
    if (visible.length > shapeNodes.length) {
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
  }).filter((s) => s.nodes.length > 0);

  const currentMonthKey = grid.today.slice(0, 7);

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
                  </Pressable>
                  {expanded
                    ? section.nodes.map(({ node, depth }) => {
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
                          <Pressable
                            key={node.categoryId}
                            onPress={handlePress}
                            disabled={!handlePress}
                            style={[
                              styles.nameCell,
                              {
                                height: CELL_HEIGHT,
                                width: nameWidth,
                                borderColor: colors.border,
                                backgroundColor: colors.card,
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
                        );
                      })
                    : null}
                  {expanded ? (
                    <SubtotalRow pillar={section.pillar} grid={grid} collapsedParents={collapsedParents} width={nameWidth} />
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
                return (
                  <View
                    key={m}
                    style={[
                      styles.monthHeaderCell,
                      {
                        width: cellWidth,
                        height: HEADER_HEIGHT,
                        backgroundColor: colors.card,
                        borderColor: isCurrent ? colors.primary : colors.border,
                        borderLeftWidth: isCurrent ? 2 : 1,
                        borderRightWidth: isCurrent ? 2 : 1,
                      },
                    ]}
                  >
                    <Caption
                      color={isCurrent ? 'primary' : 'subtext'}
                      align="center"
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
                    ? section.nodes.map(({ node }) => (
                        <CategoryRow
                          key={node.categoryId}
                          node={node}
                          grid={grid}
                          recurring={recurring}
                          currentMonthKey={currentMonthKey}
                          cellWidth={cellWidth}
                        />
                      ))
                    : null}
                  {expanded ? (
                    <PillarSubtotalCells pillar={section.pillar} grid={grid} collapsedParents={collapsedParents} cellWidth={cellWidth} />
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function CategoryRow({
  node,
  grid,
  recurring,
  currentMonthKey,
  cellWidth = DEFAULT_CELL_WIDTH,
}: {
  node: BudgetTreeNode;
  grid: BudgetYearGrid;
  recurring: RecurringYearGrid | undefined;
  currentMonthKey: string;
  cellWidth?: number;
}) {
  const { colors } = useTheme();
  let yearTotal = 0;
  return (
    <View style={styles.row}>
      {grid.months.map((m) => {
        const monthTree = grid.byMonth[m];
        const monthNode = monthTree?.byCategoryId[node.categoryId];
        const planned = monthNode?.planned ?? 0;
        yearTotal += planned;
        const isCurrent = m === currentMonthKey;
        const recurringAmount =
          recurring?.byCategoryMonth[node.categoryId]?.[m] ?? 0;
        const pillar = (node.pillar ?? 'expense') as Pillar;
        return (
          <EditableBudgetCell
            key={m}
            categoryId={node.categoryId}
            monthKey={m}
            pillar={pillar}
            liveAmount={planned}
            recurringAmount={recurringAmount}
            isCurrent={isCurrent}
            width={cellWidth}
          />
        );
      })}
      <View
        style={[
          styles.cell,
          {
            width: cellWidth,
            height: CELL_HEIGHT,
            borderColor: colors.border,
            backgroundColor: colors.card,
          },
        ]}
      >
        <Body align="center" style={styles.cellText}>
          {formatCellAmount(yearTotal)}
        </Body>
      </View>
    </View>
  );
}

function SubtotalRow({
  pillar,
  grid,
  collapsedParents,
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

function PillarSubtotalCells({
  pillar,
  grid,
  collapsedParents,
  cellWidth = DEFAULT_CELL_WIDTH,
}: {
  pillar: Pillar;
  grid: BudgetYearGrid;
  collapsedParents: ReadonlySet<string>;
  cellWidth?: number;
}) {
  const { colors } = useTheme();
  const monthSums = useMemo(() => {
    return grid.months.map((m) => {
      const tree = grid.byMonth[m];
      if (!tree) return 0;
      let sum = 0;
      const visit = (node: BudgetTreeNode) => {
        const isParent = node.childIds.length > 0;
        if (isParent) {
          if (collapsedParents.has(node.categoryId)) {
            sum += node.planned;
            return;
          }
          for (const childId of node.childIds) {
            const child = tree.byCategoryId[childId];
            if (child) visit(child);
          }
          return;
        }
        sum += node.planned;
      };
      for (const n of tree.nodes) {
        if (n.pillar !== pillar) continue;
        const parentId = n.parentId;
        const parentInTree =
          parentId !== undefined && tree.byCategoryId[parentId] !== undefined;
        if (parentInTree) continue;
        visit(n);
      }
      return sum;
    });
  }, [grid, pillar, collapsedParents]);
  const yearTotal = useMemo(
    () => monthSums.reduce((acc, v) => acc + v, 0),
    [monthSums],
  );

  return (
    <View style={styles.row}>
      {monthSums.map((sum, i) => (
        <View
          key={grid.months[i]}
          style={[
            styles.cell,
            styles.subtotalCell,
            {
              width: cellWidth,
              height: SUBTOTAL_ROW_HEIGHT,
              borderColor: colors.border,
              backgroundColor: colors.cardAlt ?? colors.card,
            },
          ]}
        >
          <Micro align="center">{formatCellAmount(sum)}</Micro>
        </View>
      ))}
      <View
        style={[
          styles.cell,
          styles.subtotalCell,
          {
            width: cellWidth,
            height: SUBTOTAL_ROW_HEIGHT,
            borderColor: colors.border,
            backgroundColor: colors.cardAlt ?? colors.card,
          },
        ]}
      >
        <Micro align="center">{formatCellAmount(yearTotal)}</Micro>
      </View>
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
  sectionHeader: {
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
