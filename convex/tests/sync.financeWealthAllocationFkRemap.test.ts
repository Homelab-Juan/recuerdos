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

describe("applyChanges foreign-key remapping for reserve-referenced wealth allocation lines (Phase C)", () => {
  it("remaps a line reserveId and recurringId to same-batch inserts", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();
    const accountUuid = uuid();
    const categoryUuid = uuid();
    const transactionUuid = uuid();
    const parentUuid = uuid();
    const childUuid = uuid();
    const reserveUuid = uuid();
    const lineUuid = uuid();
    const baseRecurring = { userId, accountId: accountUuid, categoryId: categoryUuid, kind: "expense" as const, frequency: "yearly" as const, dayOfMonth: 1, monthOfYear: 7, hour: 0, createdAt: now, updatedAt: now };
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_accounts", recordId: accountUuid, operation: "insert", payload: { userId, name: "Cash", type: "checking", currency: "EUR", initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_categories", recordId: categoryUuid, operation: "insert", payload: { userId, name: "Bills", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_transactions", recordId: transactionUuid, operation: "insert", payload: { userId, accountId: accountUuid, categoryId: categoryUuid, amount: 126.82, kind: "expense", occurredAt: now, dayKey: "2026-07-01", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_recurring", recordId: parentUuid, operation: "insert", payload: { ...baseRecurring, name: "IBI", amount: 200.79, isActive: false }, clientId: "", clientTimestamp: now },
        { tableName: "finance_recurring", recordId: childUuid, operation: "insert", payload: { ...baseRecurring, name: "IBI July", amount: 126.82, isActive: true, parentRecurringId: parentUuid, installmentPercent: 63.16 }, clientId: "", clientTimestamp: now },
        { tableName: "finance_emergency_funds", recordId: reserveUuid, operation: "insert", payload: { userId, kind: "provisioning", name: "Gastos anuales", targetAmount: 2852.79, totalAllocated: 2852.79, isActive: true, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_wealth_allocations", recordId: lineUuid, operation: "insert", payload: { userId, transactionId: transactionUuid, pillar: "savings", purpose: "provisioning_drawdown", amount: -126.82, reserveId: reserveUuid, recurringId: childUuid, order: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
      ],
    });
    expect(result.rejected).toEqual([]);
    const line = await t.run((ctx) => ctx.db.get("finance_wealth_allocations", result.insertIdMap[lineUuid] as Id<"finance_wealth_allocations">));
    expect(line?.purpose).toBe("provisioning_drawdown");
    expect(line?.reserveId).toBe(result.insertIdMap[reserveUuid]);
    expect(line?.recurringId).toBe(result.insertIdMap[childUuid]);
    expect(line?.transactionId).toBe(result.insertIdMap[transactionUuid]);
    const child = await t.run((ctx) => ctx.db.get("finance_recurring", result.insertIdMap[childUuid] as Id<"finance_recurring">));
    expect(child?.parentRecurringId).toBe(result.insertIdMap[parentUuid]);
  });

  it("still applies an old-device line (no reserve references) in a batch that carries them", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();
    const accountUuid = uuid();
    const categoryUuid = uuid();
    const transactionUuid = uuid();
    const reserveUuid = uuid();
    const legacyLineUuid = uuid();
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_accounts", recordId: accountUuid, operation: "insert", payload: { userId, name: "Cash", type: "checking", currency: "EUR", initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_categories", recordId: categoryUuid, operation: "insert", payload: { userId, name: "Bills", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_transactions", recordId: transactionUuid, operation: "insert", payload: { userId, accountId: accountUuid, categoryId: categoryUuid, amount: 50, kind: "expense", occurredAt: now, dayKey: "2026-07-01", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_emergency_funds", recordId: reserveUuid, operation: "insert", payload: { userId, kind: "provisioning", name: "Gastos anuales", targetAmount: 2852.79, totalAllocated: 0, isActive: true, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_wealth_allocations", recordId: legacyLineUuid, operation: "insert", payload: { userId, transactionId: transactionUuid, pillar: "savings", purpose: "fixed", amount: 25, order: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
      ],
    });
    expect(result.rejected).toEqual([]);
    const line = await t.run((ctx) => ctx.db.get("finance_wealth_allocations", result.insertIdMap[legacyLineUuid] as Id<"finance_wealth_allocations">));
    expect(line?.purpose).toBe("fixed");
    expect(line?.reserveId).toBeUndefined();
    expect(line?.recurringId).toBeUndefined();
  });
});
