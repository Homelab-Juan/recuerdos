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

describe("transfer with mixed-sign goalAllocations (PR 6)", () => {
  it("accepts a +50 / -20 split when the retire target has enough realized", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Vacaciones",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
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
    const savingsAccountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Savings",
        type: "savings",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Two distinct goals with their own rules.
    const goalAId = await t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId,
        name: "Vacaciones",
        pillar: "savings",
        targetAmount: 1500,
        startDayKey: "2026-01-01",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const goalBId = await t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId,
        name: "New PC",
        pillar: "savings",
        targetAmount: 800,
        startDayKey: "2026-01-01",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ruleAId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        pillar: "savings",
        kind: "goal",
        goalId: goalAId,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ruleBId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId,
        categoryId,
        pillar: "savings",
        kind: "goal",
        goalId: goalBId,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const asUser = t.withIdentity({ subject: userId });

    // Pre-deposit 100 to goal B so we can later withdraw 20.
    await asUser.mutation(
      api.finance.transactionEnhancements.createTransactionWithAllocations,
      {
        dayKey: "2026-06-01",
        accountId,
        toAccountId: savingsAccountId,
        amount: 100,
        kind: "transfer",
        goalAllocations: [{ ruleId: ruleBId, amount: 100, order: 0 }],
      },
    );

    // +50 to Vacaciones (A), -20 from PC (B) on a single transfer.
    const { id } = await asUser.mutation(
      api.finance.transactionEnhancements.createTransactionWithAllocations,
      {
        dayKey: "2026-06-15",
        accountId,
        toAccountId: savingsAccountId,
        amount: 30,
        kind: "transfer",
        goalAllocations: [
          { ruleId: ruleAId, amount: 50, order: 0 },
          { ruleId: ruleBId, amount: -20, order: 1 },
        ],
      },
    );
    const tx = await t.run(async (ctx) => ctx.db.get(id));
    expect(tx).toBeTruthy();
    expect(tx?.goalAllocations).toHaveLength(2);
    // Sum of allocations = 30 (matches the transaction amount).
    const sum = (tx?.goalAllocations ?? []).reduce(
      (s, a) => s + a.amount,
      0,
    );
    expect(sum).toBe(30);
    // savingId is mirrored to the first positive allocation's goal.
    expect(tx?.savingId).toBeDefined();
  });

  it("a grantee of an account can createTransactionWithAllocations on the owner's rule", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Shared cat",
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const checkingAccountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Owner checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const savingsAccountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Owner savings",
        type: "savings",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const goalId = await t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId: ownerId,
        name: "Trip",
        pillar: "savings",
        targetAmount: 1000,
        startDayKey: "2026-01-01",
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId,
        pillar: "savings",
        kind: "goal",
        goalId,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    // Grant the grantee both accounts (checking → savings is a transfer
    // that requires access to both).
    for (const id of [checkingAccountId, savingsAccountId]) {
      await t.run(async (ctx) =>
        ctx.db.insert("social_share_grants", {
          ownerId,
          granterId: ownerId,
          granteeId,
          root: {
            domainId: "finance",
            entityType: "account",
            entityId: id,
          },
          isActive: true,
          grantedAt: 0,
        }),
      );
    }
    await t.run(async (ctx) =>
      ctx.db.insert("social_share_grants", {
        ownerId,
        granterId: ownerId,
        granteeId,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: categoryId,
        },
        isActive: true,
        grantedAt: 0,
      }),
    );

    const asGrantee = t.withIdentity({ subject: granteeId });
    const { id } = await asGrantee.mutation(
      api.finance.transactionEnhancements.createTransactionWithAllocations,
      {
        dayKey: "2026-06-10",
        accountId: checkingAccountId,
        toAccountId: savingsAccountId,
        amount: 100,
        kind: "transfer",
        goalAllocations: [{ ruleId: ruleId as Id<"finance_budget_rules">, amount: 100, order: 0 }],
      },
    );
    const tx = await t.run(async (ctx) => ctx.db.get(id));
    expect(tx).toBeTruthy();
    // The transaction is attributed to the owner (account.userId),
    // not the grantee.
    expect(tx?.userId).toBe(ownerId);
  });
});
