import { useCallback, useEffect, useRef } from 'react';
import { useCurrentUserId } from '@/lib/auth';
import { budgetRuleRepository, categoryRepository, budgetRepository } from '@/lib/repositories';
import type { BudgetRuleWithId } from '@/lib/repositories/finance/budgetRuleRepository';
import type { Category } from '@/lib/types/finance';
import { useSwipeableTab } from '@/shared/ui/components';
import { measurePerformance } from '@/lib/performance/diagnostics';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';

export type BudgetScreenRule = BudgetRuleWithId & {
  ruleId: string;
  ownerId: string;
  isShared: boolean;
};

export type UseBudgetScreenDataResult = {
  rules: BudgetScreenRule[];
  categories: Category[];
  isLoading: boolean;
  archiveFromMonth: (ruleId: string, fromMonthKey: string) => Promise<void>;
  restoreFromMonth: (categoryId: string, pillar: 'income' | 'expense', monthKey: string) => Promise<void>;
};

type BudgetScreenData = {
  rules: BudgetScreenRule[];
  categories: Category[];
};

export function useBudgetScreenData(): UseBudgetScreenDataResult {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_budgets', 'finance_budget_rules', 'finance_categories', 'share_grants']);
  const key = userId ? `user:${userId}:finance.budget-screen-data:v1` : 'finance.budget-screen-data:anonymous';
  const previousRefreshKey = useRef(refreshKey);
  const snapshot = useQueryRuntime<BudgetScreenData>(key, () => {
    if (!userId) return Promise.resolve({ rules: [], categories: [] });
    return measurePerformance('finance.budget-screen-data', () => Promise.all([
      budgetRepository.getActive(userId),
      categoryRepository.list(userId),
    ]), { reads: 2 }).then(async ([activeBudget, categoryRows]) => {
      const budgetId = activeBudget?.id ?? null;
      const ruleRows = await (budgetId
        ? budgetRuleRepository.listByBudget(budgetId)
        : budgetRuleRepository.listByUser(userId));
      return {
        rules: ruleRows.map((r) => ({
          ...r,
          ruleId: r.id,
          ownerId: r.userId as unknown as string,
          isShared: false,
        })),
        categories: categoryRows,
      };
    }).catch((e) => {
      console.error('[useBudgetScreenData] load failed', e);
      throw e;
    });
  }, {
    userId: userId ?? undefined,
    scopes: ['finance_budgets', 'finance_budget_rules', 'finance_categories', 'share_grants'],
  });

  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey) {
      previousRefreshKey.current = refreshKey;
      queryRuntime.invalidate({ key });
    }
  }, [key, refreshKey]);

  void writeCount;
  const data = snapshot?.data;
  const rules = snapshot?.error ? [] : (data?.rules ?? []);
  const categories = snapshot?.error ? [] : (data?.categories ?? []);
  const isLoading = snapshot === undefined || Boolean(snapshot.isRefreshing);

  const archiveFromMonth = useCallback(
    async (ruleId: string, fromMonthKey: string) => {
      await budgetRuleRepository.archiveBudgetRuleFromMonth(ruleId, fromMonthKey, 0);
    },
    [],
  );

  const restoreFromMonth = useCallback(
    async (categoryId: string, pillar: 'income' | 'expense', monthKey: string) => {
      await budgetRuleRepository.restoreBudgetRuleForMonth(userId!, {
        categoryId,
        pillar,
        monthKey,
      });
    },
    [userId],
  );

  return { rules, categories, isLoading, archiveFromMonth, restoreFromMonth };
}
