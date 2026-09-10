// Read-only duplicate-group detection for the Convex backend (cross-user).
//
// Implements the server-side detection queries from docs/tasks/MIGRATION_PROPOSALS.md:
//   Proposal 1 — duplicate (userId, dayKey) groups in fitness_calendar_assignments
//   Proposal 2 — duplicate (userId, type) groups in health_trackers,
//                plus health_events / health_tracker_items counts per tracker in each group
//
// Diagnostic/admin surface: these are `internalQuery`s with NO auth check —
// the same pattern as the migrations module (e.g. migrations:backfillUpdatedAt_health_trackers),
// so they scan across ALL users and are callable directly via `npx convex run`
// without a session. Clients cannot call internal functions, so this does not
// open a cross-user read path from the app.
//
// Read-only contract: no ctx.db.insert/patch/delete appears here. The full
// tables are streamed with `for await` (the same iteration pattern
// migrations.backfillAccountBalances uses for cross-user scans), with caps so
// a pathological dataset cannot blow up the result size. Run these on the
// chosen deployment and record the raw counts in
// docs/tasks/DUPLICATE_DETECTION_RESULTS.md before any dedup/constraint work
// is approved.

import { internalQuery } from "../_generated/server";
import type { QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

const MAX_GROUPS = 100;
const MAX_ROWS_PER_GROUP = 50;
// Child counts above this are reported as the cap value + 1 (signal: "more
// exist; re-count manually before any event merge"). Events/items are counted
// raw — including soft-deleted rows — because the event re-pointing step of
// Proposal 2 must size the full physical FK surface, not just live rows.
const MAX_CHILDREN_PER_TRACKER = 5000;

async function countTrackerChildren(
  ctx: QueryCtx,
  userId: Id<"users">,
  trackerId: Id<"health_trackers">,
): Promise<{ eventsCount: number; trackerItemsCount: number }> {
  // health_events has no plain (userId, trackerId) index; the
  // (userId, trackerId, dayKey) index works as a prefix match for counting.
  const events = await ctx.db
    .query("health_events")
    .withIndex("by_user_tracker_day", (q) => q.eq("userId", userId).eq("trackerId", trackerId))
    .take(MAX_CHILDREN_PER_TRACKER + 1);
  const items = await ctx.db
    .query("health_tracker_items")
    .withIndex("by_user_tracker", (q) => q.eq("userId", userId).eq("trackerId", trackerId))
    .take(MAX_CHILDREN_PER_TRACKER + 1);
  const capped = (n: number) => (n > MAX_CHILDREN_PER_TRACKER ? MAX_CHILDREN_PER_TRACKER + 1 : n);
  return { eventsCount: capped(events.length), trackerItemsCount: capped(items.length) };
}

export const detectFitnessCalendarAssignmentDuplicates = internalQuery({
  args: {},
  handler: async (ctx) => {
    // Cross-user scan (migrations-module pattern): every assignment, all users.
    const byUserDay = new Map<string, {
      _id: Id<"fitness_calendar_assignments">;
      userId: Id<"users">;
      dayKey: string;
      routineId: Id<"fitness_routines">;
      updatedAt?: number | undefined;
      _creationTime: number;
    }[]>();
    for await (const doc of ctx.db.query("fitness_calendar_assignments")) {
      const key = `${doc.userId}\u0000${doc.dayKey}`;
      const bucket = byUserDay.get(key);
      if (bucket) bucket.push(doc);
      else byUserDay.set(key, [doc]);
    }

    // PROPOSAL ONLY — survivor rule from MIGRATION_PROPOSALS.md (Proposal 1):
    // per (userId, dayKey) group keep the row with the greatest updatedAt
    // (ties: greatest _creationTime, then greatest id for determinism).
    // Nothing here deletes or modifies any row.
    const compareForSurvivor = (
      a: { updatedAt?: number | undefined; _creationTime: number; _id: string },
      b: { updatedAt?: number | undefined; _creationTime: number; _id: string },
    ): number =>
      (a.updatedAt ?? 0) - (b.updatedAt ?? 0) ||
      a._creationTime - b._creationTime ||
      (a._id < b._id ? -1 : a._id > b._id ? 1 : 0);

    const groups: {
      userId: Id<"users">;
      dayKey: string;
      rows: {
        id: Id<"fitness_calendar_assignments">;
        routineId: Id<"fitness_routines">;
        updatedAt?: number | undefined;
        _creationTime: number;
      }[];
      proposedSurvivorId: Id<"fitness_calendar_assignments">;
      survivorRule: string;
    }[] = [];
    let duplicateRowCount = 0;
    let truncated = false;

    for (const [key, docs] of [...byUserDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (docs.length <= 1) continue;
      if (groups.length >= MAX_GROUPS) {
        truncated = true;
        break;
      }
      const [userId, dayKey] = key.split("\u0000") as [Id<"users">, string];
      duplicateRowCount += docs.length;
      const sorted = [...docs].sort(compareForSurvivor);
      const survivor = sorted[sorted.length - 1];
      groups.push({
        userId,
        dayKey,
        rows: sorted.slice(-MAX_ROWS_PER_GROUP).map((doc) => ({
          id: doc._id,
          routineId: doc.routineId,
          updatedAt: doc.updatedAt,
          _creationTime: doc._creationTime,
        })),
        proposedSurvivorId: survivor._id,
        survivorRule: "max updatedAt, ties: max _creationTime, then max id",
      });
    }

    return { duplicateGroupCount: groups.length, duplicateRowCount, truncated, groups };
  },
});

export const detectHealthTrackerDuplicates = internalQuery({
  args: {},
  handler: async (ctx) => {
    // Cross-user scan (migrations-module pattern): every tracker, all users.
    const byUserType = new Map<string, {
      _id: Id<"health_trackers">;
      userId: Id<"users">;
      type: string;
      earliestCreatedAt: number;
      updatedAt?: number | undefined;
      _creationTime: number;
      enabled: boolean;
      sortOrder: number;
      archivedAt?: number | undefined;
    }[]>();

    // The server-side health_trackers table has no `createdAt` column (unlike
    // the local SQLite schema). The closest stable approximation of "earliest
    // created" is min(_creationTime, updatedAt): _creationTime is set by Convex
    // at insert time, and the sync path rewrites updatedAt on every accepted
    // write, so updatedAt < _creationTime only when a pre-existing server row
    // was adopted by sync with an older client timestamp.
    const earliestCreatedAt = (doc: { _creationTime: number; updatedAt?: number | undefined }): number =>
      Math.min(doc._creationTime, doc.updatedAt ?? doc._creationTime);

    for await (const doc of ctx.db.query("health_trackers")) {
      const key = `${doc.userId}\u0000${doc.type}`;
      const entry = { ...doc, earliestCreatedAt: earliestCreatedAt(doc) };
      const bucket = byUserType.get(key);
      if (bucket) bucket.push(entry);
      else byUserType.set(key, [entry]);
    }

    // PROPOSAL ONLY — survivor rule from MIGRATION_PROPOSALS.md (Proposal 2):
    // per (userId, type) group keep the tracker with the earliest createdAt
    // (ties: smallest id). Server-side, "createdAt" is approximated by
    // min(_creationTime, updatedAt) — see note above. Nothing here merges,
    // re-points, or deletes anything.
    const compareForSurvivor = (
      a: { earliestCreatedAt: number; _id: string },
      b: { earliestCreatedAt: number; _id: string },
    ): number => a.earliestCreatedAt - b.earliestCreatedAt || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0);

    const groups: {
      userId: Id<"users">;
      type: string;
      rows: {
        id: Id<"health_trackers">;
        proposedCreatedAt: number;
        updatedAt?: number | undefined;
        _creationTime: number;
        enabled: boolean;
        sortOrder: number;
        archivedAt?: number | undefined;
        eventsCount: number;
        trackerItemsCount: number;
      }[];
      proposedSurvivorId: Id<"health_trackers">;
      survivorRule: string;
    }[] = [];
    let duplicateRowCount = 0;
    let truncated = false;

    for (const [key, docs] of [...byUserType.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (docs.length <= 1) continue;
      if (groups.length >= MAX_GROUPS) {
        truncated = true;
        break;
      }
      const [userId, type] = key.split("\u0000") as [Id<"users">, string];
      duplicateRowCount += docs.length;
      const sorted = [...docs].sort(compareForSurvivor);
      const rows: {
        id: Id<"health_trackers">;
        proposedCreatedAt: number;
        updatedAt?: number | undefined;
        _creationTime: number;
        enabled: boolean;
        sortOrder: number;
        archivedAt?: number | undefined;
        eventsCount: number;
        trackerItemsCount: number;
      }[] = [];
      for (const doc of sorted.slice(0, MAX_ROWS_PER_GROUP)) {
        const { eventsCount, trackerItemsCount } = await countTrackerChildren(ctx, doc.userId, doc._id);
        rows.push({
          id: doc._id,
          proposedCreatedAt: doc.earliestCreatedAt,
          updatedAt: doc.updatedAt,
          _creationTime: doc._creationTime,
          enabled: doc.enabled,
          sortOrder: doc.sortOrder,
          archivedAt: doc.archivedAt,
          eventsCount,
          trackerItemsCount,
        });
      }
      groups.push({
        userId,
        type,
        rows,
        proposedSurvivorId: sorted[0]._id,
        survivorRule: "min createdAt (approximated by min(_creationTime, updatedAt)), ties: min id",
      });
    }

    return { duplicateGroupCount: groups.length, duplicateRowCount, truncated, groups };
  },
});
