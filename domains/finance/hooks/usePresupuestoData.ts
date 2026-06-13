import { useMemo, useState, useCallback } from 'react';

import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/hooks/useCachedQuery';

import { formatFinanceMonthLabel } from '../utils';
import { useFinanceDashboard } from './useFinanceDashboard';
import { useFinanceScope } from './useFinanceScope';
import { useFinancePlanningData } from './useFinanceScreenData';
import { useTransactions } from './useTransactions';

type CategoryRow = {
  id: string;
  name: string;
  parentIds?: string[];
  color?: string;
  icon?: string;
  isLeaf: boolean;
  monthlyBudget?: number;
  userId?: string;
};

export type BubbleNode = {
  id: string;
  name: string;
  budgetAmount: number;
  actualAmount: number;
  color?: string;
  icon?: string;
  categoryId?: Id<'finance_categories'>;
  hasChildren: boolean;
  childrenCount: number;
};

export type DrillDownLevel = {
  center: BubbleNode;
  peripheral: BubbleNode[];
  path: Array<{ id: string; name: string }>;
};

export type PresupuestoData = {
  isLoading: boolean;
  rootLevel: DrillDownLevel;
  currentLevel: DrillDownLevel;
  navigateTo: (nodeId: string) => void;
  navigateBack: () => void;
  canNavigateBack: boolean;
  categories: CategoryRow[];
  monthKey: string;
  monthLabel: string;
  incomeTotal: number;
  incomeBudgeted: number;
};

const INCOME_NODE_ID = '__income__';

function isDescendantOf(cat: CategoryRow, ancestorId: string, categoryMap: Map<string, CategoryRow>): boolean {
  let current: CategoryRow | undefined = cat;
  let depth = 0;
  while (current && depth < 10) {
    if (current.id === ancestorId) return true;
    if (!current.parentIds || current.parentIds.length === 0) return false;
    current = categoryMap.get(current.parentIds[0]);
    depth++;
  }
  return false;
}

function sumRecurringEffective(
  cat: CategoryRow,
  recurringRows: any[],
  categoryMap: Map<string, CategoryRow>,
): number {
  let total = 0;
  for (const r of recurringRows) {
    const rCat = categoryMap.get(r.categoryId);
    if (!rCat) continue;
    if (r.loanId) continue;
    if (r.kind === 'income') continue;
    if (rCat.id === cat.id || isDescendantOf(rCat, cat.id, categoryMap)) {
      total += r.actualAmount ?? r.amount;
    }
  }
  return total;
}

function getEffectiveForCategory(
  cat: CategoryRow,
  recurringRows: any[],
  categoryMap: Map<string, CategoryRow>,
): number {
  if (cat.monthlyBudget !== undefined && cat.monthlyBudget > 0) return cat.monthlyBudget;
  return sumRecurringEffective(cat, recurringRows, categoryMap);
}

function sumRecurringPending(
  cat: CategoryRow,
  recurringRows: any[],
  categoryMap: Map<string, CategoryRow>,
): number {
  let total = 0;
  for (const r of recurringRows) {
    const rCat = categoryMap.get(r.categoryId);
    if (!rCat) continue;
    if (r.loanId) continue;
    if (rCat.id === cat.id || isDescendantOf(rCat, cat.id, categoryMap)) {
      const actual = r.actualAmount ?? 0;
      if (actual > 0) continue;
      const expected = r.amount;
      if (r.kind === 'income') {
        total += expected;
      } else {
        total -= expected;
      }
    }
  }
  return total;
}

function getRealizedForCategory(
  cat: CategoryRow,
  transactions: any[],
  recurringRows: any[],
  categoryMap: Map<string, CategoryRow>,
): number {
  let actual = 0;
  for (const tx of transactions) {
    if (tx.kind === 'transfer') continue;
    if (tx.kind === 'initial_balance') continue;
    if (!tx.categoryId) continue;
    const txCat = categoryMap.get(tx.categoryId);
    if (!txCat) continue;
    if (txCat.id === cat.id || isDescendantOf(txCat, cat.id, categoryMap)) {
      const signedAmount = tx.kind === 'income' ? tx.amount : -tx.amount;
      actual += signedAmount;
    }
  }
  const pending = sumRecurringPending(cat, recurringRows, categoryMap);
  return actual + pending;
}

type BreakdownRow = {
  categoryId: string;
  parentId?: string;
  parentIds?: string[];
  name: string;
  total: number;
  hasChildren: boolean;
  canDrillDown: boolean;
};

export function usePresupuestoData(monthKey?: string): PresupuestoData {
  const { monthKey: resolvedMonthKey, dashboard, isLoading: dashboardLoading } = useFinanceDashboard(monthKey);
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const planningData = useFinancePlanningData();
  const recurringStatus = useCachedQuery(api["finance/recurring"].listRecurring, {
    ...scopeQueryParams,
    monthKey: resolvedMonthKey,
  });
  const breakdown = useCachedQuery(api["finance/dashboard"].getCategoryBreakdown, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  }) as BreakdownRow[] | undefined;
  const { transactions: txData } = useTransactions({ monthKey: resolvedMonthKey });

  const isLoading = dashboardLoading || planningData.isLoading || recurringStatus === undefined || breakdown === undefined || txData === undefined;

  const categoryRows: CategoryRow[] = useMemo(
    () => (planningData.categories ?? []).map((cat: any) => ({
      id: cat.id ?? cat._id,
      name: cat.name,
      parentIds: cat.parentIds,
      color: cat.color,
      icon: cat.icon,
      isLeaf: cat.isLeaf,
      monthlyBudget: cat.monthlyBudget,
      userId: cat.userId,
    })),
    [planningData.categories],
  );

  const recurringRows = (recurringStatus?.recurring ?? []) as any[];

  const breakdownRows: BreakdownRow[] = useMemo(() => {
    if (Array.isArray(breakdown)) return breakdown;
    if (breakdown && typeof breakdown === 'object' && 'rows' in breakdown) return (breakdown as any).rows ?? [];
    return [];
  }, [breakdown]);

  const [levelStack, setLevelStack] = useState<DrillDownLevel[]>([]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, CategoryRow>();
    for (const cat of categoryRows) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categoryRows]);

  const incomeBudgeted = useMemo(() => {
    let total = 0;
    for (const r of recurringRows) {
      if ((r as any).loanId) continue;
      if (r.kind === 'income') total += r.actualAmount ?? r.amount;
    }
    return total;
  }, [recurringRows]);

  const incomeActual = dashboard?.summary?.income ?? 0;

  const incomeRealized = useMemo(() => {
    let pending = 0;
    for (const r of recurringRows) {
      if ((r as any).loanId) continue;
      if (r.kind !== 'income') continue;
      const actual = r.actualAmount ?? 0;
      const expected = r.amount;
      pending += Math.max(0, expected - actual);
    }
    return incomeActual + pending;
  }, [recurringRows, incomeActual]);

  const incomeRecurringRows = useMemo(() => {
    return recurringRows.filter((r: any) => !r.loanId && r.kind === 'income');
  }, [recurringRows]);

  const rootLevel = useMemo<DrillDownLevel>(() => {
    const rootCats = categoryRows.filter((c) => !c.parentIds || c.parentIds.length === 0);

    const peripheral: BubbleNode[] = [];

    for (const cat of rootCats) {
      const budget = getEffectiveForCategory(cat, recurringRows, categoryMap);
      const realized = getRealizedForCategory(cat, txData ?? [], recurringRows, categoryMap);

      if (budget <= 0 && realized === 0) continue;

      const grandChildren = categoryRows.filter((c) => c.parentIds && c.parentIds.includes(cat.id));

      peripheral.push({
        id: cat.id,
        name: cat.name,
        budgetAmount: budget,
        actualAmount: realized,
        color: cat.color,
        icon: cat.icon,
        categoryId: cat.id as Id<'finance_categories'>,
        hasChildren: grandChildren.length > 0,
        childrenCount: grandChildren.length,
      });
    }

    return {
      center: {
        id: INCOME_NODE_ID,
        name: 'finance.budget_income',
        budgetAmount: incomeBudgeted,
        actualAmount: incomeRealized,
        hasChildren: incomeRecurringRows.length > 0,
        childrenCount: incomeRecurringRows.length,
      },
      peripheral,
      path: [],
    };
  }, [categoryRows, recurringRows, txData, categoryMap, incomeBudgeted, incomeRealized, incomeRecurringRows]);

  const buildCategoryLevel = useCallback((
    children: CategoryRow[],
    path: Array<{ id: string; name: string }>,
    centerName: string,
    centerId?: string,
  ): DrillDownLevel | null => {
    if (children.length === 0) return null;

    let totalBudget = 0;
    let totalActual = 0;

    const nodes: BubbleNode[] = children.map((child) => {
      const budget = getEffectiveForCategory(child, recurringRows, categoryMap);
      const realized = getRealizedForCategory(child, txData ?? [], recurringRows, categoryMap);

      totalBudget += budget;
      totalActual += realized;

      const grandChildren = categoryRows.filter((c) => c.parentIds && c.parentIds.includes(child.id));

      return {
        id: child.id,
        name: child.name,
        budgetAmount: budget,
        actualAmount: realized,
        color: child.color,
        icon: child.icon,
        categoryId: child.id as Id<'finance_categories'>,
        hasChildren: grandChildren.length > 0,
        childrenCount: grandChildren.length,
      };
    });

    return {
      center: {
        id: centerId ?? (path.length > 0 ? path[path.length - 1].id : ''),
        name: centerName,
        budgetAmount: totalBudget,
        actualAmount: totalActual,
        hasChildren: true,
        childrenCount: children.length,
      },
      peripheral: nodes,
      path,
    };
  }, [categoryRows, recurringRows, txData, categoryMap]);

  const navigateTo = useCallback((nodeId: string) => {
    setLevelStack((prev) => {
      const currentLevel = prev.length > 0 ? prev[prev.length - 1] : rootLevel;
      const centerEntry = {
        id: currentLevel.center.id,
        name: currentLevel.center.name.startsWith('finance.') ? '' : currentLevel.center.name,
      };

      if (nodeId === INCOME_NODE_ID) {
        if (incomeRecurringRows.length === 0) return prev;
        const centerEntry = {
          id: currentLevel.center.id,
          name: '',
        };
        const newPath = [...currentLevel.path, centerEntry];
        let totalBudget = 0;
        let totalActual = 0;
        const nodes: BubbleNode[] = incomeRecurringRows.map((r: any) => {
          const cat = categoryMap.get(r.categoryId);
          const expected = r.amount;
          const actualFromBreakdown = breakdownRows
            .filter((row) => row.categoryId === r.categoryId)
            .reduce((sum, row) => sum + Math.abs(row.total), 0);
          const actualFromRecurring = r.actualAmount ?? 0;
          const actual = Math.max(actualFromBreakdown, actualFromRecurring);
          const pending = actualFromRecurring > 0 ? Math.max(0, expected - actualFromRecurring) : expected;
          totalBudget += expected;
          totalActual += actual + pending;
          return {
            id: r.recurringId,
            name: r.name,
            budgetAmount: expected,
            actualAmount: actual + pending,
            color: cat?.color,
            categoryId: r.categoryId as Id<'finance_categories'>,
            hasChildren: false,
            childrenCount: 0,
          };
        });
        const newLevel: DrillDownLevel = {
          center: {
            id: INCOME_NODE_ID,
            name: 'finance.budget_income',
            budgetAmount: totalBudget,
            actualAmount: totalActual,
            hasChildren: true,
            childrenCount: nodes.length,
          },
          peripheral: nodes,
          path: newPath,
        };
        return [...prev, newLevel];
      }

      const catChildren = categoryRows.filter((c) => c.parentIds && c.parentIds.includes(nodeId));
      const cat = categoryMap.get(nodeId);
      const catName = cat?.name ?? nodeId;
      const newPath = [...currentLevel.path, centerEntry];
      const newLevel = buildCategoryLevel(catChildren, newPath, catName, nodeId);
      if (newLevel) return [...prev, newLevel];
      return prev;
    });
  }, [rootLevel, categoryRows, categoryMap, buildCategoryLevel, incomeRecurringRows]);

  const navigateBack = useCallback(() => {
    setLevelStack((prev) => prev.slice(0, -1));
  }, []);

  const currentLevel = levelStack.length > 0 ? levelStack[levelStack.length - 1] : rootLevel;

  const monthLabel = formatFinanceMonthLabel(resolvedMonthKey, 'long');

  return {
    isLoading,
    rootLevel,
    currentLevel,
    navigateTo,
    navigateBack,
    canNavigateBack: levelStack.length > 0,
    categories: categoryRows,
    monthKey: resolvedMonthKey,
    monthLabel,
    incomeTotal: incomeRealized,
    incomeBudgeted,
  };
}
