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

describe("applyChanges foreign-key remapping for accounts & categories (Finding #4, Group C-1)", () => {
  it("remaps parentAccountId on sub-accounts and parentId/parentIds on child categories in the same batch", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const parentAccountUuid = uuid();
    const subAccountUuid = uuid();
    const parentCategoryUuid = uuid();
    const childCategoryUuid = uuid();

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        {
          tableName: "finance_accounts",
          recordId: parentAccountUuid,
          operation: "insert",
          payload: { userId, name: "Main checking", type: "checking", currency: "EUR", initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "finance_accounts",
          recordId: subAccountUuid,
          operation: "insert",
          payload: { userId, name: "Credit card", type: "credit", currency: "EUR", initialBalance: 0, currentBalance: 0, parentAccountId: parentAccountUuid, creditLimit: 2000, createdAt: now, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "finance_categories",
          recordId: parentCategoryUuid,
          operation: "insert",
          payload: { userId, name: "Expenses", createdAt: now, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "finance_categories",
          recordId: childCategoryUuid,
          operation: "insert",
          payload: { userId, name: "Groceries", parentId: parentCategoryUuid, parentIds: [parentCategoryUuid], createdAt: now, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(4);

    const realParentAccountId = result.insertIdMap[parentAccountUuid];
    const realParentCategoryId = result.insertIdMap[parentCategoryUuid];

    const subAccount = await t.run(async (ctx) => ctx.db.get("finance_accounts", result.insertIdMap[subAccountUuid] as Id<"finance_accounts">));
    expect(subAccount?.parentAccountId).toBe(realParentAccountId);

    const childCategory = await t.run(async (ctx) => ctx.db.get("finance_categories", result.insertIdMap[childCategoryUuid] as Id<"finance_categories">));
    expect(childCategory?.parentId).toBe(realParentCategoryId);
    expect(childCategory?.parentIds).toEqual([realParentCategoryId]);
  });

  it("rejects a child category whose parentIds element is not in the batch (no cross-batch mapping)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const categoryUuid = uuid();
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [{
        tableName: "finance_categories",
        recordId: categoryUuid,
        operation: "insert",
        payload: { userId, name: "Orphan", parentIds: ["not-a-real-convex-id"], createdAt: now, updatedAt: now },
        clientId: "",
        clientTimestamp: now,
      }],
    });

    expect(result.rejected).toEqual([categoryUuid]);
  });
});
