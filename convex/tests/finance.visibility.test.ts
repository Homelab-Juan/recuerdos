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

type TestContext = Awaited<ReturnType<typeof createTestContext>>;

async function createTestContext() {
  const t = convexTest({ schema, modules });
  const ownerA = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const ownerB = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const hiddenOwner = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

  const ownerATrackerId = await t.run(async (ctx) => {
    return await ctx.db.insert("userTrackers", {
      userId: ownerA,
      type: "finance_transaction",
      name: "Owner A finance tracker",
      enabled: true,
      sortOrder: 0,
      config: {},
    });
  });

  const ownerBTrackerId = await t.run(async (ctx) => {
    return await ctx.db.insert("userTrackers", {
      userId: ownerB,
      type: "finance_transaction",
      name: "Owner B finance tracker",
      enabled: true,
      sortOrder: 0,
      config: {},
    });
  });

  const hiddenTrackerId = await t.run(async (ctx) => {
    return await ctx.db.insert("userTrackers", {
      userId: hiddenOwner,
      type: "finance_transaction",
      name: "Hidden finance tracker",
      enabled: true,
      sortOrder: 0,
      config: {},
    });
  });

  const ownerAAccount = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_accounts", {
      userId: ownerA,
      groupId: undefined,
      name: "Owner A account",
      type: "checking",
      currency: "EUR",
      initialBalance: 100,
      currentBalance: 100,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
      order: 0,
    });
  });

  const ownerBAccount = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_accounts", {
      userId: ownerB,
      groupId: undefined,
      name: "Owner B account",
      type: "checking",
      currency: "EUR",
      initialBalance: 200,
      currentBalance: 200,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
      order: 0,
    });
  });

  const hiddenAccount = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_accounts", {
      userId: hiddenOwner,
      groupId: undefined,
      name: "Hidden account",
      type: "checking",
      currency: "EUR",
      initialBalance: 300,
      currentBalance: 300,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
      order: 0,
    });
  });

  const ownerACategory = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_categories", {
      userId: ownerA,
      groupId: undefined,
      name: "Owner A category",
      type: "expense",
      parentId: undefined,
      color: undefined,
      icon: undefined,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  const ownerBCategory = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_categories", {
      userId: ownerB,
      groupId: undefined,
      name: "Owner B category",
      type: "expense",
      parentId: undefined,
      color: undefined,
      icon: undefined,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  const hiddenCategory = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_categories", {
      userId: hiddenOwner,
      groupId: undefined,
      name: "Hidden category",
      type: "expense",
      parentId: undefined,
      color: undefined,
      icon: undefined,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  const ownerATransaction = await t.run(async (ctx) => {
    return await ctx.db.insert("trackerEvents", {
      userId: ownerA,
      groupId: undefined,
      trackerId: ownerATrackerId,
      trackerType: "finance_transaction",
      occurredAt: Date.UTC(2026, 0, 5),
      dayKey: "2026-01-05",
      accountId: ownerAAccount,
      categoryId: ownerACategory,
      toAccountId: undefined,
      loanId: undefined,
      savingId: undefined,
      transactionKind: "expense",
      amount: 25,
      splitGroupId: undefined,
      splitStatus: undefined,
      externalRef: undefined,
      parentEventId: undefined,
      cycleDay: undefined,
      cycleLength: undefined,
      data: {
        accountId: ownerAAccount,
        amount: 25,
        categoryId: ownerACategory,
        kind: "expense",
      },
      source: "manual",
      tags: undefined,
      deletedAt: undefined,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  const ownerBTransaction = await t.run(async (ctx) => {
    return await ctx.db.insert("trackerEvents", {
      userId: ownerB,
      groupId: undefined,
      trackerId: ownerBTrackerId,
      trackerType: "finance_transaction",
      occurredAt: Date.UTC(2026, 0, 6),
      dayKey: "2026-01-06",
      accountId: ownerBAccount,
      categoryId: ownerBCategory,
      toAccountId: undefined,
      loanId: undefined,
      savingId: undefined,
      transactionKind: "expense",
      amount: 40,
      splitGroupId: undefined,
      splitStatus: undefined,
      externalRef: undefined,
      parentEventId: undefined,
      cycleDay: undefined,
      cycleLength: undefined,
      data: {
        accountId: ownerBAccount,
        amount: 40,
        categoryId: ownerBCategory,
        kind: "expense",
      },
      source: "manual",
      tags: undefined,
      deletedAt: undefined,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  const hiddenTransaction = await t.run(async (ctx) => {
    return await ctx.db.insert("trackerEvents", {
      userId: hiddenOwner,
      groupId: undefined,
      trackerId: hiddenTrackerId,
      trackerType: "finance_transaction",
      occurredAt: Date.UTC(2026, 0, 7),
      dayKey: "2026-01-07",
      accountId: hiddenAccount,
      categoryId: hiddenCategory,
      toAccountId: undefined,
      loanId: undefined,
      savingId: undefined,
      transactionKind: "expense",
      amount: 999,
      splitGroupId: undefined,
      splitStatus: undefined,
      externalRef: undefined,
      parentEventId: undefined,
      cycleDay: undefined,
      cycleLength: undefined,
      data: {
        accountId: hiddenAccount,
        amount: 999,
        categoryId: hiddenCategory,
        kind: "expense",
      },
      source: "manual",
      tags: undefined,
      deletedAt: undefined,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  return {
    t,
    ownerA,
    ownerB,
    hiddenOwner,
    grantee,
    ownerAAccount,
    ownerBAccount,
    hiddenAccount,
    ownerATransaction,
    ownerBTransaction,
    hiddenTransaction,
  };
}

function asUser(t: TestContext["t"], userId: Id<"users">) {
  return t.withIdentity({ subject: userId });
}

describe("finance visibility queries", () => {
  it("shows owned finance data to the owner", async () => {
    const { t, ownerA, ownerAAccount, ownerATransaction } = await createTestContext();
    const ownerClient = asUser(t, ownerA);

    const accounts = await ownerClient.query(api.finance.visibility.listVisibleAccounts, {
      scope: "all",
    });
    const transactions = await ownerClient.query(api.finance.visibility.listVisibleTransactions, {
      scope: "all",
    });

    expect(accounts.map((account) => account.id)).toEqual([ownerAAccount]);
    expect(transactions.map((transaction) => transaction.id)).toEqual([ownerATransaction]);
  });

  it("shows granted visibility across multiple owners", async () => {
    const { t, ownerA, ownerB, grantee, ownerAAccount, ownerBAccount, ownerATransaction, ownerBTransaction } = await createTestContext();
    const ownerAClient = asUser(t, ownerA);
    const ownerBClient = asUser(t, ownerB);
    const granteeClient = asUser(t, grantee);

    const grantA = await ownerAClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: {
        domainId: "finance",
        entityType: "account",
        entityId: ownerAAccount,
      },
    });

    const grantB = await ownerBClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: {
        domainId: "finance",
        entityType: "account",
        entityId: ownerBAccount,
      },
    });

    const accounts = await granteeClient.query(api.finance.visibility.listVisibleAccounts, {
      scope: "all",
    });
    const transactions = await granteeClient.query(api.finance.visibility.listVisibleTransactions, {
      scope: "all",
    });

    expect(new Set(accounts.map((account) => account.id))).toEqual(new Set([ownerAAccount, ownerBAccount]));
    expect(new Set(transactions.map((transaction) => transaction.id))).toEqual(new Set([ownerATransaction, ownerBTransaction]));
    expect(grantA.created).toBe(true);
    expect(grantB.created).toBe(true);
  });

  it("returns shared-only finance data for the shared scope", async () => {
    const { t, ownerA, grantee, ownerAAccount, ownerATransaction, hiddenAccount } = await createTestContext();
    const ownerClient = asUser(t, ownerA);
    const granteeClient = asUser(t, grantee);

    await ownerClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: {
        domainId: "finance",
        entityType: "account",
        entityId: ownerAAccount,
      },
    });

    const accounts = await granteeClient.query(api.finance.visibility.listVisibleAccounts, {
      scope: "shared",
    });
    const transactions = await granteeClient.query(api.finance.visibility.listVisibleTransactions, {
      scope: "shared",
    });
    const dashboard = await granteeClient.query(api.finance.visibility.listVisibleDashboardData, {
      monthKey: "2026-01",
      scope: "shared",
    });

    expect(accounts.map((account) => account.id)).toEqual([ownerAAccount]);
    expect(transactions.map((transaction) => transaction.id)).toEqual([ownerATransaction]);
    expect(dashboard.accounts.accounts.map((account) => account.accountId)).toEqual([ownerAAccount]);
    expect(dashboard.summary.expense).toBe(25);
    expect(dashboard.summary.categories.some((row) => row.total === 999)).toBe(false);
    expect(hiddenAccount).toBeTruthy();
  });

  it("hides revoked grants", async () => {
    const { t, ownerA, ownerB, grantee, ownerAAccount, ownerBAccount } = await createTestContext();
    const ownerAClient = asUser(t, ownerA);
    const ownerBClient = asUser(t, ownerB);
    const granteeClient = asUser(t, grantee);

    const revokedGrant = await ownerAClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: {
        domainId: "finance",
        entityType: "account",
        entityId: ownerAAccount,
      },
    });

    await ownerAClient.mutation(api.social.revocations.revokeGrant, {
      grantTable: "social_share_grants",
      grantId: revokedGrant.grantId,
    });

    await ownerBClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: {
        domainId: "finance",
        entityType: "account",
        entityId: ownerBAccount,
      },
    });

    const accounts = await granteeClient.query(api.finance.visibility.listVisibleAccounts, {
      scope: "all",
    });

    expect(accounts.map((account) => account.id)).toEqual([ownerBAccount]);
  });

  it("does not leak hidden owner data in the dashboard", async () => {
    const { t, ownerA, grantee, ownerAAccount, ownerATransaction, hiddenTransaction } = await createTestContext();
    const ownerClient = asUser(t, ownerA);
    const granteeClient = asUser(t, grantee);

    await ownerClient.mutation(api.social.grants.createFinanceGrant, {
      granteeId: grantee,
      root: {
        domainId: "finance",
        entityType: "account",
        entityId: ownerAAccount,
      },
    });

    const dashboard = await granteeClient.query(api.finance.visibility.listVisibleDashboardData, {
      monthKey: "2026-01",
      scope: "all",
    });

    expect(dashboard.summary.expense).toBe(25);
    expect(dashboard.accounts.accounts.map((account) => account.accountId)).toEqual([ownerAAccount]);
    expect(hiddenTransaction).toBeTruthy();
    expect(dashboard.summary.categories.some((row) => row.total === 999)).toBe(false);
    expect(dashboard.summary.categories.some((row) => row.total === 25)).toBe(true);
    expect(dashboard.accounts.accounts[0].balance).toBe(75);
    expect(ownerATransaction).toBeTruthy();
  });
});
