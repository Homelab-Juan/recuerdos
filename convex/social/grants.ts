import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery, mutation, query } from "../_generated/server";

const LOOKUP_LIMIT = 200;
const BATCH_SIZE = 100;

async function requireCurrentUser(ctx: QueryCtx | MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new ConvexError({ code: "unauthenticated" });
  }
  return userId;
}

async function loadEntity(
  ctx: QueryCtx | MutationCtx,
  entityType: string,
  entityId: string,
): Promise<Doc<"finance_accounts"> | Doc<"finance_categories"> | Doc<"finance_stores"> | Doc<"finance_budgets"> | null> {
  if (entityType === "account") return await ctx.db.get(entityId as Id<"finance_accounts">);
  if (entityType === "category") return await ctx.db.get(entityId as Id<"finance_categories">);
  if (entityType === "store") return await ctx.db.get(entityId as Id<"finance_stores">);
  if (entityType === "budget") return await ctx.db.get(entityId as Id<"finance_budgets">);
  return null;
}

function getUserId(entity: Doc<"finance_accounts"> | Doc<"finance_categories"> | Doc<"finance_stores"> | Doc<"finance_budgets">): Id<"users"> {
  return (entity as any).userId ?? (entity as any).ownerId;
}

export const createGrant = mutation({
  args: {
    granteeType: v.union(v.literal("user"), v.literal("group")),
    granteeId: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    permissions: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const ownerId = await requireCurrentUser(ctx);

    if (args.granteeType === "user" && args.granteeId === ownerId) {
      throw new ConvexError({ code: "social_grant_self" });
    }

    const entity = await loadEntity(ctx, args.entityType, args.entityId);
    if (!entity || getUserId(entity) !== ownerId) {
      throw new ConvexError({ code: "no_access" });
    }

    const existing = await ctx.db
      .query("social_grants")
      .withIndex("by_owner_entity", (q: any) =>
        q.eq("ownerId", ownerId)
          .eq("entityType", args.entityType)
          .eq("entityId", args.entityId)
          .eq("isActive", true),
      )
      .filter((q: any) =>
        q.and(
          q.eq(q.field("granteeType"), args.granteeType),
          q.eq(q.field("granteeId"), args.granteeId),
        ),
      )
      .take(1);

    if (existing.length > 0) {
      return { grantId: existing[0]._id, created: false, materializationStatus: existing[0].materializationStatus as "pending" | "done" };
    }

    const now = Date.now();
    const grantId = await ctx.db.insert("social_grants", {
      ownerId,
      granterId: ownerId,
      granteeType: args.granteeType,
      granteeId: args.granteeId,
      entityType: args.entityType,
      entityId: args.entityId,
      permissions: args.permissions ?? ["read"],
      materializationStatus: "pending",
      isActive: true,
      grantedAt: now,
    });

    ctx.scheduler.runAfter(0, internal.social.grants._materializeGrantCascade, { grantId });

    return { grantId, created: true, materializationStatus: "pending" as const };
  },
});

export const revokeGrant = mutation({
  args: {
    grantId: v.id("social_grants"),
  },
  handler: async (ctx, args) => {
    const userId = await requireCurrentUser(ctx);
    const grant = await ctx.db.get(args.grantId);
    if (!grant) {
      throw new ConvexError({ code: "not_found" });
    }
    if (grant.ownerId !== userId) {
      throw new ConvexError({ code: "no_access" });
    }

    await ctx.db.patch(args.grantId, {
      isActive: false,
      revokedAt: Date.now(),
    });

    ctx.scheduler.runAfter(0, internal.social.grants._cleanupGrantEntities, { grantId: args.grantId });

    return { revoked: true };
  },
});

export const listGrants = query({
  args: {
    entityType: v.optional(v.string()),
    entityId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const ownerId = await requireCurrentUser(ctx);

    let results: Doc<"social_grants">[];
    if (args.entityType && args.entityId) {
      results = await ctx.db
        .query("social_grants")
        .withIndex("by_owner_entity", (q: any) =>
          q.eq("ownerId", ownerId)
            .eq("entityType", args.entityType)
            .eq("entityId", args.entityId)
            .eq("isActive", true),
        )
        .take(LOOKUP_LIMIT);
    } else if (args.entityType) {
      results = await ctx.db
        .query("social_grants")
        .withIndex("by_owner_entity", (q: any) =>
          q.eq("ownerId", ownerId)
            .eq("entityType", args.entityType)
            .eq("isActive", true),
        )
        .take(LOOKUP_LIMIT);
    } else {
      results = await ctx.db
        .query("social_grants")
        .withIndex("by_owner_entity", (q: any) =>
          q.eq("ownerId", ownerId)
            .eq("isActive", true),
        )
        .take(LOOKUP_LIMIT);
    }

    return results.map((g) => ({
      grantId: g._id,
      ownerId: g.ownerId,
      granterId: g.granterId,
      granteeType: g.granteeType,
      granteeId: g.granteeId,
      entityType: g.entityType,
      entityId: g.entityId,
      permissions: g.permissions,
      materializationStatus: g.materializationStatus,
      isActive: g.isActive,
      grantedAt: g.grantedAt,
      revokedAt: g.revokedAt,
    }));
  },
});

export const listGrantsForUser = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireCurrentUser(ctx);

    const results = await ctx.db
      .query("social_grants")
      .withIndex("by_grantee", (q: any) =>
        q.eq("granteeType", "user")
          .eq("granteeId", userId)
          .eq("entityType", "account")
          .eq("isActive", true),
      )
      .take(LOOKUP_LIMIT);

    return results.map((g) => ({
      grantId: g._id,
      ownerId: g.ownerId,
      granterId: g.granterId,
      entityType: g.entityType,
      entityId: g.entityId,
      permissions: g.permissions,
      materializationStatus: g.materializationStatus,
      grantedAt: g.grantedAt,
    }));
  },
});

export const _materializeGrantCascade = internalMutation({
  args: {
    grantId: v.id("social_grants"),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant || !grant.isActive || grant.materializationStatus !== "pending") {
      return;
    }

    // social_grant_entities table will be added in Phase 2.
    // For now, this is a no-op that transitions the grant to "done".
    await ctx.db.patch(args.grantId, { materializationStatus: "done" });
  },
});

export const _cleanupGrantEntities = internalMutation({
  args: {
    grantId: v.id("social_grants"),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant) return;

    // social_grant_entities table will be added in Phase 2.
    // For now, this is a no-op since there are no entity rows to clean up.
  },
});

export const _migrateGrants = internalMutation({
  handler: async (ctx) => {
    const pendingCascade: Id<"social_grants">[] = [];

    const shareGrants = await ctx.db.query("social_share_grants").take(1000);
    for (const g of shareGrants) {
      const grantId = await ctx.db.insert("social_grants", {
        ownerId: g.ownerId,
        granterId: g.granterId,
        granteeType: "user",
        granteeId: g.granteeId,
        entityType: g.root.entityType,
        entityId: g.root.entityId,
        permissions: ["read"],
        materializationStatus: "pending",
        isActive: g.isActive,
        grantedAt: g.grantedAt,
        revokedAt: g.revokedAt,
      });
      if (g.isActive) pendingCascade.push(grantId);
    }

    const groupGrants = await ctx.db.query("social_group_grants").take(1000);
    for (const g of groupGrants) {
      const entityType = g.scope.type === "entity" ? g.scope.root.entityType : "unknown";
      const entityId = g.scope.type === "entity" ? g.scope.root.entityId : "unknown";
      const grantId = await ctx.db.insert("social_grants", {
        ownerId: g.ownerId,
        granterId: g.granterId,
        granteeType: "group",
        granteeId: g.groupId,
        entityType,
        entityId,
        permissions: g.capabilities,
        materializationStatus: "pending",
        isActive: g.isActive,
        grantedAt: g.grantedAt,
        revokedAt: g.revokedAt,
      });
      if (g.isActive) pendingCascade.push(grantId);
    }

    for (const grantId of pendingCascade) {
      await ctx.scheduler.runAfter(0, internal.social.grants._materializeGrantCascade, { grantId });
    }

    return {
      migrated: shareGrants.length + groupGrants.length,
      cascadePending: pendingCascade.length,
    };
  },
});

export const checkVisibility = internalQuery({
  args: {
    userId: v.id("users"),
    entityType: v.string(),
    entityId: v.string(),
  },
  handler: async (ctx, args): Promise<{ visible: boolean; grantId?: Id<"social_grants"> }> => {
    const entity = await loadEntity(ctx, args.entityType, args.entityId);
    if (entity && getUserId(entity) === args.userId) {
      return { visible: true };
    }

    const entityGrants = await ctx.db
      .query("social_grants")
      .withIndex("by_entity", (q: any) =>
        q.eq("entityType", args.entityType)
          .eq("entityId", args.entityId)
          .eq("isActive", true),
      )
      .take(LOOKUP_LIMIT);

    for (const g of entityGrants) {
      if (g.granteeType === "user" && g.granteeId === args.userId) {
        return { visible: true, grantId: g._id };
      }
    }

    return { visible: false };
  },
});

// ── Legacy exports (backward compat until Phase 2 removes old call sites) ──

export const createFinanceGrant = mutation({
  args: {
    granteeId: v.id("users"),
    root: v.object({
      domainId: v.string(),
      entityType: v.string(),
      entityId: v.string(),
    }),
  },
  handler: async (ctx, args) => {
    const ownerId = await requireCurrentUser(ctx);

    if (args.granteeId === ownerId) {
      throw new ConvexError({ code: "social_grant_self" });
    }

    const entity = await loadEntity(ctx, args.root.entityType, args.root.entityId);
    if (!entity || getUserId(entity) !== ownerId) {
      throw new ConvexError({ code: "no_access" });
    }

    // Check old table for existing grant (matching legacy consumer expectations)
    const existingOld = await ctx.db
      .query("social_share_grants")
      .withIndex("by_granter_grantee_domain", (q: any) =>
        q.eq("granterId", ownerId)
          .eq("granteeId", args.granteeId)
          .eq("root.domainId", "finance"),
      )
      .take(1);

    const activeOld = existingOld.filter((g) => g.isActive && g.root.entityType === args.root.entityType && g.root.entityId === args.root.entityId);

    if (activeOld.length > 0) {
      return { grantId: activeOld[0]._id, created: false, materializationStatus: "done" as const };
    }

    const now = Date.now();

    // Dual-write: social_share_grants for old visibility code, social_grants for new code
    const oldGrantId = await ctx.db.insert("social_share_grants", {
      ownerId,
      granterId: ownerId,
      granteeId: args.granteeId,
      root: { domainId: "finance", entityType: args.root.entityType, entityId: args.root.entityId },
      isActive: true,
      grantedAt: now,
    });

    const newGrantId = await ctx.db.insert("social_grants", {
      ownerId,
      granterId: ownerId,
      granteeType: "user",
      granteeId: args.granteeId,
      entityType: args.root.entityType,
      entityId: args.root.entityId,
      permissions: ["read"],
      materializationStatus: "pending",
      isActive: true,
      grantedAt: now,
    });

    ctx.scheduler.runAfter(0, internal.social.grants._materializeGrantCascade, { grantId: newGrantId });

    return { grantId: oldGrantId, created: true, materializationStatus: "pending" as const };
  },
});

export const listGrantsForFinanceEntity = query({
  args: {
    root: v.object({
      domainId: v.string(),
      entityType: v.string(),
      entityId: v.string(),
    }),
  },
  handler: async (ctx, args) => {
    const ownerId = await requireCurrentUser(ctx);
    const results = await ctx.db
      .query("social_share_grants")
      .withIndex("by_granter_grantee_domain", (q: any) => q.eq("granterId", ownerId))
      .take(LOOKUP_LIMIT);
    return results
      .filter((g) => g.isActive && g.root.entityType === args.root.entityType && g.root.entityId === args.root.entityId)
      .map((g) => ({
        grantId: g._id,
        ownerId: g.ownerId,
        granterId: g.granterId,
        granteeId: g.granteeId,
        root: g.root,
        isActive: true as const,
        grantedAt: g.grantedAt,
      }));
  },
});

export const listGrantsCreatedByUser = query({
  args: {},
  handler: async (ctx) => {
    const ownerId = await requireCurrentUser(ctx);
    const results = await ctx.db
      .query("social_share_grants")
      .withIndex("by_granter_grantee_domain", (q: any) => q.eq("granterId", ownerId))
      .take(LOOKUP_LIMIT);
    return results
      .filter((g) => g.isActive)
      .map((g) => ({
        grantId: g._id,
        ownerId: g.ownerId,
        granterId: g.granterId,
        granteeId: g.granteeId,
        root: g.root,
        isActive: true as const,
        grantedAt: g.grantedAt,
      }));
  },
});

export async function loadOwnerGrantRows(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
): Promise<Doc<"social_share_grants">[]> {
  return await ctx.db
    .query("social_share_grants")
    .withIndex("by_granter_grantee_domain", (q: any) => q.eq("granterId", ownerId))
    .take(LOOKUP_LIMIT);
}

export async function loadMatchingGrantRows(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
  granteeId: Id<"users">,
): Promise<Doc<"social_share_grants">[]> {
  return await ctx.db
    .query("social_share_grants")
    .withIndex("by_granter_grantee_domain", (q: any) =>
      q.eq("granterId", ownerId)
        .eq("granteeId", granteeId)
        .eq("root.domainId", "finance"),
    )
    .take(LOOKUP_LIMIT);
}
