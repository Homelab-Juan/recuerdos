import { useActivityOverview } from '@/domains/activity';
import { getTodayKey } from '@/domains/workouts/hooks/useWorkoutDay';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';
import { useMemo } from 'react';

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
  const financeSummary = useCachedQuery(api["finance/dashboard"].getMonthlySummary, { monthKey, scope: 'personal' });
  const financeAccounts = useCachedQuery(api["finance/dashboard"].getAccountBalances, { scope: 'personal' });

  const domainCards = useMemo((): readonly DomainCard[] => {
    const cards: DomainCard[] = [...activityCards];

    cards.push({
      id: 'finance',
      title: 'Finanzas',
      subtitle: 'Mes actual',
      href: '/finance',
      metrics: [
        {
          label: 'Balance',
          value: financeAccounts === undefined ? 'Cargando...' : formatCurrency(financeAccounts.netWorth),
        },
        {
          label: 'Neto mensual',
          value: financeSummary === undefined ? 'Cargando...' : formatCurrency(financeSummary.netBalance),
        },
      ],
    });

    cards.push({
      id: 'home',
      title: 'Casa',
      subtitle: 'Estado general',
      metrics: [
        { label: 'Tareas', value: '7 pendientes' },
        { label: 'Compras', value: '3 listas' },
      ],
    });

    return cards;
  }, [activityCards, financeAccounts, financeSummary]);

  return {
    domainCards,
  };
}