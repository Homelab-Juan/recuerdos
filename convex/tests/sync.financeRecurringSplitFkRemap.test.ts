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

describe("applyChanges foreign-key remapping for recurring installment splits (Phase A1)", () => {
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

  it("keeps a same-batch split parent remap stable across a later batch with real FKs", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();
    const accountUuid = uuid();
    const categoryUuid = uuid();
    const parentUuid = uuid();
    const childUuid = uuid();
    const inserted = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_accounts", recordId: accountUuid, operation: "insert", payload: { userId, name: "Cash", type: "checking", currency: "EUR", initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_categories", recordId: categoryUuid, operation: "insert", payload: { userId, name: "Bills", createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
        { tableName: "finance_recurring", recordId: parentUuid, operation: "insert", payload: { userId, accountId: accountUuid, categoryId: categoryUuid, kind: "expense", frequency: "yearly", dayOfMonth: 1, monthOfYear: 7, hour: 0, createdAt: now, updatedAt: now, name: "IBI", amount: 200.79, isActive: false }, clientId: "", clientTimestamp: now },
      ],
    });
    expect(inserted.rejected).toEqual([]);
    const realAccountId = inserted.insertIdMap[accountUuid];
    const realCategoryId = inserted.insertIdMap[categoryUuid];
    const realParentId = inserted.insertIdMap[parentUuid];
    const updated = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_recurring", recordId: childUuid, operation: "insert", payload: { userId, accountId: realAccountId, categoryId: realCategoryId, kind: "expense", frequency: "yearly", dayOfMonth: 1, monthOfYear: 10, hour: 0, createdAt: now, updatedAt: now, name: "IBI October", amount: 73.97, isActive: true, parentRecurringId: realParentId, installmentPercent: 36.84 }, clientId: "", clientTimestamp: now },
      ],
    });
    expect(updated.rejected).toEqual([]);
    const child = await t.run((ctx) => ctx.db.get("finance_recurring", updated.insertIdMap[childUuid] as Id<"finance_recurring">));
    expect(child?.parentRecurringId).toBe(realParentId);
    expect(child?.installmentPercent).toBe(36.84);
  });
});
