/// <reference types="vite/client" />

/**
 * Phase 2c — Finding #8: shared-child omission.
 *
 * Verifies that a grantee's pull includes:
 *   - `finance_loan_rate_periods` / `finance_loan_amortization_events` for a
 *     loan shared to them (via_loans strategy used to enumerate only loans the
 *     requester OWNS).
 *   - `finance_split_items` for a transaction on a shared account (the plain
 *     per-user strategy used to return only the requester's own split items).
 *
 * Plus regression guards that the OWNER's own pull of their own children still
 * works, and that a user WITHOUT a grant receives nothing.
 */

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

type Ctx = ReturnType<typeof convexTest>;

async function setup() {
  const t = convexTest({ schema, modules });
  const now = Date.now();

  const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));

  const accountX = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: userA,
      name: "Account X",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: now,
      updatedAt: now,
    }),
  );

  return { t, now, userA, userB, accountX };
}

/** Drain all pages from getChangesSinceImpl for a given user. */
async function drainPull(
  t: Ctx,
  userId: Id<"users">,
  since = 0,
): Promise<Array<{ tableName: string; convexId: string; payload: any }>> {
  const all: Array<{ tableName: string; convexId: string; payload: any }> = [];
  let cursor: string | null = null;
  let hasMore = true;
  let guard = 0;
  while (hasMore && guard++ < 100) {
    const page: {
      results: Array<{ tableName: string; convexId: string; payload: any }>;
      cursor: string | null;
      hasMore: boolean;
    } = await t
      .withIdentity({ subject: userId })
      .query(internal.sync.index.getChangesSinceImpl, {
        since,
        cursor,
        batchSize: 100,
      });
    all.push(...page.results);
    cursor = page.cursor;
    hasMore = page.hasMore;
  }
  return all;
}

async function seedLoan(
  t: Ctx,
  userA: Id<"users">,
  accountId: Id<"finance_accounts">,
  now: number,
): Promise<Id<"finance_loans">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_loans", {
      userId: userA,
      accountId,
      name: "Car loan",
      startDate: "2026-01-01",
      termMonths: 12,
      paymentDay: 15,
      rateType: "fixed",
      initialRate: 5,
      currentInstallment: 900,
      firstInstallment: 900,
      firstInstallmentDayKey: "2026-02-15",
      remainingPrincipal: 10000,
      createdAt: now,
      updatedAt: now,
    }),
  );
}

async function seedGrant(
  t: Ctx,
  owner: Id<"users">,
  grantee: Id<"users">,
  resourceId: string,
  now: number,
): Promise<void> {
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: owner,
      granteeId: grantee,
      domain: "finance",
      resourceType: "account",
      resourceId,
      createdAt: now,
      updatedAt: now,
    }),
  );
}

describe("Finding #8 — shared loan children reach the grantee", () => {
  it("B's pull includes rate periods and amortization events of a loan shared via account grant", async () => {
    const { t, now, userA, userB, accountX } = await setup();
    const loanId = await seedLoan(t, userA, accountX, now);

    const ratePeriodId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loan_rate_periods", {
        userId: userA,
        loanId,
        startDate: "2026-07-01",
        rate: 4.5,
        origin: "review",
        createdAt: now,
        updatedAt: now,
      }),
    );
    const amortEventId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loan_amortization_events", {
        userId: userA,
        loanId,
        dayKey: "2026-08-15",
        amount: 2000,
        type: "partial",
        strategy: "reduce_installment",
        fee: { type: "fixed", value: 50 },
        createdAt: now,
        updatedAt: now,
      }),
    );

    await seedGrant(t, userA, userB, accountX, now);

    const rows = await drainPull(t, userB);

    const rateRows = rows.filter((r) => r.tableName === "finance_loan_rate_periods");
    const amortRows = rows.filter(
      (r) => r.tableName === "finance_loan_amortization_events",
    );

    // Before the fix the grantee received ZERO children: via_loans enumerated
    // only loans OWNED by the requester (by_userId), and B owns no loan.
    const rateRow = rateRows.find((r) => r.convexId === ratePeriodId);
    expect(rateRow).toBeDefined();
    expect(rateRow!.payload.loanId).toBe(loanId);

    const amortRow = amortRows.find((r) => r.convexId === amortEventId);
    expect(amortRow).toBeDefined();
    expect(amortRow!.payload.loanId).toBe(loanId);
  });

  it("owner A still pulls their own loan children (regression guard)", async () => {
    const { t, now, userA, accountX } = await setup();
    const loanId = await seedLoan(t, userA, accountX, now);

    const ratePeriodId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loan_rate_periods", {
        userId: userA,
        loanId,
        startDate: "2026-07-01",
        rate: 4.5,
        origin: "review",
        createdAt: now,
        updatedAt: now,
      }),
    );
    const amortEventId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loan_amortization_events", {
        userId: userA,
        loanId,
        dayKey: "2026-08-15",
        amount: 2000,
        type: "partial",
        strategy: "reduce_installment",
        fee: { type: "fixed", value: 50 },
        createdAt: now,
        updatedAt: now,
      }),
    );

    const rows = await drainPull(t, userA);

    const rateRow = rows
      .filter((r) => r.tableName === "finance_loan_rate_periods")
      .find((r) => r.convexId === ratePeriodId);
    const amortRow = rows
      .filter((r) => r.tableName === "finance_loan_amortization_events")
      .find((r) => r.convexId === amortEventId);

    expect(rateRow).toBeDefined();
    expect(amortRow).toBeDefined();
  });

  it("B receives NO children of a loan on a non-shared account (negative guard)", async () => {
    const { t, now, userA, userB, accountX } = await setup();
    const loanId = await seedLoan(t, userA, accountX, now);

    await t.run(async (ctx) =>
      ctx.db.insert("finance_loan_rate_periods", {
        userId: userA,
        loanId,
        startDate: "2026-07-01",
        rate: 4.5,
        origin: "review",
        createdAt: now,
        updatedAt: now,
      }),
    );

    // No grant created — B has no access to accountX.
    const rows = await drainPull(t, userB);
    const rateRows = rows.filter((r) => r.tableName === "finance_loan_rate_periods");
    expect(rateRows).toHaveLength(0);
  });
});

describe("Finding #8 — shared split items reach the grantee", () => {
  async function seedSplitTransaction(
    t: Ctx,
    userA: Id<"users">,
    accountId: Id<"finance_accounts">,
    now: number,
  ): Promise<{ txId: Id<"finance_transactions">; splitIds: Id<"finance_split_items">[] }> {
    const txId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: userA,
        accountId,
        amount: 100,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        isSplit: true,
        createdAt: now,
        updatedAt: now,
      }),
    );
    const splitIds: Id<"finance_split_items">[] = [];
    for (const [order, amount] of [[0, 40], [1, 60]] as const) {
      const id = await t.run(async (ctx) =>
        ctx.db.insert("finance_split_items", {
          transactionId: txId,
          userId: userA,
          order,
          amount,
          categoryId: undefined,
          updatedAt: now,
        }),
      );
      splitIds.push(id);
    }
    return { txId, splitIds };
  }

  it("B's pull includes split items of a transaction on a shared account", async () => {
    const { t, now, userA, userB, accountX } = await setup();
    const { txId, splitIds } = await seedSplitTransaction(t, userA, accountX, now);

    await seedGrant(t, userA, userB, accountX, now);

    const rows = await drainPull(t, userB);
    const splitRows = rows.filter((r) => r.tableName === "finance_split_items");

    // Before the fix the grantee received ZERO split items: the plain per-user
    // strategy selected by the item's own userId (A), so B never saw them.
    for (const splitId of splitIds) {
      const splitRow = splitRows.find((r) => r.convexId === splitId);
      expect(splitRow).toBeDefined();
      expect(splitRow!.payload.transactionId).toBe(txId);
    }
    expect(splitRows).toHaveLength(splitIds.length);
  });

  it("owner A still pulls their own split items (regression guard)", async () => {
    const { t, now, userA, accountX } = await setup();
    const { splitIds } = await seedSplitTransaction(t, userA, accountX, now);

    const rows = await drainPull(t, userA);
    const splitRows = rows.filter((r) => r.tableName === "finance_split_items");

    for (const splitId of splitIds) {
      expect(splitRows.find((r) => r.convexId === splitId)).toBeDefined();
    }
  });

  it("B receives NO split items of a transaction on a non-shared account (negative guard)", async () => {
    const { t, now, userA, userB, accountX } = await setup();
    await seedSplitTransaction(t, userA, accountX, now);

    // No grant created.
    const rows = await drainPull(t, userB);
    const splitRows = rows.filter((r) => r.tableName === "finance_split_items");
    expect(splitRows).toHaveLength(0);
  });
});
