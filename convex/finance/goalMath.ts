// ── Goal math — Convex-local surface over the canonical goal-pace core ─────
//
// The pacing core (GoalStatus/GoalInputs/GoalComputation,
// planMonthlyContribution, monthsBetween/addMonths, realizedForRule) is
// canonical in `lib/finance/goalPace` (pure, shared with the local-first
// engine) and re-exported here. This module keeps only the Convex-typed
// surface: `GoalAllocation` (Id-typed) and `validateGoalAllocations`.

import type { Id } from "../_generated/dataModel";

export {
  addMonths,
  monthsBetween,
  planMonthlyContribution,
  realizedForRule,
} from "../../lib/finance/goalPace";
export type {
  GoalStatus,
  GoalInputs,
  GoalComputation,
} from "../../lib/finance/goalPace";

export type GoalAllocation = {
  ruleId: Id<"finance_budget_rules">;
  amount: number;
  order?: number;
};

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
  categoryId: Id<"finance_categories">;
  pillar: string;
  kind: "fixed" | "goal";
  goalId?: Id<"finance_goals">;
  isActive: boolean;
  };

export type GoalSnapshot = {
  _id: Id<"finance_goals">;
  isActive: boolean;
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
    if (!rule.isActive) {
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
    if (!goal.isActive) {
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
