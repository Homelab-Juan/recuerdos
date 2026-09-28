/**
 * Pure "today" synthesis for the home briefing.
 *
 * This is the only place that decides what the briefing says and in what
 * order. It takes already-resolved domain reads and returns rows, so the
 * ordering, the tone and the honesty rules are unit-testable without a
 * database, a theme or a renderer.
 *
 * Honesty rules encoded here:
 *  - a domain that has not resolved yet produces no row (never a fake zero);
 *  - a domain with no data at all produces its *absence*, not a zero;
 *  - "no data anywhere" collapses the whole briefing to one honest line.
 */
import { t } from '@/i18n';

export type BriefingTone = 'critical' | 'warning' | 'positive' | 'neutral';

export type BriefingRow = {
  id: string;
  tone: BriefingTone;
  labelKey: string;
  valueKey: string;
  vars: Record<string, string | number>;
  href: string;
  /** Only actionable rows count towards the headline ("2 things need you"). */
  actionable: boolean;
};

export type StepsProgress = {
  value: number;
  goal: number | null;
  /** 0..1 against the goal, or null when there is no goal to measure against. */
  ratio: number | null;
  metGoal: boolean;
};

export type RecurringDue = {
  name: string;
  amount: number;
  nextDayKey: string;
};

export type BriefingInput = {
  todayKey: string;
  /** Finance dashboard resolved for the current user. */
  hasFinanceData: boolean;
  formatCurrency: (value: number) => string;
  formatNumber: (value: number) => string;
  routine: { resolved: boolean; name: string | null; done: boolean };
  steps: { tracked: boolean; value: number; goal: number | null };
  spendToday: { resolved: boolean; total: number; count: number };
  recurringDue: readonly RecurringDue[];
  loanAlerts: { overdue: number; review: number };
  hasHealthTrackers: boolean;
};

export type Briefing = {
  headlineKey: string;
  headlineVars: Record<string, string | number>;
  rows: BriefingRow[];
  actionableCount: number;
  steps: StepsProgress | null;
  hasAnyData: boolean;
};

/**
 * The hero shows at most this many rows. The full list stays available in the
 * per-domain tiles, so a long list of alerts degrades the 2-second read
 * instead of pushing everything else off the screen.
 */
export const MAX_BRIEFING_ROWS = 4;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function toneVars(tone: BriefingTone): Record<string, string> {
  return { tone: t(`home.brief.tone_${tone}`) };
}

function buildStepsProgress(input: BriefingInput): StepsProgress | null {
  if (!input.steps.tracked) return null;
  const goal = input.steps.goal !== null && input.steps.goal > 0 ? input.steps.goal : null;
  const value = Math.max(0, input.steps.value);
  return {
    value,
    goal,
    ratio: goal === null ? null : clamp01(value / goal),
    metGoal: goal !== null && value >= goal,
  };
}

function buildRows(input: BriefingInput): BriefingRow[] {
  const rows: BriefingRow[] = [];
  const { todayKey, formatCurrency, formatNumber } = input;

  // ── Overdue first: it is the only thing that is actually late. ──
  const overdueRecurring = input.recurringDue.filter((entry) => entry.nextDayKey < todayKey);
  if (overdueRecurring.length > 0) {
    rows.push({
      id: 'recurring_overdue',
      tone: 'critical',
      actionable: true,
      labelKey: 'home.brief.row_overdue',
      valueKey: 'home.brief.count',
      vars: { ...toneVars('critical'), count: overdueRecurring.length },
      href: '/finance/recurrentes',
    });
  }

  if (input.loanAlerts.overdue > 0) {
    rows.push({
      id: 'loans_overdue',
      tone: 'critical',
      actionable: true,
      labelKey: 'home.brief.row_overdue_alerts',
      valueKey: 'home.brief.count',
      vars: { ...toneVars('critical'), count: input.loanAlerts.overdue },
      href: '/finance/loans',
    });
  }

  // ── Due today. ──
  const dueToday = input.recurringDue.filter((entry) => entry.nextDayKey === todayKey);
  if (dueToday.length > 0) {
    const total = dueToday.reduce((sum, entry) => sum + Math.abs(entry.amount), 0);
    rows.push({
      id: 'recurring_due',
      tone: 'warning',
      actionable: true,
      labelKey: 'home.brief.row_due',
      valueKey: 'home.brief.count_with_amount',
      vars: {
        ...toneVars('warning'),
        count: dueToday.length,
        amount: formatCurrency(total),
      },
      href: '/finance/recurrentes',
    });
  }

  if (input.loanAlerts.review > 0) {
    rows.push({
      id: 'loans_review',
      tone: 'warning',
      actionable: true,
      labelKey: 'home.brief.row_rate_review',
      valueKey: 'home.brief.count',
      vars: { ...toneVars('warning'), count: input.loanAlerts.review },
      href: '/finance/loans',
    });
  }

  // ── What is scheduled today. ──
  if (input.routine.resolved) {
    if (input.routine.name === null) {
      rows.push({
        id: 'routine_none',
        tone: 'neutral',
        actionable: false,
        labelKey: 'home.brief.row_routine',
        valueKey: 'home.brief.value_no_routine',
        vars: toneVars('neutral'),
        href: '/workouts',
      });
    } else if (input.routine.done) {
      rows.push({
        id: 'routine_done',
        tone: 'positive',
        actionable: false,
        labelKey: 'home.brief.row_routine',
        valueKey: 'home.brief.value_routine_done',
        vars: { ...toneVars('positive'), name: input.routine.name },
        href: '/workouts',
      });
    } else {
      rows.push({
        id: 'routine_pending',
        tone: 'warning',
        actionable: true,
        labelKey: 'home.brief.row_routine',
        valueKey: 'home.brief.value_routine',
        vars: { ...toneVars('warning'), name: input.routine.name },
        href: '/workouts',
      });
    }
  }

  // ── Progress state, not something to act on. ──
  if (input.steps.tracked) {
    const value = formatNumber(Math.max(0, input.steps.value));
    const goal = input.steps.goal !== null && input.steps.goal > 0 ? input.steps.goal : null;
    rows.push({
      id: 'steps',
      tone: goal !== null && input.steps.value >= goal ? 'positive' : 'neutral',
      actionable: false,
      labelKey: 'home.brief.row_steps',
      valueKey: goal === null ? 'home.brief.value_steps' : 'home.brief.value_steps_goal',
      vars: goal === null ? { ...toneVars('neutral'), value } : { ...toneVars('neutral'), value, goal: formatNumber(goal) },
      href: '/health',
    });
  }

  // ── Money moved today. ──
  if (input.hasFinanceData && input.spendToday.resolved) {
    if (input.spendToday.count > 0) {
      rows.push({
        id: 'spend',
        tone: 'neutral',
        actionable: false,
        labelKey: 'home.brief.row_spend',
        valueKey: 'home.brief.value_amount',
        vars: { ...toneVars('neutral'), amount: formatCurrency(Math.abs(input.spendToday.total)) },
        href: '/finance',
      });
    } else {
      rows.push({
        id: 'spend_none',
        tone: 'neutral',
        actionable: false,
        labelKey: 'home.brief.row_spend',
        valueKey: 'home.brief.value_none_today',
        vars: toneVars('neutral'),
        href: '/finance',
      });
    }
  }

  return rows;
}

/** True when at least one domain reported real content, not just a resolved read. */
export function hasBriefingContent(input: BriefingInput): boolean {
  const financeHasContent =
    input.hasFinanceData &&
    (input.spendToday.count > 0 ||
      input.recurringDue.length > 0 ||
      input.loanAlerts.overdue + input.loanAlerts.review > 0);
  return (
    financeHasContent ||
    (input.routine.resolved && input.routine.name !== null) ||
    (input.steps.tracked && input.steps.value > 0) ||
    input.hasHealthTrackers
  );
}

export function buildBriefing(input: BriefingInput): Briefing {
  const steps = buildStepsProgress(input);
  const hasAnyData = hasBriefingContent(input);

  if (!hasAnyData) {
    return {
      headlineKey: 'home.brief.headline_no_data',
      headlineVars: {},
      rows: [],
      actionableCount: 0,
      steps: null,
      hasAnyData: false,
    };
  }

  const rows = buildRows(input);
  const actionableCount = rows.filter((row) => row.actionable).length;
  const headlineKey =
    actionableCount === 0
      ? 'home.brief.headline_clear'
      : actionableCount === 1
        ? 'home.brief.headline_one'
        : 'home.brief.headline_count';

  return {
    headlineKey,
    headlineVars: actionableCount >= 2 ? { count: actionableCount } : {},
    rows,
    actionableCount,
    steps,
    hasAnyData: true,
  };
}

export function localizeRow(row: BriefingRow): { label: string; value: string; accessibilityLabel: string } {
  const label = t(row.labelKey, row.vars);
  const value = t(row.valueKey, row.vars);
  return { label, value, accessibilityLabel: `${label}: ${value}` };
}
