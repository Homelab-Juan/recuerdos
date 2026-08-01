// ── Split transactions: write + read surface ──────────────────────────────
//
// New (non-legacy) splits. A "split" turns a single finance_transactions
// row into a parent that owns N finance_split_items children, each with
// its own amount, category, and optional saving/note. The parent keeps
// the original account, name, day, kind, etc., and gets a new flag
// `isSplit: true` with `categoryId` cleared so it doesn't double-count
// in dashboards and category breakdowns.
//
// Differences from the legacy `splitGroupId` model (left untouched for
// backward compat):
//   • Lines live in `finance_split_items`, not as duplicate
//     `finance_transactions` rows. Editing a split is a CRUD on the
//     children, not on extra "movement" rows.
//   • The parent is a single source of truth for account/day/kind. No
//     duplicated metadata per line.
//   • Writes go through here, not through the legacy `splitGroupId`
//     path in `createTransaction` / `updateTransaction`.
//   • Concurrent edits on a shared account are guarded by an ETag
//     (`expectedParentUpdatedAt`); mismatches throw a structured
//     `ConvexError` with the current state so the client can reload.

import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";
import { mutation } from "./functions";
import {
    batchLoadSplitItems,
    MAX_SPLIT_ITEMS_PER_PARENT,
    splitItemsInputValidator,
    validateSplitItemsShape,
    type ExpandedLine,
} from "./splitExpansion";
import {
    MAX_SCOPED_QUERY_ROWS,
    requireAccessibleAccount,
    requireAccessibleCategory,
    dayKeyToUtcMs,
    type FinanceTransactionKind,
} from "./transactionHelpers";
import { bumpWatermarksForResource } from "./grants";

// ── Helpers ────────────────────────────────────────────────────────────────

const SPLIT_CONFLICT_CODE = "split_conflict" as const;

type SplitConflictData = {
  code: typeof SPLIT_CONFLICT_CODE;
  currentUpdatedAt: number;
  currentItems: Array<{
    _id: Id<"finance_split_items">;
    transactionId: Id<"finance_transactions">;
    order: number;
    amount: number;
    categoryId?: Id<"finance_categories">;
    savingId?: Id<"finance_goals">;
    note?: string;
  }>;
};

function isAllowedKind(kind: FinanceTransactionKind): boolean {
  return kind === "expense" || kind === "income";
}

async function loadParentOrThrow(
  ctx: QueryCtx | MutationCtx,
  transactionId: Id<"finance_transactions">,
): Promise<Doc<"finance_transactions">> {
  const parent = await ctx.db.get(transactionId);
  if (!parent) {
    throw new Error("Movimiento no encontrado");
  }
  return parent;
}

async function loadExistingSplitItems(
  ctx: QueryCtx | MutationCtx,
  transactionId: Id<"finance_transactions">,
): Promise<Doc<"finance_split_items">[]> {
  return await ctx.db
    .query("finance_split_items")
    .withIndex("by_transaction_order", (q) => q.eq("transactionId", transactionId))
    .take(MAX_SPLIT_ITEMS_PER_PARENT + 1);
}

function splitConflictError(
  parent: Doc<"finance_transactions">,
  items: Doc<"finance_split_items">[],
): ConvexError<SplitConflictData> {
  return new ConvexError<SplitConflictData>({
    code: SPLIT_CONFLICT_CODE,
    currentUpdatedAt: parent.updatedAt,
    currentItems: items.map((it) => ({
      _id: it._id,
      transactionId: it.transactionId,
      order: it.order,
      amount: it.amount,
      ...(it.categoryId ? { categoryId: it.categoryId } : {}),
      ...(it.savingId ? { savingId: it.savingId } : {}),
      ...(it.note ? { note: it.note } : {}),
    })),
  });
}

function checkEtag(
  parent: Doc<"finance_transactions">,
  expectedParentUpdatedAt: number | undefined,
  itemsForResponse: Doc<"finance_split_items">[],
): void {
  if (expectedParentUpdatedAt === undefined) return;
  if (parent.updatedAt === expectedParentUpdatedAt) return;
  throw splitConflictError(parent, itemsForResponse);
}

async function assertParentSplittable(parent: Doc<"finance_transactions">): Promise<void> {
  if (!isAllowedKind(parent.kind as FinanceTransactionKind)) {
    throw new Error("Solo se pueden dividir gastos e ingresos");
  }
  if (parent.recurringId) {
    throw new Error("No se pueden dividir movimientos recurrentes");
  }
  if (parent.splitGroupId) {
    throw new Error(
      "Esta movimiento usa el modelo de split antiguo; crea un movimiento nuevo para dividir",
    );
  }
}

async function validateLineCategories(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  items: ReadonlyArray<{ categoryId: Id<"finance_categories"> }>,
  accountAccess: { isShared: boolean; ownerId: Id<"users"> },
): Promise<void> {
  for (const item of items) {
    const categoryAccess = await requireAccessibleCategory(
      ctx,
      userId,
      item.categoryId,
    );
    const category = categoryAccess.category;
    if (accountAccess.isShared) {
      if (category.userId !== userId && category.userId !== accountAccess.ownerId) {
        throw new Error("La categoria debe pertenecer al propietario de la cuenta o a ti");
      }
    }
  }
}

async function applySplit(
  ctx: MutationCtx,
  parent: Doc<"finance_transactions">,
  items: Array<{
    amount: number;
    categoryId: Id<"finance_categories">;
    savingId?: Id<"finance_goals">;
    note?: string;
  }>,
): Promise<void> {
  const now = Date.now();
  // Hard-delete any existing children (idempotent for split / update).
  const existing = await loadExistingSplitItems(ctx, parent._id);
  for (const child of existing) {
    await ctx.db.delete(child._id);
  }
  // Insert new children in order.
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    await ctx.db.insert("finance_split_items", {
      transactionId: parent._id,
      userId: parent.userId,
      order: i,
      amount: it.amount,
      categoryId: it.categoryId,
      ...(it.savingId ? { savingId: it.savingId } : {}),
      ...(it.note ? { note: it.note } : {}),
      updatedAt: now,
    });
  }
  // Mark parent and clear its top-level categoryId so the parent does
  // not double-count in dashboards and category rollups.
  await ctx.db.patch(parent._id, {
    isSplit: true,
    categoryId: undefined,
    updatedAt: now,
  });
}

// ── Public mutations ───────────────────────────────────────────────────────

export const createTransactionAndSplit = mutation({
  args: {
    dayKey: v.string(),
    accountId: v.id("finance_accounts"),
    name: v.optional(v.string()),
    amount: v.number(),
    kind: v.union(v.literal("expense"), v.literal("income")),
    items: v.array(
      v.object({
        amount: v.number(),
        categoryId: v.id("finance_categories"),
        savingId: v.optional(v.id("finance_goals")),
        note: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    if (!isAllowedKind(args.kind as FinanceTransactionKind)) {
      throw new Error("Solo se pueden dividir gastos e ingresos");
    }
    if (!(args.amount > 0)) throw new Error("El importe debe ser mayor que cero");

    const accountAccess = await requireAccessibleAccount(ctx, userId, args.accountId);
    const transactionUserId = accountAccess.isShared ? accountAccess.ownerId : userId;

    const shapeError = validateSplitItemsShape(args.items, args.amount);
    if (shapeError === "split_min_lines") {
      throw new Error("Añade al menos 2 líneas");
    }
    if (shapeError === "split_max_lines") {
      throw new Error(`Máximo ${MAX_SPLIT_ITEMS_PER_PARENT} líneas por división`);
    }
    if (shapeError === "split_amount_invalid") {
      throw new Error("Cada línea debe tener un importe mayor que cero");
    }
    if (shapeError === "split_sum_mismatch") {
      throw new Error("La suma de las líneas debe ser igual al importe del movimiento");
    }

    await validateLineCategories(ctx, userId, args.items, {
      isShared: accountAccess.isShared,
      ownerId: accountAccess.ownerId,
    });

    const now = Date.now();
    const occurredAt = dayKeyToUtcMs(args.dayKey);

    const transactionId = await ctx.db.insert("finance_transactions", {
      userId: transactionUserId,
      accountId: args.accountId,
      ...(args.name?.trim() ? { name: args.name.trim() } : {}),
      amount: args.amount,
      kind: args.kind as FinanceTransactionKind,
      dayKey: args.dayKey,
      occurredAt,
      isSplit: true,
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    for (let i = 0; i < args.items.length; i += 1) {
      const it = args.items[i];
      await ctx.db.insert("finance_split_items", {
        transactionId,
        userId: transactionUserId,
        order: i,
        amount: it.amount,
        categoryId: it.categoryId,
        ...(it.savingId ? { savingId: it.savingId } : {}),
        ...(it.note ? { note: it.note } : {}),
        updatedAt: now,
      });
    }

    const account = accountAccess.account;
    await ctx.db.patch(account._id, { updatedAt: now });
    await bumpWatermark(ctx, transactionUserId);
    await bumpWatermarksForResource(ctx, "account", account._id);

    return {
      ok: true as const,
      id: transactionId,
      parentUpdatedAt: now,
    };
  },
});

export const splitTransaction = mutation({
  args: {
    transactionId: v.id("finance_transactions"),
    expectedParentUpdatedAt: v.optional(v.number()),
    items: splitItemsInputValidator,
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const parent = await loadParentOrThrow(ctx, args.transactionId);
    const existing = await loadExistingSplitItems(ctx, parent._id);
    checkEtag(parent, args.expectedParentUpdatedAt, existing);

    await assertParentSplittable(parent);
    if (parent.isSplit === true) {
      throw new Error("El movimiento ya está dividido; usa Editar división");
    }

    const accountAccess = await requireAccessibleAccount(
      ctx,
      userId,
      parent.accountId,
    );

    const shapeError = validateSplitItemsShape(args.items, parent.amount);
    if (shapeError === "split_min_lines") {
      throw new Error("Añade al menos 2 líneas");
    }
    if (shapeError === "split_max_lines") {
      throw new Error(`Máximo ${MAX_SPLIT_ITEMS_PER_PARENT} líneas por división`);
    }
    if (shapeError === "split_amount_invalid") {
      throw new Error("Cada línea debe tener un importe mayor que cero");
    }
    if (shapeError === "split_sum_mismatch") {
      throw new Error("La suma de las líneas debe ser igual al importe del movimiento");
    }

    await validateLineCategories(ctx, userId, args.items, {
      isShared: accountAccess.isShared,
      ownerId: accountAccess.ownerId,
    });

    await applySplit(ctx, parent, args.items);
    await bumpWatermark(ctx, parent.userId);

    return {
      ok: true as const,
      parentUpdatedAt: Date.now(),
      itemCount: args.items.length,
    };
  },
});

export const updateSplitTransaction = mutation({
  args: {
    transactionId: v.id("finance_transactions"),
    expectedParentUpdatedAt: v.optional(v.number()),
    items: v.array(
      v.object({
        amount: v.number(),
        categoryId: v.id("finance_categories"),
        savingId: v.optional(v.id("finance_goals")),
        note: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const parent = await loadParentOrThrow(ctx, args.transactionId);
    const existing = await loadExistingSplitItems(ctx, parent._id);
    checkEtag(parent, args.expectedParentUpdatedAt, existing);

    if (parent.isSplit !== true) {
      throw new Error("El movimiento no está dividido; usa Dividir movimiento");
    }
    if (parent.recurringId) {
      throw new Error("split_blocked_recurring");
    }

    const accountAccess = await requireAccessibleAccount(
      ctx,
      userId,
      parent.accountId,
    );

    const shapeError = validateSplitItemsShape(args.items, parent.amount);
    if (shapeError === "split_min_lines") {
      throw new Error("Añade al menos 2 líneas");
    }
    if (shapeError === "split_max_lines") {
      throw new Error(`Máximo ${MAX_SPLIT_ITEMS_PER_PARENT} líneas por división`);
    }
    if (shapeError === "split_amount_invalid") {
      throw new Error("Cada línea debe tener un importe mayor que cero");
    }
    if (shapeError === "split_sum_mismatch") {
      throw new Error("La suma de las líneas debe ser igual al importe del movimiento");
    }

    await validateLineCategories(ctx, userId, args.items, {
      isShared: accountAccess.isShared,
      ownerId: accountAccess.ownerId,
    });

    await applySplit(ctx, parent, args.items);
    await bumpWatermark(ctx, parent.userId);

    return {
      ok: true as const,
      parentUpdatedAt: Date.now(),
      itemCount: args.items.length,
    };
  },
});

export const unSplitTransaction = mutation({
  args: {
    transactionId: v.id("finance_transactions"),
    restoreCategoryId: v.optional(v.id("finance_categories")),
    expectedParentUpdatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const parent = await loadParentOrThrow(ctx, args.transactionId);
    const existing = await loadExistingSplitItems(ctx, parent._id);
    checkEtag(parent, args.expectedParentUpdatedAt, existing);

    if (parent.isSplit !== true) {
      throw new Error("El movimiento no está dividido");
    }
    if (parent.recurringId) {
      throw new Error("split_blocked_recurring");
    }

    const accountAccess = await requireAccessibleAccount(
      ctx,
      userId,
      parent.accountId,
    );

    let restoreCategoryId = args.restoreCategoryId;
    if (!restoreCategoryId) {
      const first = existing
        .slice()
        .sort((a, b) => a.order - b.order)[0];
      if (!first || !first.categoryId) {
        throw new Error(
          "Debes indicar la categoría a la que revertir el movimiento",
        );
      }
      restoreCategoryId = first.categoryId;
    }

    await validateLineCategories(
      ctx,
      userId,
      [{ categoryId: restoreCategoryId }],
      { isShared: accountAccess.isShared, ownerId: accountAccess.ownerId },
    );

    const now = Date.now();
    for (const child of existing) {
      await ctx.db.delete(child._id);
    }
    await ctx.db.patch(parent._id, {
      isSplit: false,
      categoryId: restoreCategoryId,
      updatedAt: now,
    });
    await bumpWatermark(ctx, parent.userId);

    return { ok: true as const, parentUpdatedAt: now };
  },
});

export const deleteSplitTransaction = mutation({
  args: { transactionId: v.id("finance_transactions") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const parent = await loadParentOrThrow(ctx, args.transactionId);

    const accountAccess = parent.accountId
      ? await requireAccessibleAccount(ctx, userId, parent.accountId)
      : null;
    if (!accountAccess && parent.userId !== userId) {
      throw new Error("Movimiento no encontrado");
    }

    if (parent.isSplit === true) {
      const children = await loadExistingSplitItems(ctx, parent._id);
      for (const child of children) {
        await ctx.db.delete(child._id);
      }
    }
    await ctx.db.delete(parent._id);
    await bumpWatermark(ctx, parent.userId);
    return { ok: true as const };
  },
});

// ── Public queries ─────────────────────────────────────────────────────────

export const listSplitItemsForTransaction = query({
  args: { transactionId: v.id("finance_transactions") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const parent = await loadParentOrThrow(ctx, args.transactionId);
    const accountAccess = parent.accountId
      ? await requireAccessibleAccount(ctx, userId, parent.accountId)
      : null;
    if (
      !accountAccess &&
      parent.userId !== userId
    ) {
      throw new Error("Movimiento no encontrado");
    }

    const items = await ctx.db
      .query("finance_split_items")
      .withIndex("by_transaction_order", (q) =>
        q.eq("transactionId", args.transactionId),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
    return items.sort((a, b) => a.order - b.order);
  },
});

// Re-export the helper + ETag code for tests and the index file.
export { batchLoadSplitItems, MAX_SPLIT_ITEMS_PER_PARENT, SPLIT_CONFLICT_CODE };
export type { ExpandedLine, SplitConflictData };

