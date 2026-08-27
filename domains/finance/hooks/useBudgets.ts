import { useCallback, useEffect, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { useSwipeableTab } from '@/shared/ui/components';
import { budgetRepository, budgetRuleRepository } from '@/lib/repositories';
import type { BudgetId, UserId } from '@/lib/types/branded';

export type BudgetRow = {
  _id: BudgetId;
  userId: UserId;
  name: string;
  createdAt: number;
  updatedAt: number;
  isShared: boolean;
  sharedFrom?: UserId;
  sharedFromName?: string;
};

function toBudgetRow(
  b: { id: BudgetId; userId: UserId; name: string; createdAt: number; updatedAt: number },
  viewerId?: UserId,
): BudgetRow {
  const isShared = !!viewerId && b.userId !== viewerId
  return {
    _id: b.id,
    userId: b.userId,
    name: b.name,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
    isShared,
    ...(isShared ? { sharedFrom: b.userId } : {}),
  }
}

export function useBudgets(): {
  budgets: BudgetRow[] | undefined;
  isLoading: boolean;
} {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_budgets', 'finance_budget_rules']);
  const [budgets, setBudgets] = useState<BudgetRow[] | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) return;
    const data = await budgetRepository.list(userId);
    setBudgets(data.map((b) => toBudgetRow(b, userId)));
  }, [userId]);

  useEffect(() => {
    setBudgets(undefined);
    load();
  }, [load, refreshKey, writeCount]);

  return { budgets, isLoading: budgets === undefined };
}

export function useActiveBudgetRow(): {
  active: BudgetRow | null | undefined;
} {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_budgets', 'finance_budget_rules']);
  const [active, setActive] = useState<BudgetRow | null | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) return;
    const activeBudget = await budgetRepository.getActive(userId);
    if (!activeBudget) {
      setActive(null);
      return;
    }
    const all = await budgetRepository.list(userId);
    const enriched = all.find((b) => b.id === activeBudget.id);
    setActive(enriched ? toBudgetRow(enriched, userId) : toBudgetRow(activeBudget, userId));
  }, [userId]);

  useEffect(() => {
    setActive(undefined);
    load();
  }, [load, refreshKey, writeCount]);

  return { active };
}

export function useCreateBudget(): {
  createBudget: (args: { name: string }) => Promise<BudgetId>;
  isPending: boolean;
} {
  const userId = useCurrentUserId();

  const createBudget = useCallback(
    async (args: { name: string }): Promise<BudgetId> => {
      const result = await budgetRepository.create({
        userId: userId!,
        name: args.name,
      });
      return result.data.id;
    },
    [userId],
  );

  return { createBudget, isPending: false };
}

export function useUpdateBudget(): {
  updateBudget: (args: { budgetId: BudgetId; name: string }) => Promise<void>;
  isPending: boolean;
} {
  const updateBudget = useCallback(
    async (args: { budgetId: BudgetId; name: string }) => {
      await budgetRepository.update(args.budgetId, { name: args.name });
    },
    [],
  );

  return { updateBudget, isPending: false };
}

export function useArchiveBudget(): {
  archiveBudget: (args: { budgetId: BudgetId }) => Promise<void>;
  isPending: boolean;
} {
  const archiveBudget = useCallback(
    async (args: { budgetId: BudgetId }) => {
      await budgetRepository.deleteBudget(args.budgetId);
    },
    [],
  );

  return { archiveBudget, isPending: false };
}

export function useSetActiveBudget(): {
  setActiveBudget: (args: { budgetId: BudgetId }) => Promise<void>;
  isPending: boolean;
} {
  const userId = useCurrentUserId();

  const setActiveBudget = useCallback(
    async (args: { budgetId: BudgetId }) => {
      await budgetRepository.setActive(userId!, args.budgetId);
    },
    [userId],
  );

  return { setActiveBudget, isPending: false };
}

export function useDuplicateBudget(): {
  duplicateBudget: (args: { budgetId: BudgetId }) => Promise<BudgetId>;
  isPending: boolean;
} {
  const userId = useCurrentUserId();

  const duplicateBudget = useCallback(
    async (args: { budgetId: BudgetId }): Promise<BudgetId> => {
      const original = await budgetRepository.getById(args.budgetId);
      if (!original) throw new Error('Budget not found');

      const result = await budgetRepository.create({
        userId: userId!,
        name: `${original.name} (copia)`,
      });

      const rules = await budgetRuleRepository.listByBudget(args.budgetId);
      for (const rule of rules) {
        await budgetRuleRepository.create({
          userId: userId!,
          categoryId: rule.categoryId,
          budgetId: result.data.id,
          pillar: rule.pillar,
          kind: rule.kind,
          amount: rule.amount,
          frequency: rule.frequency,
          goalId: rule.goalId,
          monthKey: rule.monthKey,
          monthOfYear: rule.monthOfYear,
          isActive: rule.isActive,
        });
      }

      return result.data.id;
    },
    [userId],
  );

  return { duplicateBudget, isPending: false };
}
