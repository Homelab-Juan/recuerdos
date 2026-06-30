import { useActivityOverview } from '@/domains/activity';
import { getTodayKey } from '@/shared/utils/dateUtils';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api, type Id } from '@/lib/convex/queries';
import { getItem } from '@/lib/mmkv';
import { useMemo } from 'react';
import { t } from '@/i18n';

type FinanceScope = 'personal' | 'group' | 'all' | 'shared';
type FinanceScopeQueryParams = { scope: FinanceScope; groupId?: Id<'finance_groups'> };

const FINANCE_SCOPE_STORAGE_KEY = 'finance.scope';
const DEFAULT_SCOPE_PARAMS: FinanceScopeQueryParams = { scope: 'personal' };

function readFinanceScopeParams(): FinanceScopeQueryParams {
  const stored = getItem<{ scope?: unknown; groupId?: string }>(FINANCE_SCOPE_STORAGE_KEY);
  if (!stored) return DEFAULT_SCOPE_PARAMS;
  const scope = stored.scope;
  if (scope !== 'personal' && scope !== 'group' && scope !== 'all' && scope !== 'shared') {
    return DEFAULT_SCOPE_PARAMS;
  }
  if (scope === 'group') {
    return stored.groupId
      ? { scope: 'group', groupId: stored.groupId as Id<'finance_groups'> }
      : DEFAULT_SCOPE_PARAMS;
  }
  return stored.groupId
    ? { scope, groupId: stored.groupId as Id<'finance_groups'> }
    : { scope };
}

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
  const scopeQueryParams = useMemo(() => readFinanceScopeParams(), []);

  const activityCards = useActivityOverview(todayKey);
  const financeDashboard = useCachedQuery(
    api["finance/dashboard"].getFinanceDashboardAsOf,
    { dayKey: todayKey, ...scopeQueryParams },
  );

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
          value: financeDashboard === undefined ? t('common.loading') : formatCurrency(financeDashboard.summary.effectiveNetBalance),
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
