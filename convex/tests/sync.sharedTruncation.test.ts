/// <reference types="vite/client" />

/**
 * Finding #9 — shared-data truncation via unbounded `.take(300)` / `.take(500)`.
 *
 * Phase 2d made truncation *observable* (`warnIfTruncated`, now unused). This
 * phase makes it *impossible*: every capped shared-snapshot read is replaced
 * with cursor-based pagination (Convex `.paginate()` via `collectAllPaginated`),
 * so a grantee/owner receives the FULL dataset across pages.
 *
 * These regression tests seed MORE than the old cap (350 rows against the old
 * 300 cap; 550 grants against the old 500 cap) and assert EVERY row is
 * delivered. On the pre-fix code each "over-cap" test FAILS because `.take(N)`
 * silently returns the first N rows with no continuation cursor. The
 * under-cap guards assert a small dataset still round-trips cleanly.
 */

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { listGrantsByOwner, listGrantsForGrantee } from "../shared/sharing/grants";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

type Ctx = ReturnType<typeof convexTest>;

const OLD_TX_CAP = 300;
const OLD_GRANT_CAP = 500;

type PullRow = {
  tableName: string;
  convexId: string;
  payload: Record<string, unknown>;
};

type Page = {
  results: PullRow[];
  cursor: string | null;
  hasMore: boolean;
};

async function drainAllPages(
  t: Ctx,
  userId: Id<"users">,
  batchSize = 100,
  since = 0,
): Promise<PullRow[]> {
  const rows: PullRow[] = [];
  let cursor: string | null = null;
  let hasMore = true;
  let guard = 0;
  while (hasMore && guard++ < 100) {
    const page: Page = await t.withIdentity({ subject: userId }).query(
      internal.sync.index.getChangesSinceImpl,
      { since, cursor, batchSize },
    );
    rows.push(...page.results);
    cursor = page.cursor;
    hasMore = page.hasMore;
  }
  expect(guard).toBeLessThan(100); // drain completed, not loop-exhausted
  return rows;
}

function countRows(rows: PullRow[], tableName: string): number {
  return rows.filter((r) => r.tableName === tableName).length;
}

/** Shared account with `txCount` transactions, each referencing a distinct owner category. */
async function seedSharedAccountWithCategories(
  t: Ctx,
  ownerId: Id<"users">,
  granteeId: Id<"users">,
  txCount: number,
): Promise<void> {
  const now = Date.now();
  await t.run(async (ctx) => {
    const acct = await ctx.db.insert("finance_accounts", {
      userId: ownerId,
      name: "Shared",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: now,
      updatedAt: now,
    });
    for (let i = 0; i < txCount; i++) {
      const catId = await ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: `cat-${i}`,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("finance_transactions", {
        userId: ownerId,
        accountId: acct,
        amount: 10,
        kind: "expense",
        categoryId: catId,
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.db.insert("share_grants", {
      ownerId,
      granteeId,
      domain: "finance",
      resourceType: "account",
      resourceId: String(acct),
      createdAt: now,
      updatedAt: now,
    });
  });
}

describe("Finding #9 — shared snapshots deliver the FULL dataset (pagination)", () => {
  it("grantee receives ALL categories referenced by an over-cap shared account (sharedAccess.ts)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    await seedSharedAccountWithCategories(t, ownerId, granteeId, OLD_TX_CAP + 50);

    const rows = await drainAllPages(t, granteeId);
    // Pre-fix: only OLD_TX_CAP (300) categories reach the grantee.
    expect(countRows(rows, "finance_categories")).toBe(OLD_TX_CAP + 50);
    // Transactions are loaded via by_accountId_updatedAt (not the capped
    // snapshot), so they round-trip fully either way — asserted as a sanity
    // check on the multi-page drain.
    expect(countRows(rows, "finance_transactions")).toBe(OLD_TX_CAP + 50);
  });

  it("owner receives ALL categories a grantee created on an over-cap shared account (sync/index.ts owner cascade)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    await t.run(async (ctx) => {
      const acct = await ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Shared",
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
      for (let i = 0; i < OLD_TX_CAP + 50; i++) {
        const catId = await ctx.db.insert("finance_categories", {
          userId: granteeId,
          name: `gcat-${i}`,
          createdAt: now,
          updatedAt: now,
        });
        await ctx.db.insert("finance_transactions", {
          userId: granteeId,
          accountId: acct,
          amount: 5,
          kind: "expense",
          categoryId: catId,
          occurredAt: now,
          dayKey: "2026-07-01",
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const rows = await drainAllPages(t, ownerId);
    // Pre-fix: the owner cascade `.take(300)` misses the last 50 categories.
    expect(countRows(rows, "finance_categories")).toBe(OLD_TX_CAP + 50);
  });

  it("listGrantsForGrantee returns ALL grants past the old 500 cap (grants.ts)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    await t.run(async (ctx) => {
      for (let i = 0; i < OLD_GRANT_CAP + 50; i++) {
        await ctx.db.insert("share_grants", {
          ownerId,
          granteeId,
          domain: "finance",
          resourceType: "account",
          resourceId: `res-${i}`,
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const grants = await t.run(async (ctx) =>
      listGrantsForGrantee(ctx as any, granteeId, "finance"),
    );
    expect(grants.length).toBe(OLD_GRANT_CAP + 50);
  });

  it("listGrantsByOwner returns ALL grants past the old 500 cap (grants.ts)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    await t.run(async (ctx) => {
      for (let i = 0; i < OLD_GRANT_CAP + 50; i++) {
        await ctx.db.insert("share_grants", {
          ownerId,
          granteeId,
          domain: "finance",
          resourceType: "account",
          resourceId: `res-${i}`,
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const grants = await t.run(async (ctx) =>
      listGrantsByOwner(ctx as any, ownerId),
    );
    expect(grants.length).toBe(OLD_GRANT_CAP + 50);
  });

  it("does NOT truncate a comfortably small shared account (regression guard)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    await seedSharedAccountWithCategories(t, ownerId, granteeId, 10);

    const rows = await drainAllPages(t, granteeId);
    expect(countRows(rows, "finance_categories")).toBe(10);
  });

  it("does NOT truncate a comfortably small grant list (regression guard)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    await t.run(async (ctx) => {
      for (let i = 0; i < 10; i++) {
        await ctx.db.insert("share_grants", {
          ownerId,
          granteeId,
          domain: "finance",
          resourceType: "account",
          resourceId: `res-${i}`,
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const grants = await t.run(async (ctx) =>
      listGrantsForGrantee(ctx as any, granteeId, "finance"),
    );
    expect(grants.length).toBe(10);
  });

  it("filters unchanged shared categories while retaining ancestors of changed children", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const since = 10;

    const ids = await t.run(async (ctx) => {
      const accountId = await ctx.db.insert("finance_accounts", {
        userId: ownerId,
        name: "Shared",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: 1,
        updatedAt: 1,
      });
      const parentId = await ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Parent",
        createdAt: 1,
        updatedAt: 1,
      });
      const changedChildId = await ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Changed child",
        parentIds: [parentId],
        createdAt: 1,
        updatedAt: 20,
      });
      const unchangedId = await ctx.db.insert("finance_categories", {
        userId: ownerId,
        name: "Unchanged",
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("finance_transactions", {
        userId: ownerId,
        accountId,
        amount: 10,
        kind: "expense",
        categoryId: changedChildId,
        occurredAt: 20,
        dayKey: "2026-01-20",
        createdAt: 20,
        updatedAt: 20,
      });
      await ctx.db.insert("finance_transactions", {
        userId: ownerId,
        accountId,
        amount: 5,
        kind: "expense",
        categoryId: unchangedId,
        occurredAt: 1,
        dayKey: "2026-01-01",
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.insert("share_grants", {
        ownerId,
        granteeId,
        domain: "finance",
        resourceType: "account",
        resourceId: accountId,
        createdAt: 1,
        updatedAt: 1,
      });
      return { parentId, changedChildId, unchangedId };
    });

    const rows = await drainAllPages(t, granteeId, 100, since);
    const categoryIds = rows
      .filter((row) => row.tableName === "finance_categories")
      .map((row) => row.convexId);

    expect(categoryIds).toContain(ids.changedChildId);
    expect(categoryIds).toContain(ids.parentId);
    expect(categoryIds).not.toContain(ids.unchangedId);
  });
});
