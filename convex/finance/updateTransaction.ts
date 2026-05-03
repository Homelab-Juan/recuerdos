import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, requireGroupMembership } from "./scope";
import { ensureDayKey } from "../shared/dateUtils";
import {
  FINANCE_TRACKER_TYPES,
  MAX_SCOPED_QUERY_ROWS,
  type FinanceTransactionData,
  type FinanceSplitStatus,
  requireOwnedItem,
  assertUserHasAccess,
  assertSameScope,
  assertTransactionCategoryCompatibility,
  normalizeParticipants,
  validateParticipants,
  normalizeExternalRef,
  sanitizeTags,
  coerceTransactionFromDoc,
  ensureCategoryLeaf,
  readCategoryData,
} from "./transactionHelpers";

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

    const nextGroup = nextGroupId ? await requireGroupMembership(ctx, userId, nextGroupId, userGroupIds) : null;
    const nextSplitGroupId = args.splitGroupId === null ? undefined : args.splitGroupId ?? tx.splitGroupId;
    const nextSplitStatus: FinanceSplitStatus | undefined = nextSplitGroupId
      ? tx.splitGroupId === nextSplitGroupId ? tx.splitStatus ?? "draft" : "draft"
      : undefined;

    const next: FinanceTransactionData = {
      accountId: args.accountId ?? tx.accountId,
      amount: args.amount ?? tx.amount,
      categoryId: args.categoryId ?? tx.categoryId,
      kind: args.kind ?? tx.kind,
      ...(args.toAccountId === null ? {} : { toAccountId: args.toAccountId ?? tx.toAccountId }),
      ...(args.loanId === null ? {} : { loanId: args.loanId ?? tx.loanId }),
      ...(args.savingId === null ? {} : { savingId: args.savingId ?? tx.savingId }),
      ...(nextSplitGroupId ? { splitGroupId: nextSplitGroupId } : {}),
      ...(nextSplitStatus ? { splitStatus: nextSplitStatus } : {}),
      ...(args.participants === null
        ? {}
        : { participants: args.participants !== undefined ? normalizeParticipants(args.participants) : tx.participants }),
      ...(args.externalRef === null
        ? {}
        : { externalRef: args.externalRef !== undefined ? normalizeExternalRef(args.externalRef) : tx.externalRef }),
      ...(args.tags ? { tags: sanitizeTags(args.tags) } : tx.tags ? { tags: tx.tags } : {}),
      ...(args.receiptPath === null ? {} : { receiptPath: args.receiptPath ?? tx.receiptPath }),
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
      if (next.toAccountId === next.accountId) throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      if (next.splitGroupId) throw new Error("Las transferencias no pueden pertenecer a un splitGroupId");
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
          return { ...row, kind: next.kind, splitGroupId: next.splitGroupId, splitStatus: next.splitStatus };
        });

      const hasDraft = groupedRows.some((row) => row.splitStatus === "draft");
      const hasFinal = groupedRows.some((row) => row.splitStatus === "final");
      if (hasDraft && hasFinal) throw new Error("El grupo split no puede mezclar entradas draft y final");
      if (hasFinal) throw new Error("No se puede editar un grupo split finalizado");
      if (groupedRows.some((row) => row.kind !== next.kind)) throw new Error("Un grupo split no puede mezclar tipos de transaccion");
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
    await ctx.db.patch(tx._id, { deletedAt: Date.now(), updatedAt: Date.now() });
    return { ok: true };
  },
});
