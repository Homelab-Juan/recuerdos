import { useCallback, useEffect, useMemo, useState } from 'react';
import { t } from '@/i18n';

import { splitRepository } from '@/lib/repositories/finance/splitRepository';
import { wealthRepository, goalRepository, budgetRuleRepository } from '@/lib/repositories';
import { useCurrentUserId } from '@/lib/auth';
import { buildWealthBudgetRows, type WealthBudgetRow } from '../utils/wealthBudgetRows';
import { planMonthlyContribution } from '@/lib/repositories/finance/budgetEngine';
import type { BudgetTree, BudgetTreeNode } from './useBudgetTree';
import { useBudgetTree } from './useBudgetTree';
import { useLeafROverrides } from './useLeafROverrides';
import { useRecurringStatus } from './useRecurringStatus';
import { useTransactions } from './useTransactions';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { scopedNode } from '../utils';
import {
  getDrillInChildNodes as getBubbleDrillInChildNodes,
  getIncomeAnchorNode,
  getIncomeLevelPeers,
  getLeafPopupState,
  getListPillar,
  getRootLevelPeers,
  type PillarKind,
} from '../components/bubble/bubbleData';
import type { BubbleNode } from '../components/bubble/layout';
import {
  computeRealizedForPillar,
  type RawRecurring,
  type RawTransaction,
} from '../components/bubble/filteredRealized';
import {
  getDrillInRows as getListDrillInRows,
  getRowAction,
  type DrillInRows,
  type RowAction,
} from '../components/budget/pillarListLogic';
import { cupcakeBubble, type BubblePalette } from '@/shared/ui/theme/bubbleTokens';

export type UseBudgetPillarViewDataResult = {
  /** True while the underlying tree is still loading. */
  isLoading: boolean;
  /** The budget tree for the requested month. */
  tree: BudgetTree | undefined;
  /** Per-pillar realized totals (posted transactions + pending recurrings). */
  pillarTotals: Record<PillarKind, number>;
  /** Per-pillar leaf R overrides (categoryId → pillar-scoped R). */
  leafROverridesByPillar: Record<PillarKind, Record<string, number>>;
  /** Bubble-only root peer set (expense peers + savings/investment pinned slots). */
  bubbleRootPeers: { pinned: BubbleNode[]; rest: BubbleNode[] } | null;
  /** Bubble-only income level peers. */
  incomeLevelPeers: BubbleNode[] | null;
  /**
   * Build the synthetic Ingresos anchor node. The caller provides
   * the display name; the color comes from the palette.
   */
  getIncomeAnchorNode: (name: string) => BudgetTreeNode | null;
  /**
   * Drill-in rows for the pillar list at the given path. Child rows
   * have the per-pillar R override applied.
   */
  getDrillInRows: (pillar: PillarKind, path: string[]) => DrillInRows;
  /**
   * Drill-in child nodes for the bubble view. Returned nodes have
   * the per-pillar R override applied to `realized`.
   */
  getDrillInChildNodes: (
    activeNode: BudgetTreeNode,
    listPillar: PillarKind,
  ) => BudgetTreeNode[];
  getListPillar: (path: ReadonlyArray<BudgetTreeNode>) => PillarKind;
  getLeafPopupState: (
    node: BubbleNode,
    listPillar: PillarKind,
  ) => {
    categoryId: string;
    categoryName: string;
    color: string;
    realized: number;
    planned: number;
    aggregate: false;
    pillar: PillarKind;
    targetTransactionIds?: string[];
  };
  getRowAction: (
    node: BudgetTreeNode,
    role: "base" | "child",
    listPillar: PillarKind,
  ) => RowAction;
  wealthRows: Record<'savings' | 'investment', WealthBudgetRow[]>;
};

const PILLARS: PillarKind[] = ["income", "expense", "savings", "investment"];

function toRecurringData(
  recurring: readonly RawRecurring[] | undefined,
): { recurring: readonly RawRecurring[] } | undefined {
  return recurring && recurring.length > 0 ? { recurring } : undefined;
}

function applyRowOverrides(
  nodes: BudgetTreeNode[],
  pillar: PillarKind,
  overrides: Record<PillarKind, Record<string, number>>,
): BudgetTreeNode[] {
  const pillarOverrides = overrides[pillar] ?? {};
  return nodes.map((node) => {
    // Scope P/R to the list's pillar via the engine's per-node
    // `byPillar` so a mixed-pillar node (e.g. a parent with an
    // income subcategory shown in the expense drill) displays only
    // the side the user is browsing. Leaf R still uses the
    // per-pillar override (the popup's own re-derivation); parent
    // R uses the pillar-scoped engine aggregate.
    const scoped = scopedNode(node, pillar);
    return {
      ...scoped,
      realized:
        node.childIds.length > 0
          ? scoped.realized
          : (pillarOverrides[node.categoryId] ?? scoped.realized),
    };
  });
}

/**
 * Shared data hook for the bubble and pillar-list budget views.
 *
 * Consolidates the data sources both views need
 * (`useBudgetTree`, `useTransactions`, `useRecurringStatus`) and the
 * shared derivations (`pillarTotals`, `leafROverridesByPillar`,
 * root/drill-in row sets) so the two views consume the same numbers
 * from the same source. The components still own their rendering and
 * navigation path state.
 *
 * `palette` is the theme-keyed bubble chrome palette (cupcake values =
 * the historically rendered literals). Both callers pass
 * `themes[themeName].bubble`.
 */
export function useBudgetPillarViewData(
  monthKey: string,
  palette: BubblePalette = cupcakeBubble,
): UseBudgetPillarViewDataResult {
  const { isLoading, tree } = useBudgetTree(monthKey);
  const userId = useCurrentUserId();
  const { transactions, isLoading: transactionsLoading } = useTransactions({ monthKey });
  const recurringStatus = useRecurringStatus(monthKey);
  const wealthWriteCount = useWriteCount(['finance_goals', 'finance_investment_assets', 'finance_budget_rules', 'finance_wealth_allocations', 'finance_transactions', 'share_grants']);

  // Expand split parents into their child lines so that per-category
  // realized amounts correctly include each split line's category.
  const [expandedTransactions, setExpandedTransactions] = useState<RawTransaction[]>([]);
  const [expandedTransactionsKey, setExpandedTransactionsKey] = useState<string | null>(null);
  const [wealthEntries, setWealthEntries] = useState<Array<{ transactionId: string; monthKey: string; lines: import('@/lib/types/wealth').WealthAllocationLine[] }>>([]);
  const [wealthSnapshotKey, setWealthSnapshotKey] = useState<string | null>(null);
  const wealthLabelDefaults = { fixed: t('finance.allocation_fixed'), free: t('finance.allocation_free'), goal: t('finance.allocation_goal'), asset: t('finance.allocation_asset') };
  const [wealthLabels, setWealthLabels] = useState<{ goals: Record<string, string>; assets: Record<string, string>; fixed: string; free: string; goal: string; asset: string }>({ goals: {}, assets: {}, ...wealthLabelDefaults });
  const [wealthPlanned, setWealthPlanned] = useState({ savings: 0, investment: 0 });
  const [wealthGoalPlanned, setWealthGoalPlanned] = useState<{ savings: Record<string, number>; investment: Record<string, number> }>({ savings: {}, investment: {} });

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void Promise.all([
      goalRepository.list(userId),
      goalRepository.listWithProgress(userId),
      wealthRepository.listAssets(userId),
      budgetRuleRepository.listByPillar(userId, 'savings'),
      budgetRuleRepository.listByPillar(userId, 'investment'),
      wealthRepository.listAllocationsForTransactions(userId, ((transactions as any[]) ?? []).map((transaction: any) => String(transaction.id))),
    ]).then(([goals, goalProgress, assets, savingsRules, investmentRules, allocationMap]) => {
      if (cancelled) return;
      setWealthLabels({ goals: Object.fromEntries(goalProgress.map((goal) => [goal.goalId, goal.name])), assets: Object.fromEntries(assets.map((asset) => [String(asset.id), asset.name])), ...wealthLabelDefaults });
      setWealthPlanned({ savings: savingsRules.filter((rule) => rule.kind === 'fixed').reduce((sum, rule) => sum + (rule.amount ?? 0), 0), investment: investmentRules.filter((rule) => rule.kind === 'fixed').reduce((sum, rule) => sum + (rule.amount ?? 0), 0) });
      const progressByGoal = new Map(goalProgress.map((goal) => [goal.goalId, goal.currentValue]));
      const plannedGoalsFor = (pillar: 'savings' | 'investment'): Record<string, number> => {
        const entries: Array<[string, number]> = goals
          .filter((goal) => goal.isActive && goal.pillar === pillar)
          .map((goal) => [String(goal.id), planMonthlyContribution(goal, progressByGoal.get(String(goal.id)) ?? 0, new Date()).plannedMonthly]);
        return Object.fromEntries(entries.filter(([, planned]) => planned > 0));
      };
      setWealthGoalPlanned({
        savings: plannedGoalsFor('savings'),
        investment: plannedGoalsFor('investment'),
      });
      setWealthEntries((((transactions as any[]) ?? []).map((transaction: any) => ({ transactionId: String(transaction.id), monthKey: transaction.dayKey?.slice(0, 7) ?? monthKey, lines: allocationMap.get(String(transaction.id)) ?? [] }))));
      setWealthSnapshotKey(`${monthKey}:${transactions}`);
    });
    return () => { cancelled = true };
  }, [monthKey, transactions, userId, wealthWriteCount]);

  const wealthRows = useMemo(() => ({
    savings: buildWealthBudgetRows('savings', wealthEntries.filter((entry) => entry.monthKey === monthKey), wealthLabels, wealthPlanned.savings, wealthGoalPlanned.savings),
    investment: buildWealthBudgetRows('investment', wealthEntries.filter((entry) => entry.monthKey === monthKey), wealthLabels, wealthPlanned.investment, wealthGoalPlanned.investment),
  }), [monthKey, wealthEntries, wealthLabels, wealthPlanned, wealthGoalPlanned]);

  const wealthNodes = useMemo(() => Object.fromEntries((['savings', 'investment'] as const).map((pillar) => [pillar, wealthRows[pillar].map((row) => ({ categoryId: row.id, parentId: undefined, name: row.name, color: undefined, icon: undefined, isLeaf: true, pillar, planned: row.planned, realized: row.realized, childIds: [], isContainer: false }))])), [wealthRows]);

  useEffect(() => {
    const txs = (transactions as any[]) ?? [];
    const splitParents = txs.filter((tx: any) => tx.isSplit === true);
    if (splitParents.length === 0) {
      setExpandedTransactions(txs as RawTransaction[]);
      setExpandedTransactionsKey(`${monthKey}:${txs}`);
      return;
    }
    let cancelled = false;
    (async () => {
      const parentIds = splitParents.map((tx: any) => tx.id);
      const items = await splitRepository.listByTransactions(parentIds);
      if (cancelled) return;
      const itemsByParent = new Map<string, any[]>();
      for (const item of items) {
        const tid = item.transactionId;
        if (!itemsByParent.has(tid)) itemsByParent.set(tid, []);
        itemsByParent.get(tid)!.push(item);
      }
      const expanded: RawTransaction[] = [];
      for (const tx of txs) {
        if ((tx as any).isSplit === true) continue;
        expanded.push(tx as RawTransaction);
      }
      for (const parent of splitParents) {
        const children = itemsByParent.get((parent as any).id) ?? [];
        for (const child of children) {
          expanded.push({
            ...(parent as any),
            id: `${(parent as any).id}::${child.id}`,
            parentId: (parent as any).id,
            splitItemId: child.id,
            amount: child.amount,
            categoryId: child.categoryId,
            isSplitChild: true,
            parentName: (parent as any).name,
          } as RawTransaction);
        }
      }
      if (!cancelled) {
        setExpandedTransactions(expanded);
        setExpandedTransactionsKey(`${monthKey}:${txs}`);
      }
    })();
    return () => { cancelled = true; };
  }, [transactions]);
  const rawTransactions = expandedTransactions;
  const recurringData = useMemo(
    () => toRecurringData(recurringStatus.recurring as RawRecurring[] | undefined),
    [recurringStatus.recurring],
  );

  const leafROverridesByPillar = useLeafROverrides(
    tree,
    rawTransactions,
    recurringData,
  );

  const pillarTotals = useMemo(() => {
    const result = {
      income: 0,
      expense: 0,
      savings: 0,
      investment: 0,
    };
    if (!tree) return result;
    for (const pillar of PILLARS) {
      result[pillar] = computeRealizedForPillar(
        pillar,
        rawTransactions,
        recurringData,
      );
    }
    for (const pillar of ['savings', 'investment'] as const) {
      const allocatedIds = new Set(wealthEntries.filter((entry) => entry.lines.some((line) => line.pillar === pillar)).map((entry) => entry.transactionId))
      const allocatedRealized = wealthRows[pillar].reduce((sum, row) => sum + row.realized, 0)
      // Keep legacy category-derived realization for historical transfers that
      // predate allocation rows; rows with allocations use the new source.
      const legacyTransactions = rawTransactions.filter((transaction) => {
        return !allocatedIds.has(String((transaction as any).id).split('::')[0])
      })
      result[pillar] = allocatedRealized + computeRealizedForPillar(pillar, legacyTransactions, recurringData)
    }
    return result;
  }, [tree, rawTransactions, recurringData, wealthRows]);

  const bubbleRootPeers = useMemo(() => {
    if (!tree) return null;
    const base = getRootLevelPeers(tree, leafROverridesByPillar, palette);
    const pinned = (['savings', 'investment'] as const).map((pillar) => {
      const rows = wealthRows[pillar]
      if (rows.length === 0) return null
      const planned = rows.reduce((sum, row) => sum + row.planned, 0)
      const realized = rows.reduce((sum, row) => sum + row.realized, 0)
      return { id: `__pinned_${pillar}__`, name: pillar === 'savings' ? 'finance.budget_savings' : 'finance.budget_investments', P: planned, R: realized, sizeAmount: Math.max(planned, Math.abs(realized), 1), color: pillar === 'savings' ? palette.savings : palette.investment, hasChildren: false, isPinned: true, pinnedSlot: pillar }
    }).filter((node): node is NonNullable<typeof node> => node !== null)
    return { pinned: pinned.length > 0 ? pinned : base.pinned, rest: base.rest };
  }, [tree, leafROverridesByPillar, wealthRows, palette]);

  const incomeLevelPeers = useMemo(() => {
    if (!tree) return null;
    return getIncomeLevelPeers(tree, leafROverridesByPillar, palette);
  }, [tree, leafROverridesByPillar, palette]);

  const getIncomeAnchorNodeFn = useCallback(
    (name: string) => {
      if (!tree) return null;
      const totalPlanned = tree.incomeCategoryIds.reduce((sum, catId) => {
        const node = tree.byCategoryId[catId];
        if (!node) return sum;
        // Income-scoped planned: a mixed-pillar category (income rule
        // + expense rule) contributes only its income side to the
        // Ingresos anchor's P.
        return sum + (node.byPillar?.income.planned ?? node.planned);
      }, 0);
      const totalRealized = pillarTotals.income;
      return getIncomeAnchorNode(tree, totalPlanned, totalRealized, name, palette);
    },
    [tree, pillarTotals.income, palette],
  );

  const getDrillInRowsFn = useCallback(
    (pillar: PillarKind, path: string[]) => {
      if ((pillar === 'savings' || pillar === 'investment') && path.length === 0) return { base: undefined, children: wealthNodes[pillar] } as DrillInRows;
      if (!tree) {
        return { base: undefined, children: [] } as DrillInRows;
      }
      const categoryIds =
        pillar === "income"
          ? new Set(tree.incomeCategoryIds)
          : pillar === "expense"
            ? new Set(tree.expenseCategoryIds)
            : undefined;
      const { base, children } = getListDrillInRows(
        tree,
        path,
        pillar,
        categoryIds,
      );
      return {
        base: base ? scopedNode(base, pillar) : undefined,
        children: applyRowOverrides(children, pillar, leafROverridesByPillar),
      };
    },
    [tree, leafROverridesByPillar],
  );

  const getDrillInChildNodesFn = useCallback(
    (activeNode: BudgetTreeNode, listPillar: PillarKind) => {
      if (listPillar === 'savings' || listPillar === 'investment') return [];
      if (!tree) return [];
      const children = getBubbleDrillInChildNodes(
        tree,
        activeNode,
        listPillar,
      );
      return applyRowOverrides(
        children,
        listPillar,
        leafROverridesByPillar,
      );
    },
    [tree, leafROverridesByPillar],
  );

  const getRowActionFn = useCallback(
    (
      node: BudgetTreeNode,
      role: "base" | "child",
      listPillar: PillarKind,
    ): RowAction => {
      if ((listPillar === 'savings' || listPillar === 'investment') && node.categoryId.startsWith(`${listPillar}:`)) {
        const row = wealthRows[listPillar].find((candidate) => candidate.id === node.categoryId)
        return { kind: 'leaf-popup', state: { categoryId: node.categoryId, categoryName: node.name, color: palette.savings, realized: node.realized, planned: node.planned, aggregate: false, pillar: listPillar, targetTransactionIds: row?.transactionIds } }
      }
      const overrides = leafROverridesByPillar[listPillar] ?? {};
      // Scope P/R to the list's pillar so the popup header shows the
      // matching side (a mixed-pillar parent's base row popup shows
      // only the browsed pillar's aggregate).
      return getRowAction(scopedNode(node, listPillar), role, listPillar, overrides);
    },
    [leafROverridesByPillar, wealthRows, palette],
  );

  const transactionsSnapshotKey = `${monthKey}:${transactions}`;
  const isLoadingCoherentSnapshot =
    isLoading ||
    transactionsLoading ||
    recurringStatus.isLoading ||
    expandedTransactionsKey !== transactionsSnapshotKey ||
    wealthSnapshotKey !== transactionsSnapshotKey;

  return {
    isLoading: isLoadingCoherentSnapshot,
    tree,
    pillarTotals,
    leafROverridesByPillar,
    bubbleRootPeers,
    incomeLevelPeers,
    getIncomeAnchorNode: getIncomeAnchorNodeFn,
    getDrillInRows: getDrillInRowsFn,
    getDrillInChildNodes: getDrillInChildNodesFn,
    getListPillar,
    getLeafPopupState,
    getRowAction: getRowActionFn,
    wealthRows,
  };
}
