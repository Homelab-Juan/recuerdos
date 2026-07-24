import { getAuthUserId } from "@convex-dev/auth/server";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { query, type QueryCtx } from "../_generated/server";
import {
    normalizeScopeArgs,

    type FinanceScope
} from "./scope";
import { batchLoadSplitItems, expandSplits } from "./splitExpansion";
import {
    loadAccessibleExpandedLinesInRange,
    MAX_LIST_TRANSACTIONS,
    movementForAccount,
} from "./transactionHelpers";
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
    const scopeArgs = { scope: args.scope as FinanceScope };

    // Owner and grantee read the same accessible-account set in one pass;
    // sharing is folded into the loaders below.
    const monthLines = args.monthKey
      ? await listFinanceTransactionsInMonth(ctx, userId, scopeArgs, args.monthKey)
      : await listAllFinanceTransactions(ctx, userId, scopeArgs);

    let candidates = monthLines;
    if (args.splitGroupId) {
      candidates = candidates.filter((line) => line.splitGroupId === args.splitGroupId);
    }

    const filtered = applyLineFilters(candidates, {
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

    return rows.map(lineToRow);
  },
});

export const paginatedListTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
        paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { page: [], isDone: true, continueCursor: "" };

        const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope });

    if (args.scope === "shared") {
      return { page: [], isDone: true, continueCursor: "" };
    }

    // Personal / all / shared → personal-only paginated read. (Shared
    // scope is handled above; "all" is rare and we don't paginate it.)
    const result = await ctx.db
      .query("finance_transactions")
      .withIndex("by_user_time", (q) => q.eq("userId", userId))
      .order("desc")
      .paginate(args.paginationOpts);
    const parents = result.page;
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
  },
  handler: async (ctx, _args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    // Groups no longer exist; return empty array.
    return [];
  },
});

export const listSharedTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
      },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope });
    const lines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});
    return lines.map(lineToRow);
  },
});

// ── New cursor‑based page query with running balances ─────────────────────

type CursorValue = { occurredAt: number; transactionTime?: string; id: string };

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
  const accountTypeMap = new Map<Id<"finance_accounts">, "checking" | "savings" | "investment" | "credit">();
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
      if (account) accountTypeMap.set(acctId, account.type);
    }),
  );

  // Load account types for accounts already in balanceBeforeMap.
  const missingTypes: Id<"finance_accounts">[] = [];
  for (const acctId of accountsInPage) {
    if (!accountTypeMap.has(acctId)) missingTypes.push(acctId);
  }
  if (missingTypes.length > 0) {
    await Promise.all(
      missingTypes.map(async (acctId) => {
        const account = await ctx.db.get(acctId);
        if (account) accountTypeMap.set(acctId, account.type);
      }),
    );
  }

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
      accountTypeMap.get(acctId),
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
        accountTypeMap.get(line.toAccountId),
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
    
    if (args.scope === "shared") {
      const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope });
      const allSharedLines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});

      const cursor: CursorValue | null = args.cursor
        ? (JSON.parse(args.cursor) as CursorValue)
        : null;

      const fetchLimit = args.limit + 1;

      // Binary search for start index (lines are sorted desc by occurredAt,
      // then transactionTime desc, then id as tiebreaker).
      let startIndex = 0;
      if (cursor && allSharedLines.length > 0) {
        let lo = 0, hi = allSharedLines.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const line = allSharedLines[mid];
          const lineTt = line.transactionTime ?? '';
          const cursorTt = cursor.transactionTime ?? '';
          if (line.occurredAt < cursor.occurredAt ||
              (line.occurredAt === cursor.occurredAt && (
                lineTt < cursorTt ||
                (lineTt === cursorTt && line.id < cursor.id)
              ))) {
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
              transactionTime: pageLines[args.limit - 1].transactionTime,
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
      // "All" = owned + shared accounts. Load the accessible set (already
      // newest-first and bounded) and paginate it in memory so the owner
      // and every grantee see an identical, symmetric page.
      const now = new Date();
      const startMs = Date.UTC(now.getUTCFullYear() - 5, 0, 1, 0, 0, 0, 0);
      const endMsExclusive = Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
      const allLines = await loadAccessibleExpandedLinesInRange(ctx, userId, "all", startMs, endMsExclusive);

      let startIndex = 0;
      if (cursor && allLines.length > 0) {
        let lo = 0, hi = allLines.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          const line = allLines[mid];
          const lineTt = line.transactionTime ?? '';
          const cursorTt = cursor.transactionTime ?? '';
          if (line.occurredAt < cursor.occurredAt ||
              (line.occurredAt === cursor.occurredAt && (
                lineTt < cursorTt ||
                (lineTt === cursorTt && line.id < cursor.id)
              ))) {
            hi = mid;
          } else {
            lo = mid + 1;
          }
        }
        startIndex = lo;
      }

      const pageLines = allLines.slice(startIndex, startIndex + fetchLimit);
      const isDone = pageLines.length <= args.limit;
      const nextCursor: string | null =
        !isDone && pageLines.length > 0
          ? JSON.stringify({
              occurredAt: pageLines[args.limit - 1].occurredAt,
              transactionTime: pageLines[args.limit - 1].transactionTime,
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

    // Fetch raw docs from the caller's own timeline only; group-scope
    // pagination was removed with the old group model.
    const rawDocs = await ctx.db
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
