import { useMemo, useState, useCallback } from 'react';

import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/hooks/useCachedQuery';

import { formatFinanceMonthLabel } from '../utils';
import { useFinanceDashboard } from './useFinanceDashboard';
import { useFinanceScope } from './useFinanceScope';
import { useFinancePlanningData } from './useFinanceScreenData';
import { useTransactions } from './useTransactions';
import { useVisibleAccounts } from './useFinanceSharing';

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
  accountTypeFilter?: 'income' | 'savings' | 'investment' | 'expense';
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

export const INCOME_NODE_ID = '__income__';
export const SAVINGS_NODE_ID = '__savings__';
export const INVESTMENTS_NODE_ID = '__investments__';

const SAVINGS_COLOR = '#3B82F6';
const INVESTMENTS_COLOR = '#F59E0B';

type GroupFilter = 'income' | 'savings' | 'investment' | 'expense';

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

function txMatchesFilter(
  tx: any,
  accountTypeMap: Map<string, string> | undefined,
  filter: GroupFilter | undefined,
): boolean {
  if (!filter || !accountTypeMap) return true;
  if (filter === 'income') return tx.kind === 'income';
  const accountType = accountTypeMap.get(tx.accountId);
  if (!accountType) return false;
  if (filter === 'savings') {
    if (tx.kind === 'transfer' && tx.toAccountId) {
      return accountTypeMap.get(tx.toAccountId) === 'savings' || accountType === 'savings';
    }
    return tx.kind === 'expense' && accountType === 'savings';
  }
  if (filter === 'investment') {
    if (tx.kind === 'transfer' && tx.toAccountId) {
      return accountTypeMap.get(tx.toAccountId) === 'investment' || accountType === 'investment';
    }
    return tx.kind === 'expense' && accountType === 'investment';
  }
  if (filter === 'expense') return tx.kind === 'expense' && (accountType === 'checking' || accountType === 'credit');
  return false;
}

function recurringMatchesFilter(
  r: any,
  accountTypeMap: Map<string, string> | undefined,
  filter: GroupFilter | undefined,
): boolean {
  if (!filter || !accountTypeMap) return true;
  if (filter === 'income') return r.kind === 'income';
  const accountType = accountTypeMap.get(r.accountId);
  if (!accountType) return false;
  if (filter === 'savings') return r.kind === 'expense' && accountType === 'savings';
  if (filter === 'investment') return r.kind === 'expense' && accountType === 'investment';
  if (filter === 'expense') return r.kind === 'expense' && (accountType === 'checking' || accountType === 'credit');
  return false;
}

function sumRecurringForCategory(
  cat: CategoryRow,
  recurringRows: any[],
  categoryMap: Map<string, CategoryRow>,
  accountTypeMap?: Map<string, string>,
  groupFilter?: GroupFilter,
): number {
  let total = 0;
  for (const r of recurringRows) {
    const rCat = categoryMap.get(r.categoryId);
    if (!rCat) continue;
    if (r.loanId) continue;
    if (!recurringMatchesFilter(r, accountTypeMap, groupFilter)) continue;
    if (rCat.id === cat.id || isDescendantOf(rCat, cat.id, categoryMap)) {
      total += r.actualAmount ?? r.amount;
    }
  }
  return total;
}

function getBudgetForCategory(
  cat: CategoryRow,
  recurringRows: any[],
  categoryMap: Map<string, CategoryRow>,
  accountTypeMap?: Map<string, string>,
  groupFilter?: GroupFilter,
): number {
  if ((groupFilter === undefined || groupFilter === 'savings' || groupFilter === 'investment') && cat.monthlyBudget !== undefined && cat.monthlyBudget > 0) return cat.monthlyBudget;
  return sumRecurringForCategory(cat, recurringRows, categoryMap, accountTypeMap, groupFilter);
}

function sumRecurringPending(
  cat: CategoryRow,
  recurringRows: any[],
  categoryMap: Map<string, CategoryRow>,
  accountTypeMap?: Map<string, string>,
  groupFilter?: GroupFilter,
): number {
  let total = 0;
  for (const r of recurringRows) {
    const rCat = categoryMap.get(r.categoryId);
    if (!rCat) continue;
    if (r.loanId) continue;
    if (!recurringMatchesFilter(r, accountTypeMap, groupFilter)) continue;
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
  accountTypeMap?: Map<string, string>,
  groupFilter?: GroupFilter,
): number {
  let actual = 0;
  for (const tx of transactions) {
    if (tx.kind === 'initial_balance') continue;
    if (tx.kind === 'transfer' && (!groupFilter || (groupFilter !== 'savings' && groupFilter !== 'investment'))) continue;
    if (!tx.categoryId) continue;
    if (!txMatchesFilter(tx, accountTypeMap, groupFilter)) continue;
    const txCat = categoryMap.get(tx.categoryId);
    if (!txCat) continue;
    if (txCat.id === cat.id || isDescendantOf(txCat, cat.id, categoryMap)) {
      let signedAmount: number;
      if (tx.kind === 'transfer') {
        const toAccountType = tx.toAccountId ? accountTypeMap?.get(tx.toAccountId) : undefined;
        const fromAccountType = accountTypeMap?.get(tx.accountId);
        if (groupFilter === 'savings') {
          signedAmount = toAccountType === 'savings' ? tx.amount : -tx.amount;
        } else if (groupFilter === 'investment') {
          signedAmount = toAccountType === 'investment' ? tx.amount : -tx.amount;
        } else {
          signedAmount = -tx.amount;
        }
      } else {
        signedAmount = tx.kind === 'income' ? tx.amount : -tx.amount;
      }
      actual += signedAmount;
    }
  }
  const pending = sumRecurringPending(cat, recurringRows, categoryMap, accountTypeMap, groupFilter);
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
  const { accounts } = useVisibleAccounts();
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

  const accountTypeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of (accounts ?? [])) {
      map.set(acc.id, acc.type);
    }
    return map;
  }, [accounts]);

  const hasSavingsAccounts = useMemo(() => {
    for (const acc of (accounts ?? [])) {
      if (acc.type === 'savings') return true;
    }
    return false;
  }, [accounts]);

  const hasInvestmentAccounts = useMemo(() => {
    for (const acc of (accounts ?? [])) {
      if (acc.type === 'investment') return true;
    }
    return false;
  }, [accounts]);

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

    let totalSavingsBudget = 0;
    let totalSavingsActual = 0;
    let hasSavingsActivity = false;

    for (const cat of rootCats) {
      const budget = sumRecurringForCategory(cat, recurringRows, categoryMap, accountTypeMap, 'savings');
      const realized = getRealizedForCategory(cat, txData ?? [], recurringRows, categoryMap, accountTypeMap, 'savings');
      totalSavingsBudget += budget;
      totalSavingsActual += realized;
      if (budget > 0 || realized !== 0) hasSavingsActivity = true;
    }

    let totalInvestmentsBudget = 0;
    let totalInvestmentsActual = 0;
    let hasInvestmentsActivity = false;

    for (const cat of rootCats) {
      const budget = sumRecurringForCategory(cat, recurringRows, categoryMap, accountTypeMap, 'investment');
      const realized = getRealizedForCategory(cat, txData ?? [], recurringRows, categoryMap, accountTypeMap, 'investment');
      totalInvestmentsBudget += budget;
      totalInvestmentsActual += realized;
      if (budget > 0 || realized !== 0) hasInvestmentsActivity = true;
    }

    if (hasSavingsAccounts && hasSavingsActivity) {
      peripheral.push({
        id: SAVINGS_NODE_ID,
        name: 'finance.budget_savings',
        budgetAmount: totalSavingsBudget,
        actualAmount: totalSavingsActual,
        color: SAVINGS_COLOR,
        hasChildren: totalSavingsBudget > 0 || totalSavingsActual !== 0,
        childrenCount: 0,
      });
    }

    if (hasInvestmentAccounts && hasInvestmentsActivity) {
      peripheral.push({
        id: INVESTMENTS_NODE_ID,
        name: 'finance.budget_investments',
        budgetAmount: totalInvestmentsBudget,
        actualAmount: totalInvestmentsActual,
        color: INVESTMENTS_COLOR,
        hasChildren: totalInvestmentsBudget > 0 || totalInvestmentsActual !== 0,
        childrenCount: 0,
      });
    }

    for (const cat of rootCats) {
      const budget = getBudgetForCategory(cat, recurringRows, categoryMap, accountTypeMap, 'expense');
      const realized = getRealizedForCategory(cat, txData ?? [], recurringRows, categoryMap, accountTypeMap, 'expense');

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

    const hasIncomeChildren = incomeRecurringRows.length > 0 || incomeActual > 0;

    return {
      center: {
        id: INCOME_NODE_ID,
        name: 'finance.budget_income',
        budgetAmount: incomeBudgeted,
        actualAmount: incomeRealized,
        hasChildren: hasIncomeChildren,
        childrenCount: hasIncomeChildren ? 1 : 0,
      },
      peripheral,
      path: [],
    };
  }, [categoryRows, recurringRows, txData, categoryMap, accountTypeMap, hasSavingsAccounts, hasInvestmentAccounts, incomeBudgeted, incomeRealized, incomeRecurringRows, incomeActual]);

  const buildCategoryLevel = useCallback((
    children: CategoryRow[],
    path: Array<{ id: string; name: string }>,
    centerName: string,
    centerId?: string,
    groupFilter?: GroupFilter,
  ): DrillDownLevel | null => {
    if (children.length === 0) return null;

    let totalBudget = 0;
    let totalActual = 0;

    const nodes: BubbleNode[] = [];

    for (const child of children) {
      const budget = sumRecurringForCategory(child, recurringRows, categoryMap, accountTypeMap, groupFilter);
      const realized = getRealizedForCategory(child, txData ?? [], recurringRows, categoryMap, accountTypeMap, groupFilter);
      const includeMonthlyBudget = groupFilter === 'savings' || groupFilter === 'investment';
      const hasNonGroupActivity =
        getRealizedForCategory(child, txData ?? [], recurringRows, categoryMap, accountTypeMap, 'expense') !== 0 ||
        getRealizedForCategory(child, txData ?? [], recurringRows, categoryMap, accountTypeMap, 'income') !== 0;
      const monthlyBudget = includeMonthlyBudget && !hasNonGroupActivity && child.monthlyBudget !== undefined && child.monthlyBudget > 0 ? child.monthlyBudget : 0;
      const hasActivity = budget > 0 || realized !== 0;
      const effectiveBudget = hasActivity ? Math.max(budget, monthlyBudget) : 0;

      if (effectiveBudget <= 0 && realized === 0) continue;

      totalBudget += effectiveBudget;
      totalActual += realized;

      const grandChildren = categoryRows.filter((c) => c.parentIds && c.parentIds.includes(child.id));

      nodes.push({
        id: child.id,
        name: child.name,
        budgetAmount: effectiveBudget,
        actualAmount: realized,
        color: child.color,
        icon: child.icon,
        categoryId: child.id as Id<'finance_categories'>,
        hasChildren: grandChildren.length > 0,
        childrenCount: grandChildren.length,
      });
    }

    return {
      center: {
        id: centerId ?? (path.length > 0 ? path[path.length - 1].id : ''),
        name: centerName,
        budgetAmount: totalBudget,
        actualAmount: totalActual,
        hasChildren: true,
        childrenCount: nodes.length,
      },
      peripheral: nodes,
      path,
      accountTypeFilter: groupFilter,
    };
  }, [categoryRows, recurringRows, txData, categoryMap, accountTypeMap]);

  const buildGroupLevel = useCallback((
    groupFilter: GroupFilter,
    centerName: string,
    centerId: string,
    centerColor: string,
    currentPath: Array<{ id: string; name: string }>,
    centerEntry: { id: string; name: string },
  ): DrillDownLevel | null => {
    const rootCats = categoryRows.filter((c) => !c.parentIds || c.parentIds.length === 0);

    let totalBudget = 0;
    let totalActual = 0;
    const nodes: BubbleNode[] = [];

    for (const cat of rootCats) {
      const budget = sumRecurringForCategory(cat, recurringRows, categoryMap, accountTypeMap, groupFilter);
      const realized = getRealizedForCategory(cat, txData ?? [], recurringRows, categoryMap, accountTypeMap, groupFilter);
      const includeMonthlyBudget = groupFilter === 'savings' || groupFilter === 'investment';
      const hasNonGroupActivity =
        getRealizedForCategory(cat, txData ?? [], recurringRows, categoryMap, accountTypeMap, 'expense') !== 0 ||
        getRealizedForCategory(cat, txData ?? [], recurringRows, categoryMap, accountTypeMap, 'income') !== 0;
      const monthlyBudget = includeMonthlyBudget && !hasNonGroupActivity && cat.monthlyBudget !== undefined && cat.monthlyBudget > 0 ? cat.monthlyBudget : 0;
      const hasActivity = budget > 0 || realized !== 0;
      const effectiveBudget = hasActivity ? Math.max(budget, monthlyBudget) : 0;

      if (effectiveBudget <= 0 && realized === 0) continue;

      totalBudget += effectiveBudget;
      totalActual += realized;

      const grandChildren = categoryRows.filter((c) => c.parentIds && c.parentIds.includes(cat.id));

      nodes.push({
        id: cat.id,
        name: cat.name,
        budgetAmount: effectiveBudget,
        actualAmount: realized,
        color: cat.color,
        icon: cat.icon,
        categoryId: cat.id as Id<'finance_categories'>,
        hasChildren: grandChildren.length > 0,
        childrenCount: grandChildren.length,
      });
    }

    if (nodes.length === 0) return null;

    const newPath = [...currentPath, centerEntry];

    return {
      center: {
        id: centerId,
        name: centerName,
        budgetAmount: totalBudget,
        actualAmount: totalActual,
        color: centerColor,
        hasChildren: true,
        childrenCount: nodes.length,
      },
      peripheral: nodes,
      path: newPath,
      accountTypeFilter: groupFilter,
    };
  }, [categoryRows, recurringRows, txData, categoryMap, accountTypeMap]);

  const navigateTo = useCallback((nodeId: string) => {
    setLevelStack((prev) => {
      const currentLevel = prev.length > 0 ? prev[prev.length - 1] : rootLevel;
      const centerEntry = {
        id: currentLevel.center.id,
        name: currentLevel.center.name.startsWith('finance.') ? '' : currentLevel.center.name,
      };

      if (nodeId === INCOME_NODE_ID) {
        const result = buildGroupLevel('income', 'finance.budget_income', INCOME_NODE_ID, '', currentLevel.path, centerEntry);
        return result ? [...prev, result] : prev;
      }

      if (nodeId === SAVINGS_NODE_ID) {
        const result = buildGroupLevel('savings', 'finance.budget_savings', SAVINGS_NODE_ID, SAVINGS_COLOR, currentLevel.path, centerEntry);
        return result ? [...prev, result] : prev;
      }

      if (nodeId === INVESTMENTS_NODE_ID) {
        const result = buildGroupLevel('investment', 'finance.budget_investments', INVESTMENTS_NODE_ID, INVESTMENTS_COLOR, currentLevel.path, centerEntry);
        return result ? [...prev, result] : prev;
      }

      const filter = currentLevel.accountTypeFilter ?? 'expense';
      const catChildren = categoryRows.filter((c) => c.parentIds && c.parentIds.includes(nodeId));
      const cat = categoryMap.get(nodeId);
      const catName = cat?.name ?? nodeId;
      const newPath = [...currentLevel.path, centerEntry];
      const newLevel = buildCategoryLevel(catChildren, newPath, catName, nodeId, filter);
      if (newLevel) return [...prev, newLevel];
      return prev;
    });
  }, [rootLevel, categoryRows, categoryMap, buildCategoryLevel, buildGroupLevel]);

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
