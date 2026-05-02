import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
  getScopedRows,
  matchesScope,
  normalizeScopeArgs,
  requireGroupMembership,
  type FinanceScope,
  type ScopeArgs,
} from "./scope";
import { ensureDayKey } from "../shared/dateUtils";
import { readCategoryData } from "./categories";

const FINANCE_TRACKER_TYPES = {
  transaction: "finance_transaction",
  account: "finance_account",
  category: "finance_category",
  loan: "finance_loan",
  saving: "finance_saving",
} as const;

const TRANSACTION_KINDS = ["income", "expense", "transfer", "loan_payment", "saving"] as const;
const TRANSACTION_KIND_SET = new Set<string>(TRANSACTION_KINDS);
const MAX_SCOPED_QUERY_ROWS = 300;
const MAX_LIST_TRANSACTIONS = 300;
const AMOUNT_TOLERANCE = 0.01;

type FinanceTransactionKind = (typeof TRANSACTION_KINDS)[number];
type FinanceSplitStatus = "draft" | "final";
type FinanceCategoryType = "income" | "expense" | "saving" | "loan";

export type FinanceTransactionData = {
  accountId: Id<"trackerItems">;
  amount: number;
  categoryId: Id<"trackerItems">;
  kind: FinanceTransactionKind;
  toAccountId?: Id<"trackerItems">;
  loanId?: Id<"trackerItems">;
  savingId?: Id<"trackerItems">;
  splitGroupId?: string;
  splitStatus?: FinanceSplitStatus;
  externalRef?: string;
  participants?: {
    userId: Id<"users">;
    share: number;
  }[];
  tags?: string[];
  receiptPath?: string;
};

async function getTrackerByType(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  type: string,
): Promise<Doc<"userTrackers"> | null> {
  return await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .unique();
}

async function getUserGroupIds(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Id<"finance_groups">[]> {
  const [owned, membershipRows] = await Promise.all([
    ctx.db
      .query("finance_groups")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
    ctx.db
      .query("finance_group_members")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
  ]);

  const ids = new Set<Id<"finance_groups">>();
  for (const g of owned) ids.add(g._id);
  for (const row of membershipRows) ids.add(row.groupId);
  return Array.from(ids);
}

async function requireOwnedItem(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  itemId: Id<"trackerItems">,
  expectedType?: string,
): Promise<Doc<"trackerItems">> {
  const item = await ctx.db.get(itemId);
  if (!item || item.deletedAt) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(item, userId, userGroupIds);
  if (expectedType && item.trackerType !== expectedType) {
    throw new Error("Tipo de elemento invalido");
  }
  return item;
}

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new Error("Elemento no encontrado");
}

function assertSameScope(
  entityLabel: string,
  expectedGroupId: Id<"finance_groups"> | undefined,
  actualGroupId: Id<"finance_groups"> | undefined,
): void {
  if (expectedGroupId === actualGroupId) return;
  throw new Error(`${entityLabel} debe pertenecer al mismo scope`);
}

function assertTransactionCategoryCompatibility(kind: FinanceTransactionKind, categoryType: FinanceCategoryType): void {
  const KIND_TO_CATEGORY_TYPE: Record<FinanceTransactionKind, FinanceCategoryType | null> = {
    income: "income",
    expense: "expense",
    saving: "saving",
    loan_payment: "loan",
    transfer: null,
  };
  const expectedCategoryType = KIND_TO_CATEGORY_TYPE[kind];
  if (expectedCategoryType === null) return;
  if (categoryType !== expectedCategoryType) {
    throw new Error("Categoria incompatible con el tipo de transaccion");
  }
}

function isFinanceSplitStatus(value: unknown): value is FinanceSplitStatus {
  return value === "draft" || value === "final";
}

function isDraftSplit(tx: { splitGroupId?: string; splitStatus?: FinanceSplitStatus }): boolean {
  return Boolean(tx.splitGroupId) && tx.splitStatus === "draft";
}

function normalizeParticipants(
  participants?: { userId: Id<"users">; share: number }[],
): { userId: Id<"users">; share: number }[] | undefined {
  if (!participants || participants.length === 0) return undefined;
  return participants;
}

async function validateParticipants(
  ctx: QueryCtx | MutationCtx,
  participants: { userId: Id<"users">; share: number }[] | undefined,
  amount: number,
  group: Doc<"finance_groups"> | null,
): Promise<void> {
  if (!participants || participants.length === 0) return;
  if (!group) {
    throw new Error("participants solo se permite en transacciones de grupo");
  }

  const memberSet = await getGroupMemberIds(ctx, group._id);
  memberSet.add(group.ownerId);
  let shareTotal = 0;
  for (const participant of participants) {
    if (!Number.isFinite(participant.share)) {
      throw new Error("participants.share invalido");
    }
    if (participant.share <= 0) {
      throw new Error("participants.share debe ser mayor que cero");
    }
    if (!memberSet.has(participant.userId)) {
      throw new Error("Todos los participants deben pertenecer al grupo");
    }
    shareTotal += participant.share;
  }
  if (Math.abs(shareTotal - amount) >= AMOUNT_TOLERANCE) {
    throw new Error("La suma de participants.share debe ser igual al importe");
  }
}

async function getGroupMemberIds(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"finance_groups">,
): Promise<Set<Id<"users">>> {
  const rows = await listGroupMembers(ctx, groupId);
  return new Set(rows.map((row) => row.userId));
}

async function listGroupMembers(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"finance_groups">,
): Promise<Doc<"finance_group_members">[]> {
  return await ctx.db
    .query("finance_group_members")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .take(MAX_SCOPED_QUERY_ROWS);
}

function sanitizeTags(tags?: string[]): string[] | undefined {
  if (!tags) return undefined;
  const cleaned = tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeExternalRef(value?: string): string | undefined {
  if (!value) return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function coerceTransactionFromDoc(doc: Doc<"trackerEvents">): (FinanceTransactionData & {
  _id: Id<"trackerEvents">;
  dayKey: string;
  occurredAt: number;
  groupId?: Id<"finance_groups">;
  deletedAt?: number;
}) | null {
  if (doc.trackerType !== FINANCE_TRACKER_TYPES.transaction) return null;
  if (!doc.accountId || !doc.categoryId || !doc.transactionKind || typeof doc.amount !== "number") return null;
  if (!TRANSACTION_KIND_SET.has(doc.transactionKind)) return null;

  const amount = doc.amount;
  if (!(amount > 0)) return null;

  const dataObj = doc.data && typeof doc.data === "object" ? (doc.data as Record<string, unknown>) : null;
  const splitStatusValue =
    isFinanceSplitStatus(doc.splitStatus)
      ? doc.splitStatus
      : dataObj && isFinanceSplitStatus(dataObj.splitStatus)
        ? dataObj.splitStatus
        : undefined;

  const base: FinanceTransactionData & {
    _id: Id<"trackerEvents">;
    dayKey: string;
    occurredAt: number;
    groupId?: Id<"finance_groups">;
    deletedAt?: number;
  } = {
    _id: doc._id,
    dayKey: doc.dayKey,
    occurredAt: doc.occurredAt,
    ...(doc.groupId ? { groupId: doc.groupId } : {}),
    deletedAt: doc.deletedAt,
    accountId: doc.accountId,
    amount,
    categoryId: doc.categoryId,
    kind: doc.transactionKind as FinanceTransactionKind,
    ...(doc.toAccountId ? { toAccountId: doc.toAccountId } : {}),
    ...(doc.loanId ? { loanId: doc.loanId } : {}),
    ...(doc.savingId ? { savingId: doc.savingId } : {}),
    ...(doc.splitGroupId ? { splitGroupId: doc.splitGroupId } : {}),
    ...(splitStatusValue ? { splitStatus: splitStatusValue } : {}),
    ...(typeof doc.externalRef === "string"
      ? { externalRef: doc.externalRef }
      : dataObj && typeof dataObj.externalRef === "string"
        ? { externalRef: dataObj.externalRef }
        : {}),
    ...(doc.tags ? { tags: doc.tags } : {}),
    ...(dataObj && Array.isArray(dataObj.participants)
      ? {
          participants: dataObj.participants as {
            userId: Id<"users">;
            share: number;
          }[],
        }
      : {}),
    ...(dataObj && "receiptPath" in dataObj
      ? { receiptPath: dataObj.receiptPath as string | undefined }
      : {}),
  };

  return base;
}

async function ensureCategoryLeaf(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"trackerItems">,
): Promise<Doc<"trackerItems">> {
  const category = await requireOwnedItem(ctx, userId, userGroupIds, categoryId, FINANCE_TRACKER_TYPES.category);
  const leaf = await isLeafCategory(ctx, category, categoryId);
  if (!leaf) {
    throw new Error("Solo se pueden usar categorias hoja en transacciones");
  }
  return category;
}

async function isLeafCategory(
  ctx: QueryCtx | MutationCtx,
  category: Doc<"trackerItems">,
  categoryId: Id<"trackerItems">,
): Promise<boolean> {
  const children = category.groupId
    ? await ctx.db
        .query("trackerItems")
        .withIndex("by_group_parent", (q) => q.eq("groupId", category.groupId).eq("parentId", categoryId))
        .take(1)
    : await ctx.db
        .query("trackerItems")
        .withIndex("by_user_parent", (q) => q.eq("userId", category.userId).eq("parentId", categoryId))
        .take(1);

  return children.filter((child) => !child.deletedAt && child.trackerType === FINANCE_TRACKER_TYPES.category).length === 0;
}

function dayKeyToUtcMs(dayKey: string): number {
  return dayKeyToDate(dayKey).getTime();
}

function dayKeyToDate(dayKey: string): Date {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error("monthKey invalido");
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (month < 1 || month > 12) {
    throw new Error("monthKey invalido");
  }

  return { year, month };
}

function getMonthRange(monthKey: string): { startMs: number; endMsExclusive: number } {
  const { year, month } = parseMonthKey(monthKey);
  return {
    startMs: Date.UTC(year, month - 1, 1, 0, 0, 0, 0),
    endMsExclusive: Date.UTC(year, month, 1, 0, 0, 0, 0),
  };
}

export async function listFinanceTransactionsInMonth(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  monthKey: string,
): Promise<(FinanceTransactionData & { _id: Id<"trackerEvents">; occurredAt: number; dayKey: string; groupId?: Id<"finance_groups"> })[]> {
  const { startMs, endMsExclusive } = getMonthRange(monthKey);
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
  const docs = await getScopedRows(
    ctx,
    userId,
    userGroupIds,
    scopeArgs,
    () =>
      tracker
        ? ctx.db
            .query("trackerEvents")
            .withIndex("by_user_tracker_time", (q) =>
              q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
            )
            .take(MAX_SCOPED_QUERY_ROWS)
        : Promise.resolve([] as Doc<"trackerEvents">[]),
    (groupId) =>
      ctx.db
        .query("trackerEvents")
        .withIndex("by_group_tracker_time", (q) =>
          q
            .eq("groupId", groupId)
            .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
            .gte("occurredAt", startMs)
            .lt("occurredAt", endMsExclusive),
        )
        .take(MAX_SCOPED_QUERY_ROWS),
  );

  return docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc))
    .map(({ deletedAt: _deletedAt, ...rest }) => rest);
}

export async function listAllFinanceTransactions(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<(FinanceTransactionData & { _id: Id<"trackerEvents">; occurredAt: number; dayKey: string; groupId?: Id<"finance_groups"> })[]> {
  const now = new Date();
  const startYear = now.getUTCFullYear() - 5;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);
  const endMsExclusive = Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
  const docs = await getScopedRows(
    ctx,
    userId,
    userGroupIds,
    scopeArgs,
    () =>
      tracker
        ? ctx.db
            .query("trackerEvents")
            .withIndex("by_user_tracker_time", (q) =>
              q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
            )
            .take(MAX_SCOPED_QUERY_ROWS)
        : Promise.resolve([] as Doc<"trackerEvents">[]),
    (groupId) =>
      ctx.db
        .query("trackerEvents")
        .withIndex("by_group_tracker_time", (q) =>
          q
            .eq("groupId", groupId)
            .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
            .gte("occurredAt", startMs)
            .lt("occurredAt", endMsExclusive),
        )
        .take(MAX_SCOPED_QUERY_ROWS),
  );

  return docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc))
    .map(({ deletedAt: _deletedAt, ...rest }) => rest);
}

export const createTransaction = mutation({
  args: {
    dayKey: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    occurredAt: v.optional(v.number()),
    accountId: v.id("trackerItems"),
    amount: v.number(),
    categoryId: v.id("trackerItems"),
    kind: v.union(
      v.literal("income"),
      v.literal("expense"),
      v.literal("transfer"),
      v.literal("loan_payment"),
      v.literal("saving"),
    ),
    toAccountId: v.optional(v.id("trackerItems")),
    loanId: v.optional(v.id("trackerItems")),
    savingId: v.optional(v.id("trackerItems")),
    splitGroupId: v.optional(v.string()),
    splitExpectedTotal: v.optional(v.number()),
    splitFinalize: v.optional(v.boolean()),
    participants: v.optional(v.array(v.object({ userId: v.id("users"), share: v.number() }))),
    externalRef: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.string()),
    source: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeGroup = args.groupId
      ? await requireGroupMembership(ctx, userId, args.groupId, userGroupIds)
      : null;
    if (!TRANSACTION_KIND_SET.has(args.kind)) throw new Error("Tipo de transaccion invalido");
    ensureDayKey(args.dayKey);
    if (!(args.amount > 0)) throw new Error("El importe debe ser mayor que cero");
    const normalizedParticipants = normalizeParticipants(args.participants);
    await validateParticipants(ctx, normalizedParticipants, args.amount, scopeGroup);

    const account = await requireOwnedItem(ctx, userId, userGroupIds, args.accountId, FINANCE_TRACKER_TYPES.account);
    assertSameScope("La cuenta", args.groupId, account.groupId);
    const category = await ensureCategoryLeaf(ctx, userId, userGroupIds, args.categoryId);
    assertSameScope("La categoria", args.groupId, category.groupId);
  const categoryData = readCategoryData(category);
  assertTransactionCategoryCompatibility(args.kind, categoryData.type);

    if (args.kind === "transfer") {
      if (!args.toAccountId) throw new Error("Las transferencias requieren toAccountId");
      if (args.toAccountId === args.accountId) throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      if (args.splitGroupId) {
        throw new Error("Las transferencias no pueden pertenecer a un splitGroupId");
      }
      const toAccount = await requireOwnedItem(ctx, userId, userGroupIds, args.toAccountId, FINANCE_TRACKER_TYPES.account);
      assertSameScope("La cuenta destino", args.groupId, toAccount.groupId);
    }

    if (args.kind === "loan_payment") {
      if (!args.loanId) throw new Error("Los pagos de prestamo requieren loanId");
      const loan = await requireOwnedItem(ctx, userId, userGroupIds, args.loanId, FINANCE_TRACKER_TYPES.loan);
      assertSameScope("El prestamo", args.groupId, loan.groupId);
    }

    if (args.kind === "saving") {
      if (!args.savingId) throw new Error("Los aportes de ahorro requieren savingId");
      const saving = await requireOwnedItem(ctx, userId, userGroupIds, args.savingId, FINANCE_TRACKER_TYPES.saving);
      assertSameScope("La meta de ahorro", args.groupId, saving.groupId);
    }

    const transactionTracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction, "Finance Transactions");
    let splitStatus: FinanceSplitStatus | undefined;

    if (args.splitGroupId) {
      splitStatus = args.splitFinalize ? "final" : "draft";
      const existingSplit = args.groupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", args.groupId).eq("splitGroupId", args.splitGroupId))
            .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", args.splitGroupId))
            .take(MAX_SCOPED_QUERY_ROWS);

      const splitEvents = existingSplit
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt);

      if (splitEvents.some((row) => row.groupId !== args.groupId)) {
        throw new Error("Todas las entradas del split deben compartir groupId");
      }

      const hasDraft = splitEvents.some((row) => row.splitStatus === "draft");
      const hasFinal = splitEvents.some((row) => row.splitStatus === "final");

      if (hasDraft && hasFinal) {
        throw new Error("El grupo split no puede mezclar entradas draft y final");
      }

      if (hasFinal) {
        throw new Error("El grupo split ya esta finalizado");
      }

      if (splitEvents.some((item) => item.kind !== args.kind)) {
        throw new Error("Un grupo de split no puede mezclar tipos de transaccion");
      }

      const partial = splitEvents.reduce((sum, item) => sum + item.amount, 0);
      const nextTotal = partial + args.amount;

      if (args.splitFinalize && typeof args.splitExpectedTotal !== "number") {
        throw new Error("splitExpectedTotal es obligatorio al finalizar un split");
      }

      if (typeof args.splitExpectedTotal === "number") {
        if (nextTotal - args.splitExpectedTotal > 0.0001) {
          throw new Error("El split excede el total esperado");
        }

        if (args.splitFinalize && Math.abs(nextTotal - args.splitExpectedTotal) > 0.0001) {
          throw new Error("El split final debe cerrar exactamente el total esperado");
        }
      }
    } else {
      splitStatus = undefined;
    }

    const now = Date.now();
    const occurredAt = args.occurredAt ?? Math.max(dayKeyToUtcMs(args.dayKey), now);

    const txData: FinanceTransactionData = {
      accountId: args.accountId,
      amount: args.amount,
      categoryId: args.categoryId,
      kind: args.kind,
      ...(args.toAccountId ? { toAccountId: args.toAccountId } : {}),
      ...(args.loanId ? { loanId: args.loanId } : {}),
      ...(args.savingId ? { savingId: args.savingId } : {}),
      ...(args.splitGroupId ? { splitGroupId: args.splitGroupId } : {}),
      ...(splitStatus ? { splitStatus } : {}),
      ...(normalizedParticipants ? { participants: normalizedParticipants } : {}),
      ...(normalizeExternalRef(args.externalRef) ? { externalRef: normalizeExternalRef(args.externalRef) } : {}),
      ...(sanitizeTags(args.tags) ? { tags: sanitizeTags(args.tags) } : {}),
      ...(args.receiptPath?.trim() ? { receiptPath: args.receiptPath.trim() } : {}),
    };

    const eventId = await ctx.db.insert("trackerEvents", {
      userId,
      groupId: args.groupId,
      trackerId: transactionTracker._id,
      trackerType: FINANCE_TRACKER_TYPES.transaction,
      occurredAt,
      dayKey: args.dayKey,
      accountId: txData.accountId,
      categoryId: txData.categoryId,
      toAccountId: txData.toAccountId,
      loanId: txData.loanId,
      savingId: txData.savingId,
      transactionKind: txData.kind,
      amount: txData.amount,
      splitGroupId: txData.splitGroupId,
      splitStatus: txData.splitStatus,
      externalRef: txData.externalRef,
      parentEventId: undefined,
      cycleDay: undefined,
      cycleLength: undefined,
      data: txData,
      source: args.source?.trim() || "manual",
      tags: txData.tags,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    if (args.splitFinalize && args.splitGroupId) {
      const latestSplitDocs = args.groupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", args.groupId).eq("splitGroupId", args.splitGroupId!))
            .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", args.splitGroupId!))
            .take(MAX_SCOPED_QUERY_ROWS);

      const latestRows = latestSplitDocs
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt);

      if (latestRows.some((row) => row.splitStatus === "final")) {
        throw new Error("El grupo split ya esta finalizado");
      }

      if (typeof args.splitExpectedTotal !== "number") {
        throw new Error("splitExpectedTotal es obligatorio al finalizar un split");
      }

      const latestTotal = latestRows.reduce((sum, row) => sum + row.amount, 0);
      if (Math.abs(latestTotal - args.splitExpectedTotal) > 0.0001) {
        throw new Error("El split final debe cerrar exactamente el total esperado");
      }

      for (const groupedDoc of latestSplitDocs) {
        if (groupedDoc.deletedAt) continue;

        const groupedData =
          groupedDoc.data && typeof groupedDoc.data === "object"
            ? (groupedDoc.data as Record<string, unknown>)
            : {};
        const finalData: FinanceTransactionData = {
          ...(groupedData as FinanceTransactionData),
          splitStatus: "final",
        };

        await ctx.db.patch(groupedDoc._id, {
          splitStatus: "final",
          data: finalData,
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(account._id, {
      updatedAt: now,
    });

    await ctx.db.patch(transactionTracker._id, {
      lastEventAt: occurredAt,
    });

    return { id: eventId };
  },
});

export const updateTransaction = mutation({
  args: {
    transactionId: v.id("trackerEvents"),
    groupId: v.optional(v.id("finance_groups")),
    dayKey: v.optional(v.string()),
    occurredAt: v.optional(v.number()),
    accountId: v.optional(v.id("trackerItems")),
    amount: v.optional(v.number()),
    categoryId: v.optional(v.id("trackerItems")),
    kind: v.optional(
      v.union(
        v.literal("income"),
        v.literal("expense"),
        v.literal("transfer"),
        v.literal("loan_payment"),
        v.literal("saving"),
      ),
    ),
    toAccountId: v.optional(v.union(v.id("trackerItems"), v.null())),
    loanId: v.optional(v.union(v.id("trackerItems"), v.null())),
    savingId: v.optional(v.union(v.id("trackerItems"), v.null())),
    splitGroupId: v.optional(v.union(v.string(), v.null())),
    participants: v.optional(v.union(v.array(v.object({ userId: v.id("users"), share: v.number() })), v.null())),
    externalRef: v.optional(v.union(v.string(), v.null())),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const current = await ctx.db.get(args.transactionId);
    if (!current || current.deletedAt) throw new Error("Transaccion no encontrada");
    assertUserHasAccess(current, userId, userGroupIds);

    const tx = coerceTransactionFromDoc(current);
    if (!tx) throw new Error("Evento no es una transaccion financiera valida");

    const nextGroupId = args.groupId ?? current.groupId;
    if (args.groupId !== undefined && args.groupId !== current.groupId) {
      throw new Error("No se permite mover transacciones entre scopes");
    }

    const nextGroup = nextGroupId
      ? await requireGroupMembership(ctx, userId, nextGroupId, userGroupIds)
      : null;

    const nextSplitGroupId = args.splitGroupId === null ? undefined : args.splitGroupId ?? tx.splitGroupId;
    const nextSplitStatus: FinanceSplitStatus | undefined = nextSplitGroupId
      ? tx.splitGroupId === nextSplitGroupId
        ? tx.splitStatus ?? "draft"
        : "draft"
      : undefined;

    const next: FinanceTransactionData = {
      accountId: args.accountId ?? tx.accountId,
      amount: args.amount ?? tx.amount,
      categoryId: args.categoryId ?? tx.categoryId,
      kind: args.kind ?? tx.kind,
      ...(args.toAccountId === null
        ? {}
        : { toAccountId: args.toAccountId ?? tx.toAccountId }),
      ...(args.loanId === null
        ? {}
        : { loanId: args.loanId ?? tx.loanId }),
      ...(args.savingId === null
        ? {}
        : { savingId: args.savingId ?? tx.savingId }),
      ...(nextSplitGroupId ? { splitGroupId: nextSplitGroupId } : {}),
      ...(nextSplitStatus ? { splitStatus: nextSplitStatus } : {}),
      ...(args.participants === null
        ? {}
        : {
            participants:
              args.participants !== undefined
                ? normalizeParticipants(args.participants)
                : tx.participants,
          }),
      ...(args.externalRef === null
        ? {}
        : { externalRef: args.externalRef !== undefined ? normalizeExternalRef(args.externalRef) : tx.externalRef }),
      ...(args.tags ? { tags: sanitizeTags(args.tags) } : tx.tags ? { tags: tx.tags } : {}),
      ...(args.receiptPath === null
        ? {}
        : { receiptPath: args.receiptPath ?? tx.receiptPath }),
    };

    if (!(next.amount > 0)) throw new Error("El importe debe ser mayor que cero");
    await validateParticipants(ctx, next.participants, next.amount, nextGroup);

    if (args.dayKey !== undefined) ensureDayKey(args.dayKey);

    const account = await requireOwnedItem(ctx, userId, userGroupIds, next.accountId, FINANCE_TRACKER_TYPES.account);
    assertSameScope("La cuenta", nextGroupId, account.groupId);
    const category = await ensureCategoryLeaf(ctx, userId, userGroupIds, next.categoryId);
    assertSameScope("La categoria", nextGroupId, category.groupId);
    const categoryData = readCategoryData(category);
    assertTransactionCategoryCompatibility(next.kind, categoryData.type);

    if (next.kind === "transfer") {
      if (!next.toAccountId) throw new Error("Las transferencias requieren toAccountId");
      if (next.toAccountId === next.accountId) {
        throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      }
      if (next.splitGroupId) {
        throw new Error("Las transferencias no pueden pertenecer a un splitGroupId");
      }
      const toAccount = await requireOwnedItem(ctx, userId, userGroupIds, next.toAccountId, FINANCE_TRACKER_TYPES.account);
      assertSameScope("La cuenta destino", nextGroupId, toAccount.groupId);
    }

    if (next.kind === "loan_payment") {
      if (!next.loanId) throw new Error("Los pagos de prestamo requieren loanId");
      const loan = await requireOwnedItem(ctx, userId, userGroupIds, next.loanId, FINANCE_TRACKER_TYPES.loan);
      assertSameScope("El prestamo", nextGroupId, loan.groupId);
    }

    if (next.kind === "saving") {
      if (!next.savingId) throw new Error("Los aportes de ahorro requieren savingId");
      const saving = await requireOwnedItem(ctx, userId, userGroupIds, next.savingId, FINANCE_TRACKER_TYPES.saving);
      assertSameScope("La meta de ahorro", nextGroupId, saving.groupId);
    }

    if (next.splitGroupId) {
      const groupedDocs = nextGroupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", nextGroupId).eq("splitGroupId", next.splitGroupId!))
            .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", next.splitGroupId!))
            .take(MAX_SCOPED_QUERY_ROWS);

      const groupedRows = groupedDocs
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt)
        .map((row) => {
          if (row._id !== args.transactionId) return row;
          return {
            ...row,
            kind: next.kind,
            splitGroupId: next.splitGroupId,
            splitStatus: next.splitStatus,
          };
        });

      const hasDraft = groupedRows.some((row) => row.splitStatus === "draft");
      const hasFinal = groupedRows.some((row) => row.splitStatus === "final");

      if (hasDraft && hasFinal) {
        throw new Error("El grupo split no puede mezclar entradas draft y final");
      }

      if (hasFinal) {
        throw new Error("No se puede editar un grupo split finalizado");
      }

      if (groupedRows.some((row) => row.kind !== next.kind)) {
        throw new Error("Un grupo split no puede mezclar tipos de transaccion");
      }

      if (groupedRows.some((row) => row.groupId !== nextGroupId)) {
        throw new Error("Todas las entradas del split deben compartir groupId");
      }
    }

    await ctx.db.patch(args.transactionId, {
      dayKey: args.dayKey ?? current.dayKey,
      occurredAt: args.occurredAt ?? current.occurredAt,
      accountId: next.accountId,
      categoryId: next.categoryId,
      toAccountId: next.kind === "transfer" ? next.toAccountId : undefined,
      loanId: next.kind === "loan_payment" ? next.loanId : undefined,
      savingId: next.kind === "saving" ? next.savingId : undefined,
      transactionKind: next.kind,
      amount: next.amount,
      splitGroupId: next.splitGroupId,
      splitStatus: next.splitStatus,
      externalRef: next.externalRef,
      tags: next.tags,
      data: next,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const softDeleteTransaction = mutation({
  args: { transactionId: v.id("trackerEvents") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) throw new Error("Transaccion no encontrada");
    assertUserHasAccess(tx, userId, userGroupIds);

    await ctx.db.patch(tx._id, {
      deletedAt: Date.now(),
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

function ensureTrackerByType(
  ctx: any,
  userId: Id<"users">,
  type: string,
  name: string,
): Promise<Doc<"userTrackers">> {
  return ensureTracker(ctx, userId, type, name);
}

async function ensureTracker(
  ctx: any,
  userId: Id<"users">,
  type: string,
  name: string,
): Promise<Doc<"userTrackers">> {
  const existing = await getTrackerByType(ctx, userId, type);
  if (existing) return existing;

  const now = Date.now();
  const trackerId = await ctx.db.insert("userTrackers", {
    userId,
    type,
    name,
    enabled: true,
    sortOrder: 0,
    config: { currency: "EUR" },
    lastEventAt: undefined,
    archivedAt: undefined,
  });
  const created = await ctx.db.get(trackerId);
  if (!created) {
    throw new Error("No se pudo crear el tracker financiero");
  }

  await ctx.db.patch(trackerId, {
    lastEventAt: created.lastEventAt,
    archivedAt: created.archivedAt,
    config: { ...created.config, initializedAt: now },
  });

  const patched = await ctx.db.get(trackerId);
  if (!patched) throw new Error("No se pudo inicializar el tracker financiero");
  return patched;
}

export const listTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
    monthKey: v.optional(v.string()),
    accountId: v.optional(v.id("trackerItems")),
    categoryId: v.optional(v.id("trackerItems")),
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

    const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
    let docs: Doc<"trackerEvents">[] = [];

    if (args.splitGroupId) {
      docs = await getScopedRows(
        ctx,
        userId,
        userGroupIds,
        scopeArgs,
        () =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) =>
              q.eq("userId", userId).eq("splitGroupId", args.splitGroupId),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) =>
              q.eq("groupId", groupId).eq("splitGroupId", args.splitGroupId),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.accountId && args.monthKey) {
      const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
      docs = await getScopedRows(
        ctx,
        userId,
        userGroupIds,
        scopeArgs,
        () =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_user_account_time", (q) =>
              q.eq("userId", userId).eq("accountId", args.accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_account_time", (q) =>
              q.eq("groupId", groupId).eq("accountId", args.accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.monthKey) {
      const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
      docs = await getScopedRows(
        ctx,
        userId,
        userGroupIds,
        scopeArgs,
        () =>
          tracker
            ? ctx.db
                .query("trackerEvents")
                .withIndex("by_user_tracker_time", (q) =>
                  q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
                )
                .take(MAX_SCOPED_QUERY_ROWS)
            : Promise.resolve([] as Doc<"trackerEvents">[]),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_tracker_time", (q) =>
              q
                .eq("groupId", groupId)
                .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
                .gte("occurredAt", startMs)
                .lt("occurredAt", endMsExclusive),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
      );
    } else if (args.accountId) {
      docs = await getScopedRows(
        ctx,
        userId,
        userGroupIds,
        scopeArgs,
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
        ctx,
        userId,
        userGroupIds,
        scopeArgs,
        () =>
          tracker
            ? ctx.db
                .query("trackerEvents")
                .withIndex("by_user_tracker_time", (q) =>
                  q.eq("userId", userId).eq("trackerId", tracker._id),
                )
                .order("desc")
                .take(300)
            : Promise.resolve([] as Doc<"trackerEvents">[]),
        (groupId) =>
          ctx.db
            .query("trackerEvents")
            .withIndex("by_group_tracker_time", (q) =>
              q.eq("groupId", groupId).eq("trackerType", FINANCE_TRACKER_TYPES.transaction),
            )
            .order("desc")
            .take(300),
      );
    }

    const rows = docs
      .map(coerceTransactionFromDoc)
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => !row.deletedAt)
      .filter((row) => matchesScope(row.groupId, scopeArgs))
      .filter((row) => (args.categoryId ? row.categoryId === args.categoryId : true))
      .filter((row) => (args.kind ? row.kind === args.kind : true))
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(0, MAX_LIST_TRANSACTIONS)
      .map(({ _id, occurredAt, dayKey, deletedAt: _deletedAt, ...data }) => ({
        id: _id,
        occurredAt,
        dayKey,
        ...data,
      }));

    return rows;
  },
});
