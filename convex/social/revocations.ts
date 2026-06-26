import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, mutation } from "../_generated/server";

const LOOKUP_LIMIT = 2;
const GRANT_REVOCATION_CLEANUP_DELAY_MS = 1000;
const GRANT_REVOCATION_CLEANUP_RETRY_DELAY_MS = 5000;
const GRANT_REVOCATION_MAX_ATTEMPTS = 3;

type GrantTableName = "social_share_grants" | "social_group_grants";

function grantTableValidator() {
  return v.union(v.literal("social_share_grants"), v.literal("social_group_grants"));
}

async function loadGrant(
  ctx: MutationCtx,
  grantTable: GrantTableName,
  grantId: string,
): Promise<Doc<"social_share_grants"> | Doc<"social_group_grants"> | null> {
  const grant = await ctx.db.get(grantId as any);
  if (!grant) {
    return null;
  }

  if (grantTable === "social_share_grants") {
    return grant as Doc<"social_share_grants">;
  }

  return grant as Doc<"social_group_grants">;
}

async function loadRevocation(
  ctx: MutationCtx,
  grantId: string,
): Promise<Doc<"social_share_revocations"> | null> {
  const rows = await ctx.db
    .query("social_share_revocations")
    .withIndex("by_grant", (q: any) => q.eq("grantId", grantId))
    .take(LOOKUP_LIMIT);

  if (rows.length > 1) {
    throw new Error("Duplicate grant revocation row detected");
  }

  return rows[0] ?? null;
}

async function ensureRevocationRow(
  ctx: MutationCtx,
  grantTable: GrantTableName,
  grantId: string,
  revokedBy: Id<"users">,
  revokedAt: number,
) {
  const existing = await loadRevocation(ctx, grantId);
  if (existing) {
    return existing;
  }

  const revocationId = await ctx.db.insert("social_share_revocations", {
    grantId,
    grantTable,
    revokedAt,
    revokedBy,
    cleanupStatus: "pending",
    cleanupAttemptCount: 0,
  });

  return await ctx.db.get(revocationId);
}

function scheduleCleanup(
  ctx: MutationCtx,
  grantId: string,
  delayMs: number,
) {
  ctx.scheduler.runAfter(delayMs, internal.social.revocations.completeGrantRevocationCleanup, {
    grantId,
  });
}

export const revokeGrant = mutation({
  args: {
    grantTable: grantTableValidator(),
    grantId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError({ code: "unauthenticated" });
    }

    const grant = await loadGrant(ctx, args.grantTable, args.grantId);
    if (!grant) {
      throw new Error("Grant not found");
    }

    if (grant.ownerId !== userId) {
      throw new ConvexError({ code: "no_access" });
    }

    const now = Date.now();
    const revocation = await ensureRevocationRow(ctx, args.grantTable, args.grantId, userId, now);

    if (!grant.isActive) {
      if (revocation?.cleanupStatus === "pending") {
        scheduleCleanup(ctx, args.grantId, GRANT_REVOCATION_CLEANUP_DELAY_MS);
      }

      return {
        revoked: false,
        cleanupStatus: revocation?.cleanupStatus ?? "pending",
      };
    }

    await ctx.db.patch(grant._id, {
      isActive: false,
      revokedAt: now,
    });

    scheduleCleanup(ctx, args.grantId, GRANT_REVOCATION_CLEANUP_DELAY_MS);
    scheduleCleanup(ctx, args.grantId, GRANT_REVOCATION_CLEANUP_RETRY_DELAY_MS);

    return {
      revoked: true,
      cleanupStatus: "pending" as const,
    };
  },
});

export const completeGrantRevocationCleanup = internalMutation({
  args: {
    grantId: v.string(),
  },
  handler: async (ctx, args) => {
    const revocation = await loadRevocation(ctx, args.grantId);
    if (!revocation) {
      return {
        grantId: args.grantId,
        cleanupStatus: "missing" as const,
      };
    }

    if (revocation.cleanupStatus === "complete") {
      return {
        grantId: args.grantId,
        cleanupStatus: "complete" as const,
      };
    }

    const attemptCount = (revocation.cleanupAttemptCount ?? 0) + 1;
    await ctx.db.patch(revocation._id, {
      cleanupAttemptCount: attemptCount,
      cleanupLastAttemptAt: Date.now(),
    });

    try {
      await ctx.db.patch(revocation._id, {
        cleanupStatus: "complete",
        cleanupLastError: undefined,
      });
    } catch (error) {
      const cleanupLastError = error instanceof Error ? error.message : "Unknown cleanup error";
      const shouldRetry = attemptCount < GRANT_REVOCATION_MAX_ATTEMPTS;

      await ctx.db.patch(revocation._id, {
        cleanupStatus: "pending",
        cleanupLastError,
      });

      if (shouldRetry) {
        scheduleCleanup(ctx, args.grantId, GRANT_REVOCATION_CLEANUP_RETRY_DELAY_MS);
      }

      return {
        grantId: args.grantId,
        cleanupStatus: "pending" as const,
        retryScheduled: shouldRetry,
        attemptCount,
      };
    }

    return {
      grantId: args.grantId,
      cleanupStatus: "complete" as const,
      attemptCount,
    };
  },
});
