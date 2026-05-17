import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";

const LOOKUP_LIMIT = 2;
const GROUP_LIST_LIMIT = 100;
const GROUP_MEMBER_LIST_LIMIT = 200;

function normalizeGroupName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("Group name is required");
  }
  return name;
}

async function loadGroup(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"social_groups">,
): Promise<Doc<"social_groups"> | null> {
  return await ctx.db.get(groupId);
}

async function loadMembershipByGroupAndUser(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"social_groups">,
  userId: Id<"users">,
): Promise<Doc<"social_group_members"> | null> {
  const rows = await ctx.db
    .query("social_group_members")
    .withIndex("by_group_user", (q: any) => q.eq("groupId", groupId).eq("userId", userId))
    .take(LOOKUP_LIMIT);

  if (rows.length > 1) {
    throw new Error("Duplicate group membership row detected");
  }

  return rows[0] ?? null;
}

async function requireAcceptedMember(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"social_groups">,
  userId: Id<"users">,
): Promise<Doc<"social_group_members">> {
  const membership = await loadMembershipByGroupAndUser(ctx, groupId, userId);
  if (!membership || membership.status !== "accepted") {
    throw new Error("Not authorized");
  }

  return membership;
}

async function requireOwnerMembership(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"social_groups">,
  userId: Id<"users">,
): Promise<Doc<"social_group_members">> {
  const membership = await requireAcceptedMember(ctx, groupId, userId);
  if (membership.role !== "owner") {
    throw new Error("Not authorized");
  }

  return membership;
}

function serializeMembership(membership: Doc<"social_group_members">) {
  return {
    membershipId: membership._id,
    groupId: membership.groupId,
    userId: membership.userId,
    role: membership.role,
    status: membership.status,
    invitedAt: membership.invitedAt,
    joinedAt: membership.joinedAt ?? null,
  };
}

function sortGroupsByRecency(
  left: { createdAt: number; groupId: Id<"social_groups"> },
  right: { createdAt: number; groupId: Id<"social_groups"> },
) {
  if (left.createdAt !== right.createdAt) {
    return right.createdAt - left.createdAt;
  }

  if (left.groupId < right.groupId) {
    return -1;
  }
  if (left.groupId > right.groupId) {
    return 1;
  }
  return 0;
}

export const createGroup = mutation({
  args: {
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const now = Date.now();
    const groupId = await ctx.db.insert("social_groups", {
      name: normalizeGroupName(args.name),
      createdBy: userId,
      createdAt: now,
    });

    const membershipId = await ctx.db.insert("social_group_members", {
      groupId,
      userId,
      role: "owner",
      status: "accepted",
      invitedAt: now,
      joinedAt: now,
    });

    return {
      groupId,
      membershipId,
    };
  },
});

export const inviteToGroup = mutation({
  args: {
    groupId: v.id("social_groups"),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const requesterId = await getAuthUserId(ctx);
    if (!requesterId) {
      throw new Error("Not authenticated");
    }

    const group = await loadGroup(ctx, args.groupId);
    if (!group) {
      throw new Error("Group not found");
    }

    await requireOwnerMembership(ctx, group._id, requesterId);

    const existingMembership = await loadMembershipByGroupAndUser(
      ctx,
      group._id,
      args.userId,
    );

    const now = Date.now();
    if (!existingMembership) {
      const membershipId = await ctx.db.insert("social_group_members", {
        groupId: group._id,
        userId: args.userId,
        role: "member",
        status: "invited",
        invitedAt: now,
      });

      return {
        membershipId,
        created: true,
        status: "invited" as const,
      };
    }

    if (existingMembership.status === "accepted" || existingMembership.role === "owner") {
      return {
        membershipId: existingMembership._id,
        created: false,
        status: existingMembership.status,
      };
    }

    await ctx.db.patch(existingMembership._id, {
      role: "member",
      status: "invited",
      invitedAt: now,
      joinedAt: undefined,
    });

    return {
      membershipId: existingMembership._id,
      created: false,
      status: "invited" as const,
    };
  },
});

export const acceptGroupInvite = mutation({
  args: {
    groupId: v.id("social_groups"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const group = await loadGroup(ctx, args.groupId);
    if (!group) {
      throw new Error("Group not found");
    }

    const membership = await loadMembershipByGroupAndUser(ctx, group._id, userId);
    if (!membership) {
      throw new Error("Group invite not found");
    }

    if (membership.status === "accepted") {
      return {
        membershipId: membership._id,
        created: false,
        status: membership.status,
      };
    }

    if (membership.status !== "invited") {
      throw new Error("Group invite is no longer pending");
    }

    const now = Date.now();
    await ctx.db.patch(membership._id, {
      status: "accepted",
      role: membership.role === "owner" ? "owner" : "member",
      joinedAt: now,
    });

    return {
      membershipId: membership._id,
      created: false,
      status: "accepted" as const,
    };
  },
});

export const removeGroupMember = mutation({
  args: {
    groupId: v.id("social_groups"),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const requesterId = await getAuthUserId(ctx);
    if (!requesterId) {
      throw new Error("Not authenticated");
    }

    const group = await loadGroup(ctx, args.groupId);
    if (!group) {
      throw new Error("Group not found");
    }

    await requireOwnerMembership(ctx, group._id, requesterId);

    const membership = await loadMembershipByGroupAndUser(ctx, group._id, args.userId);
    if (!membership) {
      return {
        removed: false,
      };
    }

    if (membership.role === "owner" && membership.status === "accepted") {
      throw new Error("Cannot remove the group owner");
    }

    if (membership.status === "removed") {
      return {
        removed: false,
      };
    }

    await ctx.db.patch(membership._id, {
      status: "removed",
    });

    return {
      removed: true,
      membershipId: membership._id,
    };
  },
});

export const listGroups = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const memberships = await ctx.db
      .query("social_group_members")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .take(GROUP_LIST_LIMIT);

    const results = await Promise.all(
      memberships
        .filter((membership) => membership.status === "accepted")
        .map(async (membership) => {
          const group = await loadGroup(ctx, membership.groupId);
          if (!group) {
            return null;
          }

          return {
            groupId: group._id,
            name: group.name,
            createdBy: group.createdBy,
            createdAt: group.createdAt,
            role: membership.role,
            status: membership.status,
            invitedAt: membership.invitedAt,
            joinedAt: membership.joinedAt ?? null,
          };
        }),
    );

    return results
      .filter((group): group is NonNullable<typeof group> => group !== null)
      .sort(sortGroupsByRecency);
  },
});

export const listGroupMembers = query({
  args: {
    groupId: v.id("social_groups"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const group = await loadGroup(ctx, args.groupId);
    if (!group) {
      throw new Error("Group not found");
    }

    await requireAcceptedMember(ctx, group._id, userId);

    const members = await ctx.db
      .query("social_group_members")
      .withIndex("by_group", (q: any) => q.eq("groupId", group._id))
      .take(GROUP_MEMBER_LIST_LIMIT);

    return members
      .map((membership) => serializeMembership(membership))
      .sort((left, right) => {
        if (left.role !== right.role) {
          return left.role === "owner" ? -1 : 1;
        }

        if (left.status !== right.status) {
          return left.status === "accepted" ? -1 : 1;
        }

        if (left.invitedAt !== right.invitedAt) {
          return right.invitedAt - left.invitedAt;
        }

        if (left.userId < right.userId) {
          return -1;
        }
        if (left.userId > right.userId) {
          return 1;
        }
        return 0;
      });
  },
});
