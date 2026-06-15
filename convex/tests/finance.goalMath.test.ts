import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import {
  addMonths,
  monthsBetween,
  planMonthlyContribution,
  realizedForRule,
  validateGoalAllocations,
  type GoalAllocation,
  type GoalSnapshot,
  type RuleSnapshot,
} from "../finance/goalMath";

// ── Test fixtures ───────────────────────────────────────────────────────────

const USER_A = "u_a" as Id<"users">;
const USER_B = "u_b" as Id<"users">;
const RULE_GOAL = "r_goal_1" as Id<"finance_budget_rules">;
const RULE_FIXED = "r_fixed_1" as Id<"finance_budget_rules">;
const GOAL_ID = "g_1" as Id<"finance_goals">;
const GOAL_ID_2 = "g_2" as Id<"finance_goals">;
const CATEGORY_ID = "c_1" as Id<"finance_categories">;

function ruleSnapshot(overrides: Partial<RuleSnapshot> = {}): RuleSnapshot {
  return {
    _id: RULE_GOAL,
    userId: USER_A,
    categoryId: CATEGORY_ID,
    pillar: "savings",
    kind: "goal",
    goalId: GOAL_ID,
    isActive: true,
    isDeleted: false,
    ...overrides,
  };
}

function goalSnapshot(overrides: Partial<GoalSnapshot> = {}): GoalSnapshot {
  return {
    _id: GOAL_ID,
    isActive: true,
    isDeleted: false,
    ...overrides,
  };
}

// ── monthsBetween / addMonths ──────────────────────────────────────────────

describe("goalMath: date helpers", () => {
  it("monthsBetween counts whole months", () => {
    const a = new Date(Date.UTC(2026, 0, 1));
    const b = new Date(Date.UTC(2026, 6, 1));
    expect(monthsBetween(a, b)).toBe(6);
  });

  it("monthsBetween counts full months when end day >= start day", () => {
    const a = new Date(Date.UTC(2026, 0, 1));
    const b = new Date(Date.UTC(2026, 5, 15));
    expect(monthsBetween(a, b)).toBe(5);
  });

  it("monthsBetween counts one less when end day < start day", () => {
    const a = new Date(Date.UTC(2026, 0, 20));
    const b = new Date(Date.UTC(2026, 5, 15));
    expect(monthsBetween(a, b)).toBe(4);
  });

  it("addMonths handles year wrap", () => {
    const a = new Date(Date.UTC(2026, 11, 1));
    const r = addMonths(a, 3);
    expect(r.getUTCFullYear()).toBe(2027);
    expect(r.getUTCMonth()).toBe(2);
  });
});

// ── planMonthlyContribution ────────────────────────────────────────────────

describe("goalMath: planMonthlyContribution", () => {
  const today = new Date(Date.UTC(2026, 5, 1)); // June 1 2026

  it("linear-prorates the remaining amount across months left", () => {
    const result = planMonthlyContribution(
      {
        targetAmount: 1500,
        startDayKey: "2026-01-01",
        estimatedGoalDayKey: "2027-01-01",
      },
      300, // saved so far
      today,
    );
    expect(result.monthsLeft).toBe(7);
    expect(result.remaining).toBe(1200);
    expect(result.plannedMonthly).toBeCloseTo(1200 / 7, 5);
    // expectedByToday = 1500 * (5/12) = 625
    expect(result.expectedByToday).toBeCloseTo(625, 5);
    // 300 < 625 * 0.95 → behind
    expect(result.status).toBe("behind");
  });

  it("returns 'ahead' when significantly over the expected pace", () => {
    const result = planMonthlyContribution(
      {
        targetAmount: 1500,
        startDayKey: "2026-01-01",
        estimatedGoalDayKey: "2027-01-01",
      },
      900, // well ahead
      today,
    );
    expect(result.status).toBe("ahead");
  });

  it("returns 'on_track' when within 5% of expected pace", () => {
    const result = planMonthlyContribution(
      {
        targetAmount: 1500,
        startDayKey: "2026-01-01",
        estimatedGoalDayKey: "2027-01-01",
      },
      620,
      today,
    );
    expect(result.status).toBe("on_track");
  });

  it("respects userMonthlyPace override", () => {
    const result = planMonthlyContribution(
      {
        targetAmount: 1500,
        startDayKey: "2026-01-01",
        estimatedGoalDayKey: "2027-01-01",
        userMonthlyPace: 100,
      },
      200,
      today,
    );
    expect(result.plannedMonthly).toBe(100);
  });

  it("no deadline: plannedMonthly is the user pace or 0", () => {
    const r1 = planMonthlyContribution(
      { targetAmount: 1000, startDayKey: "2026-01-01" },
      0,
      today,
    );
    expect(r1.plannedMonthly).toBe(0);

    const r2 = planMonthlyContribution(
      { targetAmount: 1000, startDayKey: "2026-01-01", userMonthlyPace: 50 },
      0,
      today,
    );
    expect(r2.plannedMonthly).toBe(50);
  });

  it("past deadline: plannedMonthly equals remaining (catch-up)", () => {
    const past = new Date(Date.UTC(2027, 5, 1));
    const result = planMonthlyContribution(
      {
        targetAmount: 1500,
        startDayKey: "2026-01-01",
        estimatedGoalDayKey: "2027-01-01",
      },
      500,
      past,
    );
    expect(result.monthsLeft).toBe(0);
    expect(result.remaining).toBe(1000);
    expect(result.plannedMonthly).toBe(1000);
  });

  it("overshoot: remaining is 0", () => {
    const result = planMonthlyContribution(
      {
        targetAmount: 1500,
        startDayKey: "2026-01-01",
        estimatedGoalDayKey: "2027-01-01",
      },
      2000,
      today,
    );
    expect(result.remaining).toBe(0);
    expect(result.plannedMonthly).toBe(0);
    expect(result.percentComplete).toBeGreaterThan(100);
  });
});

// ── realizedForRule ─────────────────────────────────────────────────────────

describe("goalMath: realizedForRule", () => {
  it("sums signed amounts across transactions touching the rule", () => {
    const ruleA = "rA" as Id<"finance_budget_rules">;
    const ruleB = "rB" as Id<"finance_budget_rules">;
    const txs = [
      { goalAllocations: [{ ruleId: ruleA, amount: 100 }] },
      { goalAllocations: [{ ruleId: ruleA, amount: -30 }] },
      { goalAllocations: [{ ruleId: ruleA, amount: 50 }] },
      { goalAllocations: [{ ruleId: ruleB, amount: 999 }] }, // ignored
      {}, // no allocations
    ];
    expect(realizedForRule(ruleA, txs as any)).toBe(120);
  });

  it("returns 0 when the rule is not touched", () => {
    expect(realizedForRule(RULE_GOAL, [])).toBe(0);
  });
});

// ── validateGoalAllocations ────────────────────────────────────────────────

describe("goalMath: validateGoalAllocations", () => {
  const baseArgs = () => ({
    allocations: [{ ruleId: RULE_GOAL, amount: 100 }] as GoalAllocation[],
    transactionUserId: USER_A,
    transactionPillar: "savings",
    transactionAmount: 100,
    rulesById: new Map<string, RuleSnapshot>([[RULE_GOAL, ruleSnapshot()]]),
    goalsById: new Map<string, GoalSnapshot>([[GOAL_ID, goalSnapshot()]]),
    realizedExcludingThisTx: new Map<string, number>(),
    savingId: undefined as undefined | Id<"finance_goals">,
  });

  it("ok for a single valid positive allocation", () => {
    expect(validateGoalAllocations(baseArgs())).toEqual({ ok: true });
  });

  it("ok for an empty array (legacy behavior preserved)", () => {
    const args = baseArgs();
    args.allocations = [];
    expect(validateGoalAllocations(args)).toEqual({ ok: true });
  });

  it("rejects an unknown ruleId", () => {
    const args = baseArgs();
    args.allocations = [{ ruleId: "nope" as any, amount: 100 }];
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("rule_not_found");
  });

  it("does not reject a rule owned by a different user (access is enforced in the mutation)", () => {
    // The pure validator no longer checks user identity: the calling
    // mutation runs `assertUserCanWrite` on the rule's category
    // before invoking the validator. This test asserts that the
    // validator passes the math/sanity check when the rule is
    // well-formed but owned by a different user.
    const args = baseArgs();
    args.rulesById.set(RULE_GOAL, ruleSnapshot({ userId: USER_B }));
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(true);
  });

  it("rejects an inactive rule", () => {
    const args = baseArgs();
    args.rulesById.set(RULE_GOAL, ruleSnapshot({ isActive: false }));
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("rule_inactive");
  });

  it("rejects a fixed (non-goal) rule", () => {
    const args = baseArgs();
    args.rulesById.set(
      RULE_GOAL,
      ruleSnapshot({ kind: "fixed", goalId: undefined }),
    );
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("rule_wrong_kind");
  });

  it("rejects a rule whose pillar doesn't match the transaction", () => {
    const args = baseArgs();
    args.rulesById.set(RULE_GOAL, ruleSnapshot({ pillar: "expense" }));
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("rule_wrong_pillar");
  });

  it("rejects duplicate ruleIds", () => {
    const args = baseArgs();
    args.allocations = [
      { ruleId: RULE_GOAL, amount: 50 },
      { ruleId: RULE_GOAL, amount: 50 },
    ];
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("rule_duplicate");
  });

  it("rejects when the sum exceeds the transaction net", () => {
    const args = baseArgs();
    args.allocations = [{ ruleId: RULE_GOAL, amount: 200 }];
    args.transactionAmount = 100;
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("sum_exceeds_net");
  });

  it("rejects when the sign of the sum doesn't match the transaction", () => {
    const args = baseArgs();
    args.allocations = [{ ruleId: RULE_GOAL, amount: -100 }];
    args.transactionAmount = 100;
    args.realizedExcludingThisTx.set(RULE_GOAL, 200); // ample headroom so overdraw doesn't fire first
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("sum_sign_mismatch");
  });

  it("rejects a withdrawal that would overdraw a rule's realized", () => {
    const args = baseArgs();
    args.allocations = [{ ruleId: RULE_GOAL, amount: -50 }];
    args.transactionAmount = -50;
    args.realizedExcludingThisTx.set(RULE_GOAL, 30);
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("withdrawal_overdraw");
  });

  it("accepts a withdrawal that leaves the rule at zero", () => {
    const args = baseArgs();
    args.allocations = [{ ruleId: RULE_GOAL, amount: -50 }];
    args.transactionAmount = -50;
    args.realizedExcludingThisTx.set(RULE_GOAL, 50);
    expect(validateGoalAllocations(args)).toEqual({ ok: true });
  });

  it("rejects when savingId mirror is inconsistent with first positive allocation", () => {
    const args = baseArgs();
    args.savingId = GOAL_ID_2;
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("savingId_mismatch");
  });

  it("rejects when the linked goal is inactive", () => {
    const args = baseArgs();
    args.goalsById.set(GOAL_ID, goalSnapshot({ isActive: false }));
    const r = validateGoalAllocations(args);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("goal_inactive");
  });

  it("accepts a mixed-sign array that nets out to the transaction", () => {
    const args = baseArgs();
    args.allocations = [
      { ruleId: RULE_GOAL, amount: 100 },
      { ruleId: GOAL_ID_2 as any, amount: -30 },
    ];
    args.transactionAmount = 70;
    args.rulesById.set(GOAL_ID_2 as any, {
      _id: GOAL_ID_2 as any,
      userId: USER_A,
      categoryId: CATEGORY_ID,
      pillar: "savings",
      kind: "goal",
      goalId: GOAL_ID_2,
      isActive: true,
      isDeleted: false,
    });
    args.goalsById.set(GOAL_ID_2, { _id: GOAL_ID_2, isActive: true, isDeleted: false });
    args.realizedExcludingThisTx.set(GOAL_ID_2 as any, 100);
    expect(validateGoalAllocations(args)).toEqual({ ok: true });
  });
});
