import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation } from "../_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "./watermark";
import { bumpWatermarksForResource } from "../finance/grants";
import { maintainTransactionWrite } from "./transactionMaintenance";
import { ensureCreditCardCycle } from "../finance/cycleRepair";
import { collectAllPaginated } from "../shared/paginate";
import { hasBudgetGrant } from "./grants";
import { TABLE_MAP, type TableName, SERVER_WRITE_ONLY_TABLES } from "./strategies";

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
        case "finance_sinking_funds": {
          const raw = payload as Record<string, unknown>;
          const patched = { ...raw };
          for (const field of ["accountId", "categoryId"] as const) if (patched[field] && insertIdMap[patched[field] as string]) patched[field] = insertIdMap[patched[field] as string];
          const clean = cleanPayload(patched, Date.now()) as any;
          if (operation === "insert") {
            if (raw.userId !== userId) { rejected.push(recordId); continue; }
            const account = await ctx.db.get("finance_accounts", clean.accountId as Id<"finance_accounts">);
            const category = clean.categoryId ? await ctx.db.get("finance_categories", clean.categoryId as Id<"finance_categories">) : null;
            if (!account || account.userId !== userId || (clean.categoryId && (!category || category.userId !== userId))) { rejected.push(recordId); continue; }
            insertIdMap[recordId] = await ctx.db.insert("finance_sinking_funds", clean);
          } else {
            const doc = await ctx.db.get("finance_sinking_funds", recordId as Id<"finance_sinking_funds">);
            if (!doc || doc.userId !== userId) { rejected.push(recordId); continue; }
            if (operation === "update") {
              delete clean.userId;
              const account = clean.accountId ? await ctx.db.get("finance_accounts", clean.accountId as Id<"finance_accounts">) : await ctx.db.get("finance_accounts", doc.accountId);
              const categoryId = clean.categoryId === undefined ? doc.categoryId : clean.categoryId;
              const category = categoryId ? await ctx.db.get("finance_categories", categoryId as Id<"finance_categories">) : null;
              if (!account || account.userId !== userId || (categoryId && (!category || category.userId !== userId))) { rejected.push(recordId); continue; }
              if (raw.categoryId === null) {
                const { _id: _docId, _creationTime: _created, categoryId: _categoryId, ...replacement } = { ...doc, ...clean };
                await ctx.db.replace("finance_sinking_funds", doc._id, replacement);
              } else await ctx.db.patch("finance_sinking_funds", doc._id, clean);
            } else {
              const children = await ctx.db.query("finance_sinking_fund_funding")
                .withIndex("by_fund_month", (q: any) => q.eq("sinkingFundId", doc._id)).collect();
              for (const child of children) {
                await ctx.db.delete("finance_sinking_fund_funding", child._id);
                await recordDeletion(ctx, userId, "finance_sinking_fund_funding", child._id);
              }
              await ctx.db.delete("finance_sinking_funds", doc._id);
            }
          }
          break;
        }
        case "finance_sinking_fund_funding": {
            const patched = { ...(payload as Record<string, unknown>) }; if (patched.sinkingFundId && insertIdMap[patched.sinkingFundId as string]) patched.sinkingFundId = insertIdMap[patched.sinkingFundId as string];
            const clean = cleanPayload(patched, Date.now()) as any;
            // Delete payloads intentionally contain only the row id. Handle the
            // tombstone operation before validating insert/update fields.
            if (operation === "delete") {
              const doc = await ctx.db.get("finance_sinking_fund_funding", recordId as Id<"finance_sinking_fund_funding">);
              if (!doc || doc.userId !== userId) { rejected.push(recordId); continue; }
              await ctx.db.delete("finance_sinking_fund_funding", doc._id);
              await recordDeletion(ctx, userId, "finance_sinking_fund_funding", doc._id);
              break;
            }
            if (typeof patched.monthKey !== "string" || !/^\d{4}-\d{2}$/.test(patched.monthKey) || typeof patched.fundedAmount !== "number" || !Number.isFinite(patched.fundedAmount) || patched.fundedAmount < 0) { rejected.push(recordId); continue; }
            if (operation === "insert") { if (payload.userId !== userId) { rejected.push(recordId); continue; } const parent = await ctx.db.get("finance_sinking_funds", patched.sinkingFundId as Id<"finance_sinking_funds">); if (!parent || parent.userId !== userId) { rejected.push(recordId); continue; } const existing = await ctx.db.query("finance_sinking_fund_funding").withIndex("by_user_fund_month", (q: any) => q.eq("userId", userId).eq("sinkingFundId", patched.sinkingFundId).eq("monthKey", patched.monthKey)).first(); if (existing) { await ctx.db.patch("finance_sinking_fund_funding", existing._id, clean); insertIdMap[recordId] = existing._id; } else insertIdMap[recordId] = await ctx.db.insert("finance_sinking_fund_funding", clean); }
            else { const doc = await ctx.db.get("finance_sinking_fund_funding", recordId as Id<"finance_sinking_fund_funding">); if (!doc || doc.userId !== userId) { rejected.push(recordId); continue; } if (operation === "update") { delete clean.userId; const parentId = clean.sinkingFundId ?? doc.sinkingFundId; const parent = await ctx.db.get("finance_sinking_funds", parentId as Id<"finance_sinking_funds">); if (!parent || parent.userId !== userId) { rejected.push(recordId); continue; } const conflict = await ctx.db.query("finance_sinking_fund_funding").withIndex("by_user_fund_month", (q: any) => q.eq("userId", userId).eq("sinkingFundId", parent._id).eq("monthKey", clean.monthKey ?? doc.monthKey)).filter((q: any) => q.neq(q.field("_id"), doc._id)).first(); if (conflict) { const survivor = String(doc._id) < String(conflict._id) ? doc : conflict; const loser = survivor._id === doc._id ? conflict : doc; await ctx.db.patch("finance_sinking_fund_funding", survivor._id, clean); await ctx.db.delete("finance_sinking_fund_funding", loser._id); await recordDeletion(ctx, userId, "finance_sinking_fund_funding", loser._id); insertIdMap[recordId] = survivor._id; } else await ctx.db.patch("finance_sinking_fund_funding", doc._id, clean); } }
          break;
        }
        case "finance_emergency_funds": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Enforce the one-active-fund invariant server-side so a second
            // device cannot create a duplicate active fund. Deactivation
            // (isActive: false) releases the slot.
            if (payload.isActive === true) {
              const existingActive = await ctx.db
                .query("finance_emergency_funds")
                .withIndex("by_userId_isActive", (q) =>
                  q.eq("userId", userId).eq("isActive", true),
                )
                .first();
              if (existingActive) {
                console.log('[sync-mutation] finance_emergency_funds insert rejected: active fund already exists', { recordId, userId });
                rejected.push(recordId);
                continue;
              }
            }
            insertIdMap[recordId] = await ctx.db.insert("finance_emergency_funds", cleanPayload(payload as Record<string, unknown>, Date.now()) as any);
          } else {
            const doc = await ctx.db.get(
              "finance_emergency_funds",
              recordId as Id<"finance_emergency_funds">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            if (operation === "update") {
              await ctx.db.patch(
                "finance_emergency_funds",
                recordId as Id<"finance_emergency_funds">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
            } else if (operation === "delete") {
              await ctx.db.delete(
                "finance_emergency_funds",
                recordId as Id<"finance_emergency_funds">,
              );
            }
          }
          break;
        }
        case "finance_emergency_fund_allocations": {
          if (operation === "insert") {
            if (payload.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            // Resolve FK IDs from the same push batch (client UUID → real
            // Convex _id) for the parent fund and the contributing account.
            const patchedPayload = { ...payload } as Record<string, unknown>;
            for (const field of ["emergencyFundId", "accountId"] as const) {
              const value = payload[field];
              if (value && insertIdMap[value as string]) {
                patchedPayload[field] = insertIdMap[value as string];
              }
            }
            insertIdMap[recordId] = await ctx.db.insert(
              "finance_emergency_fund_allocations",
              cleanPayload(patchedPayload as Record<string, unknown>, Date.now()) as any,
            );
          } else {
            const doc = await ctx.db.get(
              "finance_emergency_fund_allocations",
              recordId as Id<"finance_emergency_fund_allocations">,
            );
            if (!doc || doc.userId !== userId) {
              rejected.push(recordId);
              continue;
            }
            if (operation === "update") {
              await ctx.db.patch(
                "finance_emergency_fund_allocations",
                recordId as Id<"finance_emergency_fund_allocations">,
                cleanPayload(payload as Record<string, unknown>, Date.now()),
              );
            } else if (operation === "delete") {
              await ctx.db.delete(
                "finance_emergency_fund_allocations",
                recordId as Id<"finance_emergency_fund_allocations">,
              );
            }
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
