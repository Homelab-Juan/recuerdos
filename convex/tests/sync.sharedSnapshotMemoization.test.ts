/// <reference types="vite/client" />

/**
 * Finding #17 Strategy A — memoized, delta-aware shared snapshot loading.
 *
 * Each getChangesSinceImpl invocation now builds every distinct shared root
 * (ownerId, resourceType, resourceId) at most ONCE, instead of rebuilding it
 * for every `via_grants` / `via_loans` table branch that needs shared data.
 * The cache is invocation-scoped: a fresh `SharedSnapshotCache` +
 * `GrantListCache` is created per query call, so revocations and new grants
 * are always picked up on the next pull.
 *
 * The "called once per root" test FAILS against the pre-fix code (which
 * rebuilds per table branch) and passes here. The 4a-4g tests lock in the
 * correctness risks from doc 17 §7 Part 3's table.
 */

import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import * as snapshotRoot from "../finance/sharedSnapshotRoot";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

type Ctx = ReturnType<typeof convexTest>;

type PullRow = {
  tableName: string;
  convexId: string;
  payload: Record<string, unknown>;
};

function countRows(rows: PullRow[], tableName: string): number {
  return rows.filter((r) => r.tableName === tableName).length;
}

/** Drain every page of getChangesSinceImpl, returning all rows. */
async function drainPages(
  t: Ctx,
  userId: Id<"users">,
  since = 0,
  batchSize = 100,
): Promise<PullRow[]> {
  const rows: PullRow[] = [];
  let cursor: string | null = null;
  let hasMore = true;
  let guard = 0;
  while (hasMore && guard++ < 200) {
    const page: {
      results: PullRow[];
      cursor: string | null;
      hasMore: boolean;
    } = await t
      .withIdentity({ subject: userId })
      .query(internal.sync.index.getChangesSinceImpl, {
        since,
        cursor,
        batchSize,
      });
    rows.push(...page.results);
    cursor = page.cursor;
    hasMore = page.hasMore;
  }
  expect(guard).toBeLessThan(200);
  return rows;
}

/** Count buildSharedSnapshotRoot invocations across a full drain (fresh spy). */
async function countRootBuilds(
  t: Ctx,
  userId: Id<"users">,
  since: number,
  batchSize = 100,
): Promise<{ builds: number; rows: PullRow[] }> {
  const spy = vi.spyOn(snapshotRoot, "buildSharedSnapshotRoot");
  const rows = await drainPages(t, userId, since, batchSize);
  const builds = spy.mock.calls.length;
  spy.mockRestore();
  return { builds, rows };
}

async function seedAccount(
  t: Ctx,
  ownerId: Id<"users">,
  name: string,
  updatedAt: number,
): Promise<Id<"finance_accounts">> {
  return t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: ownerId,
      name,
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: updatedAt,
      updatedAt,
    }),
  );
}

async function seedGrant(
  t: Ctx,
  ownerId: Id<"users">,
  granteeId: Id<"users">,
  resourceType: string,
  resourceId: string,
  updatedAt: number,
): Promise<Id<"share_grants">> {
  return t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId,
      granteeId,
      domain: "finance",
      resourceType,
      resourceId,
      createdAt: updatedAt,
      updatedAt,
    }),
  );
}

async function seedCategory(
  t: Ctx,
  userId: Id<"users">,
  name: string,
  updatedAt: number,
  parentIds?: Id<"finance_categories">[],
): Promise<Id<"finance_categories">> {
  return t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name,
      parentIds,
      createdAt: updatedAt,
      updatedAt,
    }),
  );
}

async function seedTransaction(
  t: Ctx,
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
  updatedAt: number,
  categoryId?: Id<"finance_categories">,
  storeId?: Id<"finance_stores">,
): Promise<Id<"finance_transactions">> {
  return t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId,
      accountId,
      amount: 10,
      kind: "expense",
      categoryId,
      storeId,
      occurredAt: updatedAt,
      dayKey: "2026-07-01",
      createdAt: updatedAt,
      updatedAt,
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Strategy A — shared snapshot memoization (doc 17 §7 Part 3)", () => {
  it("builds each distinct shared root exactly once per invocation (core guard)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    // Mirror the production grant shape: 4 account roots + 1 budget root.
    await t.run(async (ctx) => {
      for (let i = 0; i < 4; i++) {
        const acct = await ctx.db.insert("finance_accounts", {
          userId: ownerId,
          name: `Acct ${i}`,
          type: "checking",
          currency: "EUR",
          initialBalance: 0,
          currentBalance: 0,
          createdAt: now,
          updatedAt: now,
        });
        await ctx.db.insert("share_grants", {
          ownerId,
          granteeId,
          domain: "finance",
          resourceType: "account",
          resourceId: String(acct),
          createdAt: now,
          updatedAt: now,
        });
      }
      const budgetId = await ctx.db.insert("finance_budgets", {
        userId: ownerId,
        name: "Shared budget",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "budget",
        resourceId: String(budgetId),
        createdAt: now,
        updatedAt: now,
      });
    });

    const spy = vi.spyOn(snapshotRoot, "buildSharedSnapshotRoot");
    const future = now + 86_400_000;

    // Invocation 1 walks finance_transactions → finance_accounts →
    // finance_categories → finance_stores → finance_recurring → finance_loans,
    // all empty, before the six-empty-table cap returns a continuation cursor.
    // Four of those (categories, stores, recurring, loans) are snapshot
    // branches sharing the same 5 roots.
    const page1 = await t.withIdentity({ subject: granteeId }).query(
      internal.sync.index.getChangesSinceImpl,
      { since: future, cursor: null, batchSize: 50 },
    );
    expect(page1.hasMore).toBe(true);
    // Pre-fix: 4 branches × 5 roots = 20 rebuilds. Post-fix: 5 (each root once).
    expect(spy.mock.calls.length).toBe(5);

    // Continue draining: the remaining snapshot-visiting invocations (the
    // budgets/rules/goals branch and the via_loans branch) each rebuild the
    // same 5 roots exactly once — 2 more invocations × 5 = 10.
    spy.mockClear();
    let totalBuilds = 0;
    let cursor = page1.cursor;
    let hasMore = page1.hasMore;
    let guard = 0;
    while (hasMore && guard++ < 10) {
      const page = await t.withIdentity({ subject: granteeId }).query(
        internal.sync.index.getChangesSinceImpl,
        { since: future, cursor, batchSize: 50 },
      );
      totalBuilds += spy.mock.calls.length;
      spy.mockClear();
      cursor = page.cursor;
      hasMore = page.hasMore;
    }
    expect(totalBuilds).toBe(10);
    spy.mockRestore();
  });

  it("4a: owner-side cascade — grantee-created category/store reach the owner", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await seedAccount(t, ownerId, "Shared", now);
    await seedGrant(t, ownerId, granteeId, "account", String(accountId), now);
    const catId = await seedCategory(t, granteeId, "Grantee cat", now);
    const storeId = await t.run(async (ctx) =>
      ctx.db.insert("finance_stores", {
        userId: granteeId,
        name: "Grantee store",
        createdAt: now,
        updatedAt: now,
      }),
    ) as Id<"finance_stores">;
    await seedTransaction(t, granteeId, accountId, now, catId, storeId);

    const rows = await drainPages(t, ownerId);
    // Owner-side cascade fills the gap the owned + shared-snapshot paths miss.
    expect(countRows(rows, "finance_categories")).toBe(1);
    expect(countRows(rows, "finance_stores")).toBe(1);
  });

  it("4b: grant revocation does not leak a cached snapshot into the next call", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await seedAccount(t, ownerId, "Shared", now);
    const catId = await seedCategory(t, ownerId, "Owner cat", now);
    await seedTransaction(t, ownerId, accountId, now, catId);
    const grantId = await seedGrant(t, ownerId, granteeId, "account", String(accountId), now);

    const first = await drainPages(t, granteeId);
    expect(countRows(first, "finance_categories")).toBe(1);

    // Hard-delete the grant (revocation). The cache is invocation-scoped, so
    // the next pull reads a fresh grant list and must NOT rebuild the revoked
    // root's snapshot.
    await t.run(async (ctx) => ctx.db.delete(grantId));
    const second = await drainPages(t, granteeId);
    expect(countRows(second, "finance_categories")).toBe(0);
  });

  it("4c: a newly visible shared root delivers its root + full descendants on first sight", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const old = 1;
    const grantTs = 20;

    const accountId = await seedAccount(t, ownerId, "Shared", old);
    const catId = await seedCategory(t, ownerId, "Cat", old);
    const storeId = await t.run(async (ctx) =>
      ctx.db.insert("finance_stores", {
        userId: ownerId,
        name: "Store",
        createdAt: old,
        updatedAt: old,
      }),
    ) as Id<"finance_stores">;
    await seedTransaction(t, ownerId, accountId, old, catId, storeId);
    await t.run(async (ctx) => {
      await ctx.db.insert("finance_recurring", {
        userId: ownerId,
        accountId,
        categoryId: catId,
        name: "Recurring",
        amount: 50,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 5,
        hour: 9,
        isActive: true,
        createdAt: old,
        updatedAt: old,
      });
      await ctx.db.insert("finance_loans", {
        userId: ownerId,
        accountId,
        name: "Loan",
        startDate: "2026-01-01",
        termMonths: 12,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 900,
        firstInstallment: 900,
        firstInstallmentDayKey: "2026-02-15",
        remainingPrincipal: 10000,
        createdAt: old,
        updatedAt: old,
      });
      const budgetId = await ctx.db.insert("finance_budgets", {
        userId: ownerId,
        name: "Budget",
        createdAt: old,
        updatedAt: old,
      });
      const goalId = await ctx.db.insert("finance_goals", {
        userId: ownerId,
        name: "Goal",
        pillar: "savings",
        categoryId: catId,
        targetAmount: 1000,
        startDayKey: "2026-01-01",
        isActive: true,
        createdAt: old,
        updatedAt: old,
      });
      await ctx.db.insert("finance_budget_rules", {
        userId: ownerId,
        categoryId: catId,
        budgetId,
        pillar: "expense",
        kind: "fixed",
        amount: 200,
        isActive: true,
        createdAt: old,
        updatedAt: old,
        goalId,
      });
      await ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "account",
        resourceId: String(accountId),
        createdAt: grantTs,
        updatedAt: grantTs,
      });
      await ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "budget",
        resourceId: String(budgetId),
        createdAt: grantTs,
        updatedAt: grantTs,
      });
    });

    // Fresh first sight (full-resync pullAll uses since=0): the complete root
    // and every descendant must be delivered exactly once, even though the
    // rows predate the grant's own timestamp.
    const rows = await drainPages(t, granteeId, 0);
    expect(countRows(rows, "finance_accounts")).toBe(1);
    expect(countRows(rows, "finance_categories")).toBe(1);
    expect(countRows(rows, "finance_stores")).toBe(1);
    expect(countRows(rows, "finance_recurring")).toBe(1);
    expect(countRows(rows, "finance_loans")).toBe(1);
    expect(countRows(rows, "finance_budgets")).toBe(1);
    expect(countRows(rows, "finance_budget_rules")).toBe(1);
    expect(countRows(rows, "finance_goals")).toBe(1);
  });

  it("4d: changed child returns its parent chain even when the ancestor lives on a different shared root", async () => {
    const t = convexTest({ schema, modules });
    const ownerA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const ownerB = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const since = 10;

    const acctA = await seedAccount(t, ownerA, "Root A", 1);
    const acctB = await seedAccount(t, ownerB, "Root B", 1);
    await seedGrant(t, ownerA, granteeId, "account", String(acctA), 1);
    await seedGrant(t, ownerB, granteeId, "account", String(acctB), 1);

    // Ancestor P is owned by ownerB (different shared root than child C,
    // which is owned by ownerA). Schema-wise `parentIds` is an id array with
    // no ownership constraint, and expandCategoryAncestors walks across
    // owners, so this cross-root reference is structurally possible.
    const parentId = await seedCategory(t, ownerB, "P (owner B)", 1);
    const changedChildId = await seedCategory(t, ownerA, "C (owner A)", 20, [parentId]);
    const unchangedId = await seedCategory(t, ownerA, "Unrelated", 1);
    await seedTransaction(t, ownerA, acctA, 20, changedChildId);
    await seedTransaction(t, ownerB, acctB, 1, parentId);

    const rows = await drainPages(t, granteeId, since);
    const categoryIds = rows
      .filter((r) => r.tableName === "finance_categories")
      .map((r) => r.convexId);

    expect(categoryIds).toContain(changedChildId);
    expect(categoryIds).toContain(parentId);
    expect(categoryIds).not.toContain(unchangedId);
    // Delivered exactly once despite being reachable only through root A.
    expect(categoryIds.filter((id) => id === parentId)).toHaveLength(1);
  });

  it("loads a direct category grant without opening multiple pagination cursors", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const parentId = await seedCategory(t, ownerId, "Parent", now);
    const childId = await seedCategory(t, ownerId, "Child", now, [parentId]);
    await seedGrant(t, ownerId, granteeId, "category", String(childId), now);

    const rows = await drainPages(t, granteeId);
    const categoryIds = rows
      .filter((r) => r.tableName === "finance_categories")
      .map((r) => r.convexId);
    expect(categoryIds).toContain(parentId);
    expect(categoryIds).toContain(childId);
  });

  it("4e: shared loan children reach the grantee without double-building roots", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await seedAccount(t, ownerId, "Shared", now);
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId: ownerId,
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
    await t.run(async (ctx) => {
      await ctx.db.insert("finance_loan_rate_periods", {
        userId: ownerId,
        loanId,
        startDate: "2026-07-01",
        rate: 4.5,
        origin: "review",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("finance_loan_amortization_events", {
        userId: ownerId,
        loanId,
        dayKey: "2026-08-15",
        amount: 2000,
        type: "partial",
        strategy: "reduce_installment",
        fee: { type: "fixed", value: 50 },
        createdAt: now,
        updatedAt: now,
      });
    });
    await seedGrant(t, ownerId, granteeId, "account", String(accountId), now);

    // Delivery via the account grant (the loan root row reaches the grantee
    // through snapshot.loans, so its children must be pulled too).
    const rows = await drainPages(t, granteeId, 0);
    expect(countRows(rows, "finance_loan_rate_periods")).toBe(1);
    expect(countRows(rows, "finance_loan_amortization_events")).toBe(1);

    // No double-building: a no-change pull visits snapshot branches in three
    // separate invocations (via_grants categories/stores/recurring/loans,
    // budgets/rules/goals, and the two via_loans child tables), and the single
    // account root is built exactly once per invocation = 3 total. Pre-fix the
    // via_loans branch rebuilt it twice more (4+3+2 = 9).
    const future = now + 86_400_000;
    const { builds } = await countRootBuilds(t, granteeId, future);
    expect(builds).toBe(3);
  });

  it("4f: duplicate grants to the same root build once and deduplicate output", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await seedAccount(t, ownerId, "Shared", now);
    const catId = await seedCategory(t, ownerId, "Cat", now);
    await seedTransaction(t, ownerId, accountId, now, catId);
    // Two identical grant rows for the same (ownerId, account) root.
    await seedGrant(t, ownerId, granteeId, "account", String(accountId), now);
    await seedGrant(t, ownerId, granteeId, "account", String(accountId), now);

    // Delivery is deduplicated: one category row, no duplicates.
    const rows = await drainPages(t, granteeId, 0);
    const catRows = rows.filter((r) => r.tableName === "finance_categories");
    expect(catRows).toHaveLength(1);
    expect(new Set(catRows.map((r) => r.convexId)).size).toBe(1);

    // The duplicate grant does not double-build: the root is built once per
    // snapshot-visiting invocation (3 invocations → 3 builds, same as a
    // single-grant account). Pre-fix this would be 9 rebuilds.
    const future = now + 86_400_000;
    const { builds } = await countRootBuilds(t, granteeId, future);
    expect(builds).toBe(3);
  });

  it("4g: a multi-page pull returns every changed row exactly once across invocations", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await seedAccount(t, ownerId, "Shared", now);
    await seedGrant(t, ownerId, granteeId, "account", String(accountId), now);
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i++) {
        const catId = await ctx.db.insert("finance_categories", {
          userId: ownerId,
          name: `cat-${i}`,
          createdAt: now,
          updatedAt: now,
        });
        await ctx.db.insert("finance_transactions", {
          userId: ownerId,
          accountId,
          amount: 10,
          kind: "expense",
          categoryId: catId,
          occurredAt: now,
          dayKey: "2026-07-01",
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    // Small batch size forces offset pagination INSIDE finance_categories and
    // across tables — each page is a fresh invocation with a fresh cache.
    const rows = await drainPages(t, granteeId, 0, 50);
    const catRows = rows.filter((r) => r.tableName === "finance_categories");
    expect(catRows).toHaveLength(250);
    expect(new Set(catRows.map((r) => r.convexId)).size).toBe(250);
  });
});
