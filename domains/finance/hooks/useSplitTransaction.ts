// ── useSplitTransaction ─────────────────────────────────────────────────────
//
// Hooks for the new split-transaction model. Wraps split CRUD operations
// via local `splitRepository` + `transactionRepository` with sync push.
//
// Concurrency: the server enforces an ETag via `expectedParentUpdatedAt`.
// On a `split_conflict` `ConvexError` the mutation throws; the editor
// surface catches it and shows a reload modal. The last-seen
// `parentUpdatedAt` is read from `useSplitItems` and threaded through
// every save.
//
// In local-first mode, conflict detection uses `updatedAt` from the
// parent transaction as an optimistic lock. The local repo reads the
// parent before applying changes; a mismatch throws a local
// `SplitConflictError` with the current state so the editor can reload.

import { useCallback, useEffect, useState } from "react";

import { splitRepository } from "@/lib/repositories/finance/splitRepository";
import { transactionRepository } from "@/lib/repositories/finance/transactionRepository";
import { getDb } from "@/lib/db/driver";
import { financeTransactions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { useCurrentUserId } from "@/lib/auth";
import { type Id } from "@/lib/convex/queries";

// ── Duplicated constants/types (mirrored in convex/finance/splits.ts) ─────

export const SPLIT_CONFLICT_CODE = "split_conflict" as const;

export type SplitItemRow = {
  _id: Id<"finance_split_items">;
  _creationTime: number;
  transactionId: Id<"finance_transactions">;
  userId: Id<"users">;
  order: number;
  amount: number;
  categoryId: Id<"finance_categories">;
  savingId?: Id<"finance_goals">;
  note?: string;
};

export type SplitInputItem = {
  amount: number;
  categoryId: Id<"finance_categories">;
  savingId?: Id<"finance_goals">;
  note?: string;
};

export type SplitConflictCurrentItem = {
  _id: Id<"finance_split_items">;
  transactionId: Id<"finance_transactions">;
  order: number;
  amount: number;
  categoryId?: Id<"finance_categories">;
  savingId?: Id<"finance_goals">;
  note?: string;
};

export type SplitConflictData = {
  code: typeof SPLIT_CONFLICT_CODE;
  currentUpdatedAt: number;
  currentItems: SplitConflictCurrentItem[];
};

export class SplitConflictError extends Error {
  readonly currentUpdatedAt: number;
  readonly currentItems: SplitConflictCurrentItem[];

  constructor(data: SplitConflictData) {
    super(SPLIT_CONFLICT_CODE);
    this.name = "SplitConflictError";
    this.currentUpdatedAt = data.currentUpdatedAt;
    this.currentItems = data.currentItems;
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Read the parent transaction's `updatedAt` for ETag conflict checks.
 * Queries the raw drizzle table directly since `transactionRepository.getById`
 * returns a `TransactionRow` that intentionally omits `updatedAt`.
 */
async function getParentUpdatedAt(transactionId: string): Promise<number> {
  const db = await getDb()
  const row = await db
    .select({ updatedAt: financeTransactions.updatedAt })
    .from(financeTransactions)
    .where(eq(financeTransactions.convexId, transactionId))
    .get()
  if (!row) throw new Error("Movimiento no encontrado")
  return row.updatedAt
}

async function checkParentUpdatedAt(
  transactionId: string,
  expectedParentUpdatedAt: number | undefined,
): Promise<number> {
  const parentUpdatedAt = await getParentUpdatedAt(transactionId);
  if (expectedParentUpdatedAt !== undefined && parentUpdatedAt !== expectedParentUpdatedAt) {
    const items = await splitRepository.listByTransaction(transactionId);
    throw new SplitConflictError({
      code: SPLIT_CONFLICT_CODE,
      currentUpdatedAt: parentUpdatedAt,
      currentItems: items.map((it) => ({
        _id: it.id as unknown as Id<"finance_split_items">,
        transactionId: it.transactionId as unknown as Id<"finance_transactions">,
        order: it.order,
        amount: it.amount,
        ...(it.categoryId ? { categoryId: it.categoryId as unknown as Id<"finance_categories"> } : {}),
        ...(it.savingId ? { savingId: it.savingId as unknown as Id<"finance_goals"> } : {}),
        ...(it.note ? { note: it.note } : {}),
      })),
    });
  }
  return parentUpdatedAt;
}

function localSplitItemToRow(it: {
  id: string;
  createdAt: number;
  transactionId: string;
  userId: string;
  order: number;
  amount: number;
  categoryId?: string;
  savingId?: string;
  note?: string | null;
}): SplitItemRow {
  return {
    _id: it.id as unknown as Id<"finance_split_items">,
    _creationTime: it.createdAt,
    transactionId: it.transactionId as unknown as Id<"finance_transactions">,
    userId: it.userId as unknown as Id<"users">,
    order: it.order,
    amount: it.amount,
    categoryId: it.categoryId as unknown as Id<"finance_categories">,
    ...(it.savingId ? { savingId: it.savingId as unknown as Id<"finance_goals"> } : {}),
    ...(it.note ? { note: it.note } : {}),
  };
}

// ── useSplitItems ──────────────────────────────────────────────────────────

export function useSplitItems(transactionId: Id<"finance_transactions"> | null | undefined) {
  const userId = useCurrentUserId();
  const [items, setItems] = useState<SplitItemRow[] | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    const doLoad = async () => {
      if (!transactionId || !userId) {
        setItems(undefined);
        return;
      }
      try {
        const rows = await splitRepository.listByTransaction(transactionId as unknown as string);
        if (cancelled) return;
        setItems(rows.map(localSplitItemToRow));
      } catch {
        if (!cancelled) setItems(undefined);
      }
    };
    doLoad();
    return () => { cancelled = true };
  }, [userId, transactionId]);

  return items;
}

// ── useSplitTransaction ────────────────────────────────────────────────────

type UseSplitTransactionReturn = {
  createTransactionAndSplit: (
    args: { name?: string; amount: number; accountId: string; dayKey: string; kind: 'expense' | 'income'; items: SplitInputItem[] },
  ) => Promise<{ ok: true; id: string; parentUpdatedAt: number }>;
  splitTransaction: (
    args: { transactionId: Id<"finance_transactions">; expectedParentUpdatedAt?: number; items: SplitInputItem[] },
  ) => Promise<{ ok: true; parentUpdatedAt: number; itemCount: number }>;
  updateSplitTransaction: (
    args: { transactionId: Id<"finance_transactions">; expectedParentUpdatedAt?: number; items: SplitInputItem[] },
  ) => Promise<{ ok: true; parentUpdatedAt: number; itemCount: number }>;
  unSplitTransaction: (
    args: { transactionId: Id<"finance_transactions">; restoreCategoryId?: Id<"finance_categories">; expectedParentUpdatedAt?: number },
  ) => Promise<{ ok: true; parentUpdatedAt: number }>;
  deleteSplitTransaction: (
    args: { transactionId: Id<"finance_transactions"> },
  ) => Promise<{ ok: true }>;
};

export function useSplitTransaction(): UseSplitTransactionReturn {
  const userId = useCurrentUserId();
  const uid = (userId ?? "") as unknown as string;

  const createTransactionAndSplit = useCallback(
    async (args: {
      name?: string;
      amount: number;
      accountId: string;
      dayKey: string;
      kind: 'expense' | 'income';
      items: SplitInputItem[];
    }) => {
      const parentResult = await transactionRepository.create({
        userId: uid,
        accountId: args.accountId,
        ...(args.name?.trim() ? { name: args.name.trim() } : {}),
        amount: args.amount,
        kind: args.kind,
        dayKey: args.dayKey,
        occurredAt: Date.now(),
        isSplit: true,
        source: 'manual',
      } as any);

      const txId = parentResult.id;

      for (let i = 0; i < args.items.length; i += 1) {
        const it = args.items[i];
        await splitRepository.create({
          userId: uid,
          transactionId: txId,
          order: i,
          amount: it.amount,
          categoryId: it.categoryId as unknown as string,
          ...(it.savingId ? { savingId: it.savingId as unknown as string } : {}),
          ...(it.note ? { note: it.note } : {}),
        } as any);
      }

      return { ok: true as const, id: txId, parentUpdatedAt: Date.now() };
    },
    [uid],
  );

  const splitTransaction = useCallback(
    async (args: {
      transactionId: Id<"finance_transactions">;
      expectedParentUpdatedAt?: number;
      items: SplitInputItem[];
    }) => {
      const txId = args.transactionId as unknown as string;
      await checkParentUpdatedAt(txId, args.expectedParentUpdatedAt);

      // Delete existing split items (idempotent)
      await splitRepository.unSplit(txId);

      // Create new split items
      for (let i = 0; i < args.items.length; i += 1) {
        const it = args.items[i];
        await splitRepository.create({
          userId: uid,
          transactionId: txId,
          order: i,
          amount: it.amount,
          categoryId: it.categoryId as unknown as string,
          ...(it.savingId ? { savingId: it.savingId as unknown as string } : {}),
          ...(it.note ? { note: it.note } : {}),
        } as any);
      }

      // Mark the parent as split, clear its categoryId
      await transactionRepository.update(txId, {
        isSplit: true,
        categoryId: undefined,
      } as any);

      const now = Date.now();
      return { ok: true as const, parentUpdatedAt: now, itemCount: args.items.length };
    },
    [uid],
  );

  const updateSplitTransaction = useCallback(
    async (args: {
      transactionId: Id<"finance_transactions">;
      expectedParentUpdatedAt?: number;
      items: SplitInputItem[];
    }) => {
      const txId = args.transactionId as unknown as string;
      await checkParentUpdatedAt(txId, args.expectedParentUpdatedAt);

      // Delete existing split items
      await splitRepository.unSplit(txId);

      // Create new split items
      for (let i = 0; i < args.items.length; i += 1) {
        const it = args.items[i];
        await splitRepository.create({
          userId: uid,
          transactionId: txId,
          order: i,
          amount: it.amount,
          categoryId: it.categoryId as unknown as string,
          ...(it.savingId ? { savingId: it.savingId as unknown as string } : {}),
          ...(it.note ? { note: it.note } : {}),
        } as any);
      }

      const now = Date.now();
      return { ok: true as const, parentUpdatedAt: now, itemCount: args.items.length };
    },
    [uid],
  );

  const unSplitTransaction = useCallback(
    async (args: {
      transactionId: Id<"finance_transactions">;
      restoreCategoryId?: Id<"finance_categories">;
      expectedParentUpdatedAt?: number;
    }) => {
      const txId = args.transactionId as unknown as string;
      await checkParentUpdatedAt(txId, args.expectedParentUpdatedAt);

      // Find the first item's categoryId as fallback
      let restoreCategoryId = args.restoreCategoryId as unknown as string | undefined;
      if (!restoreCategoryId) {
        const existingItems = await splitRepository.listByTransaction(txId);
        const sorted = [...existingItems].sort((a, b) => a.order - b.order);
        const first = sorted[0];
        if (!first?.categoryId) {
          throw new Error("Debes indicar la categoría a la que revertir el movimiento");
        }
        restoreCategoryId = first.categoryId as unknown as string;
      }

      await splitRepository.unSplit(txId);

      await transactionRepository.update(txId, {
        isSplit: false,
        categoryId: restoreCategoryId,
      } as any);

      const now = Date.now();
      return { ok: true as const, parentUpdatedAt: now };
    },
    [uid],
  );

  const deleteSplitTransaction = useCallback(
    async (args: { transactionId: Id<"finance_transactions"> }) => {
      const txId = args.transactionId as unknown as string;
      await splitRepository.unSplit(txId);
      await transactionRepository.deleteTransaction(txId);
      return { ok: true as const };
    },
    [uid],
  );

  return { createTransactionAndSplit, splitTransaction, updateSplitTransaction, unSplitTransaction, deleteSplitTransaction };
}
