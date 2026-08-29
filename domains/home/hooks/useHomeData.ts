import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useActivityOverview } from '@/domains/activity';
import { t } from '@/i18n';
import { useCurrentUserId } from '@/lib/auth';
import { dashboardRepository, type FinanceDashboard } from '@/lib/repositories/finance/dashboardRepository';
import { getTodayKey } from '@/shared/utils/dateUtils';
import { useEffect, useMemo, useState } from 'react';

export type DomainCard = {
  id: string;
  title: string;
  subtitle: string;
  metrics: readonly { label: string; value: string }[];
  href?: '/workouts' | '/health' | '/routines' | '/finance';
};

function formatCurrency(amount: number): string {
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

  const domainCards = useMemo((): readonly DomainCard[] => {
    const scopeIsCurrent = userId !== null && activeScopeUserId === userId;
    const cards: DomainCard[] = activityCards.map((card) => ({
      ...card,
      // Never expose activity values from the previous local scope while a
      // logout or identity switch is being reconciled.
      metrics: scopeIsCurrent ? card.metrics : card.metrics.map((metric) => ({ ...metric, value: '—' })),
    }));

    cards.push({
      id: 'finance',
      title: t('tabs.finance'),
      subtitle: t('home.current_month'),
      href: '/finance',
      metrics: [
        {
          label: t('finance.current_balance'),
          value:
              !scopeIsCurrent || financeDashboard === undefined
              ? '—'
              : financeDashboard === null
                ? '—'
                : formatCurrency(financeDashboard.accounts.netWorth),
        },
        {
          label: t('finance.monthly_net'),
          value:
              !scopeIsCurrent || financeDashboard === undefined
              ? '—'
              : financeDashboard === null
                ? '—'
                : formatCurrency(financeDashboard.summary.effectiveNetBalance),
        },
      ],
    });

    cards.push({
      id: 'home',
      title: t('tabs.home'),
      subtitle: t('home.general_status'),
      metrics: [
        { label: t('home.tasks'), value: `7 ${t('home.pending_tasks')}` },
        { label: t('home.shopping'), value: `3 ${t('home.shopping_lists')}` },
      ],
    });

    return cards;
  }, [activeScopeUserId, activityCards, financeDashboard, userId]);

  return {
    domainCards,
  };
}
