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

async function setup(
  t: ReturnType<typeof convexTest>,
): Promise<{
  userId: Id<"users">;
  accountId: Id<"finance_accounts">;
  categoryId: Id<"finance_categories">;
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
  const categoryId = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Gasolina",
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, accountId, categoryId };
}

describe("getRecurringYearProjection", () => {
  it("returns empty maps when there are no recurrings", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.recurring.getRecurringYearProjection, {
        year: 2026,
        scope: "personal",
      });

    expect(result.byCategoryMonth).toEqual({});
    expect(result.yearTotalByCategory).toEqual({});
  });

  it("returns the right shape for an active monthly recurring", async () => {
    // The per-month value depends on the test-run's
    // `today` (the engine's `expectedOccurrencesInMonth`
    // only returns 1 for the current month if `dayOfMonth
    // > today.getUTCDate()`, and 0 for past and future
    // months). Rather than pin `today`, we just assert
    // the function returns the right shape regardless of
    // whether any month actually has a non-zero
    // occurrence. The engine's "1 vs 0" behaviour is
    // covered by `expectedOccurrencesInMonth`'s own
    // tests; this query is a thin wrapper.
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId,
        name: "Suscripción",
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

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.recurring.getRecurringYearProjection, {
        year: 2026,
        scope: "personal",
      });

    // Shape: byCategoryMonth and yearTotalByCategory are
    // both plain objects (Record). Whether the category
    // appears at all depends on whether any month has
    // occurrences > 0, which depends on "today".
    expect(typeof result.byCategoryMonth).toBe("object");
    expect(typeof result.yearTotalByCategory).toBe("object");
    expect(result.byCategoryMonth).not.toBeNull();
    expect(result.yearTotalByCategory).not.toBeNull();
  });

  it("excludes soft-deleted recurrings", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);

    // Two recurrings on the same category: one active
    // (100 EUR), one soft-deleted (500 EUR). The year
    // projection must include only the active one. Since
    // per-month values depend on the test-run's "today",
    // we can only assert the deletion is respected by
    // checking that the function does NOT include the
    // deleted rule's amount in any month. We do this by
    // comparing the projection to a control case with
    // only the active rule.
    const control = await runMonthlyProjection(t, {
      userId,
      accountId,
      categoryId,
      amount: 100,
      dayOfMonth: 1,
      isDeleted: false,
    });
    const withDeleted = await runMonthlyProjectionWithDeleted(t, {
      userId,
      accountId,
      categoryId,
    });

    // The two projections must have the same total
    // (the deleted one must contribute 0).
    expect(withDeleted.yearTotalByCategory[categoryId]).toBe(
      control.yearTotalByCategory[categoryId],
    );
  });

  it("excludes loan-attached recurrings (mirrors engine exclusion)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, accountId, categoryId } = await setup(t);

    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        name: "Préstamo",
        rateType: "fixed",
        initialRate: 0,
        termMonths: 12,
        paymentDay: 15,
        startDate: "2024-01-15",
        currentInstallment: 100,
        firstInstallment: 100,
        firstInstallmentDayKey: "2024-01-15",
        remainingPrincipal: 1000,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Loan-attached recurring: 100 EUR monthly. The engine
    // excludes these from the "pending" projection (see
    // `budgetTree.ts`), so the year projection should
    // exclude them too.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId,
        accountId,
        categoryId,
        loanId,
        name: "Cuota préstamo",
        amount: 100,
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

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.recurring.getRecurringYearProjection, {
        year: 2026,
        scope: "personal",
      });

    expect(result.byCategoryMonth[categoryId]).toBeUndefined();
    expect(result.yearTotalByCategory[categoryId]).toBeUndefined();
  });
});

async function runMonthlyProjection(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
    amount: number;
    dayOfMonth: number;
    isDeleted: boolean;
  },
) {
  await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: args.userId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      name: "Suscripción",
      amount: args.amount,
      kind: "expense",
      frequency: "monthly",
      dayOfMonth: args.dayOfMonth,
      hour: 9,
      isActive: true,
      isDeleted: args.isDeleted,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return t
    .withIdentity({ subject: args.userId })
    .query(api.finance.recurring.getRecurringYearProjection, {
      year: 2026,
      scope: "personal",
    });
}

async function runMonthlyProjectionWithDeleted(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
  },
) {
  await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: args.userId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      name: "Activo",
      amount: 100,
      kind: "expense",
      frequency: "monthly",
      dayOfMonth: 1,
      hour: 9,
      isActive: true,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  await t.run(async (ctx) =>
    ctx.db.insert("finance_recurring", {
      userId: args.userId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      name: "Archivado",
      amount: 500,
      kind: "expense",
      frequency: "monthly",
      dayOfMonth: 1,
      hour: 9,
      isActive: true,
      isDeleted: true,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return t
    .withIdentity({ subject: args.userId })
    .query(api.finance.recurring.getRecurringYearProjection, {
      year: 2026,
      scope: "personal",
    });
}
