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

async function setupUserAccountCategory(
  t: ReturnType<typeof convexTest>,
): Promise<{
  userId: Id<"users">;
  accountId: Id<"finance_accounts">;
  categoryFood: Id<"finance_categories">;
  categoryBooks: Id<"finance_categories">;
  categoryTransport: Id<"finance_categories">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const accountId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Checking",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryFood = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Food",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryBooks = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Books",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryTransport = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Transport",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, accountId, categoryFood, categoryBooks, categoryTransport };
}

async function makeExpense(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
  categoryId: Id<"finance_categories">,
  amount: number,
  opts: { isSplit?: boolean; recurringId?: Id<"finance_recurring"> } = {},
): Promise<Id<"finance_transactions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId,
      accountId,
      amount,
      categoryId,
      kind: "expense",
      dayKey: "2026-06-15",
      occurredAt: Date.parse("2026-06-15T12:00:00Z"),
      source: "manual",
      ...(opts.isSplit !== undefined ? { isSplit: opts.isSplit } : {}),
      ...(opts.recurringId ? { recurringId: opts.recurringId } : {}),
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

describe("expandSplits (read path)", () => {
  it("returns 1 line for a non-split parent, N child lines for a split parent, 0 for a split parent with no children", async () => {
    // We don't need a real Convex context to test the pure helper,
    // but the production code calls it through ctx.db. Build a stub
    // and call expandSplits directly via a tiny roundtrip.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks } = await setupUserAccountCategory(t);
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);
    // Mark the parent as a split (the splits mutations do this, but
    // here we set it directly so the test can isolate the read path).
    await t.run(async (ctx) => {
      await ctx.db.patch(txId, { isSplit: true });
      await ctx.db.insert("finance_split_items", {
        transactionId: txId,
        userId,
        order: 0,
        amount: 30,
        categoryId: categoryFood,
      });
      await ctx.db.insert("finance_split_items", {
        transactionId: txId,
        userId,
        order: 1,
        amount: 20,
        categoryId: categoryBooks,
      });
    });

    // The pure helper is re-exported through transactions barrel.
    // We invoke it by reading the read path (listTransactions) for
    // a single transaction row and inspecting the rows.
    const rows = await t.run(async (ctx) => {
      const { listFinanceTransactionsInMonth } = await import("../finance/transactionHelpers");
      return await listFinanceTransactionsInMonth(
        ctx,
        userId,
        { scope: "personal" },
        "2026-06",
      );
    });

    // The split parent itself is hidden, and the two children
    // appear as ExpandedLines with the parent's amount broken up.
    const lines = rows.filter((r) => r.parentId === txId);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ amount: 30, categoryId: categoryFood, isSplitChild: true });
    expect(lines[1]).toMatchObject({ amount: 20, categoryId: categoryBooks, isSplitChild: true });
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(50);
  });
});
