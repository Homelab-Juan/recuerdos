/// <reference types="vite/client" />

/**
 * Phase 7 — Finance sharing sync integration & security tests
 *
 * Covers two categories:
 *
 * 1. Grantee pull integration tests:
 *    - Grant A→B: B's `getChangesSinceImpl` pull returns the shared account.
 *    - Grant A→B: B's pull returns transactions on the shared account.
 *    - Grant A→B: B's pull includes the `share_grants` row itself (owner_or_grantee strategy).
 *    - No grant: B's pull does NOT include A's non-shared account.
 *
 * 2. `applyChanges` security / rejection tests (per Phase 3 spec):
 *    - Happy path: grantee with valid grant can push a transaction on shared account.
 *    - Grantee pushes a transaction on an account they do NOT have a grant for
 *      (with payload.userId set to the account owner's ID) → rejected.
 *    - Grantee pushes a transaction with payload.userId set to an arbitrary
 *      third-party user (not owner, not self) → rejected.
 *    - Grantee with a valid grant on Account X pushes a transaction on Account Y
 *      (same owner, no grant on Y) using owner's userId → rejected (per-resource scoping).
 *    - After a grant is revoked, the formerly-authorized grantee push is rejected.
 */

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function setup() {
  const t = convexTest({ schema, modules });
  const now = Date.now();

  const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const userC = await t.run(async (ctx) => ctx.db.insert("users", {}));

  // Account owned by A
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

  // A second account owned by A — NOT shared with B
  const accountY = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: userA,
      name: "Account Y",
      type: "savings",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: now,
      updatedAt: now,
    }),
  );

  return { t, now, userA, userB, userC, accountX, accountY };
}

/** Drain all pages from getChangesSinceImpl for a given user. */
async function drainPull(
  t: ReturnType<typeof convexTest>,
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

// ---------------------------------------------------------------------------
// Grantee pull integration tests
// ---------------------------------------------------------------------------

describe("sync.getChangesSinceImpl — grantee pull (Phase 7)", () => {
  it("B's pull includes the share_grants row after A grants access to B", async () => {
    const { t, now, userA, userB, accountX } = await setup();

    // Create a grant from A to B
    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: accountX,
        createdAt: now,
        updatedAt: now,
      }),
    );

    const rows = await drainPull(t, userB);
    const grantRows = rows.filter((r) => r.tableName === "share_grants");

    // B must see the grant row (owner_or_grantee strategy)
    expect(grantRows.length).toBeGreaterThanOrEqual(1);
    const grantRow = grantRows.find(
      (r) => r.payload.ownerId === userA && r.payload.granteeId === userB,
    );
    expect(grantRow).toBeDefined();
  });

  it("B's pull includes A's shared account after grant is created", async () => {
    const { t, now, userA, userB, accountX } = await setup();

    // Create a grant from A to B
    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: accountX,
        createdAt: now,
        updatedAt: now,
      }),
    );

    const rows = await drainPull(t, userB);
    const accountRows = rows.filter((r) => r.tableName === "finance_accounts");

    // B must see account X (owned by A)
    const sharedAccount = accountRows.find((r) => r.convexId === accountX);
    expect(sharedAccount).toBeDefined();
    expect(sharedAccount!.payload.userId).toBe(userA);
  });

  it("B's pull includes transactions on the shared account", async () => {
    const { t, now, userA, userB, accountX } = await setup();

    // Create a transaction on A's account
    const txId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: userA,
        accountId: accountX,
        amount: 42,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      }),
    );

    // Create a grant from A to B
    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: accountX,
        createdAt: now,
        updatedAt: now,
      }),
    );

    const rows = await drainPull(t, userB);
    const txRows = rows.filter((r) => r.tableName === "finance_transactions");

    const sharedTx = txRows.find((r) => r.convexId === txId);
    expect(sharedTx).toBeDefined();
    expect(sharedTx!.payload.accountId).toBe(accountX);
  });

  it("B's pull does NOT include A's non-shared account (no grant for that account)", async () => {
    const { t, now, userA, userB, accountX, accountY } = await setup();

    // Grant B access to accountX only — not accountY
    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: accountX, // only X
        createdAt: now,
        updatedAt: now,
      }),
    );

    const rows = await drainPull(t, userB);
    const accountRows = rows.filter((r) => r.tableName === "finance_accounts");

    // B must NOT see accountY
    const nonSharedAccount = accountRows.find((r) => r.convexId === accountY);
    expect(nonSharedAccount).toBeUndefined();
  });

  it("B's pull includes A's shared budget and its rules after a budget-root grant", async () => {
    const { t, now, userA, userB } = await setup();

    const budgetId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: userA,
        name: "Viajes 2026",
        createdAt: now,
        updatedAt: now,
      })
    );
    const otherBudgetId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: userA,
        name: "No compartido",
        createdAt: now,
        updatedAt: now,
      })
    );
    const categoryId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: userA,
        name: "Viajes",
        isSystem: false,
        createdAt: now,
        updatedAt: now,
      })
    );
    const ruleId = await t.run(async (ctx) =>
      ctx.db.insert("finance_budget_rules", {
        userId: userA,
        categoryId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 200,
        frequency: "monthly",
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
    );

    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "budget",
        resourceId: budgetId,
        createdAt: now,
        updatedAt: now,
      })
    );

    const rows = await drainPull(t, userB);
    const budgetRows = rows.filter((r) => r.tableName === "finance_budgets");
    const ruleRows = rows.filter((r) => r.tableName === "finance_budget_rules");

    const sharedBudget = budgetRows.find((r) => r.convexId === budgetId);
    expect(sharedBudget).toBeDefined();
    expect(sharedBudget!.payload.userId).toBe(userA);

    const sharedRule = ruleRows.find((r) => r.convexId === ruleId);
    expect(sharedRule).toBeDefined();
    expect(sharedRule!.payload.budgetId).toBe(budgetId);

    // B must NOT pull A's non-shared budget.
    const nonSharedBudget = budgetRows.find((r) => r.convexId === otherBudgetId);
    expect(nonSharedBudget).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// applyChanges security / rejection tests (Phase 7 spec)
// ---------------------------------------------------------------------------

describe("applyChanges — shared transaction security (Phase 7)", () => {
  it("happy path: grantee with active grant pushes transaction on shared account (owner userId) → accepted", async () => {
    const { t, now, userA, userB, accountX } = await setup();

    // Create an active grant from A to B for accountX
    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: accountX,
        createdAt: now,
        updatedAt: now,
      }),
    );

    // B pushes a transaction with payload.userId = A (the account owner)
    const result = await t
      .withIdentity({ subject: userB })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "shared-tx-ok",
            operation: "insert" as const,
            payload: {
              userId: userA, // owner's userId — correct for shared transactions
              accountId: accountX,
              amount: 25,
              kind: "expense",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-b",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual(["shared-tx-ok"]);
    expect(result.rejected).toEqual([]);
  });

  it("rejects: grantee pushes transaction on account they have NO grant for (uses owner's userId)", async () => {
    const { t, now, userA, userB, accountX } = await setup();

    // No grant created — B has no access to accountX

    const result = await t
      .withIdentity({ subject: userB })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "no-grant-tx",
            operation: "insert" as const,
            payload: {
              userId: userA, // account owner's userId — but B has no grant
              accountId: accountX,
              amount: 99,
              kind: "expense",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-b",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["no-grant-tx"]);
  });

  it("rejects: grantee pushes transaction with payload.userId set to an arbitrary third-party user (not owner, not self)", async () => {
    const { t, now, userA, userB, userC, accountX } = await setup();

    // B has a grant on accountX, but sets payload.userId to userC (a third party)
    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: accountX,
        createdAt: now,
        updatedAt: now,
      }),
    );

    const result = await t
      .withIdentity({ subject: userB })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "third-party-tx",
            operation: "insert" as const,
            payload: {
              userId: userC, // neither the caller (B) nor the account owner (A)
              accountId: accountX,
              amount: 50,
              kind: "expense",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-b",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["third-party-tx"]);
  });

  it("rejects: grantee with grant on Account X pushes transaction on Account Y (same owner, no grant on Y) — per-resource scoping", async () => {
    const { t, now, userA, userB, accountX, accountY } = await setup();

    // Grant B access to accountX but NOT to accountY
    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: accountX, // only X, not Y
        createdAt: now,
        updatedAt: now,
      }),
    );

    // B tries to write to accountY using owner A's userId
    const result = await t
      .withIdentity({ subject: userB })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "cross-account-tx",
            operation: "insert" as const,
            payload: {
              userId: userA, // A owns Y, but B has no grant on Y
              accountId: accountY,
              amount: 77,
              kind: "expense",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-b",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["cross-account-tx"]);
  });

  it("rejects: after grant is revoked, formerly-authorized grantee push is rejected", async () => {
    const { t, now, userA, userB, accountX } = await setup();

    // Create a grant, then immediately delete it (simulate revocation)
    const grantId = await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: accountX,
        createdAt: now,
        updatedAt: now,
      }),
    );
    // Revoke the grant
    await t.run(async (ctx) => ctx.db.delete(grantId));

    // B now tries to push a transaction that would have been accepted before revocation
    const result = await t
      .withIdentity({ subject: userB })
      .mutation(api.sync.index.applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "post-revoke-tx",
            operation: "insert" as const,
            payload: {
              userId: userA,
              accountId: accountX,
              amount: 30,
              kind: "expense",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-b",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["post-revoke-tx"]);
  });
});
