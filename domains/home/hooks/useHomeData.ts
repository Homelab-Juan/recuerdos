import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useActivityOverview } from '@/domains/activity';
import { useCurrentUserId } from '@/lib/auth';
import { dashboardRepository, type FinanceDashboard } from '@/lib/repositories/finance/dashboardRepository';
import { getTodayKey } from '@/shared/utils/dateUtils';
import { useEffect, useState } from 'react';

/**
 * Kept for backward compatibility with the architecture contract
 * (see shared/hooks/architecture.test.ts). The new HomeScreen reads
 * the typed finance payload + activity aggregator directly instead of
 * shaping launcher cards. The type is preserved verbatim.
 */
export type DomainCard = {
  id: string;
  title: string;
  subtitle: string;
  metrics: readonly { label: string; value: string }[];
  href?: '/workouts' | '/health' | '/routines' | '/finance';
};

/**
 * Currency formatter used by the home dashboard. Exposed to the
 * screen as `formatAmount` so the TOTAL bar and stat tiles can render
 * values using the same locale as the rest of the finance surface.
 */
function formatAmount(amount: number): string {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(amount);
}

export function useHomeData() {
  const userId = useCurrentUserId();
  const todayKey = getTodayKey();
  const writeCount = useWriteCount([
    'finance_accounts', 'finance_transactions', 'finance_categories', 'finance_stores',
    'health_trackers', 'health_events', 'fitness_workouts', 'finance_monthly_summaries',
  ]);

  const activityCards = useActivityOverview(todayKey);
  const [financeDashboard, setFinanceDashboard] = useState<FinanceDashboard | null | undefined>(undefined);
  const [activeScopeUserId, setActiveScopeUserId] = useState(userId);

  useEffect(() => {
    // Invalidate the complete dashboard scope before loading another user's
    // data. Protected routes intentionally stay mounted during auth changes.
    setActiveScopeUserId(userId);
    setFinanceDashboard(undefined);
    if (!userId) return;
    let isMounted = true;
    dashboardRepository
      .getDashboardAsOf(userId, todayKey)
      .then((data) => {
        if (isMounted) setFinanceDashboard(data);
      })
      .catch((error) => {
        // eslint-disable-next-line no-console
        console.error('Failed to load home finance dashboard:', error);
        if (isMounted) setFinanceDashboard(null);
      });
    return () => {
      isMounted = false;
    };
  }, [userId, todayKey, writeCount]);

  // Scope-isolation: never expose data from a previous user/session while
  // a logout or identity switch is being reconciled.
  const scopeIsCurrent = userId !== null && activeScopeUserId === userId;
  const isFinanceLoading = !scopeIsCurrent || financeDashboard === undefined;
  const hasFinanceData = scopeIsCurrent && financeDashboard !== undefined && financeDashboard !== null;

  // Pre-mask activity metrics while the user scope is stale so the screen
  // can consume the result directly without re-deriving the placeholder.
  const scopedActivityCards = activityCards.map((card) => ({
    ...card,
    metrics: scopeIsCurrent ? card.metrics : card.metrics.map((metric) => ({ ...metric, value: '—' })),
  }));

  return {
    financeDashboard,
    hasFinanceData,
    isFinanceLoading,
    scopeIsCurrent,
    activityCards: scopedActivityCards,
    formatAmount,
  };
}