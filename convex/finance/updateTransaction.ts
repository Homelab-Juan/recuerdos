import { v } from "convex/values";
import { requireAuth } from "../authHelpers";
import { ensureDayKey } from "../shared/dateUtils";
import { applyTransactionDiffToCycles, applyTransactionToCreditCardCycle } from "./cycleAccumulation";
import { mutation } from "./functions";
import { getUserGroupIds, requireGroupMembership } from "./scope";
import {
    assertSameScope,
    coerceTransactionFromDoc,
    dayKeyToUtcMs,
    MAX_SCOPED_QUERY_ROWS,
    normalizeExternalRef,
    normalizeParticipants,
    requireAccessibleAccount,
    requireAccessibleCategory,
    requireAccessibleStore,
    requireOwnedLoan,
    requireOwnedSaving,
    sanitizeTags,
    validateParticipants,
    type FinanceSplitStatus,
    type FinanceTransactionData,
    type FinanceTransactionKind
} from "./transactionHelpers";
import { isValidHHMM } from "./validators";

export const updateTransaction = mutation({
  args: {
    transactionId: v.id("finance_transactions"),
    groupId: v.optional(v.id("finance_groups")),
    dayKey: v.optional(v.string()),
    occurredAt: v.optional(v.number()),
    accountId: v.optional(v.id("finance_accounts")),
    name: v.optional(v.union(v.string(), v.null())),
    amount: v.optional(v.number()),
    categoryId: v.optional(v.id("finance_categories")),
    kind: v.optional(
      v.union(
        v.literal("income"),
        v.literal("expense"),
        v.literal("transfer"),
        v.literal("initial_balance"),
      ),
    ),
    toAccountId: v.optional(v.union(v.id("finance_accounts"), v.null())),
    loanId: v.optional(v.union(v.id("finance_loans"), v.null())),
    savingId: v.optional(v.union(v.id("finance_savings"), v.null())),
    storeId: v.optional(v.union(v.id("finance_stores"), v.null())),
    splitGroupId: v.optional(v.union(v.string(), v.null())),
    participants: v.optional(v.union(v.array(v.object({ userId: v.id("users"), share: v.number() })), v.null())),
    externalRef: v.optional(v.union(v.string(), v.null())),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.union(v.string(), v.null())),
    // Wall-clock time-of-day (HH:mm). `null` clears the field, a
    // valid string sets it, and `undefined` (omitted) leaves the
    // existing value untouched. Validated in the handler.
    transactionTime: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const current = await ctx.db.get(args.transactionId);
    if (!current || current.deletedAt) throw new Error("Movimiento no encontrada");

    // Validate transactionTime up front so a bad value fails before
    // we touch the doc. The same validator is shared with the
    // createTransaction mutation and the form hook.
    if (args.transactionTime !== undefined && args.transactionTime !== null && !isValidHHMM(args.transactionTime)) {
      throw new Error("La hora debe tener el formato HH:mm (24h)");
    }

    const currentAccountAccess = current.accountId
      ? await requireAccessibleAccount(ctx, userId, userGroupIds, current.accountId)
      : null;
    if (!currentAccountAccess && current.userId !== userId && !(current.groupId && userGroupIds.includes(current.groupId))) {
      throw new Error("Movimiento no encontrada");
    }
    const transactionUserId = currentAccountAccess?.isShared ? currentAccountAccess.ownerId : current.userId;

    const tx = coerceTransactionFromDoc(current);
    if (!tx) throw new Error("Evento no es una movimiento financiera valida");

    const nextGroupId = args.groupId ?? current.groupId;
    if (args.groupId !== undefined && args.groupId !== current.groupId) {
      throw new Error("No se permite mover movimientos entre scopes");
    }

    const nextGroup = nextGroupId ? await requireGroupMembership(ctx, userId, nextGroupId, userGroupIds) : null;
    const nextSplitGroupId = args.splitGroupId === null ? undefined : args.splitGroupId ?? tx.splitGroupId;
    const nextSplitStatus: FinanceSplitStatus | undefined = nextSplitGroupId
      ? tx.splitGroupId === nextSplitGroupId ? tx.splitStatus ?? "draft" : "draft"
      : undefined;

    const next: FinanceTransactionData = {
      accountId: args.accountId ?? tx.accountId,
      name: args.name === null ? undefined : args.name ?? tx.name,
      amount: args.amount ?? tx.amount,
      categoryId: args.categoryId ?? tx.categoryId,
      kind: args.kind ?? tx.kind,
      ...(args.toAccountId === null ? {} : { toAccountId: args.toAccountId ?? tx.toAccountId }),
      ...(args.loanId === null ? {} : { loanId: args.loanId ?? tx.loanId }),
      ...(args.savingId === null ? {} : { savingId: args.savingId ?? tx.savingId }),
      ...(args.storeId === null ? {} : { storeId: args.storeId ?? tx.storeId }),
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
      // transactionTime: null clears, undefined leaves, string sets.
      ...(args.transactionTime === null
        ? { transactionTime: undefined }
        : args.transactionTime !== undefined
          ? { transactionTime: args.transactionTime }
          : tx.transactionTime
            ? { transactionTime: tx.transactionTime }
            : {}),
    };

    if (!(next.amount > 0)) throw new Error("El importe debe ser mayor que cero");
    await validateParticipants(ctx, next.participants, next.amount, nextGroup);
    if (args.dayKey !== undefined) ensureDayKey(args.dayKey);

    const accountAccess = await requireAccessibleAccount(ctx, userId, userGroupIds, next.accountId);
    const account = accountAccess.account;
    assertSameScope("La cuenta", nextGroupId, account.groupId);
    if (next.kind !== "initial_balance" && next.categoryId) {
      const categoryAccess = await requireAccessibleCategory(ctx, userId, userGroupIds, next.categoryId);
      const category = categoryAccess.category;
      if (accountAccess.isShared) {
        if (category.userId !== userId && category.userId !== accountAccess.ownerId) {
          throw new Error("La categoria debe pertenecer al propietario de la cuenta o a ti");
        }
        assertSameScope("La categoria", nextGroupId, category.groupId);
      } else {
        assertSameScope("La categoria", nextGroupId, category.groupId);
      }
    }

    if (next.kind === "transfer") {
      if (!next.toAccountId) throw new Error("Las transferencias requieren toAccountId");
      if (next.toAccountId === next.accountId) throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      if (next.splitGroupId) throw new Error("Las transferencias no pueden pertenecer a un splitGroupId");
      const toAccountAccess = await requireAccessibleAccount(ctx, userId, userGroupIds, next.toAccountId);
      const toAccount = toAccountAccess.account;
      assertSameScope("La cuenta destino", nextGroupId, toAccount.groupId);
    }

    if (next.loanId) {
      const loan = await requireOwnedLoan(ctx, transactionUserId, userGroupIds, next.loanId);
      assertSameScope("El prestamo", nextGroupId, loan.groupId);
    }

    if (next.savingId) {
      const saving = await requireOwnedSaving(ctx, transactionUserId, userGroupIds, next.savingId);
      assertSameScope("La meta de ahorro", nextGroupId, saving.groupId);
    }

    if (next.storeId) {
      const store = await requireAccessibleStore(ctx, userId, userGroupIds, next.storeId);
      assertSameScope("La tienda", nextGroupId, store.groupId);
    }

    if (next.splitGroupId) {
      const groupedDocs = nextGroupId
        ? await ctx.db
            .query("finance_transactions")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", nextGroupId).eq("splitGroupId", next.splitGroupId!))
            .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("finance_transactions")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", transactionUserId).eq("splitGroupId", next.splitGroupId!))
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
      if (groupedRows.some((row) => row.kind !== next.kind)) throw new Error("Un grupo split no puede mezclar tipos de movimiento");
      if (groupedRows.some((row) => row.groupId !== nextGroupId)) {
        throw new Error("Todas las entradas del split deben compartir groupId");
      }
    }

    const nextDayKey = args.dayKey ?? current.dayKey;
    const nextOccurredAt = args.occurredAt ?? (args.dayKey ? dayKeyToUtcMs(args.dayKey) : current.occurredAt);

    // ── Credit-card billing cycle: capture OLD context before the patch.
    // The helper handles all three branches (current open cycle, reopen
    // of a closed cycle, or no known cycle). The two calls below
    // reverse the old cycle contribution and apply the new one, so the
    // end state matches what the patched tx represents.
    const oldTx = {
      _id: args.transactionId,
      accountId: current.accountId,
      amount: current.amount,
      kind: current.kind as FinanceTransactionKind,
      dayKey: current.dayKey,
      occurredAt: current.occurredAt,
      userId: transactionUserId,
      groupId: current.groupId,
      cycleAttributionStatus: current.cycleAttributionStatus,
    };

    await ctx.db.patch(args.transactionId, {
      dayKey: nextDayKey,
      occurredAt: nextOccurredAt,
      accountId: next.accountId,
      name: next.name,
      categoryId: next.categoryId,
      toAccountId: next.kind === "transfer" ? next.toAccountId : undefined,
      loanId: next.loanId,
      savingId: next.savingId,
      storeId: next.storeId,
      kind: next.kind,
      amount: next.amount,
      splitGroupId: next.splitGroupId,
      splitStatus: next.splitStatus,
      externalRef: next.externalRef,
      tags: next.tags,
      receiptPath: next.receiptPath,
      transactionTime: next.transactionTime,
      updatedAt: Date.now(),
    });

    // Apply the diff to the affected billing cycles AFTER the patch so
    // a failure in the cycle write rolls back the tx patch too
    // (Convex mutations are atomic).
    await applyTransactionDiffToCycles(ctx, oldTx, {
      _id: args.transactionId,
      accountId: next.accountId,
      amount: next.amount,
      kind: next.kind as FinanceTransactionKind,
      dayKey: nextDayKey,
      occurredAt: nextOccurredAt,
      userId: transactionUserId,
      groupId: nextGroupId,
    });

    return { ok: true };
  },
});

export const softDeleteTransaction = mutation({
  args: { transactionId: v.id("finance_transactions") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx || tx.deletedAt) throw new Error("Movimiento no encontrada");

    if (tx.kind === "initial_balance") throw new Error("No se puede eliminar el saldo inicial, solo modificarlo");

    const accountAccess = tx.accountId
      ? await requireAccessibleAccount(ctx, userId, userGroupIds, tx.accountId)
      : null;
    if (!accountAccess && tx.userId !== userId && !(tx.groupId && userGroupIds.includes(tx.groupId))) {
      throw new Error("Movimiento no encontrada");
    }

    // If the parent is a split (`isSplit: true`), hard-delete the
    // children in the same transaction. The parent is then
    // soft-deleted so it does not show up in any list. The combined
    // effect is "the transaction and its split lines are gone".
    if (tx.isSplit === true) {
      const children = await ctx.db
        .query("finance_split_items")
        .withIndex("by_transaction_order", (q) => q.eq("transactionId", tx._id))
        .take(MAX_SCOPED_QUERY_ROWS + 1);
      for (const child of children) {
        await ctx.db.delete(child._id);
      }
    }

    await ctx.db.patch(tx._id, { deletedAt: Date.now(), updatedAt: Date.now() });

    // Credit-card billing cycle hook. Reverse the contribution. The
    // helper handles all three branches (current open cycle, reopen
    // of a closed cycle, or no-op for transactions not in any cycle).
    // Atomic with the soft-delete above: a failure rolls back the
    // soft-delete too. No-op for non-credit accounts.
    await applyTransactionToCreditCardCycle(
      ctx,
      {
        _id: tx._id,
        accountId: tx.accountId,
        amount: tx.amount,
        kind: tx.kind as FinanceTransactionKind,
        dayKey: tx.dayKey,
        occurredAt: tx.occurredAt,
        userId: tx.userId,
        groupId: tx.groupId,
        cycleAttributionStatus: tx.cycleAttributionStatus,
      },
      -1,
    );

    return { ok: true };
  },
});
