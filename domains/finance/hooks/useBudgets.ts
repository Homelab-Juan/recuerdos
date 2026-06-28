// ── Budgets hook ────────────────────────────────────────────────────────────
//
// Reads the user's budgets (own + shared via the budget-root
// cascade — see `convex/finance/budgets.ts` listBudgets) and
// surfaces the active budget + mutations for create/update/
// archive/setActive.

import { useConvexMutation } from '@/lib/convex/mutations';
import { type Id, api } from '@/lib/convex/queries';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';

export type BudgetRow = {
  _id: Id<'finance_budgets'>;
  _creationTime: number;
  userId: Id<'users'>;
  name: string;
  isDeleted: boolean;
  createdAt: number;
  updatedAt: number;
  isShared: boolean;
  sharedFrom?: Id<'users'>;
  sharedFromName?: string;
};

export function useBudgets(): {
  budgets: BudgetRow[] | undefined;
  isLoading: boolean;
} {
  const budgets = useCachedQuery(api['finance/budgets'].listBudgets, {}) as
    | BudgetRow[]
    | undefined;
  return { budgets, isLoading: budgets === undefined };
}

export function useActiveBudgetRow(): {
  active: BudgetRow | null | undefined;
} {
  // getActiveBudget returns the full doc; we need to merge with
  // listBudgets to get the isShared tag. For the active case
  // (the most common path) the budget is usually the user's own,
  // so we read both queries in parallel.
  const { budgets } = useBudgets();
  const activeDoc = useCachedQuery(
    api['finance/budgets'].getActiveBudget,
    {},
  ) as BudgetRow | null | undefined;
  if (activeDoc === undefined || activeDoc === null) return { active: undefined };
  const enriched = budgets?.find((b) => b._id === activeDoc._id);
  return { active: enriched ?? { ...activeDoc, isShared: false } };
}

export function useCreateBudget(): {
  createBudget: (args: { name: string; groupId?: Id<'finance_groups'>; skipAutoCreate?: boolean }) => Promise<Id<'finance_budgets'>>;
  isPending: boolean;
} {
  const mut = useConvexMutation(api['finance/budgets'].createBudget);
  return {
    createBudget: (args) => mut(args) as Promise<Id<'finance_budgets'>>,
    isPending: false,
  };
}

export function useUpdateBudget(): {
  updateBudget: (args: { budgetId: Id<'finance_budgets'>; name: string }) => Promise<void>;
  isPending: boolean;
} {
  const mut = useConvexMutation(api['finance/budgets'].updateBudget);
  return {
    updateBudget: (args) => mut(args) as Promise<void>,
    isPending: false,
  };
}

export function useArchiveBudget(): {
  archiveBudget: (args: { budgetId: Id<'finance_budgets'> }) => Promise<void>;
  isPending: boolean;
} {
  const mut = useConvexMutation(api['finance/budgets'].archiveBudget);
  return {
    archiveBudget: (args) => mut(args) as Promise<void>,
    isPending: false,
  };
}

export function useSetActiveBudget(): {
  setActiveBudget: (args: { budgetId: Id<'finance_budgets'> }) => Promise<void>;
  isPending: boolean;
} {
  const mut = useConvexMutation(api['finance/budgets'].setActiveBudget);
  return {
    setActiveBudget: (args) => mut(args) as Promise<void>,
    isPending: false,
  };
}

export function useDuplicateBudget(): {
  duplicateBudget: (args: { budgetId: Id<'finance_budgets'> }) => Promise<Id<'finance_budgets'>>;
  isPending: boolean;
} {
  const mut = useConvexMutation(api['finance/budgets'].duplicateBudget);
  return {
    duplicateBudget: (args) => mut(args) as Promise<Id<'finance_budgets'>>,
    isPending: false,
  };
}
