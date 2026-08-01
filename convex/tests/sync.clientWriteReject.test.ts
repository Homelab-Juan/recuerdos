/// <reference types="vite/client" />

/**
 * Phase 2d — Finding #3: no-op `applyChanges` cases.
 *
 * `finance_monthly_summaries` and `sync_deletions` are server-write-only:
 * the first is recomputed from transactions, the second is the server-side
 * tombstone protocol table. Before the fix, `applyChanges` had no switch case
 * for either, yet still pushed their `recordId` into `accepted` and bumped the
 * watermark — so a client push was reported as persisted when nothing was
 * written to the database.
 *
 * These tests pin the new behavior: a client insert/update to either table is
 * REJECTED (landing in `rejected`, not `accepted`), nothing is persisted, and
 * the watermark does not advance.
 */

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

const SERVER_WRITE_ONLY_TABLES = ["finance_monthly_summaries", "sync_deletions"] as const;

async function getWatermark(
  t: any,
  userId: Id<"users">,
): Promise<number> {
  const result = await t
    .withIdentity({ subject: userId })
    .query(api.sync.watermark.watch, {});
  return result.ts;
}

describe("Finding #3 — server-write-only tables are rejected by applyChanges", () => {
  for (const tableName of SERVER_WRITE_ONLY_TABLES) {
    const now = Date.now();

    it(`${tableName} insert is rejected, not persisted, no watermark bump`, async () => {
      const t = convexTest({ schema, modules });
      const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
      const before = await getWatermark(t, userId);

      const payload =
        tableName === "sync_deletions"
          ? { userId, tableName: "finance_transactions", recordId: "abc", deletedAt: now }
          : {
              userId,
              monthKey: "2026-07",
              income: 0,
              expense: 0,
              creditExpense: 0,
              netBalance: 0,
              categoryTotals: [],
              accountMovements: [],
              loanPayments: [],
              savingContributions: [],
              recurringTransactions: [],
              updatedAt: now,
            };

      const result = await t
        .withIdentity({ subject: userId })
        .mutation(api.sync.index.applyChanges, {
          changes: [
            {
              tableName,
              recordId: `insert-${tableName}`,
              operation: "insert",
              payload,
              clientId: "phase2d",
              clientTimestamp: now,
            },
          ],
        });

      // Pre-fix this was silently ACCEPTED (empty rejected) with a watermark bump.
      expect(result.rejected).toEqual([`insert-${tableName}`]);
      expect(result.accepted).toEqual([]);

      const persisted = await t.run(async (ctx) => {
        if (tableName === "sync_deletions") {
          return ctx.db.query("sync_deletions").collect();
        }
        return ctx.db.query("finance_monthly_summaries").collect();
      });
      expect(persisted).toHaveLength(0);

      const after = await getWatermark(t, userId);
      expect(after).toBe(before);
    });

    it(`${tableName} update is rejected, no watermark bump`, async () => {
      const t = convexTest({ schema, modules });
      const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
      const before = await getWatermark(t, userId);

      const result = await t
        .withIdentity({ subject: userId })
        .mutation(api.sync.index.applyChanges, {
          changes: [
            {
              tableName,
              recordId: `update-${tableName}`,
              operation: "update",
              payload: { userId },
              clientId: "phase2d",
              clientTimestamp: now,
            },
          ],
        });

      expect(result.rejected).toEqual([`update-${tableName}`]);
      expect(result.accepted).toEqual([]);

      const after = await getWatermark(t, userId);
      expect(after).toBe(before);
    });
  }
});
