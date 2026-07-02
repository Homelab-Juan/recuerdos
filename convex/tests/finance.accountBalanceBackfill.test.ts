/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function user(t: ReturnType<typeof convexTest>): Promise<Id<"users">> {
  return await t.run(async (ctx) => ctx.db.insert("users", {}));
}

async function account(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  overrides: Partial<{
    name: string;
    type: "checking" | "savings" | "investment" | "credit";
    initialBalance: number;
  }> = {},
): Promise<Id<"finance_accounts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: overrides.name ?? "Test Account",
      type: overrides.type ?? "checking",
      currency: "EUR",
      initialBalance: overrides.initialBalance ?? 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function tx(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
  overrides: Partial<{
    amount: number;
    kind: "income" | "expense" | "transfer" | "initial_balance";
    toAccountId: Id<"finance_accounts">;
    dayKey: string;
    deletedAt: number;
  }> = {},
): Promise<Id<"finance_transactions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId,
      accountId,
      amount: overrides.amount ?? 100,
      kind: overrides.kind ?? "expense",
      dayKey: overrides.dayKey ?? "2026-07-01",
      occurredAt: Date.parse(overrides.dayKey ?? "2026-07-01T12:00:00Z"),
      source: "manual",
      createdAt: 0,
      updatedAt: 0,
      ...(overrides.toAccountId !== undefined ? { toAccountId: overrides.toAccountId } : {}),
      ...(overrides.deletedAt !== undefined ? { deletedAt: overrides.deletedAt } : {}),
    }),
  );
}

/**
 * Compute net movement for an account using the same logic as the fixed
 * backfill migration (by_account_day index, no userId filter).
 */
async function computeMovement(
  t: ReturnType<typeof convexTest>,
  accountId: Id<"finance_accounts">,
): Promise<number> {
  return await t.run(async (ctx) => {
    let movement = 0;

    // First pass: all transactions on this account (debit side).
    for await (const row of (ctx.db as any)
      .query("finance_transactions")
      .withIndex("by_account_day", (q: any) => q.eq("accountId", accountId))) {
      if (row.deletedAt) continue;
      if (row.kind === "transfer") movement -= row.amount;
      else if (row.kind === "expense") movement -= row.amount;
      else movement += row.amount;
    }

    // Second pass: incoming transfers (credit side).
    for await (const row of ctx.db.query("finance_transactions")) {
      if (row.deletedAt || row.kind !== "transfer" || row.toAccountId !== accountId) continue;
      movement += row.amount;
    }

    return movement;
  });
}

describe("account balance backfill", () => {
  it("includes transactions created by another user on a shared account", async () => {
    const t = convexTest({ schema, modules });
    const owner = await user(t);
    const sharer = await user(t);
    const aid = await account(t, owner, { name: "Shared" });

    // Transactions by the account owner.
    await tx(t, owner, aid, { amount: 1000, kind: "initial_balance", dayKey: "2026-07-01" });
    await tx(t, owner, aid, { amount: 500, kind: "income", dayKey: "2026-07-05" });
    await tx(t, owner, aid, { amount: 200, kind: "expense", dayKey: "2026-07-10" });

    // Transaction by the sharer (different userId) – the bug scenario.
    await tx(t, sharer, aid, { amount: 50, kind: "expense", dayKey: "2026-07-15" });

    const movement = await computeMovement(t, aid);
    // 1000 (initial) + 500 (income) - 200 (expense, owner) - 50 (expense, sharer) = 1250
    expect(movement).toBe(1250);

    // Prove the OLD approach (by_user_account_time) would be wrong.
    await t.run(async (ctx) => {
      let wrong = 0;
      const rows = await (ctx.db as any)
        .query("finance_transactions")
        .withIndex("by_user_account_time", (q: any) => q.eq("userId", owner).eq("accountId", aid))
        .collect();
      for (const row of rows) {
        if (row.deletedAt) continue;
        if (row.kind === "transfer") wrong -= row.amount;
        else if (row.kind === "expense") wrong -= row.amount;
        else wrong += row.amount;
      }
      // Missing the sharer's -50 expense → 1300 instead of 1250
      expect(wrong).toBe(1300);
    });
  });

  it("includes transfers created by another user to the shared account", async () => {
    const t = convexTest({ schema, modules });
    const owner = await user(t);
    const sharer = await user(t);
    const aid = await account(t, owner, { name: "Shared" });
    const other = await account(t, owner, { name: "Other" });

    // Initial balance + expense by owner.
    await tx(t, owner, aid, { amount: 1000, kind: "initial_balance", dayKey: "2026-07-01" });
    await tx(t, owner, aid, { amount: 100, kind: "expense", dayKey: "2026-07-02" });

    // Transfer INTO shared account by SHARER (cross-user → would be missed in second loop too).
    await tx(t, sharer, other, {
      amount: 300,
      kind: "transfer",
      toAccountId: aid,
      dayKey: "2026-07-10",
    });

    const movement = await computeMovement(t, aid);
    // 1000 (initial) - 100 (expense) + 300 (incoming transfer from sharer) = 1200
    expect(movement).toBe(1200);
  });

  it("ignores soft-deleted transactions regardless of userId", async () => {
    const t = convexTest({ schema, modules });
    const owner = await user(t);
    const sharer = await user(t);
    const aid = await account(t, owner, { name: "Shared" });

    await tx(t, owner, aid, { amount: 1000, kind: "initial_balance", dayKey: "2026-07-01" });
    // Deleted expense (owner) – must be ignored.
    await tx(t, owner, aid, { amount: 999, kind: "expense", dayKey: "2026-07-02", deletedAt: 100 });
    // Deleted expense (sharer) – must be ignored.
    await tx(t, sharer, aid, { amount: 888, kind: "expense", dayKey: "2026-07-03", deletedAt: 200 });

    const movement = await computeMovement(t, aid);
    expect(movement).toBe(1000);
  });

  it("handles multiple shared accounts and cross-user transactions independently", async () => {
    const t = convexTest({ schema, modules });
    const owner = await user(t);
    const sharer = await user(t);

    const a1 = await account(t, owner, { name: "Checking" });
    const a2 = await account(t, owner, { name: "Savings" });

    // Owner transactions on both accounts.
    await tx(t, owner, a1, { amount: 2000, kind: "initial_balance", dayKey: "2026-07-01" });
    await tx(t, owner, a2, { amount: 5000, kind: "initial_balance", dayKey: "2026-07-01" });

    // Sharer spends from checking but saves to savings.
    await tx(t, sharer, a1, { amount: 150, kind: "expense", dayKey: "2026-07-05" });
    await tx(t, sharer, a1, { amount: 50, kind: "expense", dayKey: "2026-07-06" });
    await tx(t, sharer, a2, { amount: 1000, kind: "income", dayKey: "2026-07-10" });

    const m1 = await computeMovement(t, a1);
    const m2 = await computeMovement(t, a2);

    expect(m1).toBe(2000 - 150 - 50); // 1800
    expect(m2).toBe(5000 + 1000);      // 6000
  });
});
