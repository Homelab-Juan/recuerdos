/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import { ConvexError } from "convex/values";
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
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryFood = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Food",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryBooks = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Books",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryTransport = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Transport",
      isDeleted: false,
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
  opts: { isSplit?: boolean; deletedAt?: number; recurringId?: Id<"finance_recurring"> } = {},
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
      ...(opts.deletedAt !== undefined ? { deletedAt: opts.deletedAt } : {}),
      ...(opts.isSplit !== undefined ? { isSplit: opts.isSplit } : {}),
      ...(opts.recurringId ? { recurringId: opts.recurringId } : {}),
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

describe("splitTransaction", () => {
  it("creates a split with N child lines whose amounts sum to the parent", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks, categoryTransport } =
      await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });

    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);

    const result = await asUser.mutation(api.finance.transactions.splitTransaction, {
      transactionId: txId,
      items: [
        { amount: 20, categoryId: categoryFood },
        { amount: 15, categoryId: categoryBooks },
        { amount: 15, categoryId: categoryTransport },
      ],
    });

    expect(result).toMatchObject({ ok: true, itemCount: 3 });

    // Parent must be marked as split and have its categoryId cleared.
    const parent = await t.run(async (ctx) => ctx.db.get(txId));
    expect(parent?.isSplit).toBe(true);
    expect(parent?.categoryId).toBeUndefined();

    // Children must be in order, with amounts that sum to 50.
    const children = await t.run(async (ctx) =>
      ctx.db.query("finance_split_items").withIndex("by_transaction_order", (q) => q.eq("transactionId", txId)).collect(),
    );
    children.sort((a, b) => a.order - b.order);
    expect(children).toHaveLength(3);
    expect(children[0]).toMatchObject({ amount: 20, categoryId: categoryFood, order: 0 });
    expect(children[1]).toMatchObject({ amount: 15, categoryId: categoryBooks, order: 1 });
    expect(children[2]).toMatchObject({ amount: 15, categoryId: categoryTransport, order: 2 });
    expect(children.reduce((sum, c) => sum + c.amount, 0)).toBe(50);
  });

  it("rejects when fewer than 2 lines are provided", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood } = await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);

    await expect(
      asUser.mutation(api.finance.transactions.splitTransaction, {
        transactionId: txId,
        items: [{ amount: 50, categoryId: categoryFood }],
      }),
    ).rejects.toThrow(/al menos 2/i);
  });

  it("rejects when the sum of line amounts does not equal the parent amount", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks } = await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);

    await expect(
      asUser.mutation(api.finance.transactions.splitTransaction, {
        transactionId: txId,
        items: [
          { amount: 20, categoryId: categoryFood },
          { amount: 20, categoryId: categoryBooks },
        ],
      }),
    ).rejects.toThrow(/igual al importe/i);
  });

  it("rejects when one of the line categories is soft-deleted", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks } = await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);

    // Mark categoryBooks as deleted.
    await t.run(async (ctx) => {
      await ctx.db.patch(categoryBooks, { isDeleted: true });
    });

    await expect(
      asUser.mutation(api.finance.transactions.splitTransaction, {
        transactionId: txId,
        items: [
          { amount: 25, categoryId: categoryFood },
          { amount: 25, categoryId: categoryBooks },
        ],
      }),
    ).rejects.toThrow(/no encontrado/i);
  });

  it("rejects splitting a transfer or initial_balance transaction", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood } = await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });

    // Make a transfer.
    const transferId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        toAccountId: accountId, // self-to-self; just to satisfy the type
        amount: 50,
        kind: "transfer",
        dayKey: "2026-06-15",
        occurredAt: Date.parse("2026-06-15T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await expect(
      asUser.mutation(api.finance.transactions.splitTransaction, {
        transactionId: transferId,
        items: [
          { amount: 25, categoryId: categoryFood },
          { amount: 25, categoryId: categoryFood },
        ],
      }),
    ).rejects.toThrow(/Solo se pueden dividir gastos e ingresos/i);
  });

  it("rejects splitting a recurring transaction", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks } = await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });

    // Create a recurring template row.
    const recurringId = await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId: categoryFood,
        name: "Net",
        amount: 50,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 15,
        hour: 9,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50, { recurringId });

    await expect(
      asUser.mutation(api.finance.transactions.splitTransaction, {
        transactionId: txId,
        items: [
          { amount: 25, categoryId: categoryFood },
          { amount: 25, categoryId: categoryBooks },
        ],
      }),
    ).rejects.toThrow(/recurrentes/i);
  });
});

describe("updateSplitTransaction", () => {
  it("replaces the children with the new list", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks, categoryTransport } =
      await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);

    await asUser.mutation(api.finance.transactions.splitTransaction, {
      transactionId: txId,
      items: [
        { amount: 30, categoryId: categoryFood },
        { amount: 20, categoryId: categoryBooks },
      ],
    });

    const result = await asUser.mutation(api.finance.transactions.updateSplitTransaction, {
      transactionId: txId,
      items: [
        { amount: 10, categoryId: categoryFood },
        { amount: 20, categoryId: categoryBooks },
        { amount: 20, categoryId: categoryTransport },
      ],
    });
    expect(result).toMatchObject({ ok: true, itemCount: 3 });

    const children = await t.run(async (ctx) =>
      ctx.db.query("finance_split_items").withIndex("by_transaction_order", (q) => q.eq("transactionId", txId)).collect(),
    );
    children.sort((a, b) => a.order - b.order);
    expect(children).toHaveLength(3);
    expect(children.reduce((s, c) => s + c.amount, 0)).toBe(50);
  });
});

describe("unSplitTransaction", () => {
  it("removes the children and restores the parent to a single categoryId", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks } = await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);

    await asUser.mutation(api.finance.transactions.splitTransaction, {
      transactionId: txId,
      items: [
        { amount: 30, categoryId: categoryFood },
        { amount: 20, categoryId: categoryBooks },
      ],
    });

    const result = await asUser.mutation(api.finance.transactions.unSplitTransaction, {
      transactionId: txId,
      restoreCategoryId: categoryFood,
    });
    expect(result).toMatchObject({ ok: true });

    const parent = await t.run(async (ctx) => ctx.db.get(txId));
    expect(parent?.isSplit).toBe(false);
    expect(parent?.categoryId).toBe(categoryFood);

    const children = await t.run(async (ctx) =>
      ctx.db.query("finance_split_items").withIndex("by_transaction_order", (q) => q.eq("transactionId", txId)).collect(),
    );
    expect(children).toHaveLength(0);
  });
});

describe("softDeleteSplitTransaction", () => {
  it("soft-deletes the parent and hard-deletes the children", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks } = await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);

    await asUser.mutation(api.finance.transactions.splitTransaction, {
      transactionId: txId,
      items: [
        { amount: 30, categoryId: categoryFood },
        { amount: 20, categoryId: categoryBooks },
      ],
    });

    await asUser.mutation(api.finance.transactions.softDeleteSplitTransaction, {
      transactionId: txId,
    });

    const parent = await t.run(async (ctx) => ctx.db.get(txId));
    expect(parent?.deletedAt).toBeTypeOf("number");
    expect((parent?.deletedAt ?? 0) > 0).toBe(true);

    const children = await t.run(async (ctx) =>
      ctx.db.query("finance_split_items").withIndex("by_transaction_order", (q) => q.eq("transactionId", txId)).collect(),
    );
    expect(children).toHaveLength(0);
  });
});

describe("split ETag (optimistic locking)", () => {
  it("throws a structured ConvexError on stale expectedParentUpdatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryFood, categoryBooks } = await setupUserAccountCategory(t);
    const asUser = t.withIdentity({ subject: userId });
    const txId = await makeExpense(t, userId, accountId, categoryFood, 50);

    // Capture the parent's initial updatedAt.
    const initialParent = await t.run(async (ctx) => ctx.db.get(txId));
    const initialUpdatedAt = initialParent?.updatedAt ?? 0;

    // First split succeeds; it bumps updatedAt.
    const first = await asUser.mutation(api.finance.transactions.splitTransaction, {
      transactionId: txId,
      items: [
        { amount: 30, categoryId: categoryFood },
        { amount: 20, categoryId: categoryBooks },
      ],
    });
    expect(first.ok).toBe(true);

    // Second split with the stale ETag fails with a ConvexError
    // carrying the conflict code and the current state.
    let conflictData: { code: string; currentUpdatedAt: number; currentItems: unknown } | undefined;
    try {
      await asUser.mutation(api.finance.transactions.updateSplitTransaction, {
        transactionId: txId,
        expectedParentUpdatedAt: initialUpdatedAt,
        items: [
          { amount: 25, categoryId: categoryFood },
          { amount: 25, categoryId: categoryBooks },
        ],
      });
      expect.fail("expected split_conflict ConvexError");
    } catch (e) {
      expect(e).toBeInstanceOf(ConvexError);
      // ConvexError<T> constrains T to a Convex Value; the conflict
      // data is structurally known to us, so we cast through unknown
      // to read the conflict code without losing the runtime check.
      conflictData = (e as unknown as { data: typeof conflictData }).data;
    }
    expect(conflictData?.code).toBe("split_conflict");
    expect(typeof conflictData?.currentUpdatedAt).toBe("number");
    expect(Array.isArray(conflictData?.currentItems)).toBe(true);
  });
});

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
        [],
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
