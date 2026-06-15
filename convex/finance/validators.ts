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
