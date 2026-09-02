// ── Goal pace — canonical pure pacing core shared between Convex and local ──
//
// Pure functions with no Convex runtime dependencies. This is the single
// canonical goal-pace implementation: `convex/finance/goalMath.ts` and
// `lib/repositories/finance/budgetEngine.ts` re-export it, so the
// local-first engine and the backend can never drift.

export type GoalStatus = "on_track" | "behind" | "ahead";

export type GoalInputs = {
  targetAmount: number;
  startDayKey: string;
  estimatedGoalDayKey?: string;
  userMonthlyPace?: number;
};

export type GoalComputation = {
  plannedMonthly: number;
  monthsLeft: number;
  status: GoalStatus;
  remaining: number;
  percentComplete: number;
  expectedByToday: number;
};

export type GoalAllocation = {
  ruleId: string;
  amount: number;
  order?: number;
};

// ── Date helpers (pure, UTC-consistent with the rest of finance) ───────────

function parseDayKey(dayKey: string): Date {
  // dayKey is "YYYY-MM-DD" in UTC.
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function monthsBetween(from: Date, to: Date): number {
  // Months count, not millis. Rounded UP because even a partial month
  // counts as "one more month to wait".
  const yearDiff = to.getUTCFullYear() - from.getUTCFullYear();
  const monthDiff = to.getUTCMonth() - from.getUTCMonth();
  const dayAdjust =
    to.getUTCDate() >= from.getUTCDate() ? 0 : -1;
  return yearDiff * 12 + monthDiff + dayAdjust;
}

export function addMonths(date: Date, months: number): Date {
  const total = date.getUTCMonth() + months;
  const newYear = date.getUTCFullYear() + Math.floor(total / 12);
  const newMonth = ((total % 12) + 12) % 12;
  return new Date(Date.UTC(newYear, newMonth, 1));
}

function classifyNoDeadlineStatus(
  savedSoFar: number,
  plannedMonthly: number,
  monthsElapsed: number,
): GoalStatus {
  if (plannedMonthly <= 0 || monthsElapsed <= 0) {
    return savedSoFar > 0 ? "ahead" : "on_track";
  }
  const expected = plannedMonthly * monthsElapsed;
  if (savedSoFar >= expected * 1.05) return "ahead";
  if (savedSoFar < expected * 0.95) return "behind";
  return "on_track";
}

function classifyWithPace(
  savedSoFar: number,
  pace: number,
  monthsElapsed: number,
): GoalStatus {
  if (pace <= 0 || monthsElapsed <= 0) {
    return savedSoFar > 0 ? "ahead" : "on_track";
  }
  const expected = pace * monthsElapsed;
  if (savedSoFar >= expected * 1.05) return "ahead";
  if (savedSoFar < expected * 0.95) return "behind";
  return "on_track";
}

function classifyWithDeadline(
  savedSoFar: number,
  expectedByToday: number,
): GoalStatus {
  if (savedSoFar < expectedByToday * 0.95) return "behind";
  if (savedSoFar > expectedByToday * 1.05) return "ahead";
  return "on_track";
}

// ── Main computation ───────────────────────────────────────────────────────

export function planMonthlyContribution(
  goal: GoalInputs,
  savedSoFar: number,
  today: Date,
): GoalComputation {
  const start = parseDayKey(goal.startDayKey);
  const deadline = goal.estimatedGoalDayKey
    ? parseDayKey(goal.estimatedGoalDayKey)
    : undefined;

  const remaining = Math.max(0, goal.targetAmount - savedSoFar);
  const percentComplete =
    goal.targetAmount > 0 ? (savedSoFar / goal.targetAmount) * 100 : 0;

  if (!deadline) {
    const planned = goal.userMonthlyPace ?? 0;
    const monthsElapsed = Math.max(0, monthsBetween(start, today));
    const status = classifyNoDeadlineStatus(savedSoFar, planned, monthsElapsed);
    return {
      plannedMonthly: planned,
      monthsLeft: 0,
      status,
      remaining,
      percentComplete,
      expectedByToday: 0,
    };
  }

  const monthsLeft = Math.max(0, monthsBetween(today, deadline));
  const totalMonths = Math.max(1, monthsBetween(start, deadline));
  const monthsElapsed = Math.max(0, monthsBetween(start, today));
  const expectedByToday =
    goal.targetAmount * (monthsElapsed / totalMonths);

  if (typeof goal.userMonthlyPace === "number" && goal.userMonthlyPace > 0) {
    const status = classifyWithPace(
      savedSoFar,
      goal.userMonthlyPace,
      monthsElapsed,
    );
    return {
      plannedMonthly: goal.userMonthlyPace,
      monthsLeft,
      status,
      remaining,
      percentComplete,
      expectedByToday,
    };
  }

  const plannedMonthly = monthsLeft > 0 ? remaining / monthsLeft : remaining;
  const status = classifyWithDeadline(savedSoFar, expectedByToday);

  return {
    plannedMonthly,
    monthsLeft,
    status,
    remaining,
    percentComplete,
    expectedByToday,
  };
}

// ── Realized computation (signed sum of goalAllocations) ───────────────────

export function realizedForRule(
  ruleId: string,
  transactions: Array<{ goalAllocations?: GoalAllocation[] }>,
): number {
  let total = 0;
  for (const tx of transactions) {
    if (!tx.goalAllocations) continue;
    for (const alloc of tx.goalAllocations) {
      if (alloc.ruleId === ruleId) total += alloc.amount;
    }
  }
  return total;
}
