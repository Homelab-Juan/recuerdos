import { useFinanceDashboard, useMonthDetail } from '@/domains/finance';
import { useHealthHome } from '@/domains/health';
import { useWorkoutDay } from '@/domains/workouts';
import { useCurrentUserId } from '@/lib/auth';
import { getTodayKey } from '@/shared/utils/dateUtils';
import { t } from '@/i18n';
import { useEffect, useMemo, useState } from 'react';

import {
  buildBriefing,
  localizeRow,
  type Briefing,
  type BriefingRow,
  type RecurringDue,
} from '../briefing';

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
 * screen as `formatAmount` so the briefing and the domain tiles render
 * values using the same locale as the rest of the finance surface.
 */
function formatAmount(amount: number): string {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(amount);
}

function formatCount(value: number): string {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 }).format(value);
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
 * Latest health signal for the home tile, derived from the health home
 * projection: today's injection first, then the next-injection countdown,
 * then the latest weight/steps entry, then "no entry today". Masked to
 * '—' while the user scope is stale (scope isolation).
 *
 * `hasTrackers` distinguishes "nothing recorded today" from "health is not
 * set up at all" — the two read identically from `dashboard` alone.
 */
function deriveHealthSignal(
  scopeIsCurrent: boolean,
  hasTrackers: boolean,
  dashboard: HomeHealthDashboard | null | undefined,
): string {
  if (!scopeIsCurrent || dashboard === undefined || dashboard === null) return '—';
  if (!hasTrackers) return t('home.domains.no_value');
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

export type HomeDomainTileId = 'finance' | 'workouts' | 'health';

export type HomeDomainTile = {
  id: HomeDomainTileId;
  titleKey: string;
  captionKey: string;
  value: string;
  href: string;
};

/** A briefing row with its i18n already resolved, so the screen stays dumb. */
export type HomeBriefingRow = BriefingRow & {
  label: string;
  value: string;
  accessibilityLabel: string;
};

/**
 * Home aggregation — a thin aggregator OVER the per-domain screen queries
 * (derived-only domain, plan §2.1/§1.5). Every read belongs to the domain
 * that owns it, so the home screen adds no persistence logic of its own:
 *  - finance: `useFinanceDashboard` for the month position, the recurring
 *    calendar and the loan alerts; `useMonthDetail` for today's transactions
 *    (same query-runtime key the dashboard already loaded, so the home screen
 *    costs no extra read);
 *  - fitness: `useWorkoutDay` for today's assignment, completion and steps;
 *  - health: `useHealthHome` for the trackers and the latest entry.
 *
 * `buildBriefing` then turns those resolved reads into the ordered "today"
 * list; this hook only supplies the data and the localizable strings.
 */
export function useHomeData() {
  const userId = useCurrentUserId();
  const todayKey = getTodayKey();
  const monthKey = todayKey.slice(0, 7);

  const finance = useFinanceDashboard();
  const monthDetail = useMonthDetail(monthKey, { withTransactions: true });
  const health = useHealthHome();
  const workoutDay = useWorkoutDay(todayKey, false);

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

  const hasHealthTrackers = (health.trackers?.length ?? 0) > 0;
  const hasStepsTracker = (health.trackers ?? []).some((tracker) => tracker.type === 'steps');
  const healthSignal = deriveHealthSignal(scopeIsCurrent, hasHealthTrackers, health.dashboard);

  const todayTransactions = useMemo(
    () => (monthDetail.transactions ?? []).filter((tx) => tx.dayKey === todayKey),
    [monthDetail.transactions, todayKey],
  );

  const spendToday = useMemo(() => {
    const expenses = todayTransactions.filter((tx) => tx.kind === 'expense');
    return {
      resolved: monthDetail.hasData,
      total: expenses.reduce((sum, tx) => sum + Math.abs(tx.amount), 0),
      count: expenses.length,
    };
  }, [monthDetail.hasData, todayTransactions]);

  const recurringDue = useMemo<RecurringDue[]>(
    () =>
      scopeIsCurrent
        ? finance.upcomingRecurrings.map((entry) => ({
            name: entry.name,
            amount: entry.amount,
            nextDayKey: entry.nextDayKey,
          }))
        : [],
    [finance.upcomingRecurrings, scopeIsCurrent],
  );

  const loanAlerts = useMemo(() => {
    const unread = scopeIsCurrent ? finance.unreadLoanNotifications : [];
    return {
      overdue: unread.filter((row) => row.kind === 'loan_rate_overdue').length,
      review: unread.filter((row) => row.kind === 'loan_rate_review').length,
    };
  }, [finance.unreadLoanNotifications, scopeIsCurrent]);

  /**
   * A read that has not answered yet must never be reported as "no data":
   * the honest-empty state would flash on every cold load while the first
   * local pull is still landing, and then contradict itself. Each signal below
   * is the domain's own resolved/loading flag.
   */
  const isBriefingLoading =
    !scopeIsCurrent ||
    finance.isLoading ||
    !finance.hasData ||
    !monthDetail.hasData ||
    workoutDay.isLoading ||
    health.dashboard === undefined;

  const briefing: Briefing = useMemo(
    () =>
      buildBriefing({
        todayKey,
        hasFinanceData,
        formatCurrency: formatAmount,
        formatNumber: formatCount,
        routine: {
          // `undefined` still means "loading", `null` means "no assignment".
          resolved: scopeIsCurrent && workoutDay.displayContext !== undefined,
          name: scopeIsCurrent ? workoutDay.displayContext?.routine.name ?? null : null,
          done: Boolean(workoutDay.workoutDoneByDayKey[todayKey]),
        },
        steps: {
          tracked: scopeIsCurrent && hasStepsTracker,
          value: workoutDay.stepsForSelectedDay,
          goal: workoutDay.goalForMonth ?? workoutDay.defaultDailyGoalSteps ?? null,
        },
        spendToday,
        recurringDue,
        loanAlerts,
        hasHealthTrackers: scopeIsCurrent && hasHealthTrackers,
      }),
    [
      hasFinanceData,
      hasHealthTrackers,
      hasStepsTracker,
      loanAlerts,
      recurringDue,
      scopeIsCurrent,
      spendToday,
      todayKey,
      workoutDay.defaultDailyGoalSteps,
      workoutDay.displayContext,
      workoutDay.goalForMonth,
      workoutDay.stepsForSelectedDay,
      workoutDay.workoutDoneByDayKey,
    ],
  );

  const briefingRows = useMemo<HomeBriefingRow[]>(
    () => briefing.rows.map((row) => ({ ...row, ...localizeRow(row) })),
    [briefing.rows],
  );

  const tiles = useMemo<HomeDomainTile[]>(() => {
    const routineName = scopeIsCurrent ? workoutDay.displayContext?.routine.name : undefined;
    return [
      {
        id: 'finance',
        titleKey: 'home.domains.finance',
        captionKey: 'home.domains.finance_caption',
        value: hasFinanceData ? formatAmount(finance.netMonthly) : '—',
        href: '/finance',
      },
      {
        id: 'workouts',
        titleKey: 'home.domains.workouts',
        captionKey: 'home.domains.workouts_caption',
        value: scopeIsCurrent
          ? routineName ?? t('home.brief.value_no_routine')
          : '—',
        href: '/workouts',
      },
      {
        id: 'health',
        titleKey: 'home.domains.health',
        captionKey: 'home.domains.health_caption',
        value: healthSignal,
        href: '/health',
      },
    ];
  }, [finance.netMonthly, hasFinanceData, healthSignal, scopeIsCurrent, workoutDay.displayContext]);

  return {
    finance,
    health,
    workoutDay,
    todayKey,
    hasFinanceData,
    isFinanceLoading,
    scopeIsCurrent,
    isBriefingLoading,
    briefing,
    briefingRows,
    tiles,
    healthSignal,
    formatAmount,
  };
}
