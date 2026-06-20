// ── useSplitTransaction ─────────────────────────────────────────────────────
//
// Hooks for the new split-transaction model. Wraps the four split
// mutations (`splitTransaction`, `updateSplitTransaction`,
// `unSplitTransaction`, `softDeleteSplitTransaction`) plus a query
// (`listSplitItemsForTransaction`) used by the editor sheet.
//
// Concurrency: the server enforces an ETag via `expectedParentUpdatedAt`.
// On a `split_conflict` `ConvexError` the mutation throws; the editor
// surface catches it and shows a reload modal. The last-seen
// `parentUpdatedAt` is read from `useSplitItems` and threaded through
// every save.

import { ConvexError } from "convex/values";
import { useCallback, useMemo } from "react";

import { useCachedQuery } from "@/hooks/useCachedQuery";
import { useConvexMutation } from "@/lib/convex/mutations";
import { api, type Id } from "@/lib/convex/queries";

import { SPLIT_CONFLICT_CODE, type SplitConflictData } from "@/convex/finance/splits";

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

export class SplitConflictError extends Error {
  readonly currentUpdatedAt: number;
  readonly currentItems: SplitConflictData["currentItems"];

  constructor(data: SplitConflictData) {
    super(SPLIT_CONFLICT_CODE);
    this.name = "SplitConflictError";
    this.currentUpdatedAt = data.currentUpdatedAt;
    this.currentItems = data.currentItems;
  }
}

function isSplitConflict(e: unknown): e is ConvexError<SplitConflictData> {
  return e instanceof ConvexError && (e.data as { code?: string } | undefined)?.code === SPLIT_CONFLICT_CODE;
}

function rethrowAsSplitConflict(e: unknown): never {
  if (isSplitConflict(e)) {
    throw new SplitConflictError(e.data);
  }
  throw e;
}

export function useSplitItems(transactionId: Id<"finance_transactions"> | null | undefined) {
  const args = useMemo(
    () => (transactionId ? { transactionId } : "skip"),
    [transactionId],
  );
  const items = useCachedQuery(
    api["finance/transactions"].listSplitItemsForTransaction,
    args as { transactionId: Id<"finance_transactions"> } | "skip",
  );
  return items as SplitItemRow[] | undefined;
}

type UseSplitTransactionReturn = {
  splitTransaction: (
    args: { transactionId: Id<"finance_transactions">; expectedParentUpdatedAt?: number; items: SplitInputItem[] },
  ) => Promise<{ ok: true; parentUpdatedAt: number; itemCount: number }>;
  updateSplitTransaction: (
    args: { transactionId: Id<"finance_transactions">; expectedParentUpdatedAt?: number; items: SplitInputItem[] },
  ) => Promise<{ ok: true; parentUpdatedAt: number; itemCount: number }>;
  unSplitTransaction: (
    args: { transactionId: Id<"finance_transactions">; restoreCategoryId?: Id<"finance_categories">; expectedParentUpdatedAt?: number },
  ) => Promise<{ ok: true; parentUpdatedAt: number }>;
  softDeleteSplitTransaction: (
    args: { transactionId: Id<"finance_transactions"> },
  ) => Promise<{ ok: true }>;
};

export function useSplitTransaction(): UseSplitTransactionReturn {
  const splitMutation = useConvexMutation(api["finance/transactions"].splitTransaction);
  const updateMutation = useConvexMutation(api["finance/transactions"].updateSplitTransaction);
  const unSplitMutation = useConvexMutation(api["finance/transactions"].unSplitTransaction);
  const deleteMutation = useConvexMutation(api["finance/transactions"].softDeleteSplitTransaction);

  const splitTransaction = useCallback(
    async (args: {
      transactionId: Id<"finance_transactions">;
      expectedParentUpdatedAt?: number;
      items: SplitInputItem[];
    }) => {
      try {
        return await splitMutation(args);
      } catch (e) {
        rethrowAsSplitConflict(e);
      }
    },
    [splitMutation],
  );

  const updateSplitTransaction = useCallback(
    async (args: {
      transactionId: Id<"finance_transactions">;
      expectedParentUpdatedAt?: number;
      items: SplitInputItem[];
    }) => {
      try {
        return await updateMutation(args);
      } catch (e) {
        rethrowAsSplitConflict(e);
      }
    },
    [updateMutation],
  );

  const unSplitTransaction = useCallback(
    async (args: {
      transactionId: Id<"finance_transactions">;
      restoreCategoryId?: Id<"finance_categories">;
      expectedParentUpdatedAt?: number;
    }) => {
      try {
        return await unSplitMutation(args);
      } catch (e) {
        rethrowAsSplitConflict(e);
      }
    },
    [unSplitMutation],
  );

  const softDeleteSplitTransaction = useCallback(
    async (args: { transactionId: Id<"finance_transactions"> }) => {
      try {
        return await deleteMutation(args);
      } catch (e) {
        rethrowAsSplitConflict(e);
      }
    },
    [deleteMutation],
  );

  return { splitTransaction, updateSplitTransaction, unSplitTransaction, softDeleteSplitTransaction };
}
