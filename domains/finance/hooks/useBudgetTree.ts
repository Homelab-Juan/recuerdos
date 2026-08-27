import { useEffect, useState, useCallback, useRef } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { useSwipeableTab } from '@/shared/ui/components';
import { budgetEngineRepository } from '@/lib/repositories';
import { defaultMonthKey } from './useFinanceDashboard';
import { useActiveBudgetRow } from './useBudgets';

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
  const [tree, setTree] = useState<BudgetTree | undefined>(undefined);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const requestId = useRef(0);
  const hasTree = useRef(false);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    if (!userId) return;
    setIsLoading(!hasTree.current);
    setIsRefreshing(hasTree.current);
    setError(undefined);
    try {
      const result = await budgetEngineRepository.getBudgetTree(userId, resolvedMonthKey, active?._id);
      if (currentRequest === requestId.current) {
        setTree(result);
        hasTree.current = true;
      }
    } catch (e) {
      if (currentRequest === requestId.current) setError(e);
    } finally {
      if (currentRequest === requestId.current) setIsRefreshing(false);
      if (currentRequest === requestId.current) setIsLoading(false);
    }
  }, [userId, resolvedMonthKey, active?._id]);

  useEffect(() => {
    load();
  }, [load, refreshKey, writeCount]);

  return {
    isLoading,
    isRefreshing,
    error,
    tree,
    monthKey: resolvedMonthKey,
  };
}
