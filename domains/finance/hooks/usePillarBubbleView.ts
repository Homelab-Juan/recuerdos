import { useCallback, useEffect, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { useSwipeableTab } from '@/shared/ui/components';
import { budgetEngineRepository } from '@/lib/repositories';
import { defaultMonthKey } from './useFinanceDashboard';
import { useActiveBudgetRow } from './useBudgets';

export type PillarViewRow = {
  id: string;
  name: string;
  pillar: 'income' | 'expense' | 'savings' | 'investment';
  color?: string;
  categoryId?: string;
  goalId?: string;
  ruleId?: string;
  planned: number;
  realized: number;
  pending: number;
  monthsUntilTarget?: number;
  goalStatus?: 'on_track' | 'behind' | 'ahead';
  isContainer?: boolean;
  ruleKind?: 'fixed' | 'goal' | 'one_month';
  frequency?: string;
  monthKey?: string;
  isShared?: boolean;
  ownerId?: string;
};

export type PillarTotals = {
  planned: number;
  realized: number;
  pending: number;
};

export type PillarView = {
  monthKey: string;
  today: string;
  rows: PillarViewRow[];
  totalsByPillar: Record<
    'income' | 'expense' | 'savings' | 'investment',
    PillarTotals
  >;
};

export type UsePillarBubbleViewResult = {
  isLoading: boolean;
  view: PillarView | undefined;
  monthKey: string;
};

/**
 * Hook that subscribes to the pillar-aware merge engine.
 *
 * Returns the same shape as the legacy `usePresupuestoData.rootLevel`
 * for the current month, but each row carries planned/realized/pending
 * numbers and (for goal rules) monthsUntilTarget + goalStatus. The
 * root rows include container rows for `savings` and `investment`.
 *
 * This is the read-side hook used by the new bubble/list view in
 * BudgetScreen. It is the only path: the engine feature flag
 * has been removed and the legacy drill-down tree is gone.
 */
export function usePillarBubbleView(
  monthKey?: string,
): UsePillarBubbleViewResult {
  const resolvedMonthKey = monthKey ?? defaultMonthKey();
  const userId = useCurrentUserId();
  const { active } = useActiveBudgetRow();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_budgets', 'finance_budget_rules', 'finance_goals', 'finance_categories', 'finance_accounts', 'finance_recurring', 'finance_transactions', 'finance_split_items', 'share_grants']);
  const [view, setView] = useState<PillarView | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) return;
    const result = await budgetEngineRepository.getPillarBubbleView(
      userId,
      resolvedMonthKey,
      active?._id,
    );
    setView(result);
  }, [userId, resolvedMonthKey, active?._id]);

  useEffect(() => {
    setView(undefined);
    load();
  }, [load, refreshKey, writeCount]);

  return {
    isLoading: view === undefined,
    view,
    monthKey: resolvedMonthKey,
  };
}



// Re-export for convenience.
export const PILLARS = ['income', 'expense', 'savings', 'investment'] as const;
export type Pillar = (typeof PILLARS)[number];

// Helper for the PillarListView component: group rows by pillar and
// return sections in canonical order. Pure function, exported so the
// component can memoise the result.
export function groupRowsByPillar(rows: PillarViewRow[]): Record<Pillar, PillarViewRow[]> {
  const groups: Record<Pillar, PillarViewRow[]> = {
    income: [],
    expense: [],
    savings: [],
    investment: [],
  };
  for (const r of rows) {
    groups[r.pillar].push(r);
  }
  return groups;
}
