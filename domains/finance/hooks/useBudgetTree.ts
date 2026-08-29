import { useEffect, useCallback, useMemo, useRef } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { useSwipeableTab } from '@/shared/ui/components';
import { budgetEngineRepository } from '@/lib/repositories';
import { defaultMonthKey } from './useFinanceDashboard';
import { useActiveBudgetRow } from './useBudgets';
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime';

// Type definitions mirror the Convex `getBudgetTree` response shape
// in `convex/finance/budgetTree.ts`. The hook file is the type
// definition source for the frontend (mirrors the pattern used by
// `usePillarBubbleView.ts`).

export type PillarScopedAmounts = {
  planned: number;
  realized: number;
};

export type BudgetTreeNode = {
  categoryId: string;
  parentId: string | undefined;
  name: string;
  color: string | undefined;
  icon: string | undefined;
  isLeaf: boolean;
  pillar: 'income' | 'expense' | 'savings' | 'investment' | undefined;
  planned: number;
  realized: number;
  actualRealized?: number;
  childIds: string[];
  isContainer: boolean;
  /**
   * Pillar-scoped planned/realized aggregates over this node's
   * descendants. `planned`/`realized` are the SIGNED cross-pillar
   * sum; the view layers use `byPillar[listPillar]` so a
   * mixed-pillar parent (e.g. an expense parent with an income
   * subcategory) shows only the side the user is browsing.
   *
   * Optional so test fixtures and synthetic nodes (e.g. the
   * Ingresos anchor) can omit it; the engine always emits it.
   */
  byPillar?: Record<'income' | 'expense' | 'savings' | 'investment', PillarScopedAmounts>;
};

export type BudgetTree = {
  monthKey: string;
  today: string;
  nodes: BudgetTreeNode[];
  byCategoryId: Record<string, BudgetTreeNode>;
  /**
   * Every category that has at least one income item (transaction
   * or pending recurring) in the active month. Used by the
   * Ingresos aggregate popup so it can list all income rows
   * across the tree — including categories whose most-recent
   * item is an expense (so their bubble is classified as an
   * expense peer at root, but their income side still surfaces
   * here).
   */
  incomeCategoryIds: string[];
  /**
   * Mirror of `incomeCategoryIds` for the expense side. Exposed
   * for symmetry and future use (e.g. the Gastos aggregate if
   * the user ever reorders the layout).
   */
  expenseCategoryIds: string[];
  /**
   * True when the engine produced no nodes. Two reasons:
   * (a) the user has no active budget; (b) the active budget
   * has no rules for this month. The UI uses this to switch
   * to the empty-state copy. The UI checks `useActiveBudget`
   * separately to distinguish the two cases.
   */
  isEmpty: boolean;
};

export type UseBudgetTreeResult = {
  isLoading: boolean;
  isRefreshing: boolean;
  error?: unknown;
  tree: BudgetTree | undefined;
  monthKey: string;
};

export function createBudgetTreePrewarmJob(
  userId: string,
  monthKey: string,
  activeBudgetId?: string,
): QueryPrewarmJob<BudgetTree | undefined> {
  return {
    key: `user:${userId}:finance.budget-tree:v1:month=${monthKey}&budget=${activeBudgetId ?? 'none'}`,
    loader: () => budgetEngineRepository.getBudgetTree(userId, monthKey, activeBudgetId),
    options: {
      userId,
      scopes: ['finance_budgets', 'finance_budget_rules', 'finance_goals', 'finance_categories', 'finance_accounts', 'finance_recurring', 'finance_transactions', 'finance_split_items', 'share_grants'],
    },
  };
}

/**
 * Hook that subscribes to the category-tree budget engine.
 *
 * Returns a flat `nodes: BudgetTreeNode[]` for the current month plus
 * a `byCategoryId` index for O(1) lookups. Each node carries its
 * own `planned` / `realized` plus the aggregates from its descendant
 * set; the canvas walks the tree by following `childIds`.
 *
 * Per the bubble redesign spec, pending recurring transactions are
 * folded into `R` here (not into a separate `pending` field) so the
 * wave fill's level does not jump when a recurring materializes.
 */
export function useBudgetTree(monthKey?: string): UseBudgetTreeResult {
  const resolvedMonthKey = monthKey ?? defaultMonthKey();
  const userId = useCurrentUserId();
  const { active } = useActiveBudgetRow();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_budgets', 'finance_budget_rules', 'finance_goals', 'finance_categories', 'finance_accounts', 'finance_recurring', 'finance_transactions', 'finance_split_items', 'share_grants']);
  const activeBudgetId = active?._id;
  const warmJob = useMemo(() => userId ? createBudgetTreePrewarmJob(userId, resolvedMonthKey, activeBudgetId) : undefined, [activeBudgetId, resolvedMonthKey, userId]);
  const runtimeKey = userId
    ? warmJob!.key
    : `finance.budget-tree:anonymous:v1:month=${resolvedMonthKey}&budget=${activeBudgetId ?? 'none'}`;
  const load = useCallback(() => {
    if (!userId) return Promise.resolve(undefined);
    return warmJob!.loader();
  }, [userId, warmJob]);
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: [
      'finance_budgets',
      'finance_budget_rules',
      'finance_goals',
      'finance_categories',
      'finance_accounts',
      'finance_recurring',
      'finance_transactions',
      'finance_split_items',
      'share_grants',
    ],
  }), [userId]);
  const snapshot = useQueryRuntime<BudgetTree | undefined>(runtimeKey, load, runtimeOptions);
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);

  useEffect(() => {
    const refreshChanged = previousRefreshKey.current !== refreshKey;
    const writeChanged = previousWriteCount.current !== writeCount;
    if (refreshChanged || writeChanged) queryRuntime.invalidate({ key: runtimeKey });
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [refreshKey, runtimeKey, writeCount]);

  const tree = snapshot?.data;
  const hasSnapshot = tree !== undefined;

  return {
    isLoading: !hasSnapshot && (snapshot === undefined || snapshot.isRefreshing),
    isRefreshing: hasSnapshot && snapshot?.isRefreshing === true,
    error: snapshot?.error,
    tree: tree,
    monthKey: resolvedMonthKey,
  };
}
