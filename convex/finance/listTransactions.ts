import { getAuthUserId } from "@convex-dev/auth/server";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { query } from "../_generated/server";
import {
    getUserGroupIds,
    normalizeScopeArgs,
    requireGroupMembership,
    type FinanceScope
} from "./scope";
import { batchLoadSplitItems, expandSplits } from "./splitExpansion";
import { MAX_LIST_TRANSACTIONS } from "./transactionHelpers";
import {
    listAllFinanceTransactions,
    listFinanceTransactionsInMonth,
    listSharedFinanceTransactions,
    type ExpandedLine,
    type FinanceTransactionKind,
} from "./transactions";

// ── Public row shape returned to the client. ──────────────────────────────
//
// Each row is an `ExpandedLine` with a stable `id` (composite for child
// rows, parent id for non-split parents) and a `parentId` (always the
// parent's id). The client uses these to drive the MovementsScreen list
// and the split editor.

type TransactionListRow = {
  id: string;
  parentId: Id<"finance_transactions">;
  splitItemId?: Id<"finance_split_items">;
  isSplitChild: boolean;
  occurredAt: number;
  dayKey: string;
  accountId: Id<"finance_accounts">;
  toAccountId?: Id<"finance_accounts">;
  amount: number;
  categoryId?: Id<"finance_categories">;
  kind: FinanceTransactionKind;
  pillar?: "income" | "expense" | "savings" | "investment";
  parentName?: string;
  name?: string;
  storeId?: Id<"finance_stores">;
  loanId?: Id<"finance_loans">;
  savingId?: Id<"finance_goals"> | Id<"finance_savings">;
  recurringId?: Id<"finance_recurring">;
  splitGroupId?: string;
  splitStatus?: "draft" | "final";
  goalAllocations?: Array<{ ruleId: Id<"finance_budget_rules">; amount: number; order?: number }>;
  excludeFromBudget?: boolean;
  cycleAttributionStatus?: "unattributed";
  transactionTime?: string;
};

function lineToRow(line: ExpandedLine): TransactionListRow {
  return {
    id: line.id,
    parentId: line.parentId,
    ...(line.splitItemId ? { splitItemId: line.splitItemId } : {}),
    isSplitChild: line.isSplitChild,
    occurredAt: line.occurredAt,
    dayKey: line.dayKey,
    accountId: line.accountId,
    ...(line.toAccountId ? { toAccountId: line.toAccountId } : {}),
    amount: line.amount,
    ...(line.categoryId ? { categoryId: line.categoryId } : {}),
    kind: line.kind,
    ...(line.pillar ? { pillar: line.pillar } : {}),
    ...(line.parentName ? { parentName: line.parentName } : {}),
    ...(line.name ? { name: line.name } : {}),
    ...(line.storeId ? { storeId: line.storeId } : {}),
    ...(line.loanId ? { loanId: line.loanId } : {}),
    ...(line.savingId ? { savingId: line.savingId } : {}),
    ...(line.recurringId ? { recurringId: line.recurringId } : {}),
    ...(line.splitGroupId ? { splitGroupId: line.splitGroupId } : {}),
    ...(line.splitStatus ? { splitStatus: line.splitStatus } : {}),
    ...(line.goalAllocations ? { goalAllocations: line.goalAllocations } : {}),
    ...(line.excludeFromBudget ? { excludeFromBudget: true } : {}),
    ...(line.cycleAttributionStatus ? { cycleAttributionStatus: line.cycleAttributionStatus } : {}),
    ...(line.transactionTime ? { transactionTime: line.transactionTime } : {}),
  };
}

function applyLineFilters(
  lines: ExpandedLine[],
  args: {
    accountId?: Id<"finance_accounts">;
    categoryId?: Id<"finance_categories">;
    kind?: FinanceTransactionKind;
  },
): ExpandedLine[] {
  let out = lines;
  if (args.accountId) {
    out = out.filter(
      (line) => line.accountId === args.accountId || line.toAccountId === args.accountId,
    );
  }
  if (args.categoryId) {
    out = out.filter((line) => line.categoryId === args.categoryId);
  }
  if (args.kind) {
    out = out.filter((line) => line.kind === args.kind);
  }
  return out;
}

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

    // `splitGroupId` filter is only meaningful for the legacy
    // splitGroupId model. We pass it through to the shared helper; the
    // owned path uses the same index. The new `isSplit` model has no
    // `splitGroupId`, so this filter excludes it.
    if (isSharedScope) {
      const lines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {
        monthKey: args.monthKey,
        accountId: args.accountId,
        categoryId: args.categoryId,
        kind: args.kind,
        splitGroupId: args.splitGroupId,
      });
      return lines.map(lineToRow);
    }

    const monthLines = args.monthKey
      ? await listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey)
      : await listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs);

    // For the splitGroupId case, the shared helper already returned
    // matching lines; for the owned path we add the legacy
    // splitGroupId filter to the owned lines.
    let ownedLines = monthLines;
    if (args.splitGroupId) {
      ownedLines = ownedLines.filter((line) => line.splitGroupId === args.splitGroupId);
    }

    const sharedLines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {
      monthKey: args.monthKey,
      accountId: args.accountId,
      categoryId: args.categoryId,
      kind: args.kind,
      splitGroupId: args.splitGroupId,
    });

    const merged = mergeLines(ownedLines, sharedLines);
    const filtered = applyLineFilters(merged, {
      accountId: args.accountId,
      categoryId: args.categoryId,
      kind: args.kind,
    });

    const rows = filtered
      .sort((a, b) => {
        const byTime = b.occurredAt - a.occurredAt;
        if (byTime !== 0) return byTime;
        const ta = a.transactionTime ?? '';
        const tb = b.transactionTime ?? '';
        return tb.localeCompare(ta);
      })
      .slice(0, MAX_LIST_TRANSACTIONS);

    console.log(
      `LOG  [finance] listTransactions_result ${JSON.stringify({
        scope: args.scope,
        monthKey: args.monthKey,
        accountId: args.accountId,
        categoryId: args.categoryId,
        kind: args.kind,
        rowCount: rows.length,
        firstRows: rows.slice(0, 3).map((r) => ({
          id: r.id,
          parentId: r.parentId,
          dayKey: r.dayKey,
          kind: r.kind,
          amount: r.amount,
        })),
      })}`,
    );

    return rows.map(lineToRow);
  },
});

function mergeLines(a: ExpandedLine[], b: ExpandedLine[]): ExpandedLine[] {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const seen = new Set<string>();
  const out: ExpandedLine[] = [];
  for (const line of [...a, ...b]) {
    if (seen.has(line.id)) continue;
    seen.add(line.id);
    out.push(line);
  }
  return out;
}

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

    // For the group scope, paginate parents in the group and expand.
    // The page size is on parents, not on lines.
    if (args.scope === "group") {
      await requireGroupMembership(ctx, userId, args.groupId!, userGroupIds);
      const result = await ctx.db
        .query("finance_transactions")
        .withIndex("by_group_time", (q) => q.eq("groupId", args.groupId!))
        .order("desc")
        .paginate(args.paginationOpts);
      const parents = result.page.filter((row) => !row.deletedAt);
      const itemsByParent = await batchLoadSplitItems(ctx, parents.filter((r) => r.isSplit).map((r) => r._id));
      const lines = expandSplits(parents, itemsByParent);
      return {
        page: lines.map(lineToRow),
        isDone: result.isDone,
        continueCursor: result.continueCursor,
      };
    }

    // Personal / all / shared → personal-only paginated read. (Shared
    // scope is handled above; "all" is rare and we don't paginate it.)
    const result = await ctx.db
      .query("finance_transactions")
      .withIndex("by_user_time", (q) => q.eq("userId", userId))
      .order("desc")
      .paginate(args.paginationOpts);
    const parents = result.page.filter((row) => !row.deletedAt);
    const itemsByParent = await batchLoadSplitItems(ctx, parents.filter((r) => r.isSplit).map((r) => r._id));
    const lines = expandSplits(parents, itemsByParent);
    return {
      page: lines.map(lineToRow),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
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
    const parents = docs.filter((row) => {
      if (seen.has(row._id)) return false;
      seen.add(row._id);
      return !row.deletedAt;
    });
    if (parents.length === 0) return [];

    const itemsByParent = await batchLoadSplitItems(ctx, parents.filter((r) => r.isSplit).map((r) => r._id));
    const lines = expandSplits(parents, itemsByParent)
      .sort((a, b) => {
        const byTime = b.occurredAt - a.occurredAt;
        if (byTime !== 0) return byTime;
        const ta = a.transactionTime ?? '';
        const tb = b.transactionTime ?? '';
        return tb.localeCompare(ta);
      });
    return lines.map(lineToRow);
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
    const lines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});
    return lines.map(lineToRow);
  },
});
