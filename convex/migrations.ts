import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation } from "./_generated/server";
import { requireAuth } from "./authHelpers";

const MAX_BATCH = 500;

export const migrateIngestionSecrets = mutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun }) => {
    const userId = await requireAuth(ctx);

    const existing = await ctx.db
      .query("ingestion_secrets")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (existing) return { scanned: 0, migrated: 0, note: "already_migrated" };

    const oldDoc = await ctx.db
      .query("userIngestionSecrets_legacy")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (!oldDoc) return { scanned: 0, migrated: 0, note: "no_data" };
    if (dryRun) return { scanned: 1, migrated: 0, dryRun: true };

    await ctx.db.insert("ingestion_secrets", {
      userId: oldDoc.userId,
      secret: oldDoc.secret,
      createdAt: oldDoc.createdAt,
      ...(oldDoc.rotatedAt !== undefined ? { rotatedAt: oldDoc.rotatedAt } : {}),
      ...(oldDoc.lastUsedAt !== undefined ? { lastUsedAt: oldDoc.lastUsedAt } : {}),
    });

    return { scanned: 1, migrated: 1 };
  },
});

export const migrateIngestionLogs = mutation({
  args: { dryRun: v.optional(v.boolean()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { dryRun, batchSize }) => {
    const userId = await requireAuth(ctx);
    const safeBatch = Math.max(50, Math.min(batchSize ?? 300, MAX_BATCH));

    const existing = await ctx.db
      .query("ingestion_logs")
      .withIndex("by_user_receivedAt", (q) => q.eq("userId", userId))
      .take(1);

    if (existing.length > 0) return { scanned: 0, migrated: 0, note: "already_migrated" };

    const oldDocs = await ctx.db
      .query("ingestionRequestLogs_legacy")
      .withIndex("by_user_receivedAt", (q) => q.eq("userId", userId))
      .take(safeBatch);

    if (dryRun) return { scanned: oldDocs.length, migrated: 0, dryRun: true };

    let migrated = 0;
    for (const doc of oldDocs) {
      await ctx.db.insert("ingestion_logs", {
        userId: doc.userId,
        requestHash: doc.requestHash,
        monthKey: doc.monthKey,
        receivedAt: doc.receivedAt,
        source: doc.source,
      });
      migrated += 1;
    }

    return { scanned: oldDocs.length, migrated };
  },
});

export const migrateUserTrackers = mutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, { dryRun }) => {
    const userId = await requireAuth(ctx);

    const existing = await ctx.db
      .query("health_trackers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(1);

    if (existing.length > 0) return { scanned: 0, migrated: 0, note: "already_migrated" };

    const oldDocs = await ctx.db
      .query("userTrackers_legacy")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    const healthTypes = new Set(["weight", "steps", "calories", "medication", "measurement"]);

    const filtered = oldDocs.filter((d) => healthTypes.has(d.type));
    if (dryRun) return { scanned: filtered.length, migrated: 0, skipped: oldDocs.length - filtered.length, dryRun: true };

    const idMap = new Map<string, Id<"health_trackers">>();

    let migrated = 0;
    for (const doc of filtered) {
      const newId = await ctx.db.insert("health_trackers", {
        userId: doc.userId,
        type: doc.type as "weight" | "steps" | "calories" | "medication" | "measurement",
        name: doc.name,
        enabled: doc.enabled,
        sortOrder: doc.sortOrder,
        config: doc.config,
        lastEventAt: doc.lastEventAt,
        archivedAt: doc.archivedAt,
      });
      idMap.set(doc._id, newId);
      migrated += 1;
    }

    const goals = await ctx.db
      .query("trackerGoals")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_BATCH);

    let goalsUpdated = 0;
    for (const goal of goals) {
      if (!goal.trackerId) continue;
      const newTrackerId = idMap.get(goal.trackerId as any as string);
      if (newTrackerId) {
        await ctx.db.patch(goal._id, { trackerId: newTrackerId });
        goalsUpdated += 1;
      }
    }

    return { scanned: filtered.length, migrated, skipped: oldDocs.length - filtered.length, goalsUpdated };
  },
});
