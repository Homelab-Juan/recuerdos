import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { action, internalQuery, mutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "./watermark";
import { bumpWatermarksForResource } from "../finance/grants";
import { maintainTransactionWrite } from "./transactionMaintenance";
import { ensureCreditCardCycle } from "../finance/cycleRepair";
import { listGrantsByOwner, listGrantsForGrantee, type GrantListCache } from "../shared/sharing/grants";
import {
  expandCategoryAncestors,
  loadSharedFinanceSnapshots,
  type SharedFinanceSnapshot,
  type SharedSnapshotCache,
  type SharedSnapshotLoadOptions,
} from "../finance/sharedAccess";
import { collectAllPaginated } from "../shared/paginate";
import { FINANCE_DOMAIN } from "../finance/access";
import type { ScopeArgs } from "../finance/scope";
import { remapFk, remapFkFields, remapFkArray } from './fkRemap';

// strangler-fig re-exports — allows incremental migration
export { remapFk, remapFkFields, remapFkArray } from './fkRemap';

// Convex rejects null for optional fields (v.optional expects undefined, not null).
// Strip both Drizzle-only meta fields AND null values so ctx.db.patch/insert passes
// schema validation.
// `serverTs` — when set, overrides updatedAt with the server's timestamp so the
// doc's updatedAt is always ≥ any client's lastPulledAt, preventing missed pulls.
function cleanPayload(payload: Record<string, unknown>, serverTs?: number): Record<string, unknown> {
  const { id: _id, convexId: _cid, syncedAt: _sa, _id: _di, _creationTime: _ct, ...rest } = payload;
  const clean = Object.fromEntries(Object.entries(rest).filter(([_, v]) => v !== null));
  return serverTs ? { ...clean, updatedAt: serverTs } : clean;
}

// `categoryId` is a local-only loan field. The linked recurring row is the
// canonical server-side owner of a loan's category, so never send this field
// to Convex where the finance_loans validator intentionally does not allow it.
function cleanLoanPayload(payload: Record<string, unknown>, serverTs?: number): Record<string, unknown> {
  const { categoryId: _categoryId, ...serverPayload } = payload;
  return cleanPayload(serverPayload, serverTs);
}

/**
 * True if `userId` holds an active budget-root grant on `budgetId`.
 * Mirrors the legacy `assertUserCanWrite` budget branch: a grantee who
 * can read a shared budget may also write it, its rules, and the
 * categories those rules reference.
 */
async function hasBudgetGrant(
  ctx: MutationCtx,
  userId: Id<"users">,
  budgetId: Id<"finance_budgets"> | undefined,
): Promise<boolean> {
  if (!budgetId) return false;
  const grants = await listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN);
  return grants.some(
    (g) => g.resourceType === "budget" && g.resourceId === budgetId,
  );
}

/**
 * Remember a deletion so other clients can be told to remove the same row.
 * We hard-delete the domain row but keep a small tombstone in sync_deletions.
 * Old tombstones can be garbage-collected once all devices have pulled them.
 *
 * Dedup is scoped to (tableName, recordId, userId): tombstone visibility is
 * user-scoped (pull reads `by_user_deletedAt`), so two different users deleting
 * the same record — e.g. a shared grant's owner and grantee on revocation —
 * must each get their own tombstone row. Without the userId key the second
 * call silently skipped its insert and one side kept a stale local row forever.
 */
export async function recordDeletion(
  ctx: { db: any },
  userId: Id<"users">,
  tableName: string,
  recordId: string,
): Promise<void> {
  const existing = await ctx.db
    .query("sync_deletions")
    .withIndex("by_record_user", (q: any) => q.eq("tableName", tableName).eq("recordId", recordId).eq("userId", userId))
    .first();
  if (existing) return;
  await ctx.db.insert("sync_deletions", {
    userId,
    tableName,
    recordId,
    deletedAt: Date.now(),
  });
}

export const TABLE_MAP = {
  finance_transactions: "finance_transactions",
  finance_accounts: "finance_accounts",
  finance_categories: "finance_categories",
  fitness_routines: "fitness_routines",
  fitness_exercises: "fitness_exercises",
  fitness_calendar_assignments: "fitness_calendar_assignments",
  fitness_workout_logs: "fitness_workout_logs",
  fitness_exercise_notes: "fitness_exercise_notes",
  fitness_workouts: "fitness_workouts",
  health_trackers: "health_trackers",
  health_events: "health_events",
  health_tracker_items: "health_tracker_items",
  finance_stores: "finance_stores",
  finance_recurring: "finance_recurring",
  finance_loans: "finance_loans",
  finance_loan_rate_periods: "finance_loan_rate_periods",
  finance_loan_amortization_events: "finance_loan_amortization_events",
  finance_loan_balance_adjustments: "finance_loan_balance_adjustments",
  finance_budgets: "finance_budgets",
  finance_budget_rules: "finance_budget_rules",
  user_preferences: "user_preferences",
  finance_goals: "finance_goals",
  finance_savings: "finance_savings",
  finance_monthly_summaries: "finance_monthly_summaries",
  finance_split_items: "finance_split_items",
  finance_investment_groups: "finance_investment_groups",
  finance_investment_assets: "finance_investment_assets",
  finance_wealth_allocations: "finance_wealth_allocations",
  finance_notifications: "finance_notifications",
  share_grants: "share_grants",
  sync_deletions: "sync_deletions",
} as const;

type TableName = keyof typeof TABLE_MAP;

export const TABLES: TableName[] = [
  "finance_transactions",
  "finance_accounts",
  "finance_categories",
  "fitness_routines",
  "fitness_exercises",
  "fitness_calendar_assignments",
  "fitness_workout_logs",
  "fitness_exercise_notes",
  "fitness_workouts",
  "health_trackers",
  "health_events",
  "health_tracker_items",
  "finance_stores",
  "finance_recurring",
  "finance_loans",
  "finance_loan_rate_periods",
  "finance_loan_amortization_events",
  "finance_loan_balance_adjustments",
  "finance_budgets",
  "finance_budget_rules",
  "user_preferences",
  "finance_goals",
  "finance_savings",
  "finance_monthly_summaries",
  "finance_split_items",
  "finance_investment_groups",
  "finance_investment_assets",
  "finance_wealth_allocations",
  "finance_notifications",
  "share_grants",
  "sync_deletions",
];

// Tables a client must never push through `applyChanges`.
//
// - `finance_monthly_summaries` is recomputed server-side from transactions
//   (`convex/finance/summaryTrigger.ts`) and locally from SQLite triggers
//   (`lib/repositories/finance/triggers.ts`). The switch below has no write case
//   for it by design (comment: "client must NOT push"). Without this guard a push
//   would fall through the switch and be reported accepted + bump the watermark
//   while persisting nothing.
// - `sync_deletions` is the server-only tombstone protocol table. Rows are
//   written exclusively by `recordDeletion()` server-side; clients only ever PULL
//   them and there is no local Drizzle table for them (`lib/sync/tableMap.ts`
//   omits it). A client push has no valid target.
//
// Rejecting here (before the switch) turns a stray push into a loud rejection
// instead of a silent false "accepted".
const SERVER_WRITE_ONLY_TABLES = new Set<TableName>([
  "finance_monthly_summaries",
  "sync_deletions",
]);

const syncChangeValidator = v.object({
  tableName: v.string(),
  recordId: v.string(),
  operation: v.union(
    v.literal("insert"),
    v.literal("update"),
    v.literal("delete"),
  ),
  payload: v.any(),
  clientId: v.string(),
  clientTimestamp: v.number(),
});

export const applyChanges = mutation({
  args: {
    changes: v.array(syncChangeValidator),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const accepted: string[] = [];
    const rejected: string[] = [];
    const insertIdMap: Record<string, string> = {};
    const granteeWatermarkIds = new Set<string>();

    // Sort changes so user_preferences are processed last, allowing other
    // inserts to populate insertIdMap first (needed for activeBudgetId resolution).
    const sorted = [...args.changes].sort((a, b) => {
      if (a.tableName === 'user_preferences' && b.tableName !== 'user_preferences') return 1;
      if (a.tableName !== 'user_preferences' && b.tableName === 'user_preferences') return -1;
      return 0;
    });

    for (const change of sorted) {
      const { tableName, recordId, operation, payload } = change;

      if (!(tableName in TABLE_MAP)) {
        rejected.push(recordId);
        continue;
      }

      if (SERVER_WRITE_ONLY_TABLES.has(tableName as TableName)) {
        console.log(
          '[sync-mutation] rejected: client-write not allowed (server-write-only table)',
          { tableName, recordId, operation, userId },
        );
        rejected.push(recordId);
        continue;
      }

      try {
        switch (tableName as TableName) {
          case "finance_transactions": {
            if (operation === "insert") {
              // Resolve foreign-key IDs (handle local UUID → Convex _id remapping)
              const realAccountId =
                payload.accountId && insertIdMap[payload.accountId as string]
                  ? insertIdMap[payload.accountId as string]
                  : payload.accountId;
              const realCategoryId =
                payload.categoryId && insertIdMap[payload.categoryId as string]
                  ? insertIdMap[payload.categoryId as string]
                  : payload.categoryId;

              // Ordered authorization:
              // 1. Load the account to determine its true owner.
              const account = realAccountId
                ? await ctx.db.get("finance_accounts", realAccountId as Id<"finance_accounts">)
                : null;
              if (!account) {
                console.log('[sync-mutation] finance_transactions insert rejected: account not found', { recordId, accountId: realAccountId });
                rejected.push(recordId);
                continue;
              }
              const accountOwnerId = account.userId;

              // 2. Caller claims this transaction as their own → owner writing own data.
              if (payload.userId === userId) {
                // proceed — existing behavior
              }
              // 3. Caller claims this transaction belongs to the account owner.
              //    Must verify caller holds an active grant on this specific account.
              else if (payload.userId === accountOwnerId) {
                const grant = await ctx.db
                  .query("share_grants")
                  .withIndex("by_resource", (q) =>
                    q.eq("domain", "finance")
                     .eq("resourceType", "account")
                     .eq("resourceId", account._id),
                  )
                  .filter((q) => q.eq(q.field("granteeId"), userId))
                  .filter((q) => q.eq(q.field("ownerId"), accountOwnerId))
                  .first();
                if (!grant) {
                  console.log('[sync-mutation] finance_transactions insert rejected: no active grant', { recordId, accountId: account._id, authUserId: userId, accountOwnerId });
                  rejected.push(recordId);
                  continue;
                }
              }
              // 4. payload.userId is neither the caller nor the verified account owner.
              else {
                console.log('[sync-mutation] finance_transactions insert rejected: userId mismatch', {
                  recordId,
                  payloadUserId: payload.userId,
                  authUserId: userId,
                  accountOwnerId,
                });
                rejected.push(recordId);
                continue;
              }

              // Build patched payload with any resolved foreign-key IDs
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realAccountId !== payload.accountId) {
                patchedPayload.accountId = realAccountId;
              }
              if (realCategoryId !== payload.categoryId) {
                patchedPayload.categoryId = realCategoryId;
              }
              console.log('[sync-mutation] finance_transactions insert accepted', {
                recordId,
                accountIdRemapped: realAccountId !== payload.accountId,
                categoryIdRemapped: realCategoryId !== payload.categoryId,
                payloadKeys: Object.keys(payload as object),
              });
              insertIdMap[recordId] = await ctx.db.insert("finance_transactions", cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
              // Server trigger parity (doc 14): a sync-applied insert must
              // maintain the same three derived stores the direct
              // createTransaction does — credit-cycle accumulation (Phase C,
              // Finding #12 case 2), finance_account_balances, and
              // finance_monthly_summaries. Re-read the inserted row so the
              // maintenance runs against the canonical stored doc (resolved
              // accountId, cleaned payload).
              const insertedTx = await ctx.db.get(
                "finance_transactions",
                insertIdMap[recordId] as Id<"finance_transactions">,
              );
              if (insertedTx) {
                await maintainTransactionWrite(ctx, "insert", undefined, insertedTx);
              }
              await bumpWatermarksForResource(ctx, "account", account._id);
              if (account.userId !== userId) {
                await bumpWatermark(ctx, account.userId);
              }
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const affectedAccountIds = new Set<string>([doc.accountId]);
              if (
                typeof payload.accountId === "string" &&
                payload.accountId !== doc.accountId
              ) {
                affectedAccountIds.add(payload.accountId);
              }
              const cleaned = cleanPayload(payload as Record<string, unknown>, Date.now());
              // The post-patch doc is the old doc merged with the (null-stripped)
              // payload. Server trigger parity (doc 14) needs both old and new
              // state to compute the reverse-old/apply-new diffs.
              const newDoc = { ...doc, ...cleaned } as unknown as Doc<"finance_transactions">;
              await ctx.db.patch(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
                cleaned,
              );
              // Server trigger parity (doc 14): reverse the old transaction's
              // cycle/balance/summary contribution and apply the new one,
              // matching what updateTransaction + the direct-mutation trigger do.
              await maintainTransactionWrite(ctx, "update", doc, newDoc);
              for (const accountId of affectedAccountIds) {
                await bumpWatermarksForResource(ctx, "account", accountId);
                const affectedAccount = await ctx.db.get(
                  "finance_accounts",
                  accountId as Id<"finance_accounts">,
                );
                if (affectedAccount && affectedAccount.userId !== userId) {
                  await bumpWatermark(ctx, affectedAccount.userId);
                }
              }
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const deletedTransactionAccountId = doc.accountId;
              await ctx.db.delete(
                "finance_transactions",
                recordId as Id<"finance_transactions">,
              );
              // Server trigger parity (doc 14): reverse the deleted
              // transaction's cycle/balance/summary contribution, matching
              // what deleteTransaction + the direct-mutation trigger do.
              await maintainTransactionWrite(ctx, "delete", doc, undefined);
              await bumpWatermarksForResource(ctx, "account", deletedTransactionAccountId);
              const deletedTransactionAccount = await ctx.db.get(
                "finance_accounts",
                deletedTransactionAccountId as Id<"finance_accounts">,
              );
              if (deletedTransactionAccount && deletedTransactionAccount.userId !== userId) {
                await bumpWatermark(ctx, deletedTransactionAccount.userId);
              }
            }
            break;
          }
          case "finance_accounts": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                console.log('[sync-mutation] finance_accounts insert rejected: userId mismatch', { recordId, payloadUserId: payload.userId, authUserId: userId });
                rejected.push(recordId);
                continue;
              }
              // Resolve parentAccountId from the same batch (client UUID → real
              // Convex _id) so a sub-account created alongside its parent account
              // points at the actual parent doc.
              const realParentAccountId =
                payload.parentAccountId && insertIdMap[payload.parentAccountId as string]
                  ? insertIdMap[payload.parentAccountId as string]
                  : payload.parentAccountId;
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realParentAccountId !== payload.parentAccountId) {
                patchedPayload.parentAccountId = realParentAccountId;
              }
              insertIdMap[recordId] = await ctx.db.insert("finance_accounts", cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
              // Root-cause fix for the credit-card reset never firing: account
              // creation must open the card's first billing cycle so the reset
              // transition has a row to act on. Idempotent — an existing open
              // cycle short-circuits inside ensureCreditCardCycle.
              const insertedAccount = await ctx.db.get(
                "finance_accounts",
                insertIdMap[recordId] as Id<"finance_accounts">,
              );
              if (insertedAccount && insertedAccount.type === "credit") {
                await ensureCreditCardCycle(ctx, insertedAccount, "es");
              }
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
              if (!doc || doc.userId !== userId) {
                console.log('[sync-mutation] finance_accounts update rejected', {
                  recordId,
                  docFound: !!doc,
                  docUserId: doc?.userId,
                  authUserId: userId,
                });
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
              if (!doc) {
                console.log('[sync-mutation] finance_accounts delete rejected: doc not found', {
                  recordId,
                  authUserId: userId,
                });
                rejected.push(recordId);
                continue;
              }
              if (doc.userId !== userId) {
                console.log('[sync-mutation] finance_accounts delete rejected: userId mismatch', {
                  recordId,
                  docUserId: doc.userId,
                  authUserId: userId,
                });
                rejected.push(recordId);
                continue;
              }
              console.log('[sync-mutation] finance_accounts delete accepted', {
                recordId,
                docUserId: doc.userId,
              });
              await ctx.db.delete(
                "finance_accounts",
                recordId as Id<"finance_accounts">,
              );
            }
            break;
          }
          case "finance_categories": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              // Resolve parent relationships from the same batch. `parentId` is a
              // single id; `parentIds` is an array (every element is a candidate
              // for a parent inserted earlier in this batch — remap each one).
              const realParentId =
                payload.parentId && insertIdMap[payload.parentId as string]
                  ? insertIdMap[payload.parentId as string]
                  : payload.parentId;
              let parentIdsChanged = false;
              const rawParentIds = payload.parentIds as string[] | undefined;
              const realParentIds = Array.isArray(rawParentIds)
                ? rawParentIds.map((pid) => {
                    const mapped = insertIdMap[pid];
                    if (mapped) {
                      parentIdsChanged = true;
                      return mapped;
                    }
                    return pid;
                  })
                : rawParentIds;
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realParentId !== payload.parentId) {
                patchedPayload.parentId = realParentId;
              }
              if (parentIdsChanged) {
                patchedPayload.parentIds = realParentIds;
              }
              insertIdMap[recordId] = await ctx.db.insert("finance_categories", cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_categories",
                recordId as Id<"finance_categories">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "finance_categories",
                recordId as Id<"finance_categories">,
              );
            }
            break;
          }
          case "fitness_routines": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const { id: _dropId1, convexId: _dropCid1, createdAt: _dropCreated1, syncedAt: _dropSynced1, _id: _dropConvexId1, _creationTime: _dropCreationTime1, exercises: _dropExercises1, ...cleanPayload1 } = payload as Record<string, unknown>;
              insertIdMap[recordId] = await ctx.db.insert("fitness_routines", { ...cleanPayload1, updatedAt: Date.now() } as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_routines",
                recordId as Id<"fitness_routines">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const { id: _dropId2, convexId: _dropCid2, createdAt: _dropCreated2, updatedAt: _dropUpdated2, syncedAt: _dropSynced2, _id: _dropConvexId2, _creationTime: _dropCreationTime2, exercises: _dropExercises2, ...cleanPayload2 } = payload as Record<string, unknown>;
              await ctx.db.patch(
                "fitness_routines",
                recordId as Id<"fitness_routines">,
                { ...cleanPayload2, updatedAt: Date.now() } as any,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_routines",
                recordId as Id<"fitness_routines">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_routines",
                recordId as Id<"fitness_routines">,
              );
            }
            break;
          }
          case "fitness_exercises": {
            if (operation === "insert") {
              // Resolve routineId from the same batch (client UUID → real Convex
              // _id) before the ownership lookup and the insert.
              const realRoutineId =
                payload.routineId && insertIdMap[payload.routineId as string]
                  ? insertIdMap[payload.routineId as string]
                  : payload.routineId;
              const routine = await ctx.db.get(
                "fitness_routines",
                realRoutineId as Id<"fitness_routines">,
              );
              if (!routine || routine.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realRoutineId !== payload.routineId) {
                patchedPayload.routineId = realRoutineId;
              }
              const { id: _dropId1, convexId: _dropCid1, createdAt: _dropCreated1, syncedAt: _dropSynced1, _id: _dropConvexId1, _creationTime: _dropCreationTime1, userId: _dropUserId1, ...cleanPayload1 } = patchedPayload as Record<string, unknown>;
              insertIdMap[recordId] = await ctx.db.insert("fitness_exercises", { ...cleanPayload1, updatedAt: Date.now() } as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_exercises",
                recordId as Id<"fitness_exercises">,
              );
              const routine = doc
                ? await ctx.db.get(
                    "fitness_routines",
                    doc.routineId as Id<"fitness_routines">,
                  )
                : null;
              if (!doc || !routine || routine.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const { id: _dropId2, convexId: _dropCid2, createdAt: _dropCreated2, updatedAt: _dropUpdated2, syncedAt: _dropSynced2, _id: _dropConvexId2, _creationTime: _dropCreationTime2, userId: _dropUserId2, ...cleanPayload2 } = payload as Record<string, unknown>;
              await ctx.db.patch(
                "fitness_exercises",
                recordId as Id<"fitness_exercises">,
                { ...cleanPayload2, updatedAt: Date.now() } as any,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_exercises",
                recordId as Id<"fitness_exercises">,
              );
              const routine = doc
                ? await ctx.db.get(
                    "fitness_routines",
                    doc.routineId as Id<"fitness_routines">,
                  )
                : null;
              if (!doc || !routine || routine.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_exercises",
                recordId as Id<"fitness_exercises">,
              );
            }
            break;
          }
          case "fitness_calendar_assignments": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              // Resolve routineId from the same batch (client UUID → real Convex _id).
              const realRoutineId =
                payload.routineId && insertIdMap[payload.routineId as string]
                  ? insertIdMap[payload.routineId as string]
                  : payload.routineId;
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realRoutineId !== payload.routineId) {
                patchedPayload.routineId = realRoutineId;
              }
              const { id: _dropId1, convexId: _dropCid1, createdAt: _dropCreated1, syncedAt: _dropSynced1, _id: _dropConvexId1, _creationTime: _dropCreationTime1, ...cleanPayload1 } = patchedPayload as Record<string, unknown>;
              insertIdMap[recordId] = await ctx.db.insert("fitness_calendar_assignments", { ...cleanPayload1, updatedAt: Date.now() } as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_calendar_assignments",
                recordId as Id<"fitness_calendar_assignments">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const { id: _dropId2, convexId: _dropCid2, createdAt: _dropCreated2, updatedAt: _dropUpdated2, syncedAt: _dropSynced2, _id: _dropConvexId2, _creationTime: _dropCreationTime2, ...cleanPayload2 } = payload as Record<string, unknown>;
              await ctx.db.patch(
                "fitness_calendar_assignments",
                recordId as Id<"fitness_calendar_assignments">,
                { ...cleanPayload2, updatedAt: Date.now() } as any,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_calendar_assignments",
                recordId as Id<"fitness_calendar_assignments">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_calendar_assignments",
                recordId as Id<"fitness_calendar_assignments">,
              );
            }
            break;
          }
          case "fitness_workout_logs": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              // Resolve exerciseId from the same batch (client UUID → real Convex _id).
              const realExerciseId =
                payload.exerciseId && insertIdMap[payload.exerciseId as string]
                  ? insertIdMap[payload.exerciseId as string]
                  : payload.exerciseId;
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realExerciseId !== payload.exerciseId) {
                patchedPayload.exerciseId = realExerciseId;
              }
              const { id: _dropId1, convexId: _dropCid1, createdAt: _dropCreated1, syncedAt: _dropSynced1, _id: _dropConvexId1, _creationTime: _dropCreationTime1, ...cleanPayload1 } = patchedPayload as Record<string, unknown>;
              insertIdMap[recordId] = await ctx.db.insert("fitness_workout_logs", { ...cleanPayload1, updatedAt: Date.now() } as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_workout_logs",
                recordId as Id<"fitness_workout_logs">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const { id: _dropId2, convexId: _dropCid2, createdAt: _dropCreated2, updatedAt: _dropUpdated2, syncedAt: _dropSynced2, _id: _dropConvexId2, _creationTime: _dropCreationTime2, ...cleanPayload2 } = payload as Record<string, unknown>;
              await ctx.db.patch(
                "fitness_workout_logs",
                recordId as Id<"fitness_workout_logs">,
                { ...cleanPayload2, updatedAt: Date.now() } as any,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_workout_logs",
                recordId as Id<"fitness_workout_logs">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_workout_logs",
                recordId as Id<"fitness_workout_logs">,
              );
            }
            break;
          }
          case "fitness_exercise_notes": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              // Resolve exerciseId from the same batch (client UUID → real Convex _id).
              const realExerciseId =
                payload.exerciseId && insertIdMap[payload.exerciseId as string]
                  ? insertIdMap[payload.exerciseId as string]
                  : payload.exerciseId;
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realExerciseId !== payload.exerciseId) {
                patchedPayload.exerciseId = realExerciseId;
              }
              const { id: _dropId1, convexId: _dropCid1, createdAt: _dropCreated1, syncedAt: _dropSynced1, _id: _dropConvexId1, _creationTime: _dropCreationTime1, ...cleanPayload1 } = patchedPayload as Record<string, unknown>;
              insertIdMap[recordId] = await ctx.db.insert("fitness_exercise_notes", { ...cleanPayload1, updatedAt: Date.now() } as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_exercise_notes",
                recordId as Id<"fitness_exercise_notes">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const { id: _dropId2, convexId: _dropCid2, createdAt: _dropCreated2, updatedAt: _dropUpdated2, syncedAt: _dropSynced2, _id: _dropConvexId2, _creationTime: _dropCreationTime2, ...cleanPayload2 } = payload as Record<string, unknown>;
              await ctx.db.patch(
                "fitness_exercise_notes",
                recordId as Id<"fitness_exercise_notes">,
                { ...cleanPayload2, updatedAt: Date.now() } as any,
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_exercise_notes",
                recordId as Id<"fitness_exercise_notes">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.delete(
                "fitness_exercise_notes",
                recordId as Id<"fitness_exercise_notes">,
              );
            }
            break;
          }
          case "fitness_workouts": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              // createdAt/updatedAt are required by schema — keep them on insert
              const { id: _dropId, convexId: _dropCid, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...cleanPayload } = payload as Record<string, unknown>;
              insertIdMap[recordId] = await ctx.db.insert("fitness_workouts", { ...cleanPayload, updatedAt: Date.now() } as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "fitness_workouts",
                recordId as Id<"fitness_workouts">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "fitness_workouts",
                recordId as Id<"fitness_workouts">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "fitness_workouts",
                recordId as Id<"fitness_workouts">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
            await ctx.db.delete(
              "fitness_workouts",
              recordId as Id<"fitness_workouts">,
            );
          }
          break;
        }
        case "health_trackers": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...cleanPayload } = payload as Record<string, unknown>;
            insertIdMap[recordId] = await ctx.db.insert("health_trackers", { ...cleanPayload, updatedAt: Date.now() } as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "health_trackers",
              recordId as Id<"health_trackers">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, updatedAt: _dropUpdated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
            await ctx.db.patch(
              "health_trackers",
              recordId as Id<"health_trackers">,
              { ...patchData, updatedAt: Date.now() },
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "health_trackers",
              recordId as Id<"health_trackers">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "health_trackers",
              recordId as Id<"health_trackers">,
            );
          }
          break;
        }
        case "health_events": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              // Resolve trackerId (parent tracker) and parentEventId (same-table
              // self-reference) from the same batch when their parents were
              // inserted earlier in this applyChanges call.
              const realTrackerId =
                payload.trackerId && insertIdMap[payload.trackerId as string]
                  ? insertIdMap[payload.trackerId as string]
                  : payload.trackerId;
              const realParentEventId =
                payload.parentEventId && insertIdMap[payload.parentEventId as string]
                  ? insertIdMap[payload.parentEventId as string]
                  : payload.parentEventId;
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realTrackerId !== payload.trackerId) {
                patchedPayload.trackerId = realTrackerId;
              }
              if (realParentEventId !== payload.parentEventId) {
                patchedPayload.parentEventId = realParentEventId;
              }
              // createdAt/updatedAt are required by schema — keep them on insert
              const { id: _dropId, convexId: _dropCid, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...cleanPayload } = patchedPayload as Record<string, unknown>;
              insertIdMap[recordId] = await ctx.db.insert("health_events", { ...cleanPayload, updatedAt: Date.now() } as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "health_events",
                recordId as Id<"health_events">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
              await ctx.db.patch(
                "health_events",
                recordId as Id<"health_events">,
                { ...patchData, updatedAt: Date.now() },
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "health_events",
              recordId as Id<"health_events">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "health_events",
              recordId as Id<"health_events">,
            );
          }
          break;
        }
        case "health_tracker_items": {
            if (operation === "insert") {
              if (payload.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              // Resolve trackerId (parent tracker) and parentId (same-table
              // self-reference) from the same batch when their parents were
              // inserted earlier in this applyChanges call.
              const realTrackerId =
                payload.trackerId && insertIdMap[payload.trackerId as string]
                  ? insertIdMap[payload.trackerId as string]
                  : payload.trackerId;
              const realParentId =
                payload.parentId && insertIdMap[payload.parentId as string]
                  ? insertIdMap[payload.parentId as string]
                  : payload.parentId;
              const patchedPayload = { ...payload } as Record<string, unknown>;
              if (realTrackerId !== payload.trackerId) {
                patchedPayload.trackerId = realTrackerId;
              }
              if (realParentId !== payload.parentId) {
                patchedPayload.parentId = realParentId;
              }
              // createdAt/updatedAt are required by schema — keep them on insert
              const { id: _dropId, convexId: _dropCid, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...cleanPayload } = patchedPayload as Record<string, unknown>;
              insertIdMap[recordId] = await ctx.db.insert("health_tracker_items", { ...cleanPayload, updatedAt: Date.now() } as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "health_tracker_items",
                recordId as Id<"health_tracker_items">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
              await ctx.db.patch(
                "health_tracker_items",
                recordId as Id<"health_tracker_items">,
                { ...patchData, updatedAt: Date.now() },
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "health_tracker_items",
              recordId as Id<"health_tracker_items">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "health_tracker_items",
              recordId as Id<"health_tracker_items">,
            );
          }
          break;
        }
        case "finance_stores": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
              insertIdMap[recordId] = await ctx.db.insert("finance_stores", cleanPayload(payload as Record<string, unknown>, Date.now()) as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_stores",
                recordId as Id<"finance_stores">,
              );
              if (!doc || doc.userId !== userId) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_stores",
                recordId as Id<"finance_stores">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_stores",
              recordId as Id<"finance_stores">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_stores",
              recordId as Id<"finance_stores">,
            );
          }
          break;
        }
        case "finance_recurring": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Resolve all foreign-key IDs created in the same push batch:
            // accountId/categoryId (fresh account/category), and the optional
            // loanId/budgetRuleId/creditAccountId links.
            const realAccountId =
              payload.accountId && insertIdMap[payload.accountId as string]
                ? insertIdMap[payload.accountId as string]
                : payload.accountId;
            const realCategoryId =
              payload.categoryId && insertIdMap[payload.categoryId as string]
                ? insertIdMap[payload.categoryId as string]
                : payload.categoryId;
            const realLoanId =
              payload.loanId && insertIdMap[payload.loanId as string]
                ? insertIdMap[payload.loanId as string]
                : payload.loanId;
            const realBudgetRuleId =
              payload.budgetRuleId && insertIdMap[payload.budgetRuleId as string]
                ? insertIdMap[payload.budgetRuleId as string]
                : payload.budgetRuleId;
            const realCreditAccountId =
              payload.creditAccountId && insertIdMap[payload.creditAccountId as string]
                ? insertIdMap[payload.creditAccountId as string]
                : payload.creditAccountId;
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realAccountId !== payload.accountId) patchedPayload.accountId = realAccountId;
            if (realCategoryId !== payload.categoryId) patchedPayload.categoryId = realCategoryId;
            if (realLoanId !== payload.loanId) patchedPayload.loanId = realLoanId;
            if (realBudgetRuleId !== payload.budgetRuleId) patchedPayload.budgetRuleId = realBudgetRuleId;
            if (realCreditAccountId !== payload.creditAccountId) patchedPayload.creditAccountId = realCreditAccountId;
            insertIdMap[recordId] = await ctx.db.insert("finance_recurring", cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_recurring",
              recordId as Id<"finance_recurring">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
                "finance_recurring",
                recordId as Id<"finance_recurring">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_recurring",
              recordId as Id<"finance_recurring">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_recurring",
              recordId as Id<"finance_recurring">,
            );
          }
          break;
        }
        case "finance_loans": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Resolve foreign-key IDs created in the same push batch. accountId
            // points at a (possibly fresh) account; recurringId at a fresh
            // recurring. counterpartyId is NOT remapped — it references a
            // `users` doc (auth ID), never a client UUID.
            const realAccountId =
              payload.accountId && insertIdMap[payload.accountId as string]
                ? insertIdMap[payload.accountId as string]
                : payload.accountId;
            const realRecurringId =
              payload.recurringId && insertIdMap[payload.recurringId as string]
                ? insertIdMap[payload.recurringId as string]
                : payload.recurringId;
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realAccountId !== payload.accountId) {
              patchedPayload.accountId = realAccountId;
            }
            if (realRecurringId !== payload.recurringId) {
              patchedPayload.recurringId = realRecurringId;
            }
            insertIdMap[recordId] = await ctx.db.insert("finance_loans", cleanLoanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_loans",
              recordId as Id<"finance_loans">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
                "finance_loans",
                recordId as Id<"finance_loans">,
                cleanLoanPayload(payload as Record<string, unknown>, Date.now()),
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_loans",
              recordId as Id<"finance_loans">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_loans",
              recordId as Id<"finance_loans">,
            );
          }
          break;
        }
        case "finance_loan_rate_periods": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Resolve foreign-key ID: if the loan was inserted earlier in this
            // same batch, its client UUID is in insertIdMap — substitute the
            // real Convex _id so the child row points at the actual loan doc.
            const realLoanId =
              payload.loanId && insertIdMap[payload.loanId as string]
                ? insertIdMap[payload.loanId as string]
                : payload.loanId;
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realLoanId !== payload.loanId) {
              patchedPayload.loanId = realLoanId;
            }
            insertIdMap[recordId] = await ctx.db.insert("finance_loan_rate_periods", cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_loan_rate_periods",
              recordId as Id<"finance_loan_rate_periods">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
              await ctx.db.patch(
                "finance_loan_rate_periods",
                recordId as Id<"finance_loan_rate_periods">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_loan_rate_periods",
              recordId as Id<"finance_loan_rate_periods">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_loan_rate_periods",
              recordId as Id<"finance_loan_rate_periods">,
            );
          }
          break;
        }
        case "finance_loan_amortization_events": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Resolve foreign-key IDs for rows created in the same push batch:
            // loanId (parent loan), plus principalTransactionId / feeTransactionId
            // when the underlying transactions were also pushed this batch.
            const realLoanId =
              payload.loanId && insertIdMap[payload.loanId as string]
                ? insertIdMap[payload.loanId as string]
                : payload.loanId;
            const realPrincipalTxId =
              payload.principalTransactionId && insertIdMap[payload.principalTransactionId as string]
                ? insertIdMap[payload.principalTransactionId as string]
                : payload.principalTransactionId;
            const realFeeTxId =
              payload.feeTransactionId && insertIdMap[payload.feeTransactionId as string]
                ? insertIdMap[payload.feeTransactionId as string]
                : payload.feeTransactionId;
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realLoanId !== payload.loanId) {
              patchedPayload.loanId = realLoanId;
            }
            if (realPrincipalTxId !== payload.principalTransactionId) {
              patchedPayload.principalTransactionId = realPrincipalTxId;
            }
            if (realFeeTxId !== payload.feeTransactionId) {
              patchedPayload.feeTransactionId = realFeeTxId;
            }
            insertIdMap[recordId] = await ctx.db.insert("finance_loan_amortization_events", cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_loan_amortization_events",
              recordId as Id<"finance_loan_amortization_events">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
              await ctx.db.patch(
                "finance_loan_amortization_events",
                recordId as Id<"finance_loan_amortization_events">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_loan_amortization_events",
              recordId as Id<"finance_loan_amortization_events">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_loan_amortization_events",
              recordId as Id<"finance_loan_amortization_events">,
            );
          }
          break;
        }
        case "finance_loan_balance_adjustments": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const realLoanId =
              payload.loanId && insertIdMap[payload.loanId as string]
                ? insertIdMap[payload.loanId as string]
                : payload.loanId;
            const patchedPayload = { ...payload, loanId: realLoanId } as Record<string, unknown>;
            insertIdMap[recordId] = await ctx.db.insert(
              "finance_loan_balance_adjustments",
              cleanPayload(patchedPayload, Date.now()) as any,
            );
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_loan_balance_adjustments",
              recordId as Id<"finance_loan_balance_adjustments">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "finance_loan_balance_adjustments",
              recordId as Id<"finance_loan_balance_adjustments">,
              cleanPayload(payload as Record<string, unknown>, Date.now()),
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_loan_balance_adjustments",
              recordId as Id<"finance_loan_balance_adjustments">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_loan_balance_adjustments",
              recordId as Id<"finance_loan_balance_adjustments">,
            );
          }
          break;
        }
        case "finance_budgets": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
              insertIdMap[recordId] = await ctx.db.insert("finance_budgets", cleanPayload(payload as Record<string, unknown>, Date.now()) as any);
            } else if (operation === "update") {
              const doc = await ctx.db.get(
                "finance_budgets",
                recordId as Id<"finance_budgets">,
              );
              if (
                !doc ||
                (doc.userId !== userId &&
                  !(await hasBudgetGrant(ctx, userId, doc._id)))
              ) {
                rejected.push(recordId);
                continue;
              }
              await ctx.db.patch(
                "finance_budgets",
                recordId as Id<"finance_budgets">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_budgets",
              recordId as Id<"finance_budgets">,
            );
            if (
              !doc ||
              (doc.userId !== userId &&
                !(await hasBudgetGrant(ctx, userId, doc._id)))
            ) {
              rejected.push(recordId);
              continue;
            }
            // Mirror legacy `archiveBudget`: detach the budget's rules so
            // they become invisible to the engine after the budget is gone.
            const rules = await collectAllPaginated<Doc<"finance_budget_rules">>(
              ctx,
              "finance_budget_rules",
              "by_budget",
              (q) => q.eq("budgetId", doc._id),
            );
            for (const rule of rules) {
              await ctx.db.patch(rule._id, {
                budgetId: undefined,
                updatedAt: Date.now(),
              });
            }
            await ctx.db.delete(
              "finance_budgets",
              recordId as Id<"finance_budgets">,
            );
          }
          break;
        }
        case "finance_budget_rules": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // The caller may attach a rule to a budget they own OR that is
            // shared to them via a budget-root grant. Resolve fresh-batch
            // UUIDs through insertIdMap before both the ownership check AND the
            // insert — the RESOLVED budgetId (plus categoryId / goalId) is what
            // must be persisted, not the original client UUID.
            const realBudgetId =
              payload.budgetId && insertIdMap[payload.budgetId as string]
                ? insertIdMap[payload.budgetId as string]
                : payload.budgetId;
            const realCategoryId =
              payload.categoryId && insertIdMap[payload.categoryId as string]
                ? insertIdMap[payload.categoryId as string]
                : payload.categoryId;
            const realGoalId =
              payload.goalId && insertIdMap[payload.goalId as string]
                ? insertIdMap[payload.goalId as string]
                : payload.goalId;
            if (realBudgetId) {
              const budget = realBudgetId
                ? await ctx.db.get("finance_budgets", realBudgetId as Id<"finance_budgets">)
                : null;
              const allowed = budget && (
                budget.userId === userId ||
                (await hasBudgetGrant(ctx, userId, budget._id))
              );
              if (!allowed) {
                rejected.push(recordId);
                continue;
              }
            }
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realBudgetId !== payload.budgetId) patchedPayload.budgetId = realBudgetId;
            if (realCategoryId !== payload.categoryId) patchedPayload.categoryId = realCategoryId;
            if (realGoalId !== payload.goalId) patchedPayload.goalId = realGoalId;
            insertIdMap[recordId] = await ctx.db.insert("finance_budget_rules", cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_budget_rules",
              recordId as Id<"finance_budget_rules">,
            );
            if (
              !doc ||
              (doc.userId !== userId &&
                !(await hasBudgetGrant(ctx, userId, doc.budgetId)))
            ) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
                "finance_budget_rules",
                recordId as Id<"finance_budget_rules">,
                {
                  ...cleanPayload(payload as Record<string, unknown>, Date.now()),
                  // Preserve ownership: a grantee's payload must not transfer
                  // the rule to them. The doc keeps its original userId.
                  userId: doc.userId,
                },
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_budget_rules",
              recordId as Id<"finance_budget_rules">,
            );
            if (
              !doc ||
              (doc.userId !== userId &&
                !(await hasBudgetGrant(ctx, userId, doc.budgetId)))
            ) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_budget_rules",
              recordId as Id<"finance_budget_rules">,
            );
          }
          break;
        }
        case "user_preferences": {
          // Resolve activeBudgetId value from local UUID → Convex _id
          const prefPayload = payload as Record<string, unknown>;
          if (prefPayload.key === 'activeBudgetId' && typeof prefPayload.value === 'string') {
            const realId = insertIdMap[prefPayload.value];
            if (realId) {
              prefPayload.value = realId;
            }
          }
          if (operation === "insert") {
            if (prefPayload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            insertIdMap[recordId] = await ctx.db.insert("user_preferences", cleanPayload(prefPayload, Date.now()) as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "user_preferences",
              recordId as Id<"user_preferences">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
              "user_preferences",
              recordId as Id<"user_preferences">,
              cleanPayload(prefPayload, Date.now()),
            );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "user_preferences",
              recordId as Id<"user_preferences">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "user_preferences",
              recordId as Id<"user_preferences">,
            );
          }
          break;
        }
        case "finance_goals": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Resolve categoryId from the same batch (client UUID → real Convex _id).
            const realCategoryId =
              payload.categoryId && insertIdMap[payload.categoryId as string]
                ? insertIdMap[payload.categoryId as string]
                : payload.categoryId;
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realCategoryId !== payload.categoryId) {
              patchedPayload.categoryId = realCategoryId;
            }
            if (payload.recurringId && insertIdMap[payload.recurringId as string]) {
              patchedPayload.recurringId = insertIdMap[payload.recurringId as string];
            }
            insertIdMap[recordId] = await ctx.db.insert("finance_goals", cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_goals",
              recordId as Id<"finance_goals">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
                "finance_goals",
                recordId as Id<"finance_goals">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
          } else if (operation === "delete") {
            const doc = await ctx.db.get(
              "finance_goals",
              recordId as Id<"finance_goals">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_goals",
              recordId as Id<"finance_goals">,
            );
          }
          break;
        }
        case "finance_investment_groups": {
          if (operation === "insert") {
            if (payload.userId !== userId) { rejected.push(recordId); continue; }
            const parentGroupId = payload.parentGroupId && insertIdMap[payload.parentGroupId as string]
              ? insertIdMap[payload.parentGroupId as string]
              : payload.parentGroupId;
            const patchedPayload = { ...payload, ...(parentGroupId !== payload.parentGroupId ? { parentGroupId } : {}) } as Record<string, unknown>;
            insertIdMap[recordId] = await ctx.db.insert("finance_investment_groups", cleanPayload(patchedPayload, Date.now()) as any);
          } else {
            const doc = await ctx.db.get("finance_investment_groups", recordId as Id<"finance_investment_groups">);
            if (!doc || doc.userId !== userId) { rejected.push(recordId); continue; }
            if (operation === "update") {
              await ctx.db.patch("finance_investment_groups", recordId as Id<"finance_investment_groups">, cleanPayload(payload as Record<string, unknown>, Date.now()));
            } else if (operation === "delete") {
              await ctx.db.delete("finance_investment_groups", recordId as Id<"finance_investment_groups">);
            }
          }
          break;
        }
        case "finance_investment_assets": {
          if (operation === "insert") {
            if (payload.userId !== userId) { rejected.push(recordId); continue; }
            const parentGroupId = payload.parentGroupId && insertIdMap[payload.parentGroupId as string]
              ? insertIdMap[payload.parentGroupId as string]
              : payload.parentGroupId;
            const patchedPayload = { ...payload, ...(parentGroupId !== payload.parentGroupId ? { parentGroupId } : {}) } as Record<string, unknown>;
            insertIdMap[recordId] = await ctx.db.insert("finance_investment_assets", cleanPayload(patchedPayload, Date.now()) as any);
          } else {
            const doc = await ctx.db.get("finance_investment_assets", recordId as Id<"finance_investment_assets">);
            if (!doc || doc.userId !== userId) { rejected.push(recordId); continue; }
            if (operation === "update") await ctx.db.patch("finance_investment_assets", recordId as Id<"finance_investment_assets">, cleanPayload(payload as Record<string, unknown>, Date.now()));
            else if (operation === "delete") await ctx.db.delete("finance_investment_assets", recordId as Id<"finance_investment_assets">);
          }
          break;
        }
        case "finance_wealth_allocations": {
          if (operation === "insert") {
            if (payload.userId !== userId) { rejected.push(recordId); continue; }
            const patchedPayload = { ...payload } as Record<string, unknown>;
            for (const field of ["transactionId", "goalId", "assetId"] as const) {
              const value = payload[field];
              if (value && insertIdMap[value as string]) patchedPayload[field] = insertIdMap[value as string];
            }
            insertIdMap[recordId] = await ctx.db.insert("finance_wealth_allocations", cleanPayload(patchedPayload, Date.now()) as any);
          } else {
            const doc = await ctx.db.get("finance_wealth_allocations", recordId as Id<"finance_wealth_allocations">);
            if (!doc || doc.userId !== userId) { rejected.push(recordId); continue; }
            if (operation === "update") await ctx.db.patch("finance_wealth_allocations", recordId as Id<"finance_wealth_allocations">, cleanPayload(payload as Record<string, unknown>, Date.now()));
            else if (operation === "delete") await ctx.db.delete("finance_wealth_allocations", recordId as Id<"finance_wealth_allocations">);
          }
          break;
        }
        case "finance_savings": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            insertIdMap[recordId] = await ctx.db.insert("finance_savings", cleanPayload(payload as Record<string, unknown>, Date.now()) as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get(
              "finance_savings",
              recordId as Id<"finance_savings">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.patch(
                "finance_savings",
                recordId as Id<"finance_savings">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
            } else if (operation === "delete") {
              const doc = await ctx.db.get(
                "finance_savings",
              recordId as Id<"finance_savings">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete(
              "finance_savings",
              recordId as Id<"finance_savings">,
            );
          }
          break;
        }
        case "finance_split_items": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Resolve foreign-key IDs from the same batch: transactionId (the
            // parent split transaction) plus the optional categoryId / savingId.
            const realTransactionId =
              payload.transactionId && insertIdMap[payload.transactionId as string]
                ? insertIdMap[payload.transactionId as string]
                : payload.transactionId;
            const realCategoryId =
              payload.categoryId && insertIdMap[payload.categoryId as string]
                ? insertIdMap[payload.categoryId as string]
                : payload.categoryId;
            const realSavingId =
              payload.savingId && insertIdMap[payload.savingId as string]
                ? insertIdMap[payload.savingId as string]
                : payload.savingId;
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realTransactionId !== payload.transactionId) patchedPayload.transactionId = realTransactionId;
            if (realCategoryId !== payload.categoryId) patchedPayload.categoryId = realCategoryId;
            if (realSavingId !== payload.savingId) patchedPayload.savingId = realSavingId;
            const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...insertData } = patchedPayload as Record<string, unknown>;
            insertIdMap[recordId] = await ctx.db.insert("finance_split_items", { ...insertData, updatedAt: Date.now() } as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get("finance_split_items", recordId as Id<"finance_split_items">);
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const { id: _dropId, convexId: _dropCid, createdAt: _dropCreated, updatedAt: _dropUpdated, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
            await ctx.db.patch("finance_split_items", recordId as Id<"finance_split_items">, { ...patchData, updatedAt: Date.now() });
          } else if (operation === "delete") {
            const doc = await ctx.db.get("finance_split_items", recordId as Id<"finance_split_items">);
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete("finance_split_items", recordId as Id<"finance_split_items">);
          }
          break;
        }
        case "finance_notifications": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Resolve loanId from the same batch (client UUID → real Convex _id)
            // so a notification pushed alongside its loan points at the loan doc.
            const realLoanId =
              payload.loanId && insertIdMap[payload.loanId as string]
                ? insertIdMap[payload.loanId as string]
                : payload.loanId;
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realLoanId !== payload.loanId) {
              patchedPayload.loanId = realLoanId;
            }
            const { id: _dropId, convexId: _dropCid, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...insertData } = patchedPayload as Record<string, unknown>;
            insertIdMap[recordId] = await ctx.db.insert("finance_notifications", { ...insertData, updatedAt: Date.now() } as any);
          } else if (operation === "update") {
            const doc = await ctx.db.get("finance_notifications", recordId as Id<"finance_notifications">);
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const { id: _dropId, convexId: _dropCid, syncedAt: _dropSynced, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
            await ctx.db.patch("finance_notifications", recordId as Id<"finance_notifications">, { ...patchData, updatedAt: Date.now() });
          } else if (operation === "delete") {
            const doc = await ctx.db.get("finance_notifications", recordId as Id<"finance_notifications">);
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete("finance_notifications", recordId as Id<"finance_notifications">);
          }
          break;
        }
        case "share_grants": {
          if (operation === "insert") {
            if (payload.ownerId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // ownerId / granteeId are auth user IDs — never client UUIDs, do NOT
            // remap. resourceId, however, can reference a resource created
            // earlier in the same batch (e.g. a brand-new account being shared);
            // resolve it so the stored grant points at the real Convex _id
            // instead of silently keeping the client UUID.
            const realResourceId =
              payload.resourceId && insertIdMap[payload.resourceId as string]
                ? insertIdMap[payload.resourceId as string]
                : payload.resourceId;
            const patchedPayload = { ...payload } as Record<string, unknown>;
            if (realResourceId !== payload.resourceId) {
              patchedPayload.resourceId = realResourceId;
            }
            const { id: _dropId, convexId: _dropCid, syncedAt: _dropSynced, grantId: _dropGrantId, _id: _dropConvexId, _creationTime: _dropCreationTime, ...insertData } = patchedPayload as Record<string, unknown>;
            insertIdMap[recordId] = await ctx.db.insert("share_grants", { ...insertData, updatedAt: Date.now() } as any);
            if (payload.granteeId) {
              granteeWatermarkIds.add(payload.granteeId as string);
            }
          } else if (operation === "update") {
            const doc = await ctx.db.get("share_grants", recordId as Id<"share_grants">);
            if (!doc || doc.ownerId !== userId) {
              rejected.push(recordId);
              continue;
            }
            const { id: _dropId, convexId: _dropCid, updatedAt: _dropUpdated, syncedAt: _dropSynced, grantId: _dropGrantId, _id: _dropConvexId, _creationTime: _dropCreationTime, ...patchData } = payload as Record<string, unknown>;
            await ctx.db.patch("share_grants", recordId as Id<"share_grants">, { ...patchData, updatedAt: Date.now() });
            if (doc.granteeId) {
              granteeWatermarkIds.add(doc.granteeId);
            }
          } else if (operation === "delete") {
            const doc = await ctx.db.get("share_grants", recordId as Id<"share_grants">);
            if (!doc || doc.ownerId !== userId) {
              rejected.push(recordId);
              continue;
            }
            await ctx.db.delete("share_grants", recordId as Id<"share_grants">);
            // Notify the grantee so their pull removes the stale local row.
            if (doc.granteeId) {
              await recordDeletion(ctx, doc.granteeId, "share_grants", recordId);
              granteeWatermarkIds.add(doc.granteeId);
            }
          }
          break;
        }
        // finance_monthly_summaries is computed server-side — client must NOT push
      }

      if (operation === "delete") {
        await recordDeletion(ctx, userId, tableName, recordId);
      }

      accepted.push(recordId);
      } catch (err) {
        console.error('[sync] applyChanges: error processing change', { tableName, operation, recordId, err });
        rejected.push(recordId);
      }
    }

    if (accepted.length > 0) {
      console.log('[sync] applyChanges: bumping watermark for', { userId, acceptedCount: accepted.length });
      await bumpWatermark(ctx, userId);
      // Bump watermarks for share_grants grantees so their watch query fires
      // and triggers a pull. Without this, the grantee only learns about new
      // or revoked grants via Convex's cross-user subscription invalidation,
      // which is unreliable for this specific table.
      for (const granteeId of granteeWatermarkIds) {
        if (granteeId !== userId) {
          await bumpWatermark(ctx, granteeId as Id<"users">);
        }
      }
    }

    return { accepted, rejected, insertIdMap };
  },
});

// Per-table sync strategy. Every read MUST be scoped to the calling user via
// an index (or a parent ownership path) AND limited to rows changed since
// `lastPulledAt` using index pushdown (`.gte(timeField, since)`).
// This replaces the old pattern of full `.collect()` + JS `.filter(isChangedSince)`
// which wasted ~91% I/O on zero-change polls.
//
// Tables with `updatedAt` in the Convex schema use `timeField: "updatedAt"` with
// the dedicated `by_*_updatedAt` composite index. Tables without `updatedAt` use
// `timeField: "_creationTime"` — Convex auto-appends `_creationTime` to every index
// so any user-scoped index supports `.gte("_creationTime", since)`.
type SyncTableStrategy =
  | { kind: "user"; index: string; field?: string; timeField: "updatedAt" | "_creationTime" | "deletedAt" }
  | { kind: "via_routines"; timeField: "updatedAt" | "_creationTime" }
  | { kind: "via_loans"; childIndex: string; timeField: "updatedAt" | "_creationTime" }
  | { kind: "via_grants" }
  | { kind: "owner_or_grantee"; timeField: "updatedAt" | "_creationTime" };

const TABLE_SYNC_STRATEGY: Record<TableName, SyncTableStrategy> = {
  // ── Tables with updatedAt → use by_*_updatedAt index ─────────────
  finance_transactions:       { kind: "via_grants" },
  finance_accounts:           { kind: "via_grants" },
  finance_categories:         { kind: "via_grants" },
  finance_stores:             { kind: "via_grants" },
  finance_recurring:          { kind: "via_grants" },
  finance_loans:              { kind: "via_grants" },
  finance_savings:            { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_budgets:            { kind: "via_grants" },
  finance_budget_rules:       { kind: "via_grants" },
  user_preferences:           { kind: "user", index: "by_user_updatedAt", field: "userId", timeField: "updatedAt" },
  finance_goals:              { kind: "via_grants" },
  finance_monthly_summaries:  { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  fitness_workouts:           { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  health_events:              { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  health_tracker_items:       { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },

  // ── Tables with updatedAt → use by_*_updatedAt index ─────────────
  fitness_routines:           { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  fitness_calendar_assignments:{ kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  fitness_workout_logs:       { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  fitness_exercise_notes:     { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  health_trackers:            { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  finance_split_items:        { kind: "via_grants" },
  finance_investment_groups:  { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_investment_assets:  { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_wealth_allocations: { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_notifications:      { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  share_grants:               { kind: "owner_or_grantee", timeField: "updatedAt" },

  // ── Delete tombstones ─────────────────────────────────────────────
  sync_deletions:             { kind: "user", index: "by_user_deletedAt", field: "userId", timeField: "deletedAt" },

  // ── Child tables (owned via parent) ──────────────────────────────
  fitness_exercises:           { kind: "via_routines", timeField: "updatedAt" },
  finance_loan_rate_periods:   { kind: "via_loans", childIndex: "by_loanId_updatedAt", timeField: "updatedAt" },
  finance_loan_amortization_events: { kind: "via_loans", childIndex: "by_loanId_updatedAt", timeField: "updatedAt" },
  finance_loan_balance_adjustments: { kind: "via_loans", childIndex: "by_loanId_updatedAt", timeField: "updatedAt" },
};

type SyncChangeRow = {
  tableName: string;
  recordId: string;
  convexId: string;
  operation: "insert" | "update" | "delete";
  payload: Record<string, unknown>;
  serverTimestamp: number;
};

type PullCursor = {
  tableIndex: number;
  /** Offset into the filtered, user-scoped result set for the current table. */
  offset: number;
};

/**
 * Invocation-scoped caches shared by every table branch of a single
 * getChangesSinceImpl call. Created fresh in the handler so nothing leaks
 * between query invocations or between the owner and grantee sides of a call:
 * grant lists are cached per (granteeId, domain) / ownerId key, and shared
 * root snapshots are cached per (ownerId, resourceType, resourceId).
 */
type SharedPullCache = {
  grantCache: GrantListCache;
  snapshotCache: SharedSnapshotCache;
  snapshotLoadOptions: SharedSnapshotLoadOptions;
  /** Full shared snapshot array for this invocation (null until first load). */
  snapshots: SharedFinanceSnapshot[] | null;
};

/**
 * Load the grantee's complete shared finance snapshots once per invocation
 * and reuse them for every table branch (via_grants snapshot tables, the
 * via_loans shared-loan discovery). The per-root `snapshotCache` guarantees
 * each distinct root is built at most once even on a cache miss.
 */
async function loadSharedSnapshotsCached(
  ctx: QueryCtx,
  userId: Id<"users">,
  pullCache: SharedPullCache,
): Promise<SharedFinanceSnapshot[]> {
  if (!pullCache.snapshots) {
    pullCache.snapshots = await loadSharedFinanceSnapshots(
      ctx,
      userId,
      { scope: "all" } satisfies ScopeArgs,
      undefined,
      pullCache.snapshotCache,
      pullCache.grantCache,
      pullCache.snapshotLoadOptions,
    );
  }
  return pullCache.snapshots;
}

function toSyncRow(
  tableName: TableName,
  doc: { _id: string } & Record<string, unknown>,
  now: number,
  extraPayload?: Record<string, unknown>,
): SyncChangeRow {
  const isDeletion = tableName === "sync_deletions";
  const targetId = isDeletion ? (doc.recordId as string) : doc._id;
  return {
    tableName: isDeletion ? (doc.tableName as string) : tableName,
    recordId: targetId,
    convexId: targetId,
    operation: isDeletion ? "delete" : "insert",
    payload: isDeletion ? {} : { ...doc, ...extraPayload },
    serverTimestamp: now,
  };
}

/**
 * Load every row (changed since `since`) for one table using index pushdown.
 * Uses `.gte(timeField, since)` on the appropriate index instead of
 * full `.collect()` + JS `.filter(isChangedSince)`, eliminating ~91% I/O
 * on zero-change polls.
 *
 * Tables with `updatedAt` use their `by_*_updatedAt` composite index.
 * Tables without `updatedAt` use `_creationTime` (auto-appended to every index).
 * Child tables (exercises, loan rate periods / amortization) are loaded via
 * the parent's ownership index with the same pushdown.
 */
async function loadUserTableChanges(
  ctx: { db: any },
  tableName: TableName,
  userId: Id<"users">,
  since: number,
  pullCache: SharedPullCache,
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  const strategy = TABLE_SYNC_STRATEGY[tableName];
  const table = TABLE_MAP[tableName];

  if (strategy.kind === "user") {
    const field = strategy.field ?? "userId";
    return await ctx.db
      .query(table)
      .withIndex(strategy.index, (q: any) => q.eq(field, userId).gte(strategy.timeField, since))
      .collect();
  }

  if (strategy.kind === "via_grants") {
    return await loadViaGrantsTableChanges(ctx as QueryCtx, userId, tableName, since, pullCache);
  }

  if (strategy.kind === "owner_or_grantee") {
    return await loadOwnerOrGranteeChanges(ctx as QueryCtx, userId, since, strategy.timeField);
  }

  if (strategy.kind === "via_routines") {
    const routines = await ctx.db
      .query("fitness_routines")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .collect();
    const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];
    for (const routine of routines) {
      const exercises = await ctx.db
        .query("fitness_exercises")
        .withIndex("by_routine_updatedAt", (q: any) => q.eq("routineId", routine._id).gte(strategy.timeField, since))
        .collect();
      for (const ex of exercises) {
        out.push({ ...ex, userId });
      }
    }
    return out;
  }

  // via_loans
  const loans = await ctx.db
    .query("finance_loans")
    .withIndex("by_userId", (q: any) => q.eq("userId", userId))
    .collect();
  // A grantee must also receive the children of loans that were shared to
  // them. The loan ROOT rows reach grantees via loadSharedFinanceSnapshots
  // (the same snapshot source sharedAccess.ts uses for the via_grants root
  // tables) — enumerate those loans too so their rate periods / amortization
  // events are pulled. Dedupe by loan _id so each parent is queried once.
  const sharedSnapshots = await loadSharedSnapshotsCached(
    ctx as QueryCtx,
    userId,
    pullCache,
  );
  const seenLoanIds = new Set<string>();
  for (const loan of loans) seenLoanIds.add(loan._id);
  for (const snapshot of sharedSnapshots) {
    for (const loan of snapshot.loans) seenLoanIds.add(loan._id);
  }
  const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];
  for (const loanId of seenLoanIds) {
    const children = await ctx.db
      .query(table)
      .withIndex(strategy.childIndex, (q: any) => q.eq("loanId", loanId).gte(strategy.timeField, since))
      .collect();
    for (const child of children) {
      out.push(child);
    }
  }
  return out;
}

async function loadOwnedFinanceRows(
  ctx: QueryCtx,
  userId: Id<"users">,
  tableName: TableName,
  since: number,
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  const table = TABLE_MAP[tableName];
  switch (tableName) {
    case "finance_accounts":
    case "finance_categories":
    case "finance_stores":
    case "finance_recurring":
    case "finance_loans":
      return await (ctx.db.query(table as any) as any)
        .withIndex("by_userId_updatedAt", (q: any) => q.eq("userId", userId).gte("updatedAt", since))
        .collect();
    case "finance_transactions":
    case "finance_budgets":
    case "finance_budget_rules":
    case "finance_goals":
    case "finance_split_items":
      return await (ctx.db.query(table as any) as any)
        .withIndex("by_user_updatedAt", (q: any) => q.eq("userId", userId).gte("updatedAt", since))
        .collect();
    case "finance_investment_groups":
    case "finance_investment_assets":
    case "finance_wealth_allocations":
      return await (ctx.db.query(table as any) as any)
        .withIndex("by_userId_updatedAt", (q: any) => q.eq("userId", userId).gte("updatedAt", since))
        .collect();
    default:
      return [];
  }
}

async function loadViaGrantsTableChanges(
  ctx: QueryCtx,
  userId: Id<"users">,
  tableName: TableName,
  since: number,
  pullCache: SharedPullCache,
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  const owned = await loadOwnedFinanceRows(ctx, userId, tableName, since);
  const shared = await loadSharedFinanceEntities(ctx, userId, tableName, since, pullCache);
  const seen = new Set<string>();
  const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];
  for (const row of [...owned, ...shared]) {
    if (seen.has(row._id)) continue;
    seen.add(row._id);
    out.push(row);
  }
  return out;
}

/**
 * Load finance rows that are visible to a grantee because another user shared
 * a finance resource with them. Used for the `via_grants` sync strategy.
 *
 * - Accounts and transactions are loaded directly (transactions use the
 *   `by_accountId_updatedAt` index added in Phase 1).
 * - All other finance tables are derived from the shared snapshots produced by
 *   `loadSharedFinanceSnapshots` and filtered by `updatedAt`.
 *
 * Also handles the **owner-side cascade**: when the user owns accounts that
 * have been shared with grantees, entities created by grantees on those
 * accounts (e.g. categories, stores) must be synced back to the owner.
 * Without this, the owner would never see categories a grantee created and
 * used in transactions on the owner's account.
 */
async function loadSharedFinanceEntities(
  ctx: QueryCtx,
  userId: Id<"users">,
  tableName: TableName,
  since: number,
  pullCache: SharedPullCache,
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  if (tableName === "finance_accounts") {
    const grants = await listGrantsForGrantee(
      ctx,
      userId,
      FINANCE_DOMAIN,
      pullCache.grantCache,
      pullCache.snapshotLoadOptions,
    );
    const out: Doc<"finance_accounts">[] = [];
    for (const grant of grants) {
      if (grant.resourceType !== "account") continue;
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (account && account.userId === grant.ownerId && account.updatedAt >= since) {
        out.push(account);
      }
    }
    return out;
  }

  const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];

  if (tableName === "finance_transactions") {
    const grants = await listGrantsForGrantee(
      ctx,
      userId,
      FINANCE_DOMAIN,
      pullCache.grantCache,
      pullCache.snapshotLoadOptions,
    );
    const accountIds: Id<"finance_accounts">[] = [];
    for (const grant of grants) {
      if (grant.resourceType !== "account") continue;
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (account && account.userId === grant.ownerId) {
        accountIds.push(account._id);
      }
    }
    for (const accountId of accountIds) {
      const txs = await ctx.db
        .query("finance_transactions")
        .withIndex("by_accountId_updatedAt", (q) => q.eq("accountId", accountId).gte("updatedAt", since))
        .collect();
      out.push(...txs);
    }
    return out;
  }

  if (tableName === "finance_split_items") {
    // Split items are owned by their parent transaction's owner, so a
    // grantee's own `by_user_updatedAt` pull never sees them. Load the split
    // items of transactions on accounts shared to this user instead (the same
    // account-grant lookup the finance_transactions branch above uses), gated
    // by each item's own updatedAt. Parents are gated by updatedAt too: every
    // split-item write also bumps the parent (splits.ts applySplit patches the
    // parent with updatedAt), so no changed item is missed.
    const grants = await listGrantsForGrantee(
      ctx,
      userId,
      FINANCE_DOMAIN,
      pullCache.grantCache,
      pullCache.snapshotLoadOptions,
    );
    const accountIds: Id<"finance_accounts">[] = [];
    for (const grant of grants) {
      if (grant.resourceType !== "account") continue;
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (account && account.userId === grant.ownerId) {
        accountIds.push(account._id);
      }
    }
    const parentIds: Id<"finance_transactions">[] = [];
    const seenTx = new Set<string>();
    for (const accountId of accountIds) {
      const txs = await ctx.db
        .query("finance_transactions")
        .withIndex("by_accountId_updatedAt", (q) => q.eq("accountId", accountId).gte("updatedAt", since))
        .collect();
      for (const tx of txs) {
        if (seenTx.has(tx._id)) continue;
        seenTx.add(tx._id);
        parentIds.push(tx._id);
      }
    }
    // Same indexed per-parent lookup as splitExpansion.batchLoadSplitItems,
    // parallelized over the parent set rather than one serial query per parent.
    const itemsPerParent = await Promise.all(
      parentIds.map((parentId) =>
        ctx.db
          .query("finance_split_items")
          .withIndex("by_transaction_order", (q) => q.eq("transactionId", parentId))
          .collect(),
      ),
    );
    for (const items of itemsPerParent) {
      for (const item of items) {
        if (typeof item.updatedAt === "number" && item.updatedAt >= since) out.push(item);
      }
    }
    return out;
  }

  const snapshots = await loadSharedSnapshotsCached(ctx, userId, pullCache);

  const filterSharedCategoriesSince = (
    categories: Doc<"finance_categories">[],
  ): Doc<"finance_categories">[] => {
    const changedIds = new Set(
      categories
        .filter((category) => category.updatedAt >= since)
        .map((category) => category._id),
    );
    const requiredAncestors = new Set<Id<"finance_categories">>();

    // Keep the parent chain for changed categories. `parentIds` stores the
    // complete ancestor path, so this also preserves older ancestors needed by
    // the local category tree.
    for (const category of categories) {
      if (!changedIds.has(category._id)) continue;
      for (const parentId of category.parentIds ?? []) {
        requiredAncestors.add(parentId);
      }
    }

    return categories.filter(
      (category) =>
        category.updatedAt >= since || requiredAncestors.has(category._id),
    );
  };

  switch (tableName) {
    case "finance_categories":
      for (const snapshot of snapshots) {
        for (const doc of filterSharedCategoriesSince(snapshot.categories)) {
          out.push(doc);
        }
      }
      break;
    case "finance_stores":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.stores) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_recurring":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.recurring) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_loans":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.loans) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_budgets":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.budgets) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_budget_rules":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.budgetRules) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    case "finance_goals":
      for (const snapshot of snapshots) {
        for (const doc of snapshot.goals) {
          if (doc.updatedAt >= since) out.push(doc);
        }
      }
      break;
    default:
      return [];
  }

  // ── Owner-side cascade: entities created by grantees on accounts the ──
  //    user owns. The owner's own rows are loaded via `loadOwnedFinanceRows`;
  //    the grantee-side entities via the snapshots above. But entities
  //    created by a grantee on the owner's shared account (e.g. a category
  //    used in a transaction) belong to the grantee, not the owner, so they
  //    are missed by both paths. This cascade fills that gap.
  const ownerGrants = await listGrantsByOwner(
    ctx,
    userId,
    pullCache.grantCache,
    pullCache.snapshotLoadOptions,
  );
  const accountGrants = ownerGrants.filter(
    (g) => g.domain === FINANCE_DOMAIN && g.resourceType === "account",
  );
  if (accountGrants.length > 0 && (tableName === "finance_categories" || tableName === "finance_stores")) {
    for (const grant of accountGrants) {
      const account = await ctx.db.get(grant.resourceId as Id<"finance_accounts">);
      if (!account || account.userId !== userId) continue;

      const txs = await ctx.db
        .query("finance_transactions")
        .withIndex("by_account_day", (q) => q.eq("accountId", account._id))
        .collect();

      if (tableName === "finance_categories") {
        const catIds = new Set<Id<"finance_categories">>();
        for (const tx of txs) {
          if (tx.categoryId) catIds.add(tx.categoryId);
        }
        // Include ancestors so a container parent (referenced only via a
        // child's `parentIds`) still reaches the owner — the local tree
        // needs the full path. Ancestors are delivered even when older
        // than `since`; the originally-referenced ids keep the gate.
        const expanded = await expandCategoryAncestors(ctx, catIds);
        for (const catId of expanded) {
          const cat = await ctx.db.get(catId);
          if (cat && (cat.updatedAt >= since || !catIds.has(cat._id))) out.push(cat);
        }
      } else {
        // finance_stores
        const storeIds = new Set<Id<"finance_stores">>();
        for (const tx of txs) {
          if (tx.storeId) storeIds.add(tx.storeId);
        }
        for (const storeId of storeIds) {
          const store = await ctx.db.get(storeId);
          if (store && store.updatedAt >= since) out.push(store);
        }
      }
    }
  }

  return out;
}

/**
 * Load `share_grants` rows where the caller is either the owner or the
 * grantee. Both sides need the grant in their local database.
 */
async function loadOwnerOrGranteeChanges(
  ctx: QueryCtx,
  userId: Id<"users">,
  since: number,
  timeField: "updatedAt" | "_creationTime",
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  const [owned, granted] = await Promise.all([
    ctx.db
      .query("share_grants")
      .withIndex("by_owner_updatedAt", (q) => q.eq("ownerId", userId).gte(timeField as any, since))
      .collect(),
    ctx.db
      .query("share_grants")
      .withIndex("by_grantee_updatedAt", (q) => q.eq("granteeId", userId).gte(timeField as any, since))
      .collect(),
  ]);

  const seen = new Set<string>();
  const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];

  for (const row of owned) {
    seen.add(row._id);
    out.push(row);
  }
  for (const row of granted) {
    if (seen.has(row._id)) continue;
    seen.add(row._id);
    out.push(row);
  }

  return out;
}

// Internal query that owns all ctx.db access. Exposed as a public action so the
// client can call it via ConvexSyncProvider without Convex treating it as a
// reactive subscription (queries are re-executed on every write to any table
// they read, which was 143MB of DB I/O across 23 tables).
//
// Reads are user-scoped via indexes (see TABLE_SYNC_STRATEGY). Each invocation
// loads exactly one table for the caller (never a global multi-tenant scan),
// then paginates that filtered set by offset.
export const getChangesSinceImpl = internalQuery({
  args: {
    since: v.number(),
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    const batchSize = args.batchSize ?? 200;
    const now = Date.now();
    const results: SyncChangeRow[] = [];

    if (!userId) return { results, cursor: null, hasMore: false };

    // Invocation-scoped caches for shared data. One instance per query call:
    // grants and shared-root snapshots are loaded at most once per invocation
    // and shared by every table branch this call walks. A fresh instance per
    // call guarantees grant revocations and new grants are always picked up
    // on the next pull — nothing survives between invocations.
    const pullCache: SharedPullCache = {
      grantCache: new Map(),
      snapshotCache: new Map(),
      snapshotLoadOptions: { paginate: false },
      snapshots: null,
    };

    // Cursor v2: { tableIndex, offset } into the user-scoped filtered set.
    // Legacy v1 cursors used { tableIndex, continueCursor: { t, id } }; treat
    // those as a restart of that table (offset 0) so old clients recover.
    let tableIndex = 0;
    let offset = 0;
    if (args.cursor) {
      try {
        const raw = JSON.parse(args.cursor) as {
          tableIndex?: number;
          offset?: number;
        };
        tableIndex = raw.tableIndex ?? 0;
        offset = typeof raw.offset === "number" ? raw.offset : 0;
      } catch {
        tableIndex = 0;
        offset = 0;
      }
    }

    // Skip empty tables cheaply: walk forward until we find one with changes or
    // exhaust TABLES. Each empty table is still one indexed collect (user-scoped,
    // typically tiny). Cap the number of empty tables per call so a sparse
    // account does not open 23 queries in one transaction.
    const maxEmptyTables = 6;
    let emptyVisited = 0;

    while (tableIndex < TABLES.length) {
      const tableName = TABLES[tableIndex];
      const changed = await loadUserTableChanges(
        ctx,
        tableName,
        userId,
        args.since,
        pullCache,
      );

      // Stable order for offset pagination across calls.
      changed.sort((a, b) => {
        if (a._creationTime !== b._creationTime) {
          return b._creationTime - a._creationTime;
        }
        return a._id < b._id ? 1 : a._id > b._id ? -1 : 0;
      });

      if (changed.length === 0) {
        tableIndex++;
        offset = 0;
        emptyVisited++;
        if (emptyVisited >= maxEmptyTables && tableIndex < TABLES.length) {
          return {
            results,
            cursor: JSON.stringify({
              tableIndex,
              offset: 0,
            } satisfies PullCursor),
            hasMore: true,
          };
        }
        continue;
      }

      const page = changed.slice(offset, offset + batchSize);
      for (const doc of page) {
        results.push(toSyncRow(tableName, doc, now));
      }

      if (offset + batchSize < changed.length) {
        return {
          results,
          cursor: JSON.stringify({
            tableIndex,
            offset: offset + batchSize,
          } satisfies PullCursor),
          hasMore: true,
        };
      }

      // This table is done. Point the cursor at the next table (if any).
      const nextTable = tableIndex + 1;
      return {
        results,
        cursor:
          nextTable < TABLES.length
            ? JSON.stringify({
                tableIndex: nextTable,
                offset: 0,
              } satisfies PullCursor)
            : null,
        hasMore: nextTable < TABLES.length,
      };
    }

    console.log('[sync] getChangesSinceImpl: returning', {
      totalResults: results.length,
      userId,
      since: args.since,
      cursor: args.cursor,
      finalCursor: null,
      finalHasMore: false,
    });
    return { results, cursor: null, hasMore: false };
  },
});

// Thin action wrapper. Actions are not reactive subscriptions, so this does not
// re-execute on every write. The actual DB work happens in `getChangesSinceImpl`.
export const getChangesSince: any = action({
  args: {
    since: v.number(),
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  handler: (ctx, args) =>
    ctx.runQuery(internal.sync.index.getChangesSinceImpl, args),
});
