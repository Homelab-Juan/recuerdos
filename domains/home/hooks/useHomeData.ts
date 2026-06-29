import { useActivityOverview } from '@/domains/activity';
import { getTodayKey } from '@/shared/utils/dateUtils';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';
import { useMemo } from 'react';
import { t } from '@/i18n';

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
  const todayKey = getTodayKey();
  const monthKey = todayKey.slice(0, 7);

  const activityCards = useActivityOverview(todayKey);
  const financeDashboard = useCachedQuery(api["finance/dashboard"].getFinanceDashboard, { monthKey, scope: 'personal' });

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
          value: financeDashboard === undefined ? t('common.loading') : formatCurrency(financeDashboard.accounts.netWorth),
        },
        {
          label: t('finance.monthly_net'),
          value: financeDashboard === undefined ? t('common.loading') : formatCurrency(financeDashboard.summary.netBalance),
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