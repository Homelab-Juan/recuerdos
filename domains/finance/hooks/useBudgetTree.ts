import { useMemo } from 'react';

import { api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { useFinanceScope } from './useFinanceScope';

// Type definitions mirror the Convex `getBudgetTree` response shape
// in `convex/finance/budgetTree.ts`. The hook file is the type
// definition source for the frontend (mirrors the pattern used by
// `usePillarBubbleView.ts`).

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
  childIds: string[];
  isContainer: boolean;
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
};

export type UseBudgetTreeResult = {
  isLoading: boolean;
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
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );

  const resolvedMonthKey = monthKey ?? defaultMonthKey();

  const tree = useCachedQuery(api['finance/budgetTree'].getBudgetTree, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  }) as BudgetTree | undefined;

  return {
    isLoading: tree === undefined,
    tree,
    monthKey: resolvedMonthKey,
  };
}

function defaultMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}
