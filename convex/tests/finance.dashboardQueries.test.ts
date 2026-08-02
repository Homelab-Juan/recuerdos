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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyPublicApi = api as any;

describe("listFinanceTransactionsInMonthUpTo — shared transaction time cutoff", () => {
  it("excludes shared transactions that occur after the cutoff day", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Owner inserts two transactions in the same month:
    //   - June 5 (before the cutoff)
    //   - June 25 (after the cutoff day of June 15)
    const txBefore = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 10,
        kind: "expense",
        dayKey: "2026-06-05",
        occurredAt: Date.parse("2026-06-05T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 20,
        kind: "expense",
        dayKey: "2026-06-25",
        occurredAt: Date.parse("2026-06-25T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Share the account to grantee.
    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: owner,
        granteeId: grantee,
        domain: "finance",
        resourceType: "account",
        resourceId: accountId,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // As grantee, query month transactions up to June 15.
    const cutoffMs = Date.parse("2026-06-16T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listFinanceTransactionsInMonthUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listFinanceTransactionsInMonthUpTo(
        ctx,
        grantee,
        { scope: "all" },
        "2026-06",
        cutoffMs,
      );
    });

    // Only the June 5 transaction should be included; June 25 is excluded.
    expect(rows).toHaveLength(1);
    expect(rows[0].parentId).toBe(txBefore);
    expect(rows[0].amount).toBe(10);
  });

  it("includes shared transactions before or on the cutoff day", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const txOnDay = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 15,
        kind: "expense",
        dayKey: "2026-06-15",
        occurredAt: Date.parse("2026-06-15T10:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: owner,
        granteeId: grantee,
        domain: "finance",
        resourceType: "account",
        resourceId: accountId,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const cutoffMs = Date.parse("2026-06-16T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listFinanceTransactionsInMonthUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listFinanceTransactionsInMonthUpTo(
        ctx,
        grantee,
        { scope: "all" },
        "2026-06",
        cutoffMs,
      );
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].parentId).toBe(txOnDay);
  });

  it("applies the cutoff in shared scope mode too", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 30,
        kind: "expense",
        dayKey: "2026-06-20",
        occurredAt: Date.parse("2026-06-20T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: owner,
        granteeId: grantee,
        domain: "finance",
        resourceType: "account",
        resourceId: accountId,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const cutoffMs = Date.parse("2026-06-10T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listFinanceTransactionsInMonthUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listFinanceTransactionsInMonthUpTo(
        ctx,
        grantee,
        { scope: "shared" },
        "2026-06",
        cutoffMs,
      );
    });

    expect(rows).toHaveLength(0);
  });
});

describe("listAllFinanceTransactionsUpTo — shared transaction time window", () => {
  it("excludes shared transactions outside the 5-year window", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    // Transaction from 2020 (more than 5 years before 2026-06-15).
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 99,
        kind: "expense",
        dayKey: "2020-01-05",
        occurredAt: Date.parse("2020-01-05T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const recentTx = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 50,
        kind: "expense",
        dayKey: "2026-06-10",
        occurredAt: Date.parse("2026-06-10T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: owner,
        granteeId: grantee,
        domain: "finance",
        resourceType: "account",
        resourceId: accountId,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const endMsExclusive = Date.parse("2026-06-16T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listAllFinanceTransactionsUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listAllFinanceTransactionsUpTo(
        ctx,
        grantee,
        { scope: "all" },
        endMsExclusive,
      );
    });

    // Only the recent transaction should be included; the 2020 one excluded.
    const recentLines = rows.filter((r) => r.parentId === recentTx);
    expect(recentLines).toHaveLength(1);
    const oldLines = rows.filter((r) => r.amount === 99);
    expect(oldLines).toHaveLength(0);
  });

  it("applies the 5-year window in shared scope mode", async () => {
    const t = convexTest({ schema, modules });
    const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const grantee = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: owner,
        name: "Shared checking",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: owner,
        accountId,
        amount: 999,
        kind: "expense",
        dayKey: "2030-01-01",
        occurredAt: Date.parse("2030-01-01T12:00:00Z"),
        source: "manual",
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    await t.run((ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: owner,
        granteeId: grantee,
        domain: "finance",
        resourceType: "account",
        resourceId: accountId,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const endMs = Date.parse("2026-06-16T00:00:00Z");
    const rows = await t.run(async (ctx) => {
      const { listAllFinanceTransactionsUpTo } = await import(
        "../finance/transactionHelpers"
      );
      return await listAllFinanceTransactionsUpTo(
        ctx,
        grantee,
        { scope: "shared" },
        endMs,
      );
    });

    const futureLines = rows.filter((r) => r.amount === 999);
    expect(futureLines).toHaveLength(0);
  });
});

