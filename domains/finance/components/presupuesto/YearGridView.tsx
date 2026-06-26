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
import { ChevronDown, ChevronRight, Plus } from 'lucide-react-native';

import { t } from '@/i18n';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api, type Id } from '@/lib/convex/queries';
import { Body, Caption, Micro } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';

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
import { buildRowLayout } from './yearGridLayout';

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
  // Depth-first-ordered rows for this pillar. Each row carries
  // the node plus its visual depth (0 = pillar-root, 1+ =
  // nested under a parent). Parents and leaves are interleaved
  // so the table reads as a tree, with children indented under
  // their parent. Collapsed parents appear with no descendants
  // — the parent row itself stays in the list and shows the
  // aggregated value.
  nodes: Array<{ node: BudgetTreeNode; depth: number }>;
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
  /**
   * Optional callback fired when the user taps the Pencil
   * icon in a cell that has a one_month override. The year
   * grid looks up the specific one_month rule for that
   * (category, month) and passes its `ruleId` to the
   * parent. The parent opens the `BudgetRuleFormModal` in
   * edit mode for that exact rule — different from the
   * cell click, which opens the inline cell editor for
   * quick amount tweaks. The Pencil is the direct path to
   * the full rule form (with the Eliminar button for the
   * override).
   */
  onEditOneMonth?: (ruleId: Id<'finance_budget_rules'>) => void;
};

export function YearGridView({
  year: yearArg,
  onEditCategory,
  onEditOneMonth,
}: YearGridViewProps) {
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

  // Resolve the list of budget rules. Used for two things:
  //   1. The name cell's clickability check — categories
  //      with at least one rule get a ChevronRight that
  //      opens the edit modal.
  //   2. The per-(category, month) one_month detection
  //      that drives the Pencil icon in each data cell.
  //      Inferring "has one_month" from the engine's
  //      `planned` vs the `recurring` projection is fragile
  //      (the two queries can briefly disagree during
  //      refetch), so we look it up directly from the rule
  //      list: a `kind: "one_month"` rule with the matching
  //      `monthKey` is a per-month override for that cell.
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
  ) as
    | {
        ruleId: Id<'finance_budget_rules'>;
        categoryId: Id<'finance_categories'>;
        kind: 'fixed' | 'goal' | 'one_month';
        monthKey?: string;
      }[]
    | undefined;
  const categoriesWithRules = useMemo(() => {
    const set = new Set<Id<'finance_categories'>>();
    for (const r of allRules ?? []) set.add(r.categoryId);
    return set;
  }, [allRules]);
  // (categoryId, monthKey) → true if a one_month rule is
  // active for that cell. The Pencil icon in the data cell
  // renders only for these cells.
  const oneMonthByCategoryMonth = useMemo(() => {
    const map = new Map<Id<'finance_categories'>, Set<string>>();
    for (const r of allRules ?? []) {
      if (r.kind !== 'one_month' || !r.monthKey) continue;
      let set = map.get(r.categoryId);
      if (!set) {
        set = new Set();
        map.set(r.categoryId, set);
      }
      set.add(r.monthKey);
    }
    return map;
  }, [allRules]);
  // (categoryId, monthKey) → ruleId for the one_month rule.
  // The Pencil's onPress uses this to open the full Editar
  // modal for the specific override (with the Eliminar
  // button) instead of the inline cell editor. The map is
  // separate from the boolean one above so a single Pencil
  // can resolve to the exact ruleId to pass up to the
  // parent's modal.
  const oneMonthRuleIdByCategoryMonth = useMemo(() => {
    const map = new Map<
      Id<'finance_categories'>,
      Map<string, Id<'finance_budget_rules'>>
    >();
    for (const r of allRules ?? []) {
      if (r.kind !== 'one_month' || !r.monthKey) continue;
      let inner = map.get(r.categoryId);
      if (!inner) {
        inner = new Map();
        map.set(r.categoryId, inner);
      }
      inner.set(r.monthKey, r.ruleId);
    }
    return map;
  }, [allRules]);
  const handlePencilEdit = useCallback(
    (categoryId: Id<'finance_categories'>, monthKey: string) => {
      const ruleId = oneMonthRuleIdByCategoryMonth
        .get(categoryId)
        ?.get(monthKey);
      if (ruleId && onEditOneMonth) onEditOneMonth(ruleId);
    },
    [oneMonthRuleIdByCategoryMonth, onEditOneMonth],
  );

  const [collapsed, setCollapsed] = useState<Set<Pillar>>(new Set());
  const togglePillar = useCallback((pillar: Pillar) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(pillar)) next.delete(pillar);
      else next.add(pillar);
      return next;
    });
  }, []);

  // Per-parent disclosure state for the hierarchical view. A
  // parent whose id is in this set has its children hidden
  // (the parent itself stays visible — its row shows the
  // aggregated value across all descendants). Default is
  // empty (everything expanded). Local to the view, not
  // persisted — the user re-expands on each visit.
  const [collapsedParents, setCollapsedParents] = useState<
    Set<Id<'finance_categories'>>
  >(new Set());
  const toggleParent = useCallback(
    (categoryId: Id<'finance_categories'>) => {
      setCollapsedParents((prev) => {
        const next = new Set(prev);
        if (next.has(categoryId)) next.delete(categoryId);
        else next.add(categoryId);
        return next;
      });
    },
    [],
  );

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
  // the up/down handlers to walk the (row, col) grid. The
  // order matches the rendered depth-first layout: pillars
  // in canonical order, then per-pillar depth-first with
  // children of collapsed parents skipped. Tied to the same
  // shape month the row layout uses so the keyboard order
  // stays in sync with what the user sees on screen.
  const visibleRowOrder = useMemo(() => {
    if (!grid) return [];
    const months = grid.months;
    const firstMonthWithData = months.find((m) => {
      const t = grid.byMonth[m];
      return t && t.nodes.filter((n) => n.planned > 0 || n.realized !== 0).length > 0;
    });
    if (!firstMonthWithData) return [];
    const shapeNodes = grid.byMonth[firstMonthWithData].nodes.filter(
      (n) => n.planned > 0 || n.realized !== 0,
    );
    const shapeByCategoryId: Record<string, BudgetTreeNode> = {};
    for (const n of shapeNodes) shapeByCategoryId[n.categoryId] = n;
    const order: string[] = [];
    const visit = (node: BudgetTreeNode) => {
      order.push(node.categoryId);
      if (collapsedParents.has(node.categoryId as Id<'finance_categories'>)) {
        return;
      }
      for (const childId of node.childIds) {
        const child = shapeByCategoryId[childId];
        if (child) visit(child);
      }
    };
    for (const pillar of PILLAR_ORDER) {
      const pillarNodes = shapeNodes.filter((n) => n.pillar === pillar);
      for (const node of pillarNodes) {
        const parentId = node.parentId;
        const parentInShape =
          parentId !== undefined && shapeByCategoryId[parentId] !== undefined;
        if (parentInShape) continue;
        visit(node);
      }
    }
    return order;
  }, [grid, collapsedParents]);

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
  // Shape month: the month with the most data-having categories.
  // We include all categories (containers + non-containers) so
  // parent categories (e.g. "coche") make it into the row
  // layout. The engine's `planned` and `realized` on a parent
  // already aggregate over descendants, so filtering by
  // `planned > 0 || realized !== 0` picks up every category
  // that contributes to any month — a parent is included as
  // soon as one of its children has data.
  let shapeMonthKey: string | null = null;
  let shapeNodes: BudgetTreeNode[] = [];
  for (const m of grid.months) {
    const tree = grid.byMonth[m];
    if (!tree) continue;
    const visible = tree.nodes.filter(
      (n) => n.planned > 0 || n.realized !== 0,
    );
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

  // Group the shape nodes by pillar AND depth-first-order them
  // for the hierarchical view. The pillar is on the node
  // (engine-derived). The section order is the canonical pillar
  // order; we skip empty sections.
  const shapeByCategoryId: Record<string, BudgetTreeNode> = {};
  for (const n of shapeNodes) shapeByCategoryId[n.categoryId] = n;
  const sections: SectionRows[] = PILLAR_ORDER.map((pillar) => {
    const pillarNodes = shapeNodes.filter((n) => n.pillar === pillar);
    return {
      pillar,
      // Depth-first traversal (parent before children).
      // Children of a collapsed parent are skipped — the
      // parent row stays visible with its aggregated value.
      nodes: buildRowLayout(pillarNodes, shapeByCategoryId, collapsedParents),
    };
  }).filter((s) => s.nodes.length > 0);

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
                    ? section.nodes.map(({ node, depth }) => {
                        // The frontend mirror of BudgetTreeNode
                        // types `categoryId` as `string`; the
                        // Set expects the branded Id. Cast at the
                        // call site (same convention the cell
                        // editor uses for the rule mutation).
                        const hasRule = categoriesWithRules.has(
                          node.categoryId as Id<'finance_categories'>,
                        );
                        const isParent = node.childIds.length > 0;
                        const isCollapsed = collapsedParents.has(
                          node.categoryId as Id<'finance_categories'>,
                        );

                        // Three click modes:
                        //   1. Parent (any node with children) →
                        //      toggle disclosure. The container
                        //      may or may not have its own rule;
                        //      either way, the meaningful action
                        //      on a parent row is to reveal/hide
                        //      its children, not to open the
                        //      form for the (possibly missing)
                        //      parent's own rule.
                        //   2. Leaf with rule → open the edit
                        //      modal via `onEditCategory`.
                        //   3. Leaf without rule → no chevron,
                        //      no pressable. The `+` icon in the
                        //      section header is the create entry
                        //      point.
                        let chevron: React.ReactNode = null;
                        let handlePress: (() => void) | undefined;
                        let a11yLabel: string | undefined;
                        if (isParent) {
                          chevron = isCollapsed ? (
                            <ChevronRight
                              size={16}
                              color={colors.subtext}
                              style={styles.nameCellChevron}
                            />
                          ) : (
                            <ChevronDown
                              size={16}
                              color={colors.subtext}
                              style={styles.nameCellChevron}
                            />
                          );
                          handlePress = () =>
                            toggleParent(
                              node.categoryId as Id<'finance_categories'>,
                            );
                          a11yLabel = isCollapsed
                            ? t('finance.year_grid_disclose_expand_a11y').replace(
                                '{category}',
                                node.name,
                              )
                            : t('finance.year_grid_disclose_collapse_a11y').replace(
                                '{category}',
                                node.name,
                              );
                        } else if (hasRule && onEditCategory !== undefined) {
                          chevron = (
                            <ChevronRight
                              size={16}
                              color={colors.subtext}
                              style={styles.nameCellChevron}
                            />
                          );
                          handlePress = () =>
                            onEditCategory(
                              node.categoryId as Id<'finance_categories'>,
                            );
                          a11yLabel = t(
                            'finance.year_grid_edit_rule_a11y',
                          ).replace('{category}', node.name);
                        }

                        const interactive = handlePress !== undefined;
                        return (
                          <Pressable
                            key={node.categoryId}
                            onPress={handlePress}
                            disabled={!interactive}
                            accessibilityRole={interactive ? 'button' : undefined}
                            accessibilityLabel={a11yLabel}
                            style={[
                              styles.nameCell,
                              {
                                height: CELL_HEIGHT,
                                width: NAME_COLUMN_WIDTH,
                                borderColor: colors.border,
                                backgroundColor: colors.card,
                              },
                              interactive ? styles.nameCellClickable : null,
                            ]}
                          >
                            <View
                              style={[
                                styles.nameCellColor,
                                { backgroundColor: node.color ?? PILLAR_COLORS[section.pillar] },
                              ]}
                            />
                            {/* Depth-based indent. The color
                                bar stays at a fixed left margin
                                so the indentation comes from the
                                row's name text + chevron, not
                                from shifting the bar. */}
                            <View
                              style={{
                                width: depth * 16,
                                flexShrink: 0,
                              }}
                            />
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
                const isCurrentMonth = m === grid.today.slice(0, 7);
                return (
                  <View
                    key={m}
                    style={[
                      styles.monthHeaderCell,
                      {
                        width: CELL_WIDTH,
                        height: HEADER_HEIGHT,
                        backgroundColor: colors.card,
                        borderColor: isCurrentMonth ? colors.primary : colors.border,
                        borderLeftWidth: isCurrentMonth ? 2 : 1,
                        borderRightWidth: isCurrentMonth ? 2 : 1,
                      },
                    ]}
                  >
                    <Caption
                      color={isCurrentMonth ? 'primary' : 'subtext'}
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
                    ? section.nodes.map(({ node }) => (
                        <CategoryRow
                          key={node.categoryId}
                          node={node}
                          grid={grid}
                          recurring={recurring}
                          oneMonthByCategoryMonth={oneMonthByCategoryMonth}
                          onPencilEdit={handlePencilEdit}
                          currentMonthKey={grid.today.slice(0, 7)}
                          focusedCell={focusedCell}
                          onMove={onMove}
                          onEnter={onEnter}
                        />
                      ))
                    : null}
                  {expanded ? (
                    <SubtotalCells
                      pillar={section.pillar}
                      grid={grid}
                      collapsedParents={collapsedParents}
                    />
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
  oneMonthByCategoryMonth,
  onPencilEdit,
  currentMonthKey,
  focusedCell,
  onMove,
  onEnter,
}: {
  node: BudgetTreeNode;
  grid: NonNullable<ReturnType<typeof useBudgetYearGrid>['grid']>;
  recurring: NonNullable<ReturnType<typeof useRecurringYearGrid>['recurring']> | undefined;
  /**
   * Pre-computed (categoryId, monthKey) → true map for
   * one_month rules. Direct lookup from the rules list —
   * more reliable than inferring from `planned` vs
   * `recurringAmount` (the two queries can briefly disagree
   * during refetch, especially in the first paint before
   * both subscriptions are live).
   */
  oneMonthByCategoryMonth: ReadonlyMap<Id<'finance_categories'>, ReadonlySet<string>>;
  /**
   * Called when the user taps the Pencil icon in a cell.
   * The year grid resolves the (category, month) to the
   * specific one_month ruleId and passes it up; the
   * parent opens the full Editar modal for that rule.
   */
  onPencilEdit: (categoryId: Id<'finance_categories'>, monthKey: string) => void;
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
        const isCurrentMonth = m === currentMonthKey;
        const recurringAmount =
          recurring?.byCategoryMonth[node.categoryId]?.[m] ?? 0;
        // one_month detection: direct lookup from the rules
        // list. The Pencil icon renders only for cells with
        // an active one_month override — pure-recurring cells
        // and pure-empty cells don't get the icon.
        const hasOneMonth =
          oneMonthByCategoryMonth
            .get(node.categoryId as Id<'finance_categories'>)
            ?.has(m) ?? false;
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
            hasOneMonth={hasOneMonth}
            onPencilEdit={
              hasOneMonth
                ? () => onPencilEdit(
                    node.categoryId as Id<'finance_categories'>,
                    m,
                  )
                : undefined
            }
            isCurrentMonth={isCurrentMonth}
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
  collapsedParents,
}: {
  pillar: Pillar;
  grid: NonNullable<ReturnType<typeof useBudgetYearGrid>['grid']>;
  /**
   * Disclosure state from `YearGridView`. The subtotal must
   * NOT double-count a parent's own data when its children are
   * visible (and conversely must include the parent's aggregate
   * when its children are hidden). We compute the "visible
   * leaves" set on the fly from the tree — for each month,
   * the subtotal sums `planned` over nodes that are either a
   * leaf (`childIds.length === 0`) or a parent whose id is in
   * `collapsedParents`.
   */
  collapsedParents: ReadonlySet<Id<'finance_categories'>>;
}) {
  const { colors } = useTheme();
  // Sum the section's planned across "visible leaves" in each
  // month. The engine's `planned` on a parent is the aggregate
  // over descendants; counting the parent AND its children
  // would double-count, so we walk the same per-section
  // hierarchy used for rendering and accumulate only the rows
  // that are "leaves in the visible tree" (real leaves or
  // collapsed parents). The result is invariant under
  // disclosure state — a collapsed parent's row contributes
  // its own aggregate, an expanded parent's row is excluded
  // and its children contribute their own values, and the sum
  // is the same either way.
  const monthSums = useMemo(() => {
    return grid.months.map((m) => {
      const tree = grid.byMonth[m];
      if (!tree) return 0;
      let sum = 0;
      const visit = (node: BudgetTreeNode) => {
        const isParent = node.childIds.length > 0;
        if (isParent) {
          if (collapsedParents.has(node.categoryId as Id<'finance_categories'>)) {
            // Collapsed parent: count its aggregate, skip
            // children (they would double-count).
            sum += node.planned;
            return;
          }
          // Expanded parent: skip the parent (its children
          // will be summed), recurse into children.
          for (const childId of node.childIds) {
            const child = tree.byCategoryId[childId];
            if (child) visit(child);
          }
          return;
        }
        // Leaf: count it.
        sum += node.planned;
      };
      // Roots = pillar nodes whose parent is not in the tree
      // (or who have no parent). Same rule as the row layout.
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
  // Subtle visual hint that a row is a parent (has children).
  // The chevron is the primary affordance, but a slightly
  // heavier font weight helps the table read as a tree when
  // many rows are expanded.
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

// (Kept for the type re-export expected by useBudgetYearGrid.)
export type { SectionRows };
