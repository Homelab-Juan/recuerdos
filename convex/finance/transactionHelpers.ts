import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { listGrantsForGrantee } from "../shared/sharing/grants";
import { FINANCE_DOMAIN, resolveFinanceAccess, type FinanceAccessMode } from "./access";
import {
    type ScopeArgs
} from "./scope";
import type { SharedFinanceSnapshot } from "./sharedAccess";
import { batchLoadSplitItems, expandSplits, type ExpandedLine } from "./splitExpansion";

import {
    AMOUNT_TOLERANCE,
    MAX_LIST_TRANSACTIONS,
    MAX_SCOPED_QUERY_ROWS,
    TRANSACTION_KINDS,
} from "../shared/constants";
export {
    AMOUNT_TOLERANCE, MAX_LIST_TRANSACTIONS, MAX_SCOPED_QUERY_ROWS, TRANSACTION_KINDS
};
export const TRANSACTION_KIND_SET = new Set<string>(TRANSACTION_KINDS);

export type FinanceTransactionKind = (typeof TRANSACTION_KINDS)[number];

/**
 * Signed contribution of a transaction to a given account's balance.
 * Soft-deleted rows count as 0.
 */
export function movementForAccount(
  amount: number,
  kind: FinanceTransactionKind,
  accountId: Id<"finance_accounts">,
  lineAccountId: Id<"finance_accounts">,
  toAccountId?: Id<"finance_accounts">,
): number {
  if (kind === "transfer") {
    if (lineAccountId === accountId) return -amount;
    if (toAccountId === accountId) return amount;
    return 0;
  }
  if (lineAccountId !== accountId) return 0;
  if (kind === "initial_balance" || kind === "income") return amount;
  return -amount; // expense
}
/**
 * Directly adjust a credit account's finance_account_balances row,
 * increasing its movement by `delta` (i.e., reducing debt when
 * delta > 0). Used by the cycle-close payment creation and the
 * cycle-reopen path to keep the credit-side balance in sync with
 * the checking-side expense so that checkingMinusCreditBalance
 * (and therefore "Disponible") stays neutral on payment.
 */
export async function adjustCreditAccountBalance(
  ctx: MutationCtx,
  creditAccountId: Id<"finance_accounts">,
  delta: number,
): Promise<void> {
  if (delta === 0) return;
  const existing = await ctx.db
    .query("finance_account_balances")
    .withIndex("by_account", (q) => q.eq("accountId", creditAccountId))
    .unique();
  if (existing) {
    await ctx.db.patch(existing._id, {
      movement: existing.movement + delta,
      updatedAt: Date.now(),
    });
  } else {
    await ctx.db.insert("finance_account_balances", {
      accountId: creditAccountId,
      movement: delta,
      updatedAt: Date.now(),
    });
  }
}

export type FinanceSplitStatus = "draft" | "final";

/**
 * Returns true if `tx` should count toward the user's budget (bubbles,
 * pillars, year grid, category tree). Excludes:
 *   - soft-deleted transactions
 *   - transfers (move money between the user's own accounts; double-
 *     counting would inflate the budget)
 *   - initial_balance rows (one-shot per account, not spending)
 *   - the auto-generated credit-card payment transaction
 *     (excludeFromBudget: true). The individual card transactions
 *     already count toward the budget via the credit card's expenses;
 *     counting the payment too would double-count.
 *
 * Centralized here so all budget aggregators stay in sync.
 */
export function isBudgetedTransaction(
  tx: Pick<Doc<"finance_transactions">, "kind" | "deletedAt" | "excludeFromBudget">,
): boolean {
  if (tx.deletedAt !== undefined) return false;
  if (tx.excludeFromBudget === true) return false;
  if (tx.kind === "transfer" || tx.kind === "initial_balance") return false;
  return true;
}

export type FinanceTransactionData = {
  accountId: Id<"finance_accounts">;
  name?: string;
  amount: number;
  categoryId?: Id<"finance_categories">;
  kind: FinanceTransactionKind;
  toAccountId?: Id<"finance_accounts">;
  loanId?: Id<"finance_loans">;
  savingId?: Id<"finance_savings">;
  recurringId?: Id<"finance_recurring">;
  storeId?: Id<"finance_stores">;
  splitGroupId?: string;
  splitStatus?: FinanceSplitStatus;
  isSplit?: boolean;
  externalRef?: string;
  participants?: {
    userId: Id<"users">;
    share: number;
  }[];
  tags?: string[];
  receiptPath?: string;
  // Wall-clock time-of-day (HH:mm in device tz). Informational only;
  // NOT used by the billing-cycle accumulation hook. May be set when
  // the user enters a specific time for the transaction, or cleared
  // (via the `null` arg convention) by the form when the user empties
  // the field.
  transactionTime?: string;
};

export type FinanceTransactionRow = FinanceTransactionData & {
  _id: Id<"finance_transactions">;
  dayKey: string;
  occurredAt: number;
  deletedAt?: number;
};

export async function requireOwnedItem(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  itemId: Id<"finance_accounts">,
): Promise<Doc<"finance_accounts">> {
  const item = await ctx.db.get(itemId);
  if (!item || item.isDeleted) throw new ConvexError({ code: "not_found" });
  assertUserHasAccess(item, userId);
  return item;
}

export async function requireOwnedAccount(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
): Promise<Doc<"finance_accounts">> {
  return await requireOwnedItem(ctx, userId, accountId);
}

export type SharedAccountAccess = {
  account: Doc<"finance_accounts">;
  isShared: true;
  ownerId: Id<"users">;
} | {
  account: Doc<"finance_accounts">;
  isShared: false;
  ownerId: Id<"users">;
};

export async function requireAccessibleAccount(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
): Promise<SharedAccountAccess> {
  const account = await ctx.db.get(accountId);
  if (!account || account.isDeleted) throw new ConvexError({ code: "not_found" });

  if (account.userId === userId) {
    return { account, isShared: false, ownerId: userId };
  }

  if (await hasResourceGrant(ctx, userId, "account", accountId)) {
    return { account, isShared: true, ownerId: account.userId };
  }

  throw new ConvexError({ code: "not_found" });
}

export async function requireOwnedCategory(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) throw new ConvexError({ code: "not_found" });
  assertUserHasAccess(category, userId);
  return category;
}

export type SharedCategoryAccess = {
  category: Doc<"finance_categories">;
  isShared: true;
  ownerId: Id<"users">;
} | {
  category: Doc<"finance_categories">;
  isShared: false;
  ownerId: Id<"users">;
};

export async function requireAccessibleCategory(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  categoryId: Id<"finance_categories">,
): Promise<SharedCategoryAccess> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) throw new ConvexError({ code: "not_found" });

  if (category.userId === userId) {
    return { category, isShared: false, ownerId: userId };
  }

  if (await hasResourceGrant(ctx, userId, "category", categoryId)) {
    return { category, isShared: true, ownerId: category.userId };
  }

  if (await hasAnyAccountGrantFromOwner(ctx, userId, category.userId)) {
    return { category, isShared: true, ownerId: category.userId };
  }

  throw new ConvexError({ code: "not_found" });
}

export async function requireAccessibleStore(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  storeId: Id<"finance_stores">,
): Promise<Doc<"finance_stores">> {
  const store = await ctx.db.get(storeId);
  if (!store || store.isDeleted) throw new ConvexError({ code: "not_found" });

  if (store.userId === userId) {
    return store;
  }

  if (await hasResourceGrant(ctx, userId, "store", storeId)) {
    return store;
  }

  throw new ConvexError({ code: "not_found" });
}

export async function requireOwnedLoan(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  loanId: Id<"finance_loans">,
): Promise<Doc<"finance_loans">> {
  const loan = await ctx.db.get(loanId);
  if (!loan || loan.isDeleted) throw new ConvexError({ code: "not_found" });
  assertUserHasAccess(loan, userId);
  return loan;
}

export async function requireOwnedSaving(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  savingId: Id<"finance_savings">,
): Promise<Doc<"finance_savings">> {
  const saving = await ctx.db.get(savingId);
  if (!saving || saving.isDeleted) throw new ConvexError({ code: "not_found" });
  assertUserHasAccess(saving, userId);
  return saving;
}

export function assertUserHasAccess(
  record: { userId: Id<"users"> },
  userId: Id<"users">,
): void {
  if (record.userId === userId) return;
  throw new ConvexError({ code: "not_found" });
}

/**
 * Write-side counterpart of `assertUserHasAccess`. Allows the row's
 * owner, group members, and any user with an active bilateral grant
 * on the root entity that was originally shared (an account or a
 * category) to mutate the row. Use this for finance write paths that
 * should be shared (budget rules, finance_goals). Pass the root
 * entity (the thing that was shared) via `rootEntityType` /
 * `rootEntityId`.
 *
 * The grant check mirrors the share contract's two read cascades:
 *   - Category-root grant: `resolveCategoryVisibleEntities` cascades
 *     depth 1 (children) and depth 2 (rules/goals on parent +
 *     children). So a grant on the category OR any ancestor
 *     exposes the row to the grantee — they can also WRITE.
 *   - Account-root grant: `createFinanceTraversalLookup` returns ALL
 *     of the owner's budget rules (via `listBudgetRulesByCategoryIds([])`),
 *     the account's recurrings/loans/transactions/categories, and
 *     the owner's goals. So a grant on ANY account from the row's
 *     owner exposes the row — they can also WRITE.
 *
 * Both cascades together cover every case where the share contract
 * surfaces a finance row to a grantee. The policy is "everything
 * that is shared in finance should be write enabled", so the write
 * check must be at least as permissive as the read.
 */
export async function assertUserCanWrite<
  T extends { userId: Id<"users"> }
>(
  ctx: QueryCtx | MutationCtx,
  row: T,
  userId: Id<"users">,
  rootEntityType: "account" | "category" | "budget",
  rootEntityId: string,
): Promise<T> {
  if (row.userId === userId) return row;
  // Account-root cascade: any active account-root grant from the
  // row's owner exposes the row to the grantee.
  if (await hasAnyAccountGrantFromOwner(ctx, userId, row.userId)) {
    return row;
  }
  if (rootEntityType === "category") {
    if (
      await hasCategoryOrAncestorGrant(
        ctx,
        userId,
        rootEntityId as Id<"finance_categories">,
      )
    ) {
      return row;
    }
    throw new ConvexError({ code: "not_found" });
  }
  // PR — dedicated budgets: a budget-root grant on the row's
  // owner exposes the row to the grantee. The cascade is
  // "B sees the budget as if it were theirs": the grantee
  // can read AND write the budget, its rules, and the
  // categories those rules reference.
  if (rootEntityType === "budget") {
    if (await hasResourceGrant(ctx, userId, "budget", rootEntityId)) {
      return row;
    }
    throw new ConvexError({ code: "not_found" });
  }
  if (await hasResourceGrant(ctx, userId, rootEntityType, rootEntityId)) return row;
  throw new ConvexError({ code: "not_found" });
}

/**
 * Returns true if the user holds any active account-root bilateral
 * grant from `ownerId` in the finance domain. Mirrors the share
 * contract's account-root cascade (a grant on any of the owner's
 * accounts surfaces all of the owner's budget rules, recurrings,
 * loans, and the categories of the account's transactions) so
 * write checks match the read visibility the grantee already has.
 *
 * Bounded by `MAX_SCOPED_QUERY_ROWS` (the same cap the share
 * loader uses for `by_grantee_domain` scans).
 */
async function hasResourceGrant(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  resourceType: "account" | "category" | "store" | "budget",
  resourceId: string,
): Promise<boolean> {
  const grants = await listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN);
  return grants.some(
    (g) => g.resourceType === resourceType && g.resourceId === resourceId,
  );
}

async function hasAnyAccountGrantFromOwner(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  ownerId: Id<"users">,
): Promise<boolean> {
  const grants = await listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN);
  return grants.some(
    (g) => g.ownerId === ownerId && g.resourceType === "account",
  );
}

/**
 * Returns true if the user holds an active budget-root grant on
 * the given budget from the budget's owner. Mirrors the
 * budget-root cascade in `shareTraversal.resolveBudgetRootVisibleEntities`
 * (a grant on a budget surfaces the budget + its rules + their
 * categories to the grantee, write-enabled).
 */
export async function hasBudgetRootGrant(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  budgetId: Id<"finance_budgets">,
): Promise<boolean> {
  return await hasResourceGrant(ctx, userId, "budget", budgetId);
}
async function hasCategoryOrAncestorGrant(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  categoryId: Id<"finance_categories">,
): Promise<boolean> {
  const visited = new Set<string>();
  let currentId: Id<"finance_categories"> | undefined = categoryId;
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    if (await hasResourceGrant(ctx, userId, "category", currentId)) {
      return true;
    }
    const cat = await ctx.db.get(currentId);
    if (!cat) return false;
    const parentId = (cat.parentIds?.[0] ?? cat.parentId) as
      | Id<"finance_categories">
      | undefined;
    currentId = parentId;
  }
  return false;
}



export function isFinanceSplitStatus(value: unknown): value is FinanceSplitStatus {
  return value === "draft" || value === "final";
}

export function isDraftSplit(tx: { splitGroupId?: string; splitStatus?: FinanceSplitStatus }): boolean {
  return Boolean(tx.splitGroupId) && tx.splitStatus === "draft";
}

export function normalizeParticipants(
  participants?: { userId: Id<"users">; share: number }[],
): { userId: Id<"users">; share: number }[] | undefined {
  if (!participants || participants.length === 0) return undefined;
  return participants;
}

export async function validateParticipants(
  _ctx: QueryCtx | MutationCtx,
  participants: { userId: Id<"users">; share: number }[] | undefined,
  _amount: number,
): Promise<void> {
  if (!participants || participants.length === 0) return;
  throw new Error("participants ya no está soportado");
}

export function sanitizeTags(tags?: string[]): string[] | undefined {
  if (!tags) return undefined;
  const cleaned = tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function normalizeExternalRef(value?: string): string | undefined {
  if (!value) return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function coerceTransactionFromDoc(doc: Doc<"finance_transactions">): FinanceTransactionRow | null {
  if (!doc.accountId || !doc.kind || typeof doc.amount !== "number") return null;
  if (!TRANSACTION_KIND_SET.has(doc.kind)) return null;
  const amount = doc.amount;
  if (!(amount > 0)) return null;

  const splitStatusValue = isFinanceSplitStatus(doc.splitStatus) ? doc.splitStatus : undefined;

  return {
    _id: doc._id,
    dayKey: doc.dayKey,
    occurredAt: doc.occurredAt,
    deletedAt: doc.deletedAt,
    accountId: doc.accountId,
    ...(doc.name ? { name: doc.name } : {}),
    amount,
    kind: doc.kind as FinanceTransactionKind,
    ...(doc.categoryId ? { categoryId: doc.categoryId } : {}),
    ...(doc.toAccountId ? { toAccountId: doc.toAccountId } : {}),
    ...(doc.loanId ? { loanId: doc.loanId } : {}),
    ...(doc.savingId ? { savingId: doc.savingId as Id<"finance_savings"> } : {}),
    ...(doc.recurringId ? { recurringId: doc.recurringId } : {}),
    ...(doc.storeId ? { storeId: doc.storeId } : {}),
    ...(doc.splitGroupId ? { splitGroupId: doc.splitGroupId } : {}),
    ...(splitStatusValue ? { splitStatus: splitStatusValue } : {}),
    ...(doc.isSplit === true ? { isSplit: true as const } : {}),
    ...(typeof doc.externalRef === "string" ? { externalRef: doc.externalRef } : {}),
    ...(doc.tags ? { tags: doc.tags } : {}),
    ...(doc.participants ? { participants: doc.participants } : {}),
    ...(doc.receiptPath ? { receiptPath: doc.receiptPath } : {}),
    // Wall-clock time-of-day (HH:mm). Mirrors the schema field;
    // surfaced for the update handler so it can preserve the value
    // when the user edits a tx but leaves the time field blank.
    ...(doc.transactionTime ? { transactionTime: doc.transactionTime } : {}),
  };
}

export async function ensureCategory(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await requireOwnedCategory(ctx, userId, categoryId);
  return category;
}

export async function isLeafCategory(
  ctx: QueryCtx | MutationCtx,
  category: Doc<"finance_categories">,
  categoryId: Id<"finance_categories">,
): Promise<boolean> {
  const children = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId_isDeleted", (q) => q.eq("userId", category.userId).eq("isDeleted", false))
    .take(MAX_SCOPED_QUERY_ROWS);
  return children.filter((child) => child.parentIds?.includes(categoryId)).length === 0;
}

export function dayKeyToUtcMs(dayKey: string): number {
  return dayKeyToDate(dayKey).getTime();
}

export function dayKeyToDate(dayKey: string): Date {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) throw new Error("monthKey invalido");
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (month < 1 || month > 12) throw new Error("monthKey invalido");
  return { year, month };
}

export function getMonthRange(monthKey: string): { startMs: number; endMsExclusive: number } {
  const { year, month } = parseMonthKey(monthKey);
  return {
    startMs: Date.UTC(year, month - 1, 1, 0, 0, 0, 0),
    endMsExclusive: Date.UTC(year, month, 1, 0, 0, 0, 0),
  };
}

export function getDayRange(dayKey: string): { startMs: number; endMsExclusive: number } {
  const [year, month, day] = dayKey.split("-").map(Number);
  return {
    startMs: Date.UTC(year, month - 1, day, 0, 0, 0, 0),
    endMsExclusive: Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0),
  };
}

export async function listFinanceTransactionsInMonth(
  ctx: QueryCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
  monthKey: string,
  _existingSharedSnapshots?: SharedFinanceSnapshot[],
): Promise<ExpandedLine[]> {
  const { startMs, endMsExclusive } = getMonthRange(monthKey);
  return await loadAccessibleExpandedLinesInRange(
    ctx,
    userId,
    scopeToAccessMode(scopeArgs.scope),
    startMs,
    endMsExclusive,
  );
}

export async function listAllFinanceTransactions(
  ctx: QueryCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
): Promise<ExpandedLine[]> {
  const now = new Date();
  const startYear = now.getUTCFullYear() - 5;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);
  const endMsExclusive = Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
  return await loadAccessibleExpandedLinesInRange(
    ctx,
    userId,
    scopeToAccessMode(scopeArgs.scope),
    startMs,
    endMsExclusive,
  );
}

export async function listFinanceTransactionsInMonthUpTo(
  ctx: QueryCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
  monthKey: string,
  endMsExclusive: number,
): Promise<ExpandedLine[]> {
  const monthRange = getMonthRange(monthKey);
  const effectiveEnd = Math.min(monthRange.endMsExclusive, endMsExclusive);
  return await loadAccessibleExpandedLinesInRange(
    ctx,
    userId,
    scopeToAccessMode(scopeArgs.scope),
    monthRange.startMs,
    effectiveEnd,
  );
}

export async function listAllFinanceTransactionsUpTo(
  ctx: QueryCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
  endMsExclusive: number,
): Promise<ExpandedLine[]> {
  const endDate = new Date(endMsExclusive);
  const startYear = endDate.getUTCFullYear() - 5;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);
  return await loadAccessibleExpandedLinesInRange(
    ctx,
    userId,
    scopeToAccessMode(scopeArgs.scope),
    startMs,
    endMsExclusive,
  );
}

export function scopeToAccessMode(scope: ScopeArgs["scope"]): FinanceAccessMode {
  // "personal" = owned only. Everything else (all, plus the retired
  // group/shared literals) = owned + shared.
  return scope === "personal" ? "mine" : "all";
}

function msToUtcDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Load expanded transaction lines for an explicit set of accounts within a
 * [startMs, endMsExclusive) window. This is the SINGLE read path for both
 * owned and shared accounts — the account owner and every grantee run the
 * exact same query with the same bounds and ordering, so their views are
 * symmetric by construction.
 */
async function loadExpandedLinesForAccounts(
  ctx: QueryCtx,
  accountIds: Iterable<Id<"finance_accounts">>,
  startMs: number,
  endMsExclusive: number,
): Promise<ExpandedLine[]> {
  const ids = Array.from(accountIds);
  if (ids.length === 0) return [];

  // Widen the dayKey window by a day on each side so we never drop a row
  // whose dayKey and occurredAt straddle a UTC boundary; the strict
  // occurredAt filter below restores the exact window.
  const DAY_MS = 86_400_000;
  const startDayKey = msToUtcDayKey(startMs - DAY_MS);
  const endDayKey = msToUtcDayKey(endMsExclusive + DAY_MS);

  const perAccount = await Promise.all(
    ids.map((accountId) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_account_day", (q) =>
          q.eq("accountId", accountId).gte("dayKey", startDayKey).lte("dayKey", endDayKey),
        )
        .take(MAX_SCOPED_QUERY_ROWS),
    ),
  );

  const seen = new Set<string>();
  const rows: FinanceTransactionRow[] = [];
  for (const doc of perAccount.flat()) {
    if (seen.has(doc._id)) continue;
    seen.add(doc._id);
    if (doc.occurredAt < startMs || doc.occurredAt >= endMsExclusive) continue;
    const row = coerceTransactionFromDoc(doc);
    if (!row || row.deletedAt || isDraftSplit(row)) continue;
    rows.push(row);
  }

  if (rows.length === 0) return [];
  const itemsByParent = await batchLoadSplitItems(
    ctx,
    rows.filter((r) => r.isSplit).map((r) => r._id),
  );
  const lines = expandSplits(
    rows as unknown as ReadonlyArray<Doc<"finance_transactions">>,
    itemsByParent,
  );
  lines.sort((a, b) => {
    const byTime = b.occurredAt - a.occurredAt;
    if (byTime !== 0) return byTime;
    const ta = a.transactionTime ?? "";
    const tb = b.transactionTime ?? "";
    return tb.localeCompare(ta);
  });
  return lines.slice(0, MAX_LIST_TRANSACTIONS);
}

/**
 * Resolve the caller's accessible accounts (owned for "mine", owned +
 * shared for "all") and load their transactions in the given window.
 */
export async function loadAccessibleExpandedLinesInRange(
  ctx: QueryCtx,
  userId: Id<"users">,
  mode: FinanceAccessMode,
  startMs: number,
  endMsExclusive: number,
): Promise<ExpandedLine[]> {
  const access = await resolveFinanceAccess(ctx, userId, mode);
  return await loadExpandedLinesForAccounts(
    ctx,
    access.accountIds,
    startMs,
    endMsExclusive,
  );
}

type SharedTransactionFilter = {
  monthKey?: string;
  accountId?: Id<"finance_accounts">;
  categoryId?: Id<"finance_categories">;
  kind?: FinanceTransactionKind;
  splitGroupId?: string;
};

// Deprecated: shared transactions are now included directly by the
// accessible-account loaders (listAllFinanceTransactions /
// listFinanceTransactionsInMonth resolve owned + shared in one pass).
// Retained as a no-op shim while remaining call sites are migrated off it.
export async function listSharedFinanceTransactions(
  _ctx: QueryCtx,
  _userId: Id<"users">,
  _scopeArgs: ScopeArgs,
  _filter: SharedTransactionFilter,
  _existingSnapshots?: SharedFinanceSnapshot[],
): Promise<ExpandedLine[]> {
  return [];
}
