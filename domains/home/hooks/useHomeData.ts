import { useActivityOverview } from '@/domains/activity';
import { useFinanceDashboard } from '@/domains/finance';
import { useHealthHome } from '@/domains/health';
import { useCurrentUserId } from '@/lib/auth';
import { getTodayKey } from '@/shared/utils/dateUtils';
import { t } from '@/i18n';
import { useEffect, useState } from 'react';

/**
 * Kept for backward compatibility with the architecture contract
 * (see shared/hooks/architecture.test.ts). The HomeScreen reads the
 * composed domain payloads directly instead of shaping launcher cards.
 * The type is preserved verbatim.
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

type HomeHealthEntry = {
  labelKey: string;
  value?: number;
  unitKey?: string;
};

type HomeHealthDashboard = {
  nextInjectionInDays: number | undefined;
  recentEntries: HomeHealthEntry[];
};

/**
 * Latest health signal for the home line, derived from the health home
 * projection: today's injection first, then the next-injection countdown,
 * then the latest weight/steps entry, then "no entry today". Masked to
 * '—' while the user scope is stale (scope isolation).
 */
function deriveHealthSignal(scopeIsCurrent: boolean, dashboard: HomeHealthDashboard | null | undefined): string {
  if (!scopeIsCurrent || dashboard === undefined || dashboard === null) return '—';
  const latest = dashboard.recentEntries[0];
  if (latest?.labelKey === 'dashboard.entry_injection_logged') return t('home.health.injection_logged');
  if (dashboard.nextInjectionInDays !== undefined) {
    return t('home.health.next_injection', { days: dashboard.nextInjectionInDays });
  }
  const weightEntry = dashboard.recentEntries.find((entry) => entry.unitKey === 'common.unit_kg');
  if (weightEntry?.value !== undefined) return `${weightEntry.value.toFixed(1)} ${t('common.unit_kg')}`;
  const stepsEntry = dashboard.recentEntries.find((entry) => entry.unitKey === 'health.steps_unit_label');
  if (stepsEntry?.value !== undefined) return `${stepsEntry.value} ${t('health.steps_unit_label')}`;
  return t('home.health.no_entry_today');
}

/**
 * Home aggregation (plan §2.1/§1.5 — derived-only domain): a thin
 * aggregator OVER the per-domain screen queries. Finance position +
 * pending loan notifications come from `useFinanceDashboard` (current
 * month), today's routine + workout status from `useActivityOverview`,
 * and the health home projection from `useHealthHome`. No independent
 * fetching logic: no repository calls, no write counters — the
 * per-domain query-hooks own their reads and invalidation scopes.
 */
export function useHomeData() {
  const userId = useCurrentUserId();
  const todayKey = getTodayKey();

  const activityCards = useActivityOverview(todayKey);
  const finance = useFinanceDashboard();
  const health = useHealthHome();

  // Protected routes intentionally stay mounted during auth changes. The
  // per-domain query-hooks key their reads by user, so no previous user's
  // data can surface for a new scope; the stale-scope flag below pre-masks
  // the derived values for the render(s) in between.
  const [activeScopeUserId, setActiveScopeUserId] = useState(userId);
  useEffect(() => {
    setActiveScopeUserId(userId);
  }, [userId]);

  // Scope-isolation: never expose data from a previous user/session while
  // a logout or identity switch is being reconciled.
  const scopeIsCurrent = userId !== null && activeScopeUserId === userId;
  const isFinanceLoading = !scopeIsCurrent || finance.isLoading;
  const hasFinanceData = scopeIsCurrent && finance.hasData;

  // Pre-mask activity metrics while the user scope is stale so the screen
  // can consume the result directly without re-deriving the placeholder.
  const scopedActivityCards = activityCards.map((card) => ({
    ...card,
    metrics: scopeIsCurrent ? card.metrics : card.metrics.map((metric) => ({ ...metric, value: '—' })),
  }));

  return {
    finance,
    health,
    hasFinanceData,
    isFinanceLoading,
    scopeIsCurrent,
    activityCards: scopedActivityCards,
    healthSignal: deriveHealthSignal(scopeIsCurrent, health.dashboard),
    formatAmount,
  };
}
