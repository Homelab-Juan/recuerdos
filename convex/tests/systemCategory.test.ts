// Tests for the system-category mechanism: a hidden "Other" / "Otros"
// placeholder that the billing-cycle feature auto-creates when the
// user has no categories of their own.
//
// The system category is:
//   - created with isSystem: true
//   - invisible to the user (listCategories filters it out)
//   - re-used across multiple cycle opens (find-or-create semantics)
//   - the cycle recurring's categoryId points to it
//
// These tests pin down the contract. A regression in any of these
// means the user would see a "Other" / "Otros" category appear in
// their picker, or the cycle opening would fail again.

/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import { openBillingCycle } from "../finance/cycleOpen";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function setupUserWithAccount(t: ReturnType<typeof convexTest>): Promise<{
  userId: Id<"users">;
  checkingId: Id<"finance_accounts">;
  creditId: Id<"finance_accounts">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const checkingId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Main checking",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const creditId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "My card",
      type: "credit",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      parentAccountId: checkingId,
      resetDay: 26,
      paymentDay: 0,
      closingTime: "00:13",
      timezone: "Europe/Madrid",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, checkingId, creditId };
}

describe("system categories — billing-cycle placeholder", () => {
  it("openBillingCycle auto-creates a hidden 'Otros' placeholder when the user has no categories", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setupUserWithAccount(t);

    // No categories exist for this user.
    const before = await t.run(async (ctx) =>
      ctx.db
        .query("finance_categories")
        .withIndex("by_userId", (q) =>
          q.eq("userId", userId))
        .collect(),
    );
    expect(before.length).toBe(0);

    // Open a cycle. The guard used to throw here ("user has no
    // category"); now it should auto-create the placeholder.
    await t.run(async (ctx) => {
      const account = await ctx.db.get("finance_accounts", creditId);
      if (!account) throw new Error("account missing");
      await openBillingCycle(ctx, account, { locale: "es" });
    });

    // Exactly one category exists now: the system placeholder.
    const after = await t.run(async (ctx) =>
      ctx.db
        .query("finance_categories")
        .withIndex("by_userId", (q) =>
          q.eq("userId", userId))
        .collect(),
    );
    expect(after.length).toBe(1);
    expect(after[0]?.name).toBe("Otros");
    expect(after[0]?.isSystem).toBe(true);

    // The cycle recurring references the placeholder.
    const cycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "open"))
        .collect(),
    );
    expect(cycles.length).toBe(1);
    expect(cycles[0]?.categoryId).toBe(after[0]?._id);
  });

  it("openBillingCycle reuses an existing user category instead of creating a placeholder", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setupUserWithAccount(t);

    // User has a real category. The cycle should use it, NOT
    // create a placeholder.
    const userCategoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Groceries",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run(async (ctx) => {
      const account = await ctx.db.get("finance_accounts", creditId);
      if (!account) throw new Error("account missing");
      await openBillingCycle(ctx, account, { locale: "es" });
    });

    const after = await t.run(async (ctx) =>
      ctx.db
        .query("finance_categories")
        .withIndex("by_userId", (q) =>
          q.eq("userId", userId))
        .collect(),
    );
    // No new categories created.
    expect(after.length).toBe(1);
    expect(after[0]?._id).toBe(userCategoryId);
    expect(after[0]?.isSystem).toBeUndefined();

    const cycles = await t.run(async (ctx) =>
      ctx.db
        .query("finance_recurring")
        .withIndex("by_creditAccountId_cycleStatus", (q) =>
          q.eq("creditAccountId", creditId).eq("cycleStatus", "open"))
        .collect(),
    );
    expect(cycles[0]?.categoryId).toBe(userCategoryId);
  });

  it("openBillingCycle reuses the placeholder if it already exists (no duplicate)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, creditId } = await setupUserWithAccount(t);

    // Open + close + open again (close flips cycleStatus; the new
    // open picks up the same placeholder by name+scope lookup).
    for (let i = 0; i < 2; i += 1) {
      await t.run(async (ctx) => {
        const account = await ctx.db.get("finance_accounts", creditId);
        if (!account) throw new Error("account missing");
        // Mutate the previous cycle to "closed" so the next open
        // is not blocked by the at-most-one-open-cycle guard.
        if (i > 0) {
          const previous = await ctx.db
            .query("finance_recurring")
            .withIndex("by_creditAccountId_cycleStatus", (q) =>
              q.eq("creditAccountId", creditId).eq("cycleStatus", "open"))
            .first();
          if (previous) {
            await ctx.db.patch(previous._id, { cycleStatus: "closed" });
          }
        }
        await openBillingCycle(ctx, account, { locale: "es" });
      });
    }

    // Still exactly one placeholder.
    const categories = await t.run(async (ctx) =>
      ctx.db
        .query("finance_categories")
        .withIndex("by_userId", (q) =>
          q.eq("userId", userId))
        .collect(),
    );
    expect(categories.length).toBe(1);
    expect(categories[0]?.isSystem).toBe(true);
  });
});
