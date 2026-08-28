import { useCallback, useEffect, useState } from 'react';
import { useCurrentUserId } from '@/lib/auth';
import { budgetRuleRepository, categoryRepository, budgetRepository } from '@/lib/repositories';
import type { BudgetRuleWithId } from '@/lib/repositories/finance/budgetRuleRepository';
import type { Category } from '@/lib/types/finance';
import { useSwipeableTab } from '@/shared/ui/components';
import { measurePerformance } from '@/lib/performance/diagnostics';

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

export function useBudgetScreenData(): UseBudgetScreenDataResult {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_budgets', 'finance_budget_rules', 'finance_categories', 'share_grants']);
  const [rules, setRules] = useState<BudgetScreenRule[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!userId) {
      setRules([]);
      setCategories([]);
      return;
    }
    let cancelled = false;
    setIsLoading(true);

    const load = async () => {
      try {
        const [activeBudget, categoryRows] = await measurePerformance('finance.budget-screen-data', () => Promise.all([
          budgetRepository.getActive(userId),
          categoryRepository.list(userId),
        ]), { reads: 2 });
        const budgetId = activeBudget?.id ?? null;
        const ruleRows = await (budgetId
          ? budgetRuleRepository.listByBudget(budgetId)
          : budgetRuleRepository.listByUser(userId));
        if (cancelled) return;
        setRules(
          ruleRows.map((r) => ({
            ...r,
            ruleId: r.id,
            ownerId: r.userId as unknown as string,
            isShared: false,
          })),
        );
        setCategories(categoryRows);
      } catch (e) {
        console.error('[useBudgetScreenData] load failed', e);
        if (!cancelled) {
          setRules([]);
          setCategories([]);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey, writeCount]);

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
