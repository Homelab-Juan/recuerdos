import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
    getScopedRows,
    matchesScope,
    normalizeScopeArgs,
    type ScopeArgs
} from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots, loadSharedTransactionDocs, type SharedFinanceSnapshot } from "./sharedVisibility";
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
  groupId?: Id<"finance_groups">;
  deletedAt?: number;
};

export async function requireOwnedItem(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  itemId: Id<"finance_accounts">,
): Promise<Doc<"finance_accounts">> {
  const item = await ctx.db.get(itemId);
  if (!item || item.isDeleted) throw new ConvexError({ code: "not_found" });
  assertUserHasAccess(item, userId, userGroupIds);
  return item;
}

export async function requireOwnedAccount(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  accountId: Id<"finance_accounts">,
): Promise<Doc<"finance_accounts">> {
  return await requireOwnedItem(ctx, userId, userGroupIds, accountId);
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
  userGroupIds: Id<"finance_groups">[],
  accountId: Id<"finance_accounts">,
): Promise<SharedAccountAccess> {
  const account = await ctx.db.get(accountId);
  if (!account || account.isDeleted) throw new ConvexError({ code: "not_found" });

  if (account.userId === userId) {
    return { account, isShared: false, ownerId: userId };
  }

  if (account.groupId && userGroupIds.includes(account.groupId)) {
    return { account, isShared: false, ownerId: account.userId };
  }

  const grant = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_entity", (q) =>
      q.eq("granteeId", userId)
        .eq("root.domainId", "finance")
        .eq("root.entityType", "account")
        .eq("root.entityId", accountId),
    )
    .take(1);

  if (grant.length > 0 && grant[0].isActive && !grant[0].revokedAt) {
    return { account, isShared: true, ownerId: account.userId };
  }

  throw new ConvexError({ code: "not_found" });
}

export async function requireOwnedCategory(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) throw new ConvexError({ code: "not_found" });
  assertUserHasAccess(category, userId, userGroupIds);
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
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<SharedCategoryAccess> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) throw new ConvexError({ code: "not_found" });

  if (category.userId === userId) {
    return { category, isShared: false, ownerId: userId };
  }

  if (category.groupId && userGroupIds.includes(category.groupId)) {
    return { category, isShared: false, ownerId: category.userId };
  }

  const grant = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_entity", (q) =>
      q.eq("granteeId", userId)
        .eq("root.domainId", "finance")
        .eq("root.entityType", "category")
        .eq("root.entityId", categoryId),
    )
    .take(1);

  if (grant.length > 0 && grant[0].isActive && !grant[0].revokedAt) {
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
  userGroupIds: Id<"finance_groups">[],
  storeId: Id<"finance_stores">,
): Promise<Doc<"finance_stores">> {
  const store = await ctx.db.get(storeId);
  if (!store || store.isDeleted) throw new ConvexError({ code: "not_found" });

  if (store.userId === userId) {
    return store;
  }

  if (store.groupId && userGroupIds.includes(store.groupId)) {
    return store;
  }

  // Bilateral share: the owner of the store explicitly granted access
  // to this user via the social share grants table.
  const grant = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_entity", (q) =>
      q.eq("granteeId", userId)
        .eq("root.domainId", "finance")
        .eq("root.entityType", "store")
        .eq("root.entityId", storeId),
    )
    .take(1);

  if (grant.length > 0 && grant[0].isActive && !grant[0].revokedAt) {
    return store;
  }

  throw new ConvexError({ code: "not_found" });
}

export async function requireOwnedLoan(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  loanId: Id<"finance_loans">,
): Promise<Doc<"finance_loans">> {
  const loan = await ctx.db.get(loanId);
  if (!loan || loan.isDeleted) throw new ConvexError({ code: "not_found" });
  assertUserHasAccess(loan, userId, userGroupIds);
  return loan;
}

export async function requireOwnedSaving(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  savingId: Id<"finance_savings">,
): Promise<Doc<"finance_savings">> {
  const saving = await ctx.db.get(savingId);
  if (!saving || saving.isDeleted) throw new ConvexError({ code: "not_found" });
  assertUserHasAccess(saving, userId, userGroupIds);
  return saving;
}

export function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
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
  T extends { userId: Id<"users">; groupId?: Id<"finance_groups"> }
>(
  ctx: QueryCtx | MutationCtx,
  row: T,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  rootEntityType: "account" | "category" | "budget",
  rootEntityId: string,
): Promise<T> {
  if (row.userId === userId) return row;
  if (row.groupId && userGroupIds.includes(row.groupId)) return row;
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
    const grants = await ctx.db
      .query("social_share_grants")
      .withIndex("by_grantee_entity", (q) =>
        q.eq("granteeId", userId)
          .eq("root.domainId", "finance")
          .eq("root.entityType", "budget")
          .eq("root.entityId", rootEntityId),
      )
      .take(1);
    if (grants.length > 0 && grants[0].isActive && !grants[0].revokedAt) {
      return row;
    }
    throw new ConvexError({ code: "not_found" });
  }
  const grants = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_entity", (q) =>
      q.eq("granteeId", userId)
        .eq("root.domainId", "finance")
        .eq("root.entityType", rootEntityType)
        .eq("root.entityId", rootEntityId),
    )
    .take(1);
  if (grants.length > 0 && grants[0].isActive && !grants[0].revokedAt) return row;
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
async function hasAnyAccountGrantFromOwner(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  ownerId: Id<"users">,
): Promise<boolean> {
  const rows = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_domain", (q) =>
      q.eq("granteeId", userId).eq("root.domainId", "finance"),
    )
    .take(MAX_SCOPED_QUERY_ROWS);
  for (const g of rows) {
    if (!g.isActive || g.revokedAt) continue;
    if (g.ownerId !== ownerId) continue;
    if (g.root.entityType === "account") return true;
  }
  return false;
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
  const rows = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_entity", (q) =>
      q.eq("granteeId", userId)
        .eq("root.domainId", "finance")
        .eq("root.entityType", "budget")
        .eq("root.entityId", budgetId),
    )
    .take(1);
  if (rows.length === 0) return false;
  const g = rows[0];
  return g.isActive && !g.revokedAt;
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
    const grants = await ctx.db
      .query("social_share_grants")
      .withIndex("by_grantee_entity", (q) =>
        q.eq("granteeId", userId)
          .eq("root.domainId", "finance")
          .eq("root.entityType", "category")
          .eq("root.entityId", currentId!),
      )
      .take(1);
    if (grants.length > 0 && grants[0].isActive && !grants[0].revokedAt) {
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

export function assertSameScope(
  entityLabel: string,
  expectedGroupId: Id<"finance_groups"> | undefined,
  actualGroupId: Id<"finance_groups"> | undefined,
): void {
  if (expectedGroupId === actualGroupId) return;
  throw new Error(`${entityLabel} debe pertenecer al mismo scope`);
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
  ctx: QueryCtx | MutationCtx,
  participants: { userId: Id<"users">; share: number }[] | undefined,
  amount: number,
  group: Doc<"finance_groups"> | null,
): Promise<void> {
  if (!participants || participants.length === 0) return;
  if (!group) throw new Error("participants solo se permite en movimientos de grupo");

  const memberSet = await getGroupMemberIds(ctx, group._id);
  memberSet.add(group.ownerId);
  let shareTotal = 0;
  for (const participant of participants) {
    if (!Number.isFinite(participant.share)) throw new Error("participants.share invalido");
    if (participant.share <= 0) throw new Error("participants.share debe ser mayor que cero");
    if (!memberSet.has(participant.userId)) throw new Error("Todos los participants deben pertenecer al grupo");
    shareTotal += participant.share;
  }
  if (Math.abs(shareTotal - amount) >= AMOUNT_TOLERANCE) {
    throw new Error("La suma de participants.share debe ser igual al importe");
  }
}

export async function getGroupMemberIds(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"finance_groups">,
): Promise<Set<Id<"users">>> {
  const rows = await listGroupMembers(ctx, groupId);
  return new Set(rows.map((row) => row.userId));
}

export async function listGroupMembers(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"finance_groups">,
): Promise<Doc<"finance_group_members">[]> {
  return await ctx.db
    .query("finance_group_members")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .take(MAX_SCOPED_QUERY_ROWS);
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
    ...(doc.groupId ? { groupId: doc.groupId } : {}),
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
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await requireOwnedCategory(ctx, userId, userGroupIds, categoryId);
  return category;
}

export async function isLeafCategory(
  ctx: QueryCtx | MutationCtx,
  category: Doc<"finance_categories">,
  categoryId: Id<"finance_categories">,
): Promise<boolean> {
  const children = category.groupId
    ? await ctx.db
        .query("finance_categories")
        .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", category.groupId).eq("isDeleted", false))
        .take(MAX_SCOPED_QUERY_ROWS)
    : await ctx.db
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
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  monthKey: string,
  existingSharedSnapshots?: SharedFinanceSnapshot[],
): Promise<ExpandedLine[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  if (normalizedScope.scope === "shared") {
    return await listSharedFinanceTransactions(ctx, userId, scopeArgs, { monthKey }, existingSharedSnapshots);
  }

  const { startMs, endMsExclusive } = getMonthRange(monthKey);
  const [ownedLines, sharedLines] = await Promise.all([
    loadOwnedExpandedLinesInRange(ctx, userId, userGroupIds, normalizedScope, startMs, endMsExclusive),
    listSharedFinanceTransactions(ctx, userId, scopeArgs, { monthKey }, existingSharedSnapshots),
  ]);
  return mergeAndDedupeLines(ownedLines, sharedLines);
}

export async function listAllFinanceTransactions(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<ExpandedLine[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  const now = new Date();
  const startYear = now.getUTCFullYear() - 5;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);
  const endMsExclusive = Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);

  if (normalizedScope.scope === "shared") {
    const lines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});
    return lines.filter((line) => line.occurredAt >= startMs && line.occurredAt < endMsExclusive);
  }

  const [ownedLines, sharedLines] = await Promise.all([
    loadOwnedExpandedLinesInRange(ctx, userId, userGroupIds, normalizedScope, startMs, endMsExclusive),
    listSharedFinanceTransactions(ctx, userId, scopeArgs, {}),
  ]);
  const merged = mergeAndDedupeLines(ownedLines, sharedLines);
  return merged.filter((line) => line.occurredAt >= startMs && line.occurredAt < endMsExclusive);
}

export async function listFinanceTransactionsInMonthUpTo(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  monthKey: string,
  endMsExclusive: number,
): Promise<ExpandedLine[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  const monthRange = getMonthRange(monthKey);
  const effectiveEnd = Math.min(monthRange.endMsExclusive, endMsExclusive);

  if (normalizedScope.scope === "shared") {
    const lines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, { monthKey });
    return lines.filter((line) => line.occurredAt < effectiveEnd);
  }

  const [ownedLines, sharedLines] = await Promise.all([
    loadOwnedExpandedLinesInRange(ctx, userId, userGroupIds, normalizedScope, monthRange.startMs, effectiveEnd),
    listSharedFinanceTransactions(ctx, userId, scopeArgs, { monthKey }),
  ]);
  const merged = mergeAndDedupeLines(ownedLines, sharedLines);
  return merged.filter((line) => line.occurredAt < effectiveEnd);
}

export async function listAllFinanceTransactionsUpTo(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  endMsExclusive: number,
): Promise<ExpandedLine[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  const endDate = new Date(endMsExclusive);
  const startYear = endDate.getUTCFullYear() - 5;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);

  if (normalizedScope.scope === "shared") {
    const lines = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});
    return lines.filter((line) => line.occurredAt >= startMs && line.occurredAt < endMsExclusive);
  }

  const [ownedLines, sharedLines] = await Promise.all([
    loadOwnedExpandedLinesInRange(ctx, userId, userGroupIds, normalizedScope, startMs, endMsExclusive),
    listSharedFinanceTransactions(ctx, userId, scopeArgs, {}),
  ]);
  const merged = mergeAndDedupeLines(ownedLines, sharedLines);
  return merged.filter((line) => line.occurredAt >= startMs && line.occurredAt < endMsExclusive);
}

async function loadOwnedExpandedLinesInRange(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  normalizedScope: ReturnType<typeof normalizeScopeArgs>,
  startMs: number,
  endMsExclusive: number,
): Promise<ExpandedLine[]> {
  const docs = await getScopedRows(
    ctx, userId, userGroupIds, normalizedScope,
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

  // For non-group scopes, also include cross-user transactions on the
  // user's personal accounts (accounts without a group). These are
  // transactions created by another user on an account this user owns,
  // which the by_user_time index misses because userId !== account owner.
  if (normalizedScope.scope !== "group") {
    const accounts = await ctx.db
      .query("finance_accounts")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS);
    const personalAccounts = accounts.filter((a) => !a.groupId);
    if (personalAccounts.length > 0) {
      const accountTxs = await Promise.all(
        personalAccounts.map((acc) =>
          ctx.db
            .query("finance_transactions")
            .withIndex("by_account_day", (q) => q.eq("accountId", acc._id))
            .take(MAX_SCOPED_QUERY_ROWS),
        ),
      );
      const seen = new Set(docs.map((d) => d._id));
      for (const tx of accountTxs.flat()) {
        if (seen.has(tx._id)) continue;
        if (tx.occurredAt >= startMs && tx.occurredAt < endMsExclusive) {
          seen.add(tx._id);
          docs.push(tx);
        }
      }
    }
  }

  const ownedRows = docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc));

  if (ownedRows.length === 0) return [];
  const itemsByParent = await batchLoadSplitItems(ctx, ownedRows.filter((r) => r.isSplit).map((r) => r._id));
  return expandSplits(
    ownedRows as unknown as ReadonlyArray<Doc<"finance_transactions">>,
    itemsByParent,
  );
}

function mergeAndDedupeLines(
  owned: ExpandedLine[],
  shared: ExpandedLine[],
): ExpandedLine[] {
  if (owned.length === 0) return shared;
  if (shared.length === 0) return owned;
  const seen = new Set<string>();
  const merged: ExpandedLine[] = [];
  for (const line of [...owned, ...shared]) {
    if (seen.has(line.id)) continue;
    seen.add(line.id);
    merged.push(line);
  }
  return merged;
}

type SharedTransactionFilter = {
  monthKey?: string;
  accountId?: Id<"finance_accounts">;
  categoryId?: Id<"finance_categories">;
  kind?: FinanceTransactionKind;
  splitGroupId?: string;
};

export async function listSharedFinanceTransactions(
  ctx: QueryCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
  filter: SharedTransactionFilter,
  existingSnapshots?: SharedFinanceSnapshot[],
): Promise<ExpandedLine[]> {
  // When snapshots are already available (e.g. from a parent caller),
  // extract transactions the normal way. Otherwise use the focused
  // loadSharedTransactionDocs which skips loading non-transaction
  // entity types (categories, loans, recurring, stores, rules, goals).
  const rawDocs = existingSnapshots
    ? collectSharedDocs(existingSnapshots, (snapshot) => snapshot.transactions)
    : await loadSharedTransactionDocs(ctx, userId, normalizeScopeArgs(scopeArgs));
  const rows = rawDocs.map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => !isDraftSplit(doc));

  // Filter `accountId` / `splitGroupId` on the parent rows before
  // expansion; a parent that doesn't match is dropped. `categoryId` and
  // `kind` are checked after expansion so a split parent whose children
  // match the filter still appears.
  let prefiltered = rows;

  if (filter.accountId) {
    prefiltered = prefiltered.filter(
      (row) => row.accountId === filter.accountId || row.toAccountId === filter.accountId,
    );
  }

  if (filter.splitGroupId) {
    prefiltered = prefiltered.filter((row) => row.splitGroupId === filter.splitGroupId);
  }

  if (filter.monthKey) {
    const { startMs, endMsExclusive } = getMonthRange(filter.monthKey);
    prefiltered = prefiltered.filter(
      (row) => row.occurredAt >= startMs && row.occurredAt < endMsExclusive,
    );
  }

  // Dedupe by parentId and expand.
  const seen = new Set<string>();
  const deduped: FinanceTransactionRow[] = [];
  for (const row of prefiltered) {
    if (seen.has(row._id)) continue;
    seen.add(row._id);
    deduped.push(row);
  }
  if (deduped.length === 0) return [];

  const itemsByParent = await batchLoadSplitItems(ctx, deduped.filter((r) => r.isSplit).map((r) => r._id));
  let lines = expandSplits(
    deduped as unknown as ReadonlyArray<Doc<"finance_transactions">>,
    itemsByParent,
  );

  if (filter.categoryId) {
    lines = lines.filter((line) => line.categoryId === filter.categoryId);
  }
  if (filter.kind) {
    lines = lines.filter((line) => line.kind === filter.kind);
  }

  lines.sort((a, b) => {
    const byTime = b.occurredAt - a.occurredAt;
    if (byTime !== 0) return byTime;
    const ta = a.transactionTime ?? '';
    const tb = b.transactionTime ?? '';
    return tb.localeCompare(ta);
  });
  return lines.slice(0, MAX_LIST_TRANSACTIONS);
}
