// ── Split transactions: read surface ──────────────────────────────────────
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
//
// All writes go through the local `splitRepository` (local-first); this
// file keeps only the helper + ETag re-exports for compat. The former
// `listSplitItemsForTransaction` query was removed in the needs-decision
// cleanup (doc 22) — the frontend reads splits via `splitRepository`.

import type { Id } from "../_generated/dataModel";
import { batchLoadSplitItems, MAX_SPLIT_ITEMS_PER_PARENT } from "./splitExpansion";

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

// Re-export the helper + ETag code for tests and the index file.
export { batchLoadSplitItems, MAX_SPLIT_ITEMS_PER_PARENT, SPLIT_CONFLICT_CODE };
export type { ExpandedLine } from "./splitExpansion";
export type { SplitConflictData };
