// ── Year Budget Grid View ───────────────────────────────────────────────────
//
// Spreadsheet-style view: months as columns, categories as rows,
// grouped by pillar. Read-only in Phase 1 — Phase 4a adds the
// inline cell edit.
//
// Layout:
//   - Two-pane horizontal scroll: the left column is the sticky
//     category-name column; the right pane is the 12 month
//     columns plus a year-total column. On web the right pane
//     has a native horizontal scrollbar.
//   - Sections: one per pillar in canonical order (income,
//     expense, savings, investment). Each section has a
//     header with chevron and a subtotal row.
//   - Cell rendering: budgeted amount (top) + recurring
//     reference sub-line (Phase 2). Phase 1 shows just the
//     budgeted amount.
//   - Empty/zero values are rendered as "—" (muted), NOT as
//     "0,00 €". Same em-dash convention as `PillarCardsView`.
//   - Current-month column is highlighted via a 2px border
//     using --color-primary.

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { ChevronRight, Plus } from 'lucide-react-native';

import { t } from '@/i18n';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api, type Id } from '@/lib/convex/queries';
import { Body, Caption, Micro } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';
import { useBudgetYearGrid } from '../../hooks/useBudgetYearGrid';
import { useFinanceLoansSummary } from '../../hooks/useFinanceLoansSummary';
import { useRecurringYearGrid } from '../../hooks/useRecurringYearGrid';
import { useYearGridCreate } from '../../hooks/useYearGridCreate';
import { useFinanceScope } from '../../hooks/useFinanceScope';
import { useBudgetRuleForm } from '../../hooks/useBudgetRuleForm';
import { useGoalForm } from '../../hooks/useGoalForm';
import { formatCellAmount, flattenCategoryTree, formatFinanceMonthLabel } from '../../utils';
import { BudgetRuleFormModal } from '../create/BudgetRuleFormModal';
import { GoalFormModal } from '../create/GoalFormModal';
import { RuleTypePickerModal } from '../create/RuleTypePickerModal';
import { EditableBudgetCell } from './EditableBudgetCell';
import { PILLAR_COLORS, PILLAR_ORDER, type Pillar } from './pillarColors';
import { SummaryBlock } from './SummaryBlock';

const CELL_WIDTH = 86;
const NAME_COLUMN_WIDTH = 200;
const SUBTOTAL_ROW_HEIGHT = 36;
const CELL_HEIGHT = 44;
const HEADER_HEIGHT = 40;
const SECTION_HEADER_HEIGHT = 44;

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

function chevronIcon(expanded: boolean): string {
  return expanded ? '▾' : '▸';
}

type SectionRows = {
  pillar: Pillar;
  nodes: BudgetTreeNode[];
};

export type YearGridViewProps = {
  /** Optional year override; defaults to current year. */
  year?: number;
  /**
   * Optional callback fired when the user taps a category's
   * name cell in the left column. The parent uses this to
   * open the `BudgetRuleFormModal` in edit mode for the
   * rule attached to that category. Categories with no
   * rule (no `listBudgetRules` row for the category) are
   * not clickable — the chevron is hidden too. Matches the
   * `onEditBudget` prop already exposed by `BubbleCanvas`
   * and `PillarListView`.
   */
  onEditCategory?: (categoryId: Id<'finance_categories'>) => void;
};

export function YearGridView({ year: yearArg, onEditCategory }: YearGridViewProps) {
  const { colors } = useTheme();
  // The year selector is local state; defaults to the
  // current year. Stays in sync with `yearArg` if a
  // parent ever drives the year explicitly (e.g. a
  // future "compare with last year" feature).
  const [year, setYear] = useState<number>(yearArg ?? new Date().getFullYear());
  useEffect(() => {
    if (yearArg !== undefined) setYear(yearArg);
  }, [yearArg]);

  const { grid, isLoading } = useBudgetYearGrid(year);
  const { recurring } = useRecurringYearGrid(year);
  const { loans } = useFinanceLoansSummary(year);

  // Resolve the list of budget rules so each category name
  // cell knows whether it has a rule to edit. We only need
  // the category IDs (the parent looks up the actual ruleId
  // from its own `allRules` query when the click fires).
  // `listBudgetRules` already merges own + shared rows, so
  // the grantee can also click into a shared rule (which
  // `useEditBudgetRuleForm` can load thanks to the recent
  // `getRuleById` share-cascade fix).
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );
  const allRules = useCachedQuery(
    api['finance/budgetRules'].listBudgetRules,
    scopeQueryParams,
  ) as { categoryId: Id<'finance_categories'> }[] | undefined;
  const categoriesWithRules = useMemo(() => {
    const set = new Set<Id<'finance_categories'>>();
    for (const r of allRules ?? []) set.add(r.categoryId);
    return set;
  }, [allRules]);

  const [collapsed, setCollapsed] = useState<Set<Pillar>>(new Set());
  const togglePillar = useCallback((pillar: Pillar) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(pillar)) next.delete(pillar);
      else next.add(pillar);
      return next;
    });
  }, []);

  // Pillar-scoped `+` create flow. Phase 7a: the `+`
  // icons in the section headers call
  // `create.openPillarScoped(pillar)`. Phase 7b renders
  // the form modals pre-scoped to that pillar.
  const create = useYearGridCreate();

  // Categories list for the form modal. Subscribed
  // here (rather than via a `useFinanceCategories` hook)
  // to match the pattern in `PresupuestoScreen` and
  // `GlobalCreateFab`. The form receives a flat list
  // (depth-first) so the picker can indent subcategories.
  // `scopeQueryParams` is also reused by the
  // `listBudgetRules` query above for the name-cell
  // clickability lookup.
  const categories = useCachedQuery(
    api['finance/categories'].listCategories,
    scopeQueryParams,
  ) as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[]; isLeaf: boolean }[] | undefined;
  const categoryTree = useMemo(
    () =>
      flattenCategoryTree(
        (categories ?? []) as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[] }[],
      ),
    [categories],
  );

  // First leaf category is the default for new rules
  // (same convention as `GlobalCreateFab`).
  const firstLeafId = useMemo(
    () => (categories ?? []).find((c) => c.isLeaf)?.id,
    [categories],
  );

  // All form hooks are constructed unconditionally so
  // React's hook order is stable. The unused ones are
  // simply not rendered.
  const incomeForm = useBudgetRuleForm('income', firstLeafId);
  const expenseForm = useBudgetRuleForm('expense', firstLeafId);
  const savingsForm = useBudgetRuleForm('savings', firstLeafId);
  const investmentForm = useBudgetRuleForm('investment', firstLeafId);
  const goalSavingsForm = useGoalForm('savings');
  const goalInvestmentForm = useGoalForm('investment');

  // Pick the active form (and goal form) from the
  // current step. `null` means no form is active.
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

  const goPrevYear = useCallback(() => setYear((y) => y - 1), []);
  const goNextYear = useCallback(() => setYear((y) => y + 1), []);

  // Phase 5: track horizontal scroll position so the
  // sticky left column gets a subtle shadow when the user
  // has scrolled right (visual cue that there's more
  // content to the right). The `onScroll` callback is
  // fired only on web for non-`Animated` ScrollViews, so
  // this is a web-only effect; mobile has no horizontal
  // scroll on this view (single column on narrow screens).
  const [scrollX, setScrollX] = useState(0);
  const onScroll = useCallback(
    (e: { nativeEvent: { contentOffset: { x: number } } }) => {
      setScrollX(e.nativeEvent.contentOffset.x);
    },
    [],
  );

  // Phase 4b: focused cell state for keyboard navigation.
  // Cells are addressed by (row=categoryId, col=monthKey).
  // Move within the visible (non-collapsed) category list.
  const [focusedCell, setFocusedCell] = useState<{ row: string; col: string } | null>(null);
  // For "Enter on a focused cell opens edit mode": the cell
  // flips to edit mode via local state, so the parent's
  // focused cell flag is unchanged. We just expose a
  // `onEnter` to the row that triggers a re-render via a
  // counter — the cell's local `isEditing` opens.
  const [, setEnterTick] = useState(0);
  const onEnter = useCallback((cell: { row: string; col: string }) => {
    setFocusedCell(cell);
    setEnterTick((t) => t + 1);
  }, []);

  // Visible row order across all expanded sections. Used by
  // the up/down handlers to walk the (row, col) grid.
  const visibleRowOrder = useMemo(() => {
    // We only build this after grid loads. If the grid is
    // still loading, return [] and the handlers are no-ops.
    if (!grid) return [];
    const months = grid.months;
    const firstMonthWithData = months.find((m) => {
      const t = grid.byMonth[m];
      return t && t.nodes.filter((n) => !n.isContainer).length > 0;
    });
    if (!firstMonthWithData) return [];
    const visible = grid.byMonth[firstMonthWithData].nodes.filter(
      (n) => !n.isContainer,
    );
    return PILLAR_ORDER
      .map((pillar) => visible.filter((n) => n.pillar === pillar).map((n) => n.categoryId))
      .flat();
  }, [grid]);

  const onMove = useCallback(
    (
      direction: 'left' | 'right' | 'up' | 'down',
      from: { row: string; col: string },
    ) => {
      if (!grid) return;
      if (direction === 'left' || direction === 'right') {
        const idx = grid.months.indexOf(from.col);
        const next = direction === 'left' ? idx - 1 : idx + 1;
        if (next < 0 || next >= grid.months.length) return;
        setFocusedCell({ row: from.row, col: grid.months[next] });
        return;
      }
      // up/down: walk the visible row order
      const rowIdx = visibleRowOrder.indexOf(from.row);
      if (rowIdx < 0) return;
      const nextRow = direction === 'up' ? rowIdx - 1 : rowIdx + 1;
      if (nextRow < 0 || nextRow >= visibleRowOrder.length) return;
      setFocusedCell({
        row: visibleRowOrder[nextRow],
        col: from.col,
      });
    },
    [grid, visibleRowOrder],
  );

  // Loading: render a muted placeholder grid. The codebase has
  // no `Skeleton` primitive; the "Cargando..." text is the
  // closest existing pattern. For the year grid, a centered
  // muted message reads as a real loading state and matches
  // the "low-noise empty" rule.
  if (isLoading || !grid) {
    return (
      <View style={styles.loadingContainer}>
        <Body color="subtext">{t('finance.year_grid_loading')}</Body>
      </View>
    );
  }

  // Pick the first month that has any non-container data as
  // the "shape source" — i.e. the month whose category list
  // we'll use to build the row layout. We walk all 12 months
  // and pick the one with the most non-container categories.
  // If the user has no data at all, fall back to a "—"
  // empty state.
  let shapeMonthKey: string | null = null;
  let shapeNodes: BudgetTreeNode[] = [];
  for (const m of grid.months) {
    const tree = grid.byMonth[m];
    if (!tree) continue;
    const visible = tree.nodes.filter((n) => !n.isContainer);
    if (visible.length > shapeNodes.length) {
      shapeNodes = visible;
      shapeMonthKey = m;
    }
  }

  if (shapeNodes.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Body color="subtext">{t('finance.year_grid_empty')}</Body>
      </View>
    );
  }

  // Group the shape nodes by pillar. The pillar is on the
  // node (engine-derived). The section order is the canonical
  // pillar order; we skip empty sections.
  const sections: SectionRows[] = PILLAR_ORDER
    .map((pillar) => ({
      pillar,
      nodes: shapeNodes.filter((n) => n.pillar === pillar),
    }))
    .filter((s) => s.nodes.length > 0);

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.yearSelector,
          { borderColor: colors.border, backgroundColor: colors.card },
        ]}
      >
        <Pressable
          onPress={goPrevYear}
          style={styles.yearArrow}
          accessibilityLabel={t('finance.year_grid_year_picker_label')}
        >
          <Body color="subtext" style={styles.yearArrowText}>
            {'\u2039'}
          </Body>
        </Pressable>
        <View style={styles.yearLabelContainer}>
          <Body style={styles.yearLabel}>{year}</Body>
        </View>
        <Pressable
          onPress={goNextYear}
          style={styles.yearArrow}
          accessibilityLabel={t('finance.year_grid_year_picker_label')}
        >
          <Body color="subtext" style={styles.yearArrowText}>
            {'\u203A'}
          </Body>
        </Pressable>
      </View>
      <SummaryBlock grid={grid} loans={loans} />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={styles.matrix}>
          {/* Sticky left column: category name + year-total header.
              A subtle right-edge shadow appears when the user
              has scrolled right, indicating more content to
              the right. */}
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
                  width: NAME_COLUMN_WIDTH,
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
              const expanded = !collapsed.has(section.pillar);
              return (
                <View key={section.pillar}>
                  <Pressable
                    onPress={() => togglePillar(section.pillar)}
                    style={[
                      styles.sectionHeader,
                      {
                        height: SECTION_HEADER_HEIGHT,
                        width: NAME_COLUMN_WIDTH,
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
                        {chevronIcon(expanded)} {pillarSectionLabel(section.pillar)}
                      </Body>
                    </View>
                    {/* Pillar-scoped `+` entry point. Nested
                        Pressable: the inner one captures the
                        tap so toggling collapse doesn't fire
                        when the user means to add a budget. */}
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
                    ? section.nodes.map((node) => {
                        // The frontend mirror of BudgetTreeNode
                        // types `categoryId` as `string`; the
                        // Set expects the branded Id. Cast at the
                        // call site (same convention the cell
                        // editor uses for the rule mutation).
                        const hasRule = categoriesWithRules.has(
                          node.categoryId as Id<'finance_categories'>,
                        );
                        // Only render the click affordance
                        // (chevron + Pressable) when there's a
                        // rule to edit. Categories with no rule
                        // stay as a plain name cell — there's
                        // nothing to open, and the `+` icon in
                        // the section header is the entry
                        // point for creating one.
                        const editable = hasRule && onEditCategory !== undefined;
                        const handlePress = editable
                          ? () =>
                              onEditCategory!(
                                node.categoryId as Id<'finance_categories'>,
                              )
                          : undefined;
                        return (
                          <Pressable
                            key={node.categoryId}
                            onPress={handlePress}
                            disabled={!editable}
                            accessibilityRole={editable ? 'button' : undefined}
                            accessibilityLabel={
                              editable
                                ? t('finance.year_grid_edit_rule_a11y')
                                    .replace('{category}', node.name)
                                : undefined
                            }
                            style={[
                              styles.nameCell,
                              {
                                height: CELL_HEIGHT,
                                width: NAME_COLUMN_WIDTH,
                                borderColor: colors.border,
                                backgroundColor: colors.card,
                              },
                              editable ? styles.nameCellClickable : null,
                            ]}
                          >
                            <View
                              style={[
                                styles.nameCellColor,
                                { backgroundColor: node.color ?? PILLAR_COLORS[section.pillar] },
                              ]}
                            />
                            <Body
                              numberOfLines={1}
                              style={styles.nameCellText}
                            >
                              {node.name}
                            </Body>
                            {editable ? (
                              <ChevronRight
                                size={16}
                                color={colors.subtext}
                                style={styles.nameCellChevron}
                              />
                            ) : null}
                          </Pressable>
                        );
                      })
                    : null}
                  {expanded ? (
                    <SubtotalRow
                      pillar={section.pillar}
                      grid={grid}
                      width={NAME_COLUMN_WIDTH}
                    />
                  ) : null}
                </View>
              );
            })}
          </View>

          {/* Right pane: 12 month columns + year-total column. Each
              month is a vertical column of cells. */}
          <View style={styles.monthColumns}>
            {/* Month header row */}
            <View style={styles.monthHeaderRow}>
              {grid.months.map((m) => {
                const isCurrent = m === grid.today.slice(0, 7);
                return (
                  <View
                    key={m}
                    style={[
                      styles.monthHeaderCell,
                      {
                        width: CELL_WIDTH,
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
                    width: CELL_WIDTH,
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

            {/* Section rows: each section is (header, rows, subtotal) */}
            {sections.map((section) => {
              const expanded = !collapsed.has(section.pillar);
              return (
                <View key={section.pillar}>
                  {/* Section header row spanning the month columns */}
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
                    ? section.nodes.map((node) => (
                        <CategoryRow
                          key={node.categoryId}
                          node={node}
                          grid={grid}
                          recurring={recurring}
                          currentMonthKey={grid.today.slice(0, 7)}
                          focusedCell={focusedCell}
                          onMove={onMove}
                          onEnter={onEnter}
                        />
                      ))
                    : null}
                  {expanded ? (
                    <SubtotalCells pillar={section.pillar} grid={grid} />
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>
      </ScrollView>

      {/* ── Pillar-scoped `+` create modals (Phase 7b) ──
          Mounted unconditionally so the Sheet's
          internal animation runs cleanly. Visibility is
          driven by `create.step.kind`. On success the
          form closes, the year query re-runs (Convex
          live subscription), and the new rule appears
          in the appropriate section. */}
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
          // `step.pillar` is `Pillar` at the type level,
          // but the goal step only exists for
          // savings/investment (the reducer enforces this).
          // Narrow explicitly to satisfy the modal's
          // narrower prop type.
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

function CategoryRow({
  node,
  grid,
  recurring,
  currentMonthKey,
  focusedCell,
  onMove,
  onEnter,
}: {
  node: BudgetTreeNode;
  grid: NonNullable<ReturnType<typeof useBudgetYearGrid>['grid']>;
  recurring: NonNullable<ReturnType<typeof useRecurringYearGrid>['recurring']> | undefined;
  currentMonthKey: string;
  focusedCell: { row: string; col: string } | null;
  onMove: (direction: 'left' | 'right' | 'up' | 'down', from: { row: string; col: string }) => void;
  onEnter: (cell: { row: string; col: string }) => void;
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
        const cellKey = { row: node.categoryId, col: m };
        return (
          <EditableBudgetCell
            key={m}
            categoryId={node.categoryId}
            monthKey={m}
            pillar={pillar}
            liveAmount={planned}
            recurringAmount={recurringAmount}
            isCurrent={isCurrent}
            isFocused={
              focusedCell?.row === cellKey.row && focusedCell?.col === cellKey.col
            }
            onMove={(direction) => onMove(direction, cellKey)}
            onEnter={() => onEnter(cellKey)}
          />
        );
      })}
      <View
        style={[
          styles.cell,
          {
            width: CELL_WIDTH,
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
  width,
}: {
  pillar: Pillar;
  grid: NonNullable<ReturnType<typeof useBudgetYearGrid>['grid']>;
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

function SubtotalCells({
  pillar,
  grid,
}: {
  pillar: Pillar;
  grid: NonNullable<ReturnType<typeof useBudgetYearGrid>['grid']>;
}) {
  const { colors } = useTheme();
  // Sum the section's planned across all categories in each
  // month. We use the same `byCategoryId` lookup as the
  // section, so the subtotal matches the row totals by
  // construction. Read the year tree per-month; for each
  // month, sum `planned` over the visible non-container
  // nodes whose pillar matches.
  const monthSums = useMemo(() => {
    return grid.months.map((m) => {
      const tree = grid.byMonth[m];
      if (!tree) return 0;
      let sum = 0;
      for (const n of tree.nodes) {
        if (n.isContainer) continue;
        if (n.pillar === pillar) sum += n.planned;
      }
      return sum;
    });
  }, [grid, pillar]);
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
              width: CELL_WIDTH,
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
            width: CELL_WIDTH,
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
    paddingHorizontal: 4,
  },
  yearSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 12,
  },
  yearArrow: {
    width: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  yearArrowText: {
    fontWeight: '700',
    fontSize: 18,
  },
  yearLabelContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  yearLabel: {
    fontWeight: '700',
    fontSize: 16,
  },
  matrix: {
    flexDirection: 'row',
  },
  loadingContainer: {
    paddingVertical: 60,
    alignItems: 'center',
    justifyContent: 'center',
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
  sectionHeaderAdd: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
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
  nameCellClickable: {
    // Subtle hover-like tint for the clickable variant. The
    // base `nameCell` already has the card background; the
    // pressable wrapper applies this on web via :hover and on
    // mobile via the active opacity from Pressable.
    opacity: 1,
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

// (Kept for the type re-export expected by useBudgetYearGrid.)
export type { SectionRows };
