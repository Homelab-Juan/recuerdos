import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { query } from "../_generated/server";
import { getTrackerByType } from "../shared/trackerUtils";
import {
    getScopedRows,
    getUserGroupIds,
    matchesScope,
    normalizeScopeArgs,
    type FinanceScope
} from "./scope";
import {
    coerceTransactionFromDoc,
    FINANCE_TRACKER_TYPES,
    getMonthRange, listSharedFinanceTransactions, MAX_LIST_TRANSACTIONS,
    MAX_SCOPED_QUERY_ROWS
} from "./transactionHelpers";

export const listTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    monthKey: v.optional(v.string()),
    accountId: v.optional(v.id("finance_accounts")),
    categoryId: v.optional(v.id("finance_categories")),
    kind: v.optional(
      v.union(
        v.literal("income"),
        v.literal("expense"),
        v.literal("transfer"),
        v.literal("loan_payment"),
        v.literal("saving"),
      ),
    ),
    splitGroupId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope, groupId: args.groupId });
    const isSharedScope = args.scope === "shared";
    if (isSharedScope) {
      const rows = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {
        monthKey: args.monthKey,
        accountId: args.accountId,
        categoryId: args.categoryId,
        kind: args.kind,
        splitGroupId: args.splitGroupId,
      });

      return rows.map(({ _id, occurredAt, dayKey, ...data }) => ({
        id: _id,
        occurredAt,
        dayKey,
        ...data,
      }));
    }

    const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
    let docs: Doc<"trackerEvents">[] = [];

    const sharedRows = !isSharedScope
      ? await listSharedFinanceTransactions(ctx, userId, scopeArgs, {
          monthKey: args.monthKey,
          accountId: args.accountId,
          categoryId: args.categoryId,
          kind: args.kind,
          splitGroupId: args.splitGroupId,
        })
      : [];

    if (args.splitGroupId) {
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", args.splitGroupId))
            .take(MAX_SCOPED_QUERY_ROWS),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", groupId).eq("splitGroupId", args.splitGroupId))
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.accountId && args.monthKey) {
      const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_user_account_time", (q) =>
              q.eq("userId", userId).eq("accountId", args.accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive))
            .take(MAX_SCOPED_QUERY_ROWS),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_account_time", (q) =>
              q.eq("groupId", groupId).eq("accountId", args.accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive))
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.monthKey) {
      const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          tracker
            ? ctx.db
                .query("trackerEvents")
                .withIndex("by_user_tracker_time", (q) =>
                  q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive))
                .take(MAX_SCOPED_QUERY_ROWS)
            : Promise.resolve([] as Doc<"trackerEvents">[]),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_tracker_time", (q) =>
              q.eq("groupId", groupId).eq("trackerType", FINANCE_TRACKER_TYPES.transaction).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive))
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.accountId) {
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_user_account_time", (q) => q.eq("userId", userId).eq("accountId", args.accountId))
            .order("desc")
            .take(300),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_account_time", (q) => q.eq("groupId", groupId).eq("accountId", args.accountId))
            .order("desc")
            .take(300),
      );
    } else {
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          tracker
            ? ctx.db
                .query("trackerEvents")
                .withIndex("by_user_tracker_time", (q) => q.eq("userId", userId).eq("trackerId", tracker._id))
                .order("desc")
                .take(300)
            : Promise.resolve([] as Doc<"trackerEvents">[]),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_tracker_time", (q) => q.eq("groupId", groupId).eq("trackerType", FINANCE_TRACKER_TYPES.transaction))
            .order("desc")
            .take(300),
      );
    }

    const ownedRows = docs
      .map(coerceTransactionFromDoc)
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => !row.deletedAt)
      .filter((row) => matchesScope(row.groupId, scopeArgs))
      .filter((row) => (args.categoryId ? row.categoryId === args.categoryId : true))
      .filter((row) => (args.kind ? row.kind === args.kind : true))
      .map(({ _id, ...data }) => ({ id: _id, ...data }));

    const normalizedSharedRows = sharedRows.map(({ _id, ...data }) => ({ id: _id, ...data }));

    const seen = new Set<string>();
    const merged = [...ownedRows, ...normalizedSharedRows].filter((row) => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });

    const rows = merged
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(0, MAX_LIST_TRANSACTIONS);

    return rows;
  },
});
