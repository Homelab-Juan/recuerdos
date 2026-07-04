import { getAuthUserId } from "@convex-dev/auth/server";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import {
    getUserGroupIds,
    normalizeScopeArgs,
    requireGroupMembership,
    type FinanceScope
} from "./scope";
import { batchLoadSplitItems, expandSplits } from "./splitExpansion";
import { MAX_LIST_TRANSACTIONS, movementForAccount } from "./transactionHelpers";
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
  runningBalanceAfter?: number;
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

    // Personal scope has no shared transactions — skip the redundant
    // snapshot load (owned lines from listFinanceTransactionsInMonth /
    // listAllFinanceTransactions already include the full month).
    // For group/all scopes, monthLines already includes shared data
    // via the internal listSharedFinanceTransactions call inside
    // those helpers, so this extra pass is also redundant but kept
    // for safety on non-personal scopes.
    const sharedLines = args.scope === "personal"
      ? [] as ExpandedLine[]
      : await listSharedFinanceTransactions(ctx, userId, scopeArgs, {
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

// ── New cursor‑based page query with running balances ─────────────────────

type CursorValue = { occurredAt: number; id: string };

/**
 * Walk an already‑sorted (newest‑first) page of expanded lines and compute
 * `runningBalanceAfter` per row using a stateful cursor map.
 *
 * `balanceBeforeMap`  – starting balance for each account before the newest
 *                        line in this page (from the previous page's response).
 *                        For page 1 it is undefined → computed from the ledger.
 *
 * Returns the enriched rows and a `balanceAfterMap` the caller passes as
 * `balanceBeforeMap` for the next page.
 */
async function computeRunningBalances(
  ctx: QueryCtx,
  lines: ExpandedLine[],
  balanceBeforeMap?: Record<string, number>,
): Promise<{
  rows: TransactionListRow[];
  balanceAfterMap: Record<string, number>;
}> {
  // Collect distinct accounts in this page (both sides for transfers).
  const accountsInPage = new Set<Id<"finance_accounts">>();
  for (const l of lines) {
    accountsInPage.add(l.accountId);
    if (l.kind === "transfer" && l.toAccountId) accountsInPage.add(l.toAccountId);
  }

  // Resolve the starting balance for each account.
  const startBalance = new Map<Id<"finance_accounts">, number>();
  const toFetch: Id<"finance_accounts">[] = [];

  for (const acctId of accountsInPage) {
    if (balanceBeforeMap && acctId in balanceBeforeMap) {
      startBalance.set(acctId, balanceBeforeMap[acctId]!);
    } else {
      toFetch.push(acctId);
    }
  }

  // Fallback: compute currentBalance from the ledger for accounts absent from
  // the incoming map (sparse activity, newly created account, page 1, etc.).
  await Promise.all(
    toFetch.map(async (acctId) => {
      const [ledger, account] = await Promise.all([
        ctx.db
          .query("finance_account_balances")
          .withIndex("by_account", (q) => q.eq("accountId", acctId))
          .unique(),
        ctx.db.get(acctId),
      ]);
      const initialBalance = account?.initialBalance ?? 0;
      const movement = ledger?.movement ?? 0;
      startBalance.set(acctId, initialBalance + movement);
    }),
  );

  // Walk lines newest‑first, recording balanceAfter for each and decrementing.
  const running = new Map(startBalance);
  const rows: TransactionListRow[] = [];

  for (const line of lines) {
    const acctId = line.accountId;
    const bal = running.get(acctId) ?? 0;

    rows.push({
      ...lineToRow(line),
      runningBalanceAfter: bal,
    });

    const movement = movementForAccount(
      line.amount,
      line.kind,
      acctId,
      line.accountId,
      line.toAccountId,
    );
    running.set(acctId, bal - movement);

    // Also adjust the destination account's running balance for transfers.
    if (line.kind === "transfer" && line.toAccountId && line.toAccountId !== acctId) {
      const destBal = running.get(line.toAccountId) ?? 0;
      const destMovement = movementForAccount(
        line.amount,
        line.kind,
        line.toAccountId,
        line.accountId,
        line.toAccountId,
      );
      running.set(line.toAccountId, destBal - destMovement);
    }
  }

  // The running values after all lines = balance before the oldest line in the
  // page = what the next page needs as balanceBeforeMap.
  const balanceAfterMap: Record<string, number> = {};
  for (const [acctId, bal] of running) {
    balanceAfterMap[acctId] = bal;
  }

  return { rows, balanceAfterMap };
}

export const listTransactionsPage = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    limit: v.number(),
    cursor: v.optional(v.string()),
    balanceBeforeMap: v.optional(v.record(v.id("finance_accounts"), v.number())),
  },
  handler: async (ctx, args): Promise<{
    page: TransactionListRow[];
    nextCursor: string | null;
    isDone: boolean;
    balanceAfterMap: Record<string, number>;
  }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { page: [], nextCursor: null, isDone: true, balanceAfterMap: {} };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);

    if (args.scope === "shared") {
      const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope, groupId: args.groupId });
      const allSharedLines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});

      const cursor: CursorValue | null = args.cursor
        ? (JSON.parse(args.cursor) as CursorValue)
        : null;

      const fetchLimit = args.limit + 1;

      // Binary search for start index (lines are sorted desc by occurredAt, then id)
      let startIndex = 0;
      if (cursor && allSharedLines.length > 0) {
        let lo = 0, hi = allSharedLines.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const line = allSharedLines[mid];
          if (line.occurredAt < cursor.occurredAt ||
              (line.occurredAt === cursor.occurredAt && line.id < cursor.id)) {
            hi = mid;
          } else {
            lo = mid + 1;
          }
        }
        startIndex = lo;
      }

      const pageLines = allSharedLines.slice(startIndex, startIndex + fetchLimit);
      const isDone = pageLines.length <= args.limit;
      const nextCursor: string | null =
        !isDone && pageLines.length > 0
          ? JSON.stringify({
              occurredAt: pageLines[args.limit - 1].occurredAt,
              id: pageLines[args.limit - 1].id,
            } satisfies CursorValue)
          : null;

      const { rows, balanceAfterMap } = await computeRunningBalances(
        ctx,
        pageLines.slice(0, args.limit),
        args.balanceBeforeMap,
      );

      return { page: rows, nextCursor, isDone, balanceAfterMap };
    }

    // Parse the cursor: { occurredAt, id } — the composite boundary key.
    const cursor: CursorValue | null = args.cursor
      ? (JSON.parse(args.cursor) as CursorValue)
      : null;

    // Fetch one extra row past the page limit to detect the end.
    const fetchLimit = args.limit + 1;

    if (args.scope === "all") {
      // Interleave personal + group transactions for the "all" scope.
      // Shared transactions are loaded via a separate paginated query.
      const numSources = 1 + userGroupIds.length;
      const perSource = Math.max(1, Math.ceil(fetchLimit / numSources));

      const [personalDocs, ...groupDocsArrays] = await Promise.all([
        ctx.db
          .query("finance_transactions")
          .withIndex("by_user_time", (q) =>
            cursor
              ? q.eq("userId", userId).lte("occurredAt", cursor.occurredAt)
              : q.eq("userId", userId),
          )
          .order("desc")
          .take(perSource),
        ...userGroupIds.map((groupId) =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_group_time", (q) =>
              cursor
                ? q.eq("groupId", groupId).lte("occurredAt", cursor.occurredAt)
                : q.eq("groupId", groupId),
            )
            .order("desc")
            .take(perSource),
        ),
      ]);

      const allRawDocs = [personalDocs, ...groupDocsArrays].flat();

      // Filter: exclude deleted + rows at/after cursor, dedupe by _id, sort desc.
      const seen = new Set<string>();
      const filtered: Doc<"finance_transactions">[] = [];
      for (const doc of allRawDocs.sort((a, b) => {
        const byTime = b.occurredAt - a.occurredAt;
        if (byTime !== 0) return byTime;
        return b._id.localeCompare(a._id);
      })) {
        if (doc.deletedAt) continue;
        if (seen.has(doc._id)) continue;
        seen.add(doc._id);
        if (cursor) {
          if (doc.occurredAt > cursor.occurredAt) continue;
          if (doc.occurredAt === cursor.occurredAt && doc._id.localeCompare(cursor.id) >= 0) continue;
        }
        filtered.push(doc);
        if (filtered.length >= fetchLimit) break;
      }

      const pageDocs = filtered.slice(0, args.limit);
      const hasMoreRows = filtered.length > args.limit;
      const nextCursor: string | null =
        hasMoreRows && pageDocs.length > 0
          ? JSON.stringify({
              occurredAt: pageDocs[pageDocs.length - 1].occurredAt,
              id: pageDocs[pageDocs.length - 1]._id,
            } satisfies CursorValue)
          : null;

      const itemsByParent = await batchLoadSplitItems(
        ctx,
        pageDocs.filter((r) => r.isSplit).map((r) => r._id),
      );
      const lines = expandSplits(pageDocs, itemsByParent);
      const { rows, balanceAfterMap } = await computeRunningBalances(ctx, lines, args.balanceBeforeMap);

      return { page: rows, nextCursor, isDone: !hasMoreRows, balanceAfterMap };
    }

    const isGroupScope = args.scope === "group";
    if (isGroupScope) {
      await requireGroupMembership(ctx, userId, args.groupId!, userGroupIds);
    }

    // Fetch raw docs (separate branches for clean Convex index types).
    const rawDocs = isGroupScope
      ? await ctx.db
          .query("finance_transactions")
          .withIndex("by_group_time", (q) =>
            cursor
              ? q.eq("groupId", args.groupId!).lte("occurredAt", cursor.occurredAt)
              : q.eq("groupId", args.groupId!),
          )
          .order("desc")
          .take(fetchLimit)
      : await ctx.db
          .query("finance_transactions")
          .withIndex("by_user_time", (q) =>
            cursor
              ? q.eq("userId", userId).lte("occurredAt", cursor.occurredAt)
              : q.eq("userId", userId),
          )
          .order("desc")
          .take(fetchLimit);

    // Filter: a row belongs to the current page iff
    //   (occurredAt, _id) < (cursor.occurredAt, cursor.id)
    // using strict lexicographic comparison on the composite key.
    const pageDocs: Doc<"finance_transactions">[] = [];
    for (const doc of rawDocs) {
      if (doc.deletedAt) continue;
      if (cursor) {
        if (doc.occurredAt > cursor.occurredAt) continue;
        if (doc.occurredAt === cursor.occurredAt && doc._id.localeCompare(cursor.id) >= 0) continue;
      }
      pageDocs.push(doc);
      if (pageDocs.length >= args.limit) break;
    }

    // Compute next cursor from the last row in the page.
    const hasMoreRows = rawDocs.length > args.limit || pageDocs.length === args.limit;
    const nextCursor: string | null =
      hasMoreRows && pageDocs.length > 0
        ? JSON.stringify({
            occurredAt: pageDocs[pageDocs.length - 1].occurredAt,
            id: pageDocs[pageDocs.length - 1]._id,
          } satisfies CursorValue)
        : null;

    // Expand splits.
    const itemsByParent = await batchLoadSplitItems(
      ctx,
      pageDocs.filter((r) => r.isSplit).map((r) => r._id),
    );
    const lines = expandSplits(pageDocs, itemsByParent);

    // Compute running balances.
    const { rows, balanceAfterMap } = await computeRunningBalances(
      ctx,
      lines,
      args.balanceBeforeMap,
    );

    return {
      page: rows,
      nextCursor,
      isDone: !hasMoreRows,
      balanceAfterMap,
    };
  },
});
