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

function fundPayload(userId: Id<"users">, overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    userId,
    name: "Reserve",
    targetAmount: 1000,
    totalAllocated: 0,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function pushFund(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  recordId: string,
  payload: Record<string, unknown>,
) {
  const now = Date.now();
  return t
    .withIdentity({ subject: userId })
    .mutation(api.sync.index.applyChanges, {
      changes: [
        {
          tableName: "finance_emergency_funds",
          recordId,
          operation: "insert" as const,
          payload,
          clientId: "reserves-test",
          clientTimestamp: now,
        },
      ],
    });
}

describe("applyChanges: multi-reserve (per-kind) invariants", () => {
  it("accepts an emergency + a provisioning reserve active at once (different kinds)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const first = await pushFund(t, userId, "reserve-emergency", fundPayload(userId, { kind: "emergency", name: "Fondo de emergencia" }));
    expect(first.rejected).toEqual([]);

    const second = await pushFund(t, userId, "reserve-provisioning", fundPayload(userId, { kind: "provisioning", name: "Gastos anuales" }));
    expect(second.rejected).toEqual([]);

    const docs = await t.run(async (ctx) =>
      ctx.db
        .query("finance_emergency_funds")
        .withIndex("by_userId_isActive", (q) => q.eq("userId", userId).eq("isActive", true))
        .collect()
    );
    expect(docs).toHaveLength(2);
  });

  it("rejects a second ACTIVE reserve of the same kind", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const first = await pushFund(t, userId, "reserve-emergency", fundPayload(userId, { kind: "emergency" }));
    expect(first.rejected).toEqual([]);

    const second = await pushFund(t, userId, "reserve-emergency-2", fundPayload(userId, { kind: "emergency" }));
    expect(second.rejected).toEqual(["reserve-emergency-2"]);
    expect(second.accepted).toEqual([]);

    const docs = await t.run(async (ctx) =>
      ctx.db
        .query("finance_emergency_funds")
        .withIndex("by_userId_isActive", (q) => q.eq("userId", userId).eq("isActive", true))
        .collect()
    );
    expect(docs).toHaveLength(1);
  });

  it("counts an old-device payload (no kind) as emergency for the guard", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const first = await pushFund(t, userId, "reserve-emergency", fundPayload(userId, { kind: "emergency" }));
    expect(first.rejected).toEqual([]);

    // A pre-m0018 device cannot express `kind`: its insert counts as the
    // emergency slot, so it must be rejected while an emergency reserve is
    // active, but a provisioning-kind insert would be accepted.
    const legacy = await pushFund(t, userId, "reserve-legacy", fundPayload(userId, { name: "Legacy" }));
    expect(legacy.rejected).toEqual(["reserve-legacy"]);

    const provisioning = await pushFund(t, userId, "reserve-provisioning", fundPayload(userId, { kind: "provisioning" }));
    expect(provisioning.rejected).toEqual([]);
  });

  it("accepts an old-device payload (no kind) when no emergency reserve is active", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const result = await pushFund(t, userId, "reserve-legacy", fundPayload(userId, { name: "Legacy" }));
    expect(result.rejected).toEqual([]);
    expect(result.accepted).toEqual(["reserve-legacy"]);

    const docs = await t.run(async (ctx) =>
      ctx.db
        .query("finance_emergency_funds")
        .withIndex("by_userId_isActive", (q) => q.eq("userId", userId))
        .collect()
    );
    expect(docs).toHaveLength(1);
    expect(docs[0].kind).toBeUndefined();
  });
});

describe("applyChanges: finance_wealth_allocations purpose widening", () => {
  async function seedTransaction(t: ReturnType<typeof convexTest>, userId: Id<"users">) {
    const now = Date.now();
    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "savings",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 100,
        createdAt: now,
        updatedAt: now,
      })
    );
    return await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 100,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      })
    );
  }

  async function pushAllocation(
    t: ReturnType<typeof convexTest>,
    userId: Id<"users">,
    recordId: string,
    purpose: string,
  ) {
    const transactionId = await seedTransaction(t, userId);
    const now = Date.now();
    return t
      .withIdentity({ subject: userId })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_wealth_allocations",
            recordId,
            operation: "insert" as const,
            payload: {
              userId,
              transactionId,
              pillar: "savings",
              purpose,
              amount: 25,
              order: 0,
              createdAt: now,
              updatedAt: now,
            },
            clientId: "purpose-test",
            clientTimestamp: now,
          },
        ],
      });
  }

  it("applies a withdrawal line with purpose `emergency_fund`", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const result = await pushAllocation(t, userId, "alloc-emergency-fund", "emergency_fund");
    expect(result.rejected).toEqual([]);
    expect(result.accepted).toEqual(["alloc-emergency-fund"]);
  });

  it("applies a withdrawal line with purpose `expense_saving`", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const result = await pushAllocation(t, userId, "alloc-expense-saving", "expense_saving");
    expect(result.rejected).toEqual([]);
    expect(result.accepted).toEqual(["alloc-expense-saving"]);
  });
});
