import { useMemo, useState, useCallback } from 'react';

import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/hooks/useCachedQuery';

import type { FinanceCategoryType } from '../types/finance.types';
import { formatFinanceMonthLabel } from '../utils';
import { useFinanceDashboard } from './useFinanceDashboard';
import { useFinanceScope } from './useFinanceScope';
import { useFinancePlanningData } from './useFinanceScreenData';

type CategoryRow = {
  id: string;
  name: string;
  type: FinanceCategoryType;
  parentId?: string;
  color?: string;
  icon?: string;
  isLeaf: boolean;
  monthlyBudget?: number;
  userId?: string;
};

export type BubbleNode = {
  id: string;
  name: string;
  type: FinanceCategoryType;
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

type TypeGroupKey = 'expense' | 'saving' | 'loan' | 'investment';

const TYPE_GROUP_LABEL_KEY: Record<TypeGroupKey, string> = {
  expense: 'finance.budget_type_expenses',
  saving: 'finance.budget_type_savings',
  loan: 'finance.budget_type_loans',
  investment: 'finance.budget_type_investments',
};

const TYPE_GROUP_ID: Record<TypeGroupKey, string> = {
  expense: '__type__expense',
  saving: '__type__saving',
  loan: '__type__loan',
  investment: '__type__investment',
};

const INCOME_NODE_ID = '__income__';

function isDescendantOf(cat: CategoryRow, ancestorId: string, categoryMap: Map<string, CategoryRow>): boolean {
  let current: CategoryRow | undefined = cat;
  let depth = 0;
  while (current && depth < 10) {
    if (current.id === ancestorId) return true;
    if (!current.parentId) return false;
    current = categoryMap.get(current.parentId);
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
    if (cat.type === 'income' ? r.kind !== 'income' : r.kind === 'income') continue;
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

type BreakdownRow = {
  categoryId: string;
  parentId?: string;
  name: string;
  type: string;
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

  const isLoading = dashboardLoading || planningData.isLoading || recurringStatus === undefined || breakdown === undefined;

  const categoryRows: CategoryRow[] = useMemo(
    () => (planningData.categories ?? []).map((cat: any) => ({
      id: cat.id ?? cat._id,
      name: cat.name,
      type: cat.type as FinanceCategoryType,
      parentId: cat.parentId,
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

  const rootLevel = useMemo<DrillDownLevel>(() => {
    const typeGroups: Record<TypeGroupKey, { budgetAmount: number; actualAmount: number; rootCats: CategoryRow[] }> = {
      expense: { budgetAmount: 0, actualAmount: 0, rootCats: [] },
      saving: { budgetAmount: 0, actualAmount: 0, rootCats: [] },
      loan: { budgetAmount: 0, actualAmount: 0, rootCats: [] },
      investment: { budgetAmount: 0, actualAmount: 0, rootCats: [] },
    };

    for (const cat of categoryRows) {
      if (cat.parentId) continue;
      const group = typeGroups[cat.type as TypeGroupKey];
      if (!group) continue;
      group.rootCats.push(cat);
      group.budgetAmount += getEffectiveForCategory(cat, recurringRows, categoryMap);
    }

    if (typeGroups.loan.rootCats.length === 0) {
      typeGroups.loan.budgetAmount = dashboard?.loansSummary?.totalMonthlyPayment ?? 0;
    }

    for (const row of breakdownRows) {
      const cat = categoryMap.get(row.categoryId);
      if (!cat) continue;
      const rootCat = cat.parentId ? categoryMap.get(cat.parentId) ?? cat : cat;
      const group = typeGroups[rootCat.type as TypeGroupKey];
      if (!group) continue;
      group.actualAmount += Math.abs(row.total);
    }

    if (typeGroups.expense.actualAmount === 0) typeGroups.expense.actualAmount = dashboard?.summary?.expense ?? 0;
    if (typeGroups.saving.actualAmount === 0) typeGroups.saving.actualAmount = dashboard?.summary?.savings ?? 0;
    if (typeGroups.loan.actualAmount === 0) typeGroups.loan.actualAmount = dashboard?.summary?.loanPayments ?? 0;

    const peripheral: BubbleNode[] = [];
    const incomeRootCategories = categoryRows.filter((c) => !c.parentId && c.type === 'income');

    const expenseGroup = typeGroups.expense;
    for (const cat of expenseGroup.rootCats) {
      const actual = breakdownRows
        .filter((row) => {
          const rowCat = categoryMap.get(row.categoryId);
          if (!rowCat) return false;
          return rowCat.id === cat.id || rowCat.parentId === cat.id || isDescendantOf(rowCat, cat.id, categoryMap);
        })
        .reduce((sum, row) => sum + Math.abs(row.total), 0);

      const grandChildren = categoryRows.filter((c) => c.parentId === cat.id);

      peripheral.push({
        id: cat.id,
        name: cat.name,
        type: cat.type,
        budgetAmount: getEffectiveForCategory(cat, recurringRows, categoryMap),
        actualAmount: actual,
        color: cat.color,
        icon: cat.icon,
        categoryId: cat.id as Id<'finance_categories'>,
        hasChildren: grandChildren.length > 0,
        childrenCount: grandChildren.length,
      });
    }

    for (const [type, group] of Object.entries(typeGroups) as [TypeGroupKey, typeof typeGroups[TypeGroupKey]][]) {
      if (type === 'expense') continue;

      const hasData = group.budgetAmount > 0 || group.actualAmount > 0 || group.rootCats.length > 0;
      if (!hasData) continue;

      const hasLoansFromTable = type === 'loan' && (dashboard?.loansSummary?.totalMonthlyPayment ?? 0) > 0 && group.rootCats.length === 0;
      const canDrill = group.rootCats.length > 0 || hasLoansFromTable;

      peripheral.push({
        id: TYPE_GROUP_ID[type],
        name: TYPE_GROUP_LABEL_KEY[type],
        type: type as FinanceCategoryType,
        budgetAmount: group.budgetAmount,
        actualAmount: group.actualAmount,
        hasChildren: canDrill,
        childrenCount: canDrill ? Math.max(group.rootCats.length, 1) : 0,
      });
    }

    return {
      center: {
        id: INCOME_NODE_ID,
        name: 'finance.budget_income',
        type: 'income',
        budgetAmount: incomeBudgeted,
        actualAmount: incomeActual,
        hasChildren: incomeRootCategories.length > 0,
        childrenCount: incomeRootCategories.length,
      },
      peripheral,
      path: [],
    };
  }, [categoryRows, recurringRows, breakdownRows, categoryMap, incomeBudgeted, incomeActual, dashboard]);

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
      const actual = breakdownRows
        .filter((row) => {
          const rowCat = categoryMap.get(row.categoryId);
          if (!rowCat) return false;
          return rowCat.id === child.id || rowCat.parentId === child.id || isDescendantOf(rowCat, child.id, categoryMap);
        })
        .reduce((sum, row) => sum + Math.abs(row.total), 0);

      totalBudget += budget;
      totalActual += actual;

      const grandChildren = categoryRows.filter((c) => c.parentId === child.id);

      return {
        id: child.id,
        name: child.name,
        type: child.type,
        budgetAmount: budget,
        actualAmount: actual,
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
        type: nodes[0]?.type ?? 'expense',
        budgetAmount: totalBudget,
        actualAmount: totalActual,
        hasChildren: true,
        childrenCount: children.length,
      },
      peripheral: nodes,
      path,
    };
  }, [categoryRows, recurringRows, breakdownRows, categoryMap]);

  const navigateTo = useCallback((nodeId: string) => {
    setLevelStack((prev) => {
      const currentLevel = prev.length > 0 ? prev[prev.length - 1] : rootLevel;
      const centerEntry = {
        id: currentLevel.center.id,
        name: currentLevel.center.name.startsWith('finance.') ? '' : currentLevel.center.name,
      };

      if (nodeId === INCOME_NODE_ID) {
        const incomeRootCats = categoryRows.filter((c) => !c.parentId && c.type === 'income');
        if (incomeRootCats.length === 0) return prev;
        const newLevel = buildCategoryLevel(incomeRootCats, [centerEntry], 'finance.budget_income', INCOME_NODE_ID);
        if (newLevel) return [...prev, newLevel];
        return prev;
      }

      const isTypeGroup = nodeId.startsWith('__type__');
      if (isTypeGroup) {
        const type = nodeId.slice('__type__'.length) as TypeGroupKey;
        let rootCats = categoryRows.filter((c) => !c.parentId && c.type === type);
        const labelKey = TYPE_GROUP_LABEL_KEY[type];

        if (rootCats.length === 0 && type === 'loan') {
          const loanRows = planningData.loanRows ?? [];
          if (loanRows.length === 0) return prev;
          const activeLoanNodes: BubbleNode[] = loanRows
            .filter((l: any) => !l.isDeleted)
            .map((l: any) => ({
              id: l.loanId,
              name: l.name,
              type: 'loan' as FinanceCategoryType,
              budgetAmount: l.monthlyPayment ?? l.amount ?? 0,
              actualAmount: 0,
              hasChildren: false,
              childrenCount: 0,
            }));
          const totalLoanBudget = activeLoanNodes.reduce((s: number, n: BubbleNode) => s + n.budgetAmount, 0);
          const newLevel: DrillDownLevel = {
            center: {
              id: nodeId,
              name: labelKey,
              type: 'loan',
              budgetAmount: totalLoanBudget,
              actualAmount: currentLevel.center.actualAmount,
              hasChildren: true,
              childrenCount: activeLoanNodes.length,
            },
            peripheral: activeLoanNodes,
            path: [centerEntry],
          };
          return [...prev, newLevel];
        }

        const newLevel = buildCategoryLevel(rootCats, [centerEntry], labelKey, nodeId);
        if (newLevel) return [...prev, newLevel];
        return prev;
      }

      const catChildren = categoryRows.filter((c) => c.parentId === nodeId);
      const cat = categoryMap.get(nodeId);
      const catName = cat?.name ?? nodeId;
      const newPath = [...currentLevel.path, centerEntry];
      const newLevel = buildCategoryLevel(catChildren, newPath, catName, nodeId);
      if (newLevel) return [...prev, newLevel];
      return prev;
    });
  }, [rootLevel, categoryRows, categoryMap, buildCategoryLevel, planningData.loanRows]);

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
    incomeTotal: incomeActual,
    incomeBudgeted,
  };
}