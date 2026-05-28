import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { ensureDayKey } from "../shared/dateUtils";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { listAllFinanceTransactions } from "./transactions";

const MAX_SCOPED_QUERY_ROWS = 300;

export type FinanceSavingData = {
  name: string;
  targetAmount: number;
  targetDate?: string;
};

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new Error("Elemento no encontrado");
}

async function requireOwnedSaving(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  savingId: Id<"finance_savings">,
): Promise<Doc<"finance_savings">> {
  const saving = await ctx.db.get(savingId);
  if (!saving || saving.isDeleted) throw new Error("Elemento no encontrado");
  assertUserHasAccess(saving, userId, userGroupIds);
  return saving;
}

function readSavingData(item: Doc<"finance_savings">): FinanceSavingData {
  return {
    name: item.name,
    targetAmount: item.targetAmount,
    ...(item.targetDate ? { targetDate: item.targetDate } : {}),
  };
}

export async function getFinanceSavings(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_savings">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    return [];
  }

  if (normalizedScope.scope === "personal") {
    return await ctx.db
      .query("finance_savings")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS);
  }

  if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    return await ctx.db
      .query("finance_savings")
      .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS);
  }

  const [personalRows, groupedRows] = await Promise.all([
    ctx.db
      .query("finance_savings")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS),
    Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_savings")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
      ),
    ),
  ]);

  return [...personalRows, ...groupedRows.flat()];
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

    const now = Date.now();
    const id = await ctx.db.insert("finance_savings", {
      userId,
      groupId: args.groupId,
      name: args.name.trim(),
      targetAmount: args.targetAmount,
      ...(args.targetDate ? { targetDate: args.targetDate } : {}),
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const listSavingsStatus = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope, groupId: args.groupId };

    const [savingItems, transactions] = await Promise.all([
      getFinanceSavings(ctx, userId, userGroupIds, scopeArgs),
      listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
    ]);

    const contributions = new Map<Id<"finance_savings">, number>();

    for (const tx of transactions) {
      if (tx.kind !== "saving" || !tx.savingId) continue;
      contributions.set(tx.savingId, (contributions.get(tx.savingId) ?? 0) + tx.amount);
    }

    return savingItems.map((saving) => {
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
