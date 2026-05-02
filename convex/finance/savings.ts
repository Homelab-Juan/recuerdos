import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getTrackerByType, ensureTracker } from "../shared/trackerUtils";
import {
  getScopedRows,
  getUserGroupIds,
  requireGroupMembership,
  type ScopeArgs,
} from "./scope";
import { listAllFinanceTransactions } from "./transactions";
import { listScopedTrackerItems } from "./scope";
import { ensureDayKey } from "../shared/dateUtils";

const FINANCE_TRACKER_TYPES = {
  saving: "finance_saving",
  transaction: "finance_transaction",
} as const;

const MAX_SCOPED_QUERY_ROWS = 300;

export type FinanceSavingData = {
  name: string;
  targetAmount: number;
  targetDate?: string;
};

type FinanceTransactionData = {
  accountId: Id<"trackerItems">;
  amount: number;
  categoryId: Id<"trackerItems">;
  kind: string;
  savingId?: Id<"trackerItems">;
  [key: string]: any;
};

export function readSavingData(item: Doc<"trackerItems">): FinanceSavingData {
  return item.attributes as FinanceSavingData;
}

function coerceTransactionFromDoc(doc: Doc<"trackerEvents">): (FinanceTransactionData & {
  _id: Id<"trackerEvents">;
  dayKey: string;
  occurredAt: number;
  groupId?: Id<"finance_groups">;
  deletedAt?: number;
}) | null {
  if (doc.trackerType !== FINANCE_TRACKER_TYPES.transaction) return null;
  if (!doc.accountId || !doc.categoryId || !doc.transactionKind || typeof doc.amount !== "number") return null;

  const amount = doc.amount;
  if (!(amount > 0)) return null;

  return {
    _id: doc._id,
    dayKey: doc.dayKey,
    occurredAt: doc.occurredAt,
    ...(doc.groupId ? { groupId: doc.groupId } : {}),
    deletedAt: doc.deletedAt,
    accountId: doc.accountId,
    amount,
    categoryId: doc.categoryId,
    kind: doc.transactionKind,
    ...(doc.toAccountId ? { toAccountId: doc.toAccountId } : {}),
    ...(doc.loanId ? { loanId: doc.loanId } : {}),
    ...(doc.savingId ? { savingId: doc.savingId } : {}),
    ...(doc.splitGroupId ? { splitGroupId: doc.splitGroupId } : {}),
    ...(doc.splitStatus ? { splitStatus: doc.splitStatus } : {}),
    ...(typeof doc.externalRef === "string" ? { externalRef: doc.externalRef } : {}),
    ...(doc.tags ? { tags: doc.tags } : {}),
  };
}



export const createSavingGoal = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    targetAmount: v.number(),
    targetDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!(args.targetAmount > 0)) throw new Error("Objetivo invalido");
    if (args.targetDate) ensureDayKey(args.targetDate);

    const trackerId = await ensureTracker(ctx, userId, FINANCE_TRACKER_TYPES.saving, "Finance Savings", true, { currency: "EUR" });
    const tracker = await ctx.db.get(trackerId);
    if (!tracker) throw new Error("No se pudo obtener el tracker");
    const data: FinanceSavingData = {
      name: args.name.trim(),
      targetAmount: args.targetAmount,
      ...(args.targetDate ? { targetDate: args.targetDate } : {}),
    };

    const now = Date.now();
    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: trackerId,
      trackerType: FINANCE_TRACKER_TYPES.saving,
      parentId: undefined,
      name: data.name,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const listSavingsStatus = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const [savingItems, transactions] = await Promise.all([
      listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.saving, scopeArgs),
      listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
    ]);

    const activeSavings = savingItems.filter((item) => !item.deletedAt);
    const contributions = new Map<Id<"trackerItems">, number>();

    for (const tx of transactions) {
      if (tx.kind !== "saving" || !tx.savingId) continue;
      contributions.set(tx.savingId, (contributions.get(tx.savingId) ?? 0) + tx.amount);
    }

    return activeSavings.map((saving) => {
      const data = readSavingData(saving);
      const totalSaved = contributions.get(saving._id) ?? 0;
      const progress = data.targetAmount > 0 ? Math.min(totalSaved / data.targetAmount, 1) : 0;

      return {
        savingId: saving._id,
        name: data.name,
        targetAmount: data.targetAmount,
        targetDate: data.targetDate,
        totalSaved,
        remaining: Math.max(data.targetAmount - totalSaved, 0),
        progress,
      };
    });
  },
});
