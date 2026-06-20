import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
    getScopedRows,
    matchesScope,
    normalizeScopeArgs,
    type ScopeArgs
} from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots } from "./sharedVisibility";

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
export type FinanceSplitStatus = "draft" | "final";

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
  if (!item || item.isDeleted) throw new Error("Elemento no encontrado");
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
  if (!account || account.isDeleted) throw new Error("Elemento no encontrado");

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

  throw new Error("Elemento no encontrado");
}

export async function requireOwnedCategory(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) throw new Error("Elemento no encontrado");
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
  if (!category || category.isDeleted) throw new Error("Elemento no encontrado");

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

  throw new Error("Elemento no encontrado");
}

export async function requireAccessibleStore(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  storeId: Id<"finance_stores">,
): Promise<Doc<"finance_stores">> {
  const store = await ctx.db.get(storeId);
  if (!store || store.isDeleted) throw new Error("Elemento no encontrado");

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

  throw new Error("Elemento no encontrado");
}

export async function requireOwnedLoan(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  loanId: Id<"finance_loans">,
): Promise<Doc<"finance_loans">> {
  const loan = await ctx.db.get(loanId);
  if (!loan || loan.isDeleted) throw new Error("Elemento no encontrado");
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
  if (!saving || saving.isDeleted) throw new Error("Elemento no encontrado");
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
  throw new Error("Elemento no encontrado");
}

/**
 * Write-side counterpart of `assertUserHasAccess`. Allows the row's
 * owner, group members, and any user with an active bilateral grant
 * on the root entity that was originally shared (an account or a
 * category) to mutate the row. Use this for finance write paths that
 * should be shared (budget rules, finance_goals). Pass the root
 * entity (the thing that was shared) via `rootEntityType` /
 * `rootEntityId`.
 */
export async function assertUserCanWrite<
  T extends { userId: Id<"users">; groupId?: Id<"finance_groups"> }
>(
  ctx: QueryCtx | MutationCtx,
  row: T,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  rootEntityType: "account" | "category",
  rootEntityId: string,
): Promise<T> {
  if (row.userId === userId) return row;
  if (row.groupId && userGroupIds.includes(row.groupId)) return row;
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
  throw new Error("Elemento no encontrado");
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
): Promise<FinanceTransactionRow[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  if (normalizedScope.scope === "shared") {
    return await listSharedFinanceTransactions(ctx, userId, scopeArgs, { monthKey });
  }

  const sharedTxs = await listSharedFinanceTransactions(ctx, userId, scopeArgs, { monthKey });

  const { startMs, endMsExclusive } = getMonthRange(monthKey);
  const docs = await getScopedRows(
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

  const ownedRows = docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc))
    .map(({ deletedAt: _deletedAt, ...rest }) => rest);

  const seen = new Set<string>();
  return [...ownedRows, ...sharedTxs].filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

export async function listAllFinanceTransactions(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<FinanceTransactionRow[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  if (normalizedScope.scope === "shared") {
    return await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});
  }

  const sharedTxs = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});

  const now = new Date();
  const startYear = now.getUTCFullYear() - 5;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);
  const endMsExclusive = Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
  const docs = await getScopedRows(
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

  const ownedRows = docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc))
    .map(({ deletedAt: _deletedAt, ...rest }) => rest);

  const seen = new Set<string>();
  return [...ownedRows, ...sharedTxs].filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

export async function listFinanceTransactionsInMonthUpTo(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  monthKey: string,
  endMsExclusive: number,
): Promise<FinanceTransactionRow[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  if (normalizedScope.scope === "shared") {
    return await listSharedFinanceTransactions(ctx, userId, scopeArgs, { monthKey });
  }

  const sharedTxs = await listSharedFinanceTransactions(ctx, userId, scopeArgs, { monthKey });

  const monthRange = getMonthRange(monthKey);
  const effectiveEnd = Math.min(monthRange.endMsExclusive, endMsExclusive);

  const docs = await getScopedRows(
    ctx, userId, userGroupIds, scopeArgs,
    () =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_user_time", (q) =>
          q.eq("userId", userId).gte("occurredAt", monthRange.startMs).lt("occurredAt", effectiveEnd))
        .take(MAX_SCOPED_QUERY_ROWS),
    (groupId) =>
      ctx.db
        .query("finance_transactions")
        .withIndex("by_group_time", (q) =>
          q.eq("groupId", groupId).gte("occurredAt", monthRange.startMs).lt("occurredAt", effectiveEnd))
        .take(MAX_SCOPED_QUERY_ROWS),
  );

  const ownedRows = docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc))
    .map(({ deletedAt: _deletedAt, ...rest }) => rest);

  const seen = new Set<string>();
  return [...ownedRows, ...sharedTxs].filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

export async function listAllFinanceTransactionsUpTo(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  endMsExclusive: number,
): Promise<FinanceTransactionRow[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  if (normalizedScope.scope === "shared") {
    return await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});
  }

  const sharedTxs = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {});

  const endDate = new Date(endMsExclusive);
  const startYear = endDate.getUTCFullYear() - 5;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);

  const docs = await getScopedRows(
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

  const ownedRows = docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc))
    .map(({ deletedAt: _deletedAt, ...rest }) => rest);

  const seen = new Set<string>();
  return [...ownedRows, ...sharedTxs].filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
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
): Promise<FinanceTransactionRow[]> {
  const snapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizeScopeArgs(scopeArgs));
  const rows = collectSharedDocs(snapshots, (snapshot) => snapshot.transactions)
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => !isDraftSplit(doc));

  let filtered = rows;

  if (filter.accountId) {
    filtered = filtered.filter((row) => row.accountId === filter.accountId || row.toAccountId === filter.accountId);
  }

  if (filter.categoryId) {
    filtered = filtered.filter((row) => row.categoryId === filter.categoryId);
  }

  if (filter.kind) {
    filtered = filtered.filter((row) => row.kind === filter.kind);
  }

  if (filter.splitGroupId) {
    filtered = filtered.filter((row) => row.splitGroupId === filter.splitGroupId);
  }

  if (filter.monthKey) {
    const { startMs, endMsExclusive } = getMonthRange(filter.monthKey);
    filtered = filtered.filter((row) => row.occurredAt >= startMs && row.occurredAt < endMsExclusive);
  }

  filtered.sort((a, b) => b.occurredAt - a.occurredAt);
  return filtered.slice(0, MAX_LIST_TRANSACTIONS).map(({ deletedAt: _deletedAt, ...rest }) => rest);
}
