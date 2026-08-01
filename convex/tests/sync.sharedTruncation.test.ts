/// <reference types="vite/client" />

/**
 * Phase 2d — Finding #9: shared-data truncation via unbounded `.take(N)`.
 *
 * Several shared-snapshot helpers cap results with `.take(300)` /
 * `.take(500)` and no continuation cursor. When the real dataset is larger,
 * Convex silently returns exactly `limit` rows — no error, no `hasMore` flag.
 * The fix makes that observable: a `console.warn` fires whenever a `.take(N)`
 * result length equals its limit (strong truncation signal), so production
 * logs surface the gap instead of hiding it.
 *
 * These tests verify the warning FIRES on an oversized shared account (301
 * transactions on a shared account) and on an oversized grant list (501
 * grants), and that NO warning fires when the row count is comfortably under
 * the limit (regression guard against false positives).
 */

import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { listGrantsForGrantee } from "../shared/sharing/grants";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

type Ctx = ReturnType<typeof convexTest>;

const MAX_ROWS = 300;
const MAX_GRANTS = 500;

async function drainPull(
  t: Ctx,
  userId: Id<"users">,
): Promise<void> {
  let cursor: string | null = null;
  let hasMore = true;
  let guard = 0;
  while (hasMore && guard++ < 50) {
    const page: {
      results: Array<{ tableName: string; convexId: string; payload: any }>;
      cursor: string | null;
      hasMore: boolean;
    } = await t
      .withIdentity({ subject: userId })
      .query(internal.sync.index.getChangesSinceImpl, {
        since: 0,
        cursor,
        batchSize: 100,
      });
    cursor = page.cursor;
    hasMore = page.hasMore;
  }
  expect(guard).toBeLessThan(50); // drain completed, not loop-exhausted
}

async function seedSharedAccount(
  t: Ctx,
  ownerId: Id<"users">,
  granteeId: Id<"users">,
  txCount: number,
): Promise<Id<"finance_accounts">> {
  const now = Date.now();
  const accountId = await t.run(async (ctx) => {
    const acct = await ctx.db.insert("finance_accounts", {
      userId: ownerId,
      name: "Shared checking",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: now,
      updatedAt: now,
    });
    for (let i = 0; i < txCount; i++) {
      await ctx.db.insert("finance_transactions", {
        userId: ownerId,
        accountId: acct,
        amount: 10,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      });
    }
    return acct;
  });
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId,
      granteeId,
      domain: "finance",
      resourceType: "account",
      resourceId: String(accountId),
      createdAt: now,
      updatedAt: now,
    }),
  );
  return accountId;
}

function warnCalls(
  warnSpy: ReturnType<typeof vi.spyOn>,
  event: string,
): Array<readonly unknown[]> {
  return warnSpy.mock.calls.filter(
    (args) => typeof args[0] === "string" && args[0].includes(event),
  );
}

describe("Finding #9 — shared snapshot truncation is observable", () => {
  it("warns when a shared account has more than MAX_ROWS transactions (grantee pull)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    await seedSharedAccount(t, ownerId, granteeId, MAX_ROWS + 1);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await drainPull(t, granteeId);

      const calls = warnCalls(warnSpy, "sharedAccess_accountTransactions_truncated");
      expect(calls.length).toBeGreaterThan(0);
      expect(String(calls[0][0])).toContain(`limit=${MAX_ROWS}`);
      expect(String(calls[0][0])).toContain(`rows=${MAX_ROWS}`);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("does NOT warn when the shared account is comfortably under MAX_ROWS", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    await seedSharedAccount(t, ownerId, granteeId, 10);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await drainPull(t, granteeId);
      expect(warnCalls(warnSpy, "sharedAccess_accountTransactions_truncated")).toHaveLength(0);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("warns when a grantee holds more than MAX_GRANTS grants", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const granteeId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_GRANTS + 1; i++) {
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

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await t.run(async (ctx) => {
        await listGrantsForGrantee(ctx as any, granteeId, "finance");
      });

      const calls = warnCalls(warnSpy, "grants_forGrantee_truncated");
      expect(calls).toHaveLength(1);
      expect(String(calls[0][0])).toContain(`limit=${MAX_GRANTS}`);
      expect(String(calls[0][0])).toContain(`rows=${MAX_GRANTS}`);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("does NOT warn when the grant count is comfortably under MAX_GRANTS", async () => {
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

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await t.run(async (ctx) => {
        await listGrantsForGrantee(ctx as any, granteeId, "finance");
      });
      expect(warnCalls(warnSpy, "grants_forGrantee_truncated")).toHaveLength(0);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
