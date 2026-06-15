import { useCallback, useMemo } from 'react';

import { api, type Id } from '@/lib/convex/queries';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { useFinanceScope } from './useFinanceScope';

export type PillarViewRow = {
  id: string;
  name: string;
  pillar: 'income' | 'expense' | 'savings' | 'investment';
  categoryId?: Id<'finance_categories'>;
  goalId?: Id<'finance_goals'>;
  ruleId?: Id<'finance_budget_rules'>;
  planned: number;
  realized: number;
  pending: number;
  monthsUntilTarget?: number;
  goalStatus?: 'on_track' | 'behind' | 'ahead';
  isContainer?: boolean;
  ruleKind?: 'fixed' | 'goal';
  isShared?: boolean;
  ownerId?: Id<'users'>;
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
 * Hook that subscribes to the new pillar-aware merge engine.
 *
 * Returns the same shape as `usePresupuestoData.rootLevel` for the
 * current month, but each row carries planned/realized/pending
 * numbers and (for goal rules) monthsUntilTarget + goalStatus. The
 * root rows include container rows for `savings` and `investment`.
 *
 * This is the read-side hook used by the new bubble/list view in
 * PresupuestoScreen. The existing `usePresupuestoData` hook is still
 * used when the feature flag is off; see `useBudgetFeatureFlag`.
 */
export function usePillarBubbleView(
  monthKey?: string,
): UsePillarBubbleViewResult {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );

  const resolvedMonthKey = monthKey ?? defaultMonthKey();

  const view = useCachedQuery(api['finance/presupuestoEngine'].getPillarBubbleView, {
    monthKey: resolvedMonthKey,
    ...scopeQueryParams,
  }) as PillarView | undefined;

  return {
    isLoading: view === undefined,
    view,
    monthKey: resolvedMonthKey,
  };
}

function defaultMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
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

void useCallback;
