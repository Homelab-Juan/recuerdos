// ── Goal math — pure helpers for the budget engine ─────────────────────────
//
// Linear-prorated recalculation:
//   - plannedMonthly = remainingAmount / max(1, monthsUntilTarget)
//   - status compares savedSoFar vs expectedByToday.
//
// Edge cases:
//   - No deadline: plannedMonthly is treated as 0 (the user can set
//     userMonthlyPace to opt in).
//   - Past deadline: monthsLeft = 0; plannedMonthly = remaining (catch-up).
//   - User pace override: plannedMonthly = userMonthlyPace directly;
//     status compares against that pace.

import type { Id } from "../_generated/dataModel";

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

  // No deadline at all → plannedMonthly is the user pace if set,
  // otherwise 0 (caller decides how to render a deadline-less goal).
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

  // User pace override: honor the user's choice verbatim.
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

  // Linear-prorated default. If we're past the deadline, treat the
  // entire remaining as the catch-up amount.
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

// ── Realized computation (signed sum of goalAllocations) ───────────────────

export type GoalAllocation = {
  ruleId: Id<"finance_budget_rules">;
  amount: number;
  order?: number;
};

export function realizedForRule(
  ruleId: Id<"finance_budget_rules">,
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

// ── Validation invariants for goalAllocations ──────────────────────────────

export type AllocationValidationError =
  | "rule_not_found"
  | "rule_wrong_kind"
  | "rule_wrong_pillar"
  | "rule_inactive"
  | "rule_duplicate"
  | "rule_unauthorized"
  | "sum_exceeds_net"
  | "sum_sign_mismatch"
  | "withdrawal_overdraw"
  | "goal_inactive"
  | "savingId_mismatch";

export type AllocationValidationResult =
  | { ok: true }
  | { ok: false; error: AllocationValidationError; message: string };

export type RuleSnapshot = {
  _id: Id<"finance_budget_rules">;
  userId: Id<"users">;
  groupId?: Id<"finance_groups">;
  categoryId: Id<"finance_categories">;
  pillar: string;
  kind: "fixed" | "goal";
  goalId?: Id<"finance_goals">;
  isActive: boolean;
  isDeleted: boolean;
};

export type GoalSnapshot = {
  _id: Id<"finance_goals">;
  isActive: boolean;
  isDeleted: boolean;
};

export function validateGoalAllocations(args: {
  allocations: GoalAllocation[];
  transactionUserId: Id<"users">;
  transactionPillar: string;
  transactionAmount: number;
  rulesById: Map<string, RuleSnapshot>;
  goalsById: Map<string, GoalSnapshot>;
  // Pre-computed realized per rule, excluding this transaction's own
  // allocations. Used to enforce the no-overdraw invariant.
  realizedExcludingThisTx: Map<string, number>;
  // First positive allocation's goalId, if any. Used to validate the
  // back-compat `savingId` mirror.
  savingId?: Id<"finance_savings"> | Id<"finance_goals">;
}): AllocationValidationResult {
  const {
    allocations,
    transactionUserId,
    transactionPillar,
    transactionAmount,
    rulesById,
    goalsById,
    realizedExcludingThisTx,
    savingId,
  } = args;

  if (allocations.length === 0) {
    return { ok: true };
  }

  let sumAmount = 0;
  const seen = new Set<string>();
  let firstPositiveGoalId: Id<"finance_goals"> | undefined;

  for (const alloc of allocations) {
    const rule = rulesById.get(alloc.ruleId);
    if (!rule) {
      return { ok: false, error: "rule_not_found", message: "La regla no existe." };
    }
    // Access control is enforced in the calling mutation
    // (assertUserCanWrite on the rule's category). The pure validator
    // is a math/sanity checker and does not need to re-check user
    // identity: the rule's userId may be the grantee's userId or the
    // grantor's; either is fine for the math.
    if (rule.isDeleted || !rule.isActive) {
      return {
        ok: false,
        error: "rule_inactive",
        message: "La regla está inactiva.",
      };
    }
    if (rule.kind !== "goal") {
      return {
        ok: false,
        error: "rule_wrong_kind",
        message: "Solo las reglas-meta admiten asignaciones.",
      };
    }
    if (rule.pillar !== transactionPillar) {
      return {
        ok: false,
        error: "rule_wrong_pillar",
        message: "La regla no pertenece al pilar de la transacción.",
      };
    }
    if (seen.has(alloc.ruleId)) {
      return {
        ok: false,
        error: "rule_duplicate",
        message: "Asignación duplicada a la misma regla.",
      };
    }
    seen.add(alloc.ruleId);

    if (!rule.goalId) {
      return {
        ok: false,
        error: "rule_wrong_kind",
        message: "La regla no está vinculada a una meta.",
      };
    }
    const goal = goalsById.get(rule.goalId);
    if (!goal) {
      return {
        ok: false,
        error: "goal_inactive",
        message: "La meta asociada no existe.",
      };
    }
    if (goal.isDeleted || !goal.isActive) {
      return {
        ok: false,
        error: "goal_inactive",
        message: "La meta asociada está inactiva.",
      };
    }

    // Check overdraw on negative entries.
    if (alloc.amount < 0) {
      const current = realizedExcludingThisTx.get(alloc.ruleId) ?? 0;
      if (current + alloc.amount < 0) {
        return {
          ok: false,
          error: "withdrawal_overdraw",
          message: "La retirada supera lo disponible en la meta.",
        };
      }
    }

    if (alloc.amount > 0 && firstPositiveGoalId === undefined) {
      firstPositiveGoalId = rule.goalId;
    }

    sumAmount += alloc.amount;
  }

  // Sum invariants: |Σ| ≤ |net| and signs agree.
  if (Math.abs(sumAmount) > Math.abs(transactionAmount) + 1e-6) {
    return {
      ok: false,
      error: "sum_exceeds_net",
      message: "La suma de asignaciones excede el importe de la transacción.",
    };
  }
  if (
    transactionAmount !== 0 &&
    Math.sign(sumAmount) !== 0 &&
    Math.sign(sumAmount) !== Math.sign(transactionAmount)
  ) {
    return {
      ok: false,
      error: "sum_sign_mismatch",
      message: "El signo de las asignaciones no coincide con el del movimiento.",
    };
  }

  // Back-compat savingId mirror.
  if (savingId && firstPositiveGoalId && savingId !== firstPositiveGoalId) {
    return {
      ok: false,
      error: "savingId_mismatch",
      message: "El campo savingId no coincide con la primera asignación positiva.",
    };
  }

  return { ok: true };
}
