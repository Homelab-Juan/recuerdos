import { getAuthUserId } from "@convex-dev/auth/server";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { query } from "../_generated/server";
import {
    getScopedRows,
    getUserGroupIds,
    matchesScope,
    normalizeScopeArgs,
    requireGroupMembership,
    type FinanceScope
} from "./scope";
import {
    coerceTransactionFromDoc,
    getMonthRange, isDraftSplit, listSharedFinanceTransactions, MAX_LIST_TRANSACTIONS,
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

    let docs: Doc<"finance_transactions">[] = [];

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
            .query("finance_transactions")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", args.splitGroupId))
            .take(MAX_SCOPED_QUERY_ROWS),
        (groupId) =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", groupId).eq("splitGroupId", args.splitGroupId))
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.accountId && args.monthKey) {
      const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
      const accountId = args.accountId;
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_user_account_time", (q) =>
              q.eq("userId", userId).eq("accountId", accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive))
            .take(MAX_SCOPED_QUERY_ROWS),
        (groupId) =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_group_account_time", (q) =>
              q.eq("groupId", groupId).eq("accountId", accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive))
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.monthKey) {
      const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_user_time", (q) =>
              q.eq("userId", userId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive))
            .take(MAX_SCOPED_QUERY_ROWS),
        (groupId) =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_group_time", (q) =>
              q.eq("groupId", groupId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive))
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.accountId) {
      const accountId = args.accountId;
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_user_account_time", (q) => q.eq("userId", userId).eq("accountId", accountId))
            .order("desc")
            .take(300),
        (groupId) =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_group_account_time", (q) => q.eq("groupId", groupId).eq("accountId", accountId))
            .order("desc")
            .take(300),
      );
    } else {
      docs = await getScopedRows(
        ctx, userId, userGroupIds, scopeArgs,
        () =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_user_time", (q) => q.eq("userId", userId))
            .order("desc")
            .take(300),
        (groupId) =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_group_time", (q) => q.eq("groupId", groupId))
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

    console.log(`LOG  [finance] listTransactions_result ${JSON.stringify({ scope: args.scope, monthKey: args.monthKey, accountId: args.accountId, categoryId: args.categoryId, kind: args.kind, rowCount: rows.length, firstRows: rows.slice(0, 3).map(r => ({ id: r.id, dayKey: r.dayKey, kind: r.kind, amount: r.amount })) })}`);

    return rows;
  },
});

export const paginatedListTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { page: [], isDone: true, continueCursor: "" };

    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope, groupId: args.groupId });

    if (args.scope === "shared") {
      return { page: [], isDone: true, continueCursor: "" };
    }

    if (args.scope === "group") {
      await requireGroupMembership(ctx, userId, args.groupId!, userGroupIds);

      const result = await ctx.db
        .query("finance_transactions")
        .withIndex("by_group_time", (q) => q.eq("groupId", args.groupId!))
        .order("desc")
        .paginate(args.paginationOpts);

      const page = result.page
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt)
        .filter((row) => matchesScope(row.groupId, scopeArgs))
        .filter((row) => !isDraftSplit(row))
        .map(({ _id, ...data }) => ({ id: _id, ...data }));

      return { page, isDone: result.isDone, continueCursor: result.continueCursor };
    }

    const result = await ctx.db
      .query("finance_transactions")
      .withIndex("by_user_time", (q) => q.eq("userId", userId))
      .order("desc")
      .paginate(args.paginationOpts);

    const page = result.page
      .map(coerceTransactionFromDoc)
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => !row.deletedAt)
      .filter((row) => matchesScope(row.groupId, scopeArgs))
      .filter((row) => !isDraftSplit(row))
      .map(({ _id, ...data }) => ({ id: _id, ...data }));

    return { page, isDone: result.isDone, continueCursor: result.continueCursor };
  },
});

export const listGroupTransactions = query({
  args: {
    scope: v.union(v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (userGroupIds.length === 0) return [];

    const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope, groupId: args.groupId });

    const allDocs = await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_transactions")
          .withIndex("by_group_time", (q) => q.eq("groupId", groupId))
          .order("desc")
          .take(MAX_LIST_TRANSACTIONS),
      ),
    );

    const docs = allDocs.flat();

    const seen = new Set<string>();
    return docs
      .map(coerceTransactionFromDoc)
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => !row.deletedAt)
      .filter((row) => matchesScope(row.groupId, scopeArgs))
      .filter((row) => !isDraftSplit(row))
      .filter((row) => {
        if (seen.has(row._id)) return false;
        seen.add(row._id);
        return true;
      })
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .map(({ _id, ...data }) => ({ id: _id, ...data }));
  },
});

export const listSharedTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope, groupId: args.groupId });
    const rows = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});

    return rows.map(({ _id, occurredAt, dayKey, ...data }) => ({
      id: _id,
      occurredAt,
      dayKey,
      ...data,
    }));
  },
});
