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

  useEffect(() => {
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
    const cards: DomainCard[] = [...activityCards];

    cards.push({
      id: 'finance',
      title: t('tabs.finance'),
      subtitle: t('home.current_month'),
      href: '/finance',
      metrics: [
        {
          label: t('finance.current_balance'),
          value:
            financeDashboard === undefined
              ? t('common.loading')
              : financeDashboard === null
                ? '—'
                : formatCurrency(financeDashboard.accounts.netWorth),
        },
        {
          label: t('finance.monthly_net'),
          value:
            financeDashboard === undefined
              ? t('common.loading')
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
  }, [activityCards, financeDashboard]);

  return {
    domainCards,
  };
}
