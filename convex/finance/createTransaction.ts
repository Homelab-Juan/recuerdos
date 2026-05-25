import { v } from "convex/values";
import { mutation } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { ensureTrackerByType } from "../shared/trackerUtils";
import { getUserGroupIds, requireGroupMembership } from "./scope";
import {
  assertSameScope,
  assertTransactionCategoryCompatibility,
  coerceTransactionFromDoc,
  dayKeyToUtcMs,
  FINANCE_TRACKER_TYPES,
  type FinanceSplitStatus,
  type FinanceTransactionData,
  type FinanceTransactionKind,
  MAX_SCOPED_QUERY_ROWS,
  normalizeExternalRef,
  normalizeParticipants,
  readCategoryData,
  requireAccessibleAccount,
  requireAccessibleCategory,
  requireOwnedLoan,
  requireOwnedSaving,
  sanitizeTags,
  TRANSACTION_KIND_SET,
  validateParticipants
} from "./transactionHelpers";

export const createTransaction = mutation({
  args: {
    dayKey: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    occurredAt: v.optional(v.number()),
    accountId: v.id("finance_accounts"),
    amount: v.number(),
    categoryId: v.optional(v.id("finance_categories")),
    kind: v.union(
      v.literal("income"),
      v.literal("expense"),
      v.literal("transfer"),
      v.literal("loan_payment"),
      v.literal("saving"),
      v.literal("initial_balance"),
    ),
    toAccountId: v.optional(v.id("finance_accounts")),
    loanId: v.optional(v.id("finance_loans")),
    savingId: v.optional(v.id("finance_savings")),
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
    if (!TRANSACTION_KIND_SET.has(args.kind)) throw new Error("Tipo de movimiento invalido");
    if (!(args.amount > 0)) throw new Error("El importe debe ser mayor que cero");
    const normalizedParticipants = normalizeParticipants(args.participants);
    await validateParticipants(ctx, normalizedParticipants, args.amount, scopeGroup);

    const accountAccess = await requireAccessibleAccount(ctx, userId, userGroupIds, args.accountId);
    const account = accountAccess.account;
    const transactionUserId = accountAccess.isShared ? accountAccess.ownerId : userId;
    const transactionGroupId = account.groupId;
    assertSameScope("La cuenta", args.groupId, transactionGroupId);

    if (args.kind !== "initial_balance") {
      if (!args.categoryId) throw new Error("La categoria es obligatoria para este tipo de movimiento");
      const categoryAccess = await requireAccessibleCategory(ctx, userId, userGroupIds, args.categoryId);
      const category = categoryAccess.category;
      if (accountAccess.isShared) {
        if (category.userId !== userId && category.userId !== accountAccess.ownerId) {
          throw new Error("La categoria debe pertenecer al propietario de la cuenta o a ti");
        }
        assertSameScope("La categoria", transactionGroupId, category.groupId);
      } else {
        assertSameScope("La categoria", transactionGroupId, category.groupId);
      }
      const categoryData = readCategoryData(category);
      assertTransactionCategoryCompatibility(args.kind as FinanceTransactionKind, categoryData.type);
    }

    if (args.kind === "transfer") {
      if (!args.toAccountId) throw new Error("Las transferencias requieren toAccountId");
      if (args.toAccountId === args.accountId) throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      if (args.splitGroupId) throw new Error("Las transferencias no pueden pertenecer a un splitGroupId");
      const toAccountAccess = await requireAccessibleAccount(ctx, userId, userGroupIds, args.toAccountId);
      const toAccount = toAccountAccess.account;
      assertSameScope("La cuenta destino", transactionGroupId, toAccount.groupId);
    }

    if (args.kind === "loan_payment") {
      if (!args.loanId) throw new Error("Los pagos de prestamo requieren loanId");
      const loan = await requireOwnedLoan(ctx, transactionUserId, userGroupIds, args.loanId);
      assertSameScope("El prestamo", transactionGroupId, loan.groupId);
    }

    if (args.kind === "saving") {
      if (!args.savingId) throw new Error("Los aportes de ahorro requieren savingId");
      const saving = await requireOwnedSaving(ctx, transactionUserId, userGroupIds, args.savingId);
      assertSameScope("La meta de ahorro", transactionGroupId, saving.groupId);
    }

    const transactionTracker = await ensureTrackerByType(ctx, transactionUserId, FINANCE_TRACKER_TYPES.transaction, "Finance Transactions", { currency: "EUR" });
    let splitStatus: FinanceSplitStatus | undefined;

    if (args.splitGroupId) {
      splitStatus = args.splitFinalize ? "final" : "draft";
      const existingSplit = transactionGroupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", transactionGroupId).eq("splitGroupId", args.splitGroupId))
            .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", transactionUserId).eq("splitGroupId", args.splitGroupId))
            .take(MAX_SCOPED_QUERY_ROWS);

      const splitEvents = existingSplit
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt);

      if (splitEvents.some((row) => row.groupId !== transactionGroupId)) throw new Error("Todas las entradas del split deben compartir groupId");
      const hasDraft = splitEvents.some((row) => row.splitStatus === "draft");
      const hasFinal = splitEvents.some((row) => row.splitStatus === "final");
      if (hasDraft && hasFinal) throw new Error("El grupo split no puede mezclar entradas draft y final");
      if (hasFinal) throw new Error("El grupo split ya esta finalizado");
      if (splitEvents.some((item) => item.kind !== args.kind)) throw new Error("Un grupo de split no puede mezclar tipos de movimiento");

      const partial = splitEvents.reduce((sum, item) => sum + item.amount, 0);
      const nextTotal = partial + args.amount;
      if (args.splitFinalize && typeof args.splitExpectedTotal !== "number") throw new Error("splitExpectedTotal es obligatorio al finalizar un split");
      if (typeof args.splitExpectedTotal === "number") {
        if (nextTotal - args.splitExpectedTotal > 0.0001) throw new Error("El split excede el total esperado");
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
      ...(args.kind !== "initial_balance" ? { categoryId: args.categoryId } : {}),
      kind: args.kind as FinanceTransactionKind,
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
      userId: transactionUserId,
      groupId: transactionGroupId,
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
      const latestSplitDocs = transactionGroupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", transactionGroupId).eq("splitGroupId", args.splitGroupId!))
            .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", transactionUserId).eq("splitGroupId", args.splitGroupId!))
            .take(MAX_SCOPED_QUERY_ROWS);

      const latestRows = latestSplitDocs
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt);

      if (latestRows.some((row) => row.splitStatus === "final")) throw new Error("El grupo split ya esta finalizado");
      if (typeof args.splitExpectedTotal !== "number") throw new Error("splitExpectedTotal es obligatorio al finalizar un split");
      const latestTotal = latestRows.reduce((sum, row) => sum + row.amount, 0);
      if (Math.abs(latestTotal - args.splitExpectedTotal) > 0.0001) {
        throw new Error("El split final debe cerrar exactamente el total esperado");
      }

      for (const groupedDoc of latestSplitDocs) {
        if (groupedDoc.deletedAt) continue;
        const groupedData = groupedDoc.data && typeof groupedDoc.data === "object" ? (groupedDoc.data as Record<string, unknown>) : {};
        const finalData: FinanceTransactionData = { ...(groupedData as FinanceTransactionData), splitStatus: "final" };
        await ctx.db.patch(groupedDoc._id, { splitStatus: "final", data: finalData, updatedAt: now });
      }
    }

    await ctx.db.patch(account._id, { updatedAt: now });
    await ctx.db.patch(transactionTracker._id, { lastEventAt: occurredAt });
    return { id: eventId };
  },
});
