/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

function uuid() {
  return crypto.randomUUID();
}

describe("applyChanges foreign-key remapping for loans/recurring/budget rules (Finding #4, Group C-2)", () => {
  it("remaps loan and recurring FKs inserted in the same batch", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const accountUuid = uuid();
    const creditAccountUuid = uuid();
    const categoryUuid = uuid();
    const recurringUuid = uuid();
    const loanUuid = uuid();

    const accountPayload = (name: string) => ({
      userId,
      name,
      type: "checking" as const,
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: now,
      updatedAt: now,
    });

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_accounts", recordId: accountUuid, operation: "insert", payload: accountPayload("Checking"), clientId: "", clientTimestamp: now },
        { tableName: "finance_accounts", recordId: creditAccountUuid, operation: "insert", payload: { ...accountPayload("Credit"), type: "credit" }, clientId: "", clientTimestamp: now },
        { tableName: "finance_categories", recordId: categoryUuid, operation: "insert", payload: { userId, name: "Loans", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        {
          tableName: "finance_recurring",
          recordId: recurringUuid,
          operation: "insert",
          payload: {
            userId,
            accountId: accountUuid,
            categoryId: categoryUuid,
            name: "Car payment",
            amount: 900,
            kind: "expense",
            frequency: "monthly",
            dayOfMonth: 15,
            hour: 0,
            isActive: true,
            creditAccountId: creditAccountUuid,
            createdAt: now,
            updatedAt: now,
          },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "finance_loans",
          recordId: loanUuid,
          operation: "insert",
          payload: {
            userId,
            accountId: accountUuid,
            recurringId: recurringUuid,
            name: "Car loan",
            startDate: "2026-01-01",
            termMonths: 12,
            paymentDay: 15,
            rateType: "fixed",
            initialRate: 5,
            currentInstallment: 900,
            firstInstallment: 900,
            firstInstallmentDayKey: "2026-01-15",
            remainingPrincipal: 10000,
            createdAt: now,
            updatedAt: now,
          },
          clientId: "",
          clientTimestamp: now,
        },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(5);

    const realAccountId = result.insertIdMap[accountUuid];
    const realCreditAccountId = result.insertIdMap[creditAccountUuid];
    const realCategoryId = result.insertIdMap[categoryUuid];
    const realRecurringId = result.insertIdMap[recurringUuid];

    const recurring = await t.run(async (ctx) => ctx.db.get("finance_recurring", result.insertIdMap[recurringUuid] as Id<"finance_recurring">));
    expect(recurring?.accountId).toBe(realAccountId);
    expect(recurring?.categoryId).toBe(realCategoryId);
    expect(recurring?.creditAccountId).toBe(realCreditAccountId);

    const loan = await t.run(async (ctx) => ctx.db.get("finance_loans", result.insertIdMap[loanUuid] as Id<"finance_loans">));
    expect(loan?.accountId).toBe(realAccountId);
    expect(loan?.recurringId).toBe(realRecurringId);
  });

  it("remaps a recurring split parent FK and preserves old-device payloads", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();
    const accountUuid = uuid();
    const categoryUuid = uuid();
    const parentUuid = uuid();
    const childUuid = uuid();
    const legacyUuid = uuid();
    const base = { userId, accountId: accountUuid, categoryId: categoryUuid, kind: "expense" as const, frequency: "yearly" as const, dayOfMonth: 1, monthOfYear: 7, hour: 0, createdAt: now, updatedAt: now };
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_accounts", recordId: accountUuid, operation: "insert", payload: { userId, name: "Cash", type: "checking", currency: "EUR", initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_categories", recordId: categoryUuid, operation: "insert", payload: { userId, name: "Bills", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_recurring", recordId: parentUuid, operation: "insert", payload: { ...base, name: "IBI", amount: 200.79, isActive: false }, clientId: "", clientTimestamp: now },
        { tableName: "finance_recurring", recordId: childUuid, operation: "insert", payload: { ...base, name: "IBI July", amount: 126.82, isActive: true, parentRecurringId: parentUuid, installmentPercent: 63.16 }, clientId: "", clientTimestamp: now },
        { tableName: "finance_recurring", recordId: legacyUuid, operation: "insert", payload: { ...base, name: "Legacy", amount: 10, isActive: true }, clientId: "", clientTimestamp: now },
      ],
    });
    expect(result.rejected).toEqual([]);
    const child = await t.run((ctx) => ctx.db.get("finance_recurring", result.insertIdMap[childUuid] as Id<"finance_recurring">));
    expect(child?.parentRecurringId).toBe(result.insertIdMap[parentUuid]);
    const legacy = await t.run((ctx) => ctx.db.get("finance_recurring", result.insertIdMap[legacyUuid] as Id<"finance_recurring">));
    expect(legacy?.parentRecurringId).toBeUndefined();
  });

  it("remaps budget rule categoryId/budgetId/goalId and PERSISTS the resolved budgetId", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const budgetUuid = uuid();
    const categoryUuid = uuid();
    const goalUuid = uuid();
    const ruleUuid = uuid();

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_budgets", recordId: budgetUuid, operation: "insert", payload: { userId, name: "Monthly", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_categories", recordId: categoryUuid, operation: "insert", payload: { userId, name: "Savings", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_goals", recordId: goalUuid, operation: "insert", payload: { userId, name: "Trip", pillar: "savings", targetAmount: 2000, startDayKey: "2026-01-01", isActive: true, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        {
          tableName: "finance_budget_rules",
          recordId: ruleUuid,
          operation: "insert",
          payload: {
            userId,
            categoryId: categoryUuid,
            budgetId: budgetUuid,
            goalId: goalUuid,
            pillar: "savings",
            kind: "goal",
            amount: 200,
            isActive: true,
            createdAt: now,
            updatedAt: now,
          },
          clientId: "",
          clientTimestamp: now,
        },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(4);

    const realBudgetId = result.insertIdMap[budgetUuid];
    const realCategoryId = result.insertIdMap[categoryUuid];
    const realGoalId = result.insertIdMap[goalUuid];

    const rule = await t.run(async (ctx) => ctx.db.get("finance_budget_rules", result.insertIdMap[ruleUuid] as Id<"finance_budget_rules">));
    expect(rule?.budgetId).toBe(realBudgetId);
    expect(rule?.categoryId).toBe(realCategoryId);
    expect(rule?.goalId).toBe(realGoalId);
    expect(rule?.budgetId).not.toBe(budgetUuid);
  });

  it("rejects a budget rule whose budgetId is not in the batch (no cross-batch mapping)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const ruleUuid = uuid();
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [{
        tableName: "finance_budget_rules",
        recordId: ruleUuid,
        operation: "insert",
        payload: {
          userId,
          categoryId: "not-a-real-convex-id",
          budgetId: "not-a-real-convex-id",
          pillar: "expense",
          kind: "fixed",
          amount: 100,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        clientId: "",
        clientTimestamp: now,
      }],
    });

    expect(result.rejected).toEqual([ruleUuid]);
  });
});
