import { planMonthlyContribution } from './goalPace';
import type { Recurring } from '@/lib/types/finance';
import { nextOccurrenceForRecurring } from '@/domains/finance/utils/recurrenceTiming';

type RecurringWithId = Recurring & { id?: string };

export type Obligation = { recurring: Recurring; children: Recurring[] };

export type ObligationState = {
  obligation: Obligation;
  reserved?: number;
  userTargetOverride?: number;
  today: Date;
};

export type ProvisioningState = 'covered' | 'catch_up' | 'shortfall' | 'dormant';

export type ObligationCycle = {
  state: ProvisioningState;
  plannedMonthly: number;
  monthsLeft: number;
  coverageAtNextDue: number;
  shortfall: number;
  partialDrawdown?: { covered: number; fromAccount: number };
};

export type YearPlanMonth = {
  monthKey: string;
  total: number;
  items: Array<{ dueDayKey: string; amount: number; sourceRef: string }>;
};

export type YearPlan = { year: number; months: YearPlanMonth[]; total: number };

function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// The nearest future due of the obligation's posting rows. A split container
// posts only its active children (the parent is never a posting target), so a
// row without active children — or without any future due — has no due at all.
// Dormancy is derived from this (obligation semantics), never from the
// container row's mechanical `isActive` flag.
function nextDue(state: ObligationState): { date: Date; amount: number } | null {
  let result: { date: Date; amount: number } | null = null;
  for (const row of state.obligation.children) {
    if (!row.isActive) continue;
    const date = nextOccurrenceForRecurring(row, state.today);
    if (!result || date.getTime() < result.date.getTime()) result = { date, amount: row.amount };
  }
  return result;
}

function cycleStart(next: Date): string {
  return dayKey(new Date(next.getFullYear() - 1, next.getMonth(), next.getDate()));
}

export function quotaForObligation(
  obligation: Obligation,
  state: ObligationState,
  today: Date = state.today,
): number {
  const due = nextDue({ ...state, obligation, today });
  if (!due) return 0;
  return planMonthlyContribution(
    {
      targetAmount: obligation.recurring.amount,
      startDayKey: cycleStart(due.date),
      estimatedGoalDayKey: dayKey(due.date),
    },
    state.reserved ?? 0,
    today,
  ).plannedMonthly;
}

export function sumMonthlyQuotas(
  obligations: Obligation[],
  states: ObligationState[],
  today: Date,
): number {
  return obligations.reduce((sum, obligation, index) =>
    sum + quotaForObligation(obligation, states[index] ?? { obligation, today }, today), 0);
}

export function quotaForTarget(
  target: number,
  obligations: Obligation[],
  states: ObligationState[],
  today: Date,
): number {
  const total = obligations.reduce((sum, obligation) => sum + obligation.recurring.amount, 0);
  if (total <= 0) return 0;
  // A user target is a monthly override for the aggregate plan. Keep the
  // displayed target stable instead of summing each obligation's date-relative
  // catch-up quota (which can exceed the target near several due dates).
  if (target > 0) return target / 12;
  return obligations.reduce((sum, obligation, index) => {
    const scaled = obligation.recurring.amount * target / total;
    const state = states[index] ?? { obligation, today };
    const due = nextDue({ ...state, obligation, today });
    if (!due) return sum;
    return sum + planMonthlyContribution(
      { targetAmount: scaled, startDayKey: cycleStart(due.date), estimatedGoalDayKey: dayKey(due.date) },
      state.reserved ?? 0,
      today,
    ).plannedMonthly;
  }, 0);
}

// The monthly pace shown on a provisioning reserve card (and its plan
// placeholder card). A reserve created from the plan card carries the plan
// total as its target, so its pace is A1's hero quota — the same number A1's
// planning card shows — and the two cards can never diverge in catch-up
// states. A user-rounded target (e.g. 3000) re-scales through
// quotaForTarget instead (3000 -> 250.00/mo).
export function reservePaceForTarget(
  target: number,
  planTotal: number,
  heroQuota: number,
  obligations: Obligation[],
  states: ObligationState[],
  today: Date,
): number {
  if (target <= 0) return 0;
  if (planTotal > 0 && target === planTotal) return heroQuota;
  return quotaForTarget(target, obligations, states, today);
}

export function redistributeAfterWithdrawal(
  obligations: Obligation[],
  states: ObligationState[],
  withdrawal: number,
  today: Date,
): { quotas: number[]; hero: number; perObligationStates: ObligationState[] } {
  const totalReserved = states.reduce((sum, state) => sum + Math.max(0, state.reserved ?? 0), 0);
  const perObligationStates = states.map((state) => ({ ...state,
    reserved: Math.max(0, (state.reserved ?? 0) - (totalReserved > 0 ? withdrawal * Math.max(0, state.reserved ?? 0) / totalReserved : 0)),
  }));
  const quotas = obligations.map((obligation, index) => quotaForObligation(obligation, perObligationStates[index]!, today));
  return { quotas, hero: quotas.reduce((sum, quota) => sum + quota, 0), perObligationStates };
}

export function obligationCycle(
  obligation: Obligation,
  state: ObligationState,
  today: Date = state.today,
): ObligationCycle {
  const due = nextDue({ ...state, obligation, today });
  if (!due) return { state: 'dormant', plannedMonthly: 0, monthsLeft: 0, coverageAtNextDue: 0, shortfall: 0 };
  const plannedMonthly = quotaForObligation(obligation, state, today);
  const monthsLeft = planMonthlyContribution({ targetAmount: obligation.recurring.amount, startDayKey: cycleStart(due.date), estimatedGoalDayKey: dayKey(due.date) }, state.reserved ?? 0, today).monthsLeft;
  const coverageAtNextDue = (state.reserved ?? 0) + plannedMonthly * monthsLeft;
  const shortfall = Math.max(0, due.amount - coverageAtNextDue);
  if (monthsLeft === 0 && due.amount > (state.reserved ?? 0)) {
    const covered = Math.min(due.amount, Math.max(0, state.reserved ?? 0));
    return { state: 'catch_up', plannedMonthly, monthsLeft, coverageAtNextDue, shortfall, partialDrawdown: { covered, fromAccount: due.amount - covered } };
  }
  if (shortfall > 0) {
    const covered = Math.min(due.amount, Math.max(0, state.reserved ?? 0));
    return { state: 'shortfall', plannedMonthly, monthsLeft, coverageAtNextDue, shortfall, partialDrawdown: { covered, fromAccount: due.amount - covered } };
  }
  return { state: 'covered', plannedMonthly, monthsLeft, coverageAtNextDue, shortfall: 0 };
}

export function irregularYearPlan(recurrings: Recurring[], year: number, today: Date): YearPlan {
  const months = Array.from({ length: 12 }, (_, index) => ({ monthKey: `${year}-${String(index + 1).padStart(2, '0')}`, total: 0, items: [] as YearPlanMonth['items'] }));
  for (const recurring of recurrings) {
    if (!recurring.isActive) continue;
    for (const month of months) {
      // Start each month independently so yearly and interval rules retain
      // their concrete due dates, including irregular dates in future months.
      let cursor = new Date(year, Number(month.monthKey.slice(5, 7)) - 1, 0);
      const occurrence = nextOccurrenceForRecurring(recurring, cursor);
      if (occurrence.getFullYear() !== year || occurrence.getMonth() !== Number(month.monthKey.slice(5, 7)) - 1) continue;
      month.total += recurring.amount;
      month.items.push({ dueDayKey: dayKey(occurrence), amount: recurring.amount, sourceRef: String((recurring as RecurringWithId).id ?? '') });
    }
  }
  return { year, months, total: months.reduce((sum, month) => sum + month.total, 0) };
}
