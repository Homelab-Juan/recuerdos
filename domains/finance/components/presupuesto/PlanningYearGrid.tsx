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
const REAL_CELL_HEIGHT = 36;
const HEADER_HEIGHT = 40;
const SECTION_HEADER_HEIGHT = 44;
const SCROLL_PADDING = 0;

const DASH = '\u2014';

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
  showReal: boolean;
};

export function PlanningYearGrid({ year, grid, recurring, showReal }: PlanningYearGridProps) {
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

  // Shape month: the month with the most data nodes.
  let shapeTree = grid.byMonth[grid.months[0]];
  let shapeNodes: BudgetTreeNode[] = [];
  let maxCount = 0;
  for (const m of grid.months) {
    const tree = grid.byMonth[m];
    if (!tree) continue;
    const visible = tree.nodes.filter(
      (n) => n.planned > 0 || n.realized !== 0,
    );
    if (visible.length > maxCount) {
      maxCount = visible.length;
      shapeTree = tree;
      shapeNodes = visible;
    }
  }

  // When showReal is ON, expand shape to include unbudgeted categories + ancestors
  const expandedShapeIds = useMemo(() => {
    if (!showReal || !shapeTree) return null;
    const ids = new Set<string>();
    for (const n of shapeTree.nodes) {
      if (n.planned > 0 || n.realized !== 0) {
        ids.add(n.categoryId);
      }
    }
    const ancestors = new Set(ids);
    for (const n of shapeTree.nodes) {
      if (ids.has(n.categoryId)) {
        let parentId: string | undefined = n.parentId;
        while (parentId) {
          ancestors.add(parentId);
          const parent = shapeTree.byCategoryId[parentId];
          parentId = parent?.parentId;
        }
      }
    }
    return ancestors;
  }, [showReal, shapeTree]);

  // Categories with any planned > 0 across any month
  const hasPlannedAnywhere = useMemo(() => {
    const ids = new Set<string>();
    for (const m of grid.months) {
      const tree = grid.byMonth[m];
      if (!tree) continue;
      for (const n of tree.nodes) {
        if (n.planned > 0) {
          ids.add(n.categoryId);
        }
      }
    }
    return ids;
  }, [grid]);

  // Apply expanded shape if showReal
  if (showReal && expandedShapeIds && shapeTree) {
    shapeNodes = shapeTree.nodes.filter((n) => expandedShapeIds.has(n.categoryId));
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
                            {showReal ? (
                              <View
                                style={[
                                  styles.realNameCell,
                                  {
                                    height: REAL_CELL_HEIGHT,
                                    width: nameWidth,
                                    borderColor: colors.border,
                                    backgroundColor: colors.cardAlt ?? colors.card,
                                  },
                                ]}
                              >
                                <View style={{ width: depth * 16 + 4, flexShrink: 0 }} />
                                <Text
                                  style={[
                                    styles.realNameText,
                                    { color: colors.subtext },
                                  ]}
                                >
                                  (Real)
                                </Text>
                              </View>
                            ) : null}
                          </View>
                        );
                      })
                    : null}
                  {expanded ? (
                    <View>
                      <SubtotalRow
                        pillar={section.pillar}
                        grid={grid}
                        collapsedParents={collapsedParents}
                        width={nameWidth}
                        kind="planned"
                      />
                      {showReal ? (
                        <SubtotalRow
                          pillar={section.pillar}
                          grid={grid}
                          collapsedParents={collapsedParents}
                          width={nameWidth}
                          kind="realized"
                        />
                      ) : null}
                    </View>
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
                        <CategoryRows
                          key={node.categoryId}
                          node={node}
                          grid={grid}
                          currentMonthKey={currentMonthKey}
                          cellWidth={cellWidth}
                          showReal={showReal}
                          hasPlanned={hasPlannedAnywhere.has(node.categoryId)}
                          isParent={node.childIds.length > 0}
                        />
                      ))
                    : null}
                  {expanded ? (
                    <View>
                      <PillarSubtotalCells
                        pillar={section.pillar}
                        grid={grid}
                        collapsedParents={collapsedParents}
                        cellWidth={cellWidth}
                        kind="planned"
                      />
                      {showReal ? (
                        <PillarSubtotalCells
                          pillar={section.pillar}
                          grid={grid}
                          collapsedParents={collapsedParents}
                          cellWidth={cellWidth}
                          kind="realized"
                        />
                      ) : null}
                    </View>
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

// ── CategoryRows wrapper ──────────────────────────────────────────────

function CategoryRows({
  node,
  grid,
  currentMonthKey,
  cellWidth,
  showReal,
  hasPlanned,
  isParent,
}: {
  node: BudgetTreeNode;
  grid: BudgetYearGrid;
  currentMonthKey: string;
  cellWidth: number;
  showReal: boolean;
  hasPlanned: boolean;
  isParent: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View>
      <PlannedRow
        node={node}
        grid={grid}
        currentMonthKey={currentMonthKey}
        cellWidth={cellWidth}
        showDash={!hasPlanned}
        readOnly={!hasPlanned}
      />
      {showReal ? (
        <RealRow
          node={node}
          grid={grid}
          currentMonthKey={currentMonthKey}
          cellWidth={cellWidth}
          isParent={isParent}
        />
      ) : null}
    </View>
  );
}

// ── Planned Row (Row A) ───────────────────────────────────────────────

function PlannedRow({
  node,
  grid,
  currentMonthKey,
  cellWidth,
  showDash,
  readOnly,
}: {
  node: BudgetTreeNode;
  grid: BudgetYearGrid;
  currentMonthKey: string;
  cellWidth: number;
  showDash: boolean;
  readOnly: boolean;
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
        const pillar = (node.pillar ?? 'expense') as Pillar;
        return showDash ? (
          <View
            key={m}
            style={[
              styles.cell,
              styles.dashCell,
              {
                width: cellWidth,
                height: CELL_HEIGHT,
                borderColor: colors.border,
                backgroundColor: colors.card,
              },
            ]}
          >
            <Text
              style={[
                styles.dashCellText,
                { color: colors.subtext },
              ]}
            >
              {DASH}
            </Text>
          </View>
        ) : (
          <EditableBudgetCell
            key={m}
            categoryId={node.categoryId}
            monthKey={m}
            pillar={pillar}
            liveAmount={planned}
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
        {showDash ? (
          <Text style={[styles.dashCellText, { color: colors.subtext }]}>
            {DASH}
          </Text>
        ) : (
          <Body align="center" style={styles.cellText}>
            {formatCellAmount(yearTotal)}
          </Body>
        )}
      </View>
    </View>
  );
}

// ── Real Row (Row B) ──────────────────────────────────────────────────

function RealRow({
  node,
  grid,
  currentMonthKey,
  cellWidth,
  isParent,
}: {
  node: BudgetTreeNode;
  grid: BudgetYearGrid;
  currentMonthKey: string;
  cellWidth: number;
  isParent: boolean;
}) {
  const { colors } = useTheme();
  let yearTotal = 0;
  return (
    <View style={styles.row}>
      {grid.months.map((m) => {
        const monthTree = grid.byMonth[m];
        const monthNode = monthTree?.byCategoryId[node.categoryId];
        const realized = monthNode?.realized ?? 0;
        yearTotal += realized;
        return (
          <View
            key={m}
            style={[
              styles.cell,
              styles.realCell,
              {
                width: cellWidth,
                height: REAL_CELL_HEIGHT,
                borderColor: colors.border,
                backgroundColor: colors.cardAlt ?? colors.card,
              },
            ]}
          >
            <Text
              style={[
                styles.realCellText,
                { color: colors.subtext },
              ]}
            >
              {formatCellAmount(realized)}
            </Text>
          </View>
        );
      })}
      <View
        style={[
          styles.cell,
          styles.realCell,
          {
            width: cellWidth,
            height: REAL_CELL_HEIGHT,
            borderColor: colors.border,
            backgroundColor: colors.cardAlt ?? colors.card,
          },
        ]}
      >
        <Text style={[styles.realCellText, { color: colors.subtext }]}>
          {formatCellAmount(yearTotal)}
        </Text>
      </View>
    </View>
  );
}

// ── Subtotal Row (name column) ────────────────────────────────────────

function SubtotalRow({
  pillar,
  grid,
  collapsedParents,
  width,
  kind,
}: {
  pillar: Pillar;
  grid: BudgetYearGrid;
  collapsedParents: ReadonlySet<string>;
  width: number;
  kind: 'planned' | 'realized';
}) {
  const { colors } = useTheme();
  const label = kind === 'planned'
    ? t('finance.year_grid_subtotal')
    : t('finance.year_grid_subtotal_real');
  return (
    <View
      style={[
        styles.subtotalName,
        {
          height: kind === 'realized' ? REAL_CELL_HEIGHT : SUBTOTAL_ROW_HEIGHT,
          width,
          backgroundColor: colors.cardAlt ?? colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <Micro style={kind === 'realized' ? styles.subtotalRealLabel : undefined}>
        {label}
      </Micro>
    </View>
  );
}

// ── Pillar subtotal cells (right pane) ────────────────────────────────

function PillarSubtotalCells({
  pillar,
  grid,
  collapsedParents,
  cellWidth = DEFAULT_CELL_WIDTH,
  kind,
}: {
  pillar: Pillar;
  grid: BudgetYearGrid;
  collapsedParents: ReadonlySet<string>;
  cellWidth?: number;
  kind: 'planned' | 'realized';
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
            sum += node[kind];
            return;
          }
          for (const childId of node.childIds) {
            const child = tree.byCategoryId[childId];
            if (child) visit(child);
          }
          return;
        }
        sum += node[kind];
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
  }, [grid, pillar, collapsedParents, kind]);
  const yearTotal = useMemo(
    () => monthSums.reduce((acc, v) => acc + v, 0),
    [monthSums],
  );

  const isReal = kind === 'realized';
  const cellHeight = isReal ? REAL_CELL_HEIGHT : SUBTOTAL_ROW_HEIGHT;

  return (
    <View style={styles.row}>
      {monthSums.map((sum, i) => (
        <View
          key={grid.months[i]}
          style={[
            styles.cell,
            styles.subtotalCell,
            isReal ? styles.realCell : null,
            {
              width: cellWidth,
              height: cellHeight,
              borderColor: colors.border,
              backgroundColor: isReal
                ? (colors.cardAlt ?? colors.card)
                : (colors.cardAlt ?? colors.card),
            },
          ]}
        >
          <Text
            style={[
              isReal ? styles.realCellText : undefined,
              { color: isReal ? colors.subtext : colors.text, fontVariant: ['tabular-nums'] as any, textAlign: 'center' },
            ]}
          >
            {formatCellAmount(sum)}
          </Text>
        </View>
      ))}
      <View
        style={[
          styles.cell,
          styles.subtotalCell,
          isReal ? styles.realCell : null,
          {
            width: cellWidth,
            height: cellHeight,
            borderColor: colors.border,
            backgroundColor: isReal
              ? (colors.cardAlt ?? colors.card)
              : (colors.cardAlt ?? colors.card),
          },
        ]}
      >
        <Text
          style={[
            isReal ? styles.realCellText : undefined,
            { color: isReal ? colors.subtext : colors.text, fontVariant: ['tabular-nums'] as any, textAlign: 'center' },
          ]}
        >
          {formatCellAmount(yearTotal)}
        </Text>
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
  dashCell: {},
  dashCellText: {
    fontStyle: 'italic',
    fontVariant: ['tabular-nums'],
    fontSize: 14,
  },
  realCell: {
    borderTopWidth: 0,
  },
  realCellText: {
    fontStyle: 'italic',
    fontVariant: ['tabular-nums'],
    fontSize: 13,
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
  subtotalRealLabel: {
    fontStyle: 'italic',
  },
  subtotalCell: {
    borderTopWidth: 0,
  },
  realNameCell: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderRightWidth: 1,
    paddingLeft: 0,
    paddingRight: 8,
  },
  realNameText: {
    fontStyle: 'italic',
    fontSize: 13,
  },
});
