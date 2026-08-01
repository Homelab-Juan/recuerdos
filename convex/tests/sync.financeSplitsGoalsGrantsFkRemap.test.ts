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

describe("applyChanges foreign-key remapping for goals/splits/notifications/grants (Finding #4, Group C-3)", () => {
  it("remaps split item and goal FKs inserted in the same batch", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const accountUuid = uuid();
    const categoryUuid = uuid();
    const goalUuid = uuid();
    const txUuid = uuid();
    const itemUuid = uuid();
    const savingItemUuid = uuid();

    const txPayload = {
      userId,
      accountId: accountUuid,
      name: "Split dinner",
      amount: 100,
      kind: "expense",
      dayKey: "2026-08-15",
      occurredAt: now,
      createdAt: now,
      updatedAt: now,
    };

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_accounts", recordId: accountUuid, operation: "insert", payload: { userId, name: "Cash", type: "checking", currency: "EUR", initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_categories", recordId: categoryUuid, operation: "insert", payload: { userId, name: "Food", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_goals", recordId: goalUuid, operation: "insert", payload: { userId, name: "Trip", pillar: "savings", categoryId: categoryUuid, targetAmount: 2000, startDayKey: "2026-01-01", isActive: true, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_transactions", recordId: txUuid, operation: "insert", payload: txPayload, clientId: "", clientTimestamp: now },
        { tableName: "finance_split_items", recordId: itemUuid, operation: "insert", payload: { userId, transactionId: txUuid, order: 0, amount: 50, categoryId: categoryUuid, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_split_items", recordId: savingItemUuid, operation: "insert", payload: { userId, transactionId: txUuid, order: 1, amount: 50, savingId: goalUuid, updatedAt: now }, clientId: "", clientTimestamp: now },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(6);

    const realTxId = result.insertIdMap[txUuid];
    const realCategoryId = result.insertIdMap[categoryUuid];
    const realGoalId = result.insertIdMap[goalUuid];

    const goal = await t.run(async (ctx) => ctx.db.get("finance_goals", result.insertIdMap[goalUuid] as Id<"finance_goals">));
    expect(goal?.categoryId).toBe(realCategoryId);

    const item = await t.run(async (ctx) => ctx.db.get("finance_split_items", result.insertIdMap[itemUuid] as Id<"finance_split_items">));
    expect(item?.transactionId).toBe(realTxId);
    expect(item?.categoryId).toBe(realCategoryId);

    const savingItem = await t.run(async (ctx) => ctx.db.get("finance_split_items", result.insertIdMap[savingItemUuid] as Id<"finance_split_items">));
    expect(savingItem?.transactionId).toBe(realTxId);
    expect(savingItem?.savingId).toBe(realGoalId);
  });

  it("remaps loanId on notifications and resourceId on grants pushed in the same batch", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const loanUuid = uuid();
    const accountUuid = uuid();
    const notifUuid = uuid();
    const grantUuid = uuid();

    const loanPayload = {
      userId,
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
    };

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_loans", recordId: loanUuid, operation: "insert", payload: loanPayload, clientId: "", clientTimestamp: now },
        { tableName: "finance_notifications", recordId: notifUuid, operation: "insert", payload: { userId, kind: "loan_rate_review", loanId: loanUuid, dayKey: "2026-07-01", createdAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_accounts", recordId: accountUuid, operation: "insert", payload: { userId, name: "Shared checking", type: "checking", currency: "EUR", initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "share_grants", recordId: grantUuid, operation: "insert", payload: { ownerId: userId, granteeId: otherUser, domain: "finance", resourceType: "account", resourceId: accountUuid, createdAt: now }, clientId: "", clientTimestamp: now },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(4);

    const realLoanId = result.insertIdMap[loanUuid];
    const realAccountId = result.insertIdMap[accountUuid];

    const notification = await t.run(async (ctx) => ctx.db.get("finance_notifications", result.insertIdMap[notifUuid] as Id<"finance_notifications">));
    expect(notification?.loanId).toBe(realLoanId);

    // resourceId must be the real account _id (not the client UUID); ownerId and
    // granteeId are auth user IDs and must stay untouched.
    const grant = await t.run(async (ctx) => ctx.db.get("share_grants", result.insertIdMap[grantUuid] as Id<"share_grants">));
    expect(grant?.resourceId).toBe(realAccountId);
    expect(grant?.resourceId).not.toBe(accountUuid);
    expect(grant?.ownerId).toBe(userId);
    expect(grant?.granteeId).toBe(otherUser);
  });

  it("rejects a split item whose transactionId is not in the batch (no cross-batch mapping)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const itemUuid = uuid();
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [{
        tableName: "finance_split_items",
        recordId: itemUuid,
        operation: "insert",
        payload: { userId, transactionId: "not-a-real-convex-id", order: 0, amount: 25, updatedAt: now },
        clientId: "",
        clientTimestamp: now,
      }],
    });

    expect(result.rejected).toEqual([itemUuid]);
  });

  it("resolves user_preferences.activeBudgetId against a budget inserted in the same batch", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const budgetUuid = uuid();
    const prefUuid = uuid();

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_budgets", recordId: budgetUuid, operation: "insert", payload: { userId, name: "Monthly", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "user_preferences", recordId: prefUuid, operation: "insert", payload: { userId, key: "activeBudgetId", value: budgetUuid, updatedAt: now }, clientId: "", clientTimestamp: now },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(2);

    const realBudgetId = result.insertIdMap[budgetUuid];
    const pref = await t.run(async (ctx) => ctx.db.get("user_preferences", result.insertIdMap[prefUuid] as Id<"user_preferences">));
    expect(pref?.value).toBe(realBudgetId);
    expect(pref?.value).not.toBe(budgetUuid);
  });
});
