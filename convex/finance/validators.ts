import { v } from "convex/values";

export const FINANCE_PILLARS = [
  "income",
  "expense",
  "savings",
  "investment",
] as const;

export type FinancePillar = (typeof FINANCE_PILLARS)[number];

export const financePillarValidator = v.union(
  v.literal("income"),
  v.literal("expense"),
  v.literal("savings"),
  v.literal("investment"),
);

export const RECURRING_FREQUENCIES = [
  "manual",
  "daily",
  "weekly",
  "semiMonthly",
  "monthly",
  "intervalMonths",
  "yearly",
  "intervalYears",
] as const;

export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];

export const recurringFrequencyValidator = v.union(
  v.literal("manual"),
  v.literal("daily"),
  v.literal("weekly"),
  v.literal("semiMonthly"),
  v.literal("monthly"),
  v.literal("intervalMonths"),
  v.literal("yearly"),
  v.literal("intervalYears"),
);

export const financeRuleKindValidator = v.union(
  v.literal("fixed"),
  v.literal("goal"),
);

export const goalAllocationsValidator = v.array(
  v.object({
    ruleId: v.id("finance_budget_rules"),
    amount: v.number(),
    order: v.optional(v.number()),
  }),
);

// ── Wall-clock time-of-day validators (HH:mm, 24h) ────────────────────────
//
// Shared between `closingTime` (account-level billing cycle close time)
// and `transactionTime` (per-transaction user-entered time of day). The
// regex accepts 00:00..23:59. We intentionally do NOT validate DST
// ambiguity/non-existence here: a "wall clock" string has no notion of
// a timezone, and the runtime is responsible for resolving it when
// needed (e.g. dayKeyToUtcMsInTz for the billing-cycle math, or
// occurredAt for the system instant). The string is a label.
export const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidHHMM(value: string | undefined | null): value is string {
  return typeof value === "string" && HHMM_REGEX.test(value);
}
