import { ensureDayKey } from "../shared/dateUtils";

type ProrationPlan = {
  amount: number;
  startDate: string;
  endDate?: string;
};

function toMonthOrdinal(dayKey: string): number {
  ensureDayKey(dayKey);
  const year = Number.parseInt(dayKey.slice(0, 4), 10);
  const month = Number.parseInt(dayKey.slice(5, 7), 10);
  return year * 12 + (month - 1);
}

function countActiveMonthsInRange(startDate: string, endDate?: string): number {
  const start = toMonthOrdinal(startDate);
  const end = endDate ? toMonthOrdinal(endDate) : start + 11;
  return Math.max(end - start + 1, 1);
}

export function __testOnly_calculateYearlyProratedMonthlyAmount(plan: ProrationPlan): number {
  const activeMonths = countActiveMonthsInRange(plan.startDate, plan.endDate);
  return plan.amount / activeMonths;
}
