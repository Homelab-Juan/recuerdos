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
//
// IMPORTANT: do not import anything from `convex/...` here beyond the
// `api` reference and types. Importing the server file (e.g.
// `@/convex/finance/splits`) pulls the whole server module graph
// into the client bundle, including `convex/auth` → `jose` →
// `@panva/hkdf` → Node `crypto`, which Metro cannot resolve in the
// React Native runtime. The `SPLIT_CONFLICT_CODE` constant and the
// `SplitConflictData` type are duplicated here and in
// `convex/finance/splits.ts`; they are a single string and a
// structural type so drift risk is minimal.

import { ConvexError } from "convex/values";
import { useCallback, useMemo } from "react";

import { useCachedQuery } from "@/shared/hooks/useCachedQuery";
import { useConvexMutation } from "@/lib/convex/mutations";
import { api, type Id } from "@/lib/convex/queries";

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

function isSplitConflict(e: unknown): e is ConvexError<SplitConflictData> {
  if (!(e instanceof ConvexError)) return false;
  const data = e.data as { code?: string } | undefined;
  return data?.code === SPLIT_CONFLICT_CODE;
}

function rethrowAsSplitConflict(e: unknown): never {
  if (isSplitConflict(e)) {
    throw new SplitConflictError(e.data as unknown as SplitConflictData);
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
