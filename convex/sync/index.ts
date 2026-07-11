import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";

const TABLE_MAP = {
  finance_transactions: "finance_transactions",
  finance_accounts: "finance_accounts",
  finance_categories: "finance_categories",
} as const;

type TableName = keyof typeof TABLE_MAP;

const TABLES: TableName[] = [
  "finance_transactions",
  "finance_accounts",
  "finance_categories",
];

const syncChangeValidator = v.object({
  tableName: v.string(),
  recordId: v.string(),
  operation: v.union(
    v.literal("insert"),
    v.literal("update"),
    v.literal("delete"),
  ),
  payload: v.any(),
  clientId: v.string(),
  clientTimestamp: v.number(),
});

export const applyChanges = mutation({
  args: {
    changes: v.array(syncChangeValidator),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const accepted: string[] = [];
    const rejected: string[] = [];

    for (const change of args.changes) {
      const { tableName, recordId, operation, payload } = change;

      if (!(tableName in TABLE_MAP)) {
        rejected.push(recordId);
        continue;
      }

      try {
        switch (tableName as TableName) {
          case "finance_transactions": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("finance_transactions", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
            }
            break;
          }
          case "finance_accounts": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("finance_accounts", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
            }
            break;
          }
          case "finance_categories": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.insert("finance_categories", payload);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_categories",
                recordId as Id<"finance_categories">,
                payload,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
            }
            break;
          }
        }

        accepted.push(recordId);
      } catch {
        rejected.push(recordId);
      }
    }

    return { accepted, rejected };
  },
});

export const getChangesSince = query({
  args: { since: v.number() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    const now = Date.now();
    const results: Array<{
      tableName: string;
      recordId: string;
      convexId: string;
      payload: Record<string, unknown>;
      serverTimestamp: number;
    }> = [];

    if (!userId) return results;

    const MAX_ROWS = 5000;

    for (const tableName of TABLES) {
      const table = TABLE_MAP[tableName];
      const docs = await ctx.db
        .query(table)
        .order("desc")
        .take(MAX_ROWS);

      for (const doc of docs) {
        if (
          doc.userId !== userId ||
          (doc._creationTime <= args.since &&
            (!("updatedAt" in doc) ||
              (doc as any).updatedAt <= args.since))
        ) {
          continue;
        }

        results.push({
          tableName,
          recordId: doc._id,
          convexId: doc._id,
          payload: { ...doc },
          serverTimestamp: now,
        });
      }
    }

    return results;
  },
});
