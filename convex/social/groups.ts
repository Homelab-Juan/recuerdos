import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";

import { createSignedGroupInviteToken, verifySignedGroupInviteToken } from "../shared/social";

const LOOKUP_LIMIT = 2;
const GROUP_LIST_LIMIT = 100;
const GROUP_MEMBER_LIST_LIMIT = 200;
const GROUP_INVITE_TTL_MS = 72 * 60 * 60 * 1000;

function normalizeGroupName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new ConvexError({ code: "social_group_name_required" });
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

async function loadInviteByMembership(
  ctx: QueryCtx | MutationCtx,
  membershipId: Id<"social_group_members">,
): Promise<Doc<"social_group_invites"> | null> {
  const rows = await ctx.db
    .query("social_group_invites")
    .withIndex("by_membership", (q: any) => q.eq("membershipId", membershipId))
    .take(LOOKUP_LIMIT);

  if (rows.length > 1) {
    throw new Error("Duplicate group invite row detected");
  }

  return rows[0] ?? null;
}

async function loadInviteByTokenId(
  ctx: QueryCtx | MutationCtx,
  tokenId: string,
): Promise<Doc<"social_group_invites"> | null> {
  const rows = await ctx.db
    .query("social_group_invites")
    .withIndex("by_tokenId", (q: any) => q.eq("tokenId", tokenId))
    .take(LOOKUP_LIMIT);

  if (rows.length > 1) {
    throw new Error("Duplicate group invite token detected");
  }

  return rows[0] ?? null;
}

function createInviteTokenId(): string {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}

async function issueGroupInviteToken(
  ctx: MutationCtx,
  membership: {
    _id: Id<"social_group_members">;
    groupId: Id<"social_groups">;
    userId: Id<"users">;
  },
  inviterId: Id<"users">,
  now: number,
) {
  const existingInvite = await loadInviteByMembership(ctx, membership._id);
  if (
    existingInvite &&
    existingInvite.status === "pending" &&
    existingInvite.expiresAt > now
  ) {
    const inviteToken = await createSignedGroupInviteToken({
      version: 1,
      kind: "social_group_invite",
      tokenId: existingInvite.tokenId,
      groupId: existingInvite.groupId,
      membershipId: existingInvite.membershipId,
      userId: existingInvite.userId,
      inviterId: existingInvite.inviterId,
      issuedAt: existingInvite.issuedAt,
      expiresAt: existingInvite.expiresAt,
    });

    return {
      inviteId: existingInvite._id,
      inviteToken,
      issuedAt: existingInvite.issuedAt,
      expiresAt: existingInvite.expiresAt,
    };
  }

  const issuedAt = now;
  const expiresAt = now + GROUP_INVITE_TTL_MS;
  const tokenId = createInviteTokenId();

  const inviteToken = await createSignedGroupInviteToken({
    version: 1,
    kind: "social_group_invite",
    tokenId,
    groupId: membership.groupId,
    membershipId: membership._id,
    userId: membership.userId,
    inviterId,
    issuedAt,
    expiresAt,
  });

  if (!existingInvite) {
    const inviteId = await ctx.db.insert("social_group_invites", {
      groupId: membership.groupId,
      membershipId: membership._id,
      userId: membership.userId,
      inviterId,
      tokenId,
      issuedAt,
      expiresAt,
      status: "pending",
    });

    ctx.scheduler.runAfter(GROUP_INVITE_TTL_MS, internal.social.groups.expireGroupInviteToken, {
      inviteId,
      expiresAt,
    });

    return {
      inviteId,
      inviteToken,
      issuedAt,
      expiresAt,
    };
  }

  await ctx.db.patch(existingInvite._id, {
    inviterId,
    tokenId,
    issuedAt,
    expiresAt,
    redeemedAt: undefined,
    revokedAt: undefined,
    status: "pending",
  });

  ctx.scheduler.runAfter(GROUP_INVITE_TTL_MS, internal.social.groups.expireGroupInviteToken, {
    inviteId: existingInvite._id,
    expiresAt,
  });

  return {
    inviteId: existingInvite._id,
    inviteToken,
    issuedAt,
    expiresAt,
  };
}

async function markInviteRedeemed(
  ctx: MutationCtx,
  invite: Doc<"social_group_invites">,
  now: number,
) {
  await ctx.db.patch(invite._id, {
    status: "redeemed",
    redeemedAt: now,
  });
}

async function acceptInviteMembership(
  ctx: MutationCtx,
  membership: Doc<"social_group_members">,
  now: number,
) {
  await ctx.db.patch(membership._id, {
    status: "accepted",
    role: membership.role === "owner" ? "owner" : "member",
    joinedAt: now,
  });
}

async function requireAcceptedMember(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"social_groups">,
  userId: Id<"users">,
): Promise<Doc<"social_group_members">> {
  const membership = await loadMembershipByGroupAndUser(ctx, groupId, userId);
  if (!membership || membership.status !== "accepted") {
    throw new ConvexError({ code: "no_access" });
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
    throw new ConvexError({ code: "no_access" });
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
      throw new ConvexError({ code: "unauthenticated" });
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
      throw new ConvexError({ code: "unauthenticated" });
    }

    const group = await loadGroup(ctx, args.groupId);
    if (!group) {
      throw new ConvexError({ code: "not_found" });
    }

    await requireOwnerMembership(ctx, group._id, requesterId);

    const existingMembership = await loadMembershipByGroupAndUser(ctx, group._id, args.userId);
    const now = Date.now();

    if (!existingMembership) {
      const membershipId = await ctx.db.insert("social_group_members", {
        groupId: group._id,
        userId: args.userId,
        role: "member",
        status: "invited",
        invitedAt: now,
      });

      const invite = await issueGroupInviteToken(
        ctx,
        {
          _id: membershipId,
          groupId: group._id,
          userId: args.userId,
        },
        requesterId,
        now,
      );

      return {
        membershipId,
        created: true,
        status: "invited" as const,
        inviteToken: invite.inviteToken,
        inviteExpiresAt: invite.expiresAt,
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

    const invite = await issueGroupInviteToken(
      ctx,
      {
        _id: existingMembership._id,
        groupId: existingMembership.groupId,
        userId: existingMembership.userId,
      },
      requesterId,
      now,
    );

    return {
      membershipId: existingMembership._id,
      created: false,
      status: "invited" as const,
      inviteToken: invite.inviteToken,
      inviteExpiresAt: invite.expiresAt,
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
      throw new ConvexError({ code: "unauthenticated" });
    }

    const group = await loadGroup(ctx, args.groupId);
    if (!group) {
      throw new ConvexError({ code: "not_found" });
    }

    const membership = await loadMembershipByGroupAndUser(ctx, group._id, userId);
    if (!membership) {
      throw new ConvexError({ code: "not_found" });
    }

    const invite = await loadInviteByMembership(ctx, membership._id);
    if (invite && invite.status !== "pending") {
      if (invite.status === "redeemed" && membership.status === "accepted") {
        return {
          membershipId: membership._id,
          created: false,
          status: membership.status,
        };
      }

      throw new ConvexError({ code: "social_invite_invalid" });
    }

    if (membership.status === "accepted") {
      if (invite && invite.status === "pending") {
        await markInviteRedeemed(ctx, invite, Date.now());
      }

      return {
        membershipId: membership._id,
        created: false,
        status: membership.status,
      };
    }

    if (membership.status !== "invited") {
      throw new ConvexError({ code: "social_invite_not_pending" });
    }

    if (!invite) {
      throw new ConvexError({ code: "social_invite_invalid" });
    }

    const now = Date.now();
    if (invite.expiresAt <= now) {
      await ctx.db.patch(invite._id, {
        status: "expired",
      });
      throw new ConvexError({ code: "social_invite_expired" });
    }

    await acceptInviteMembership(ctx, membership, now);
    await markInviteRedeemed(ctx, invite, now);

    return {
      membershipId: membership._id,
      created: false,
      status: "accepted" as const,
    };
  },
});

export const redeemGroupInviteToken = mutation({
  args: {
    token: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError({ code: "unauthenticated" });
    }

    const tokenPayload = await verifySignedGroupInviteToken(args.token);
    if (!tokenPayload) {
      throw new ConvexError({ code: "social_invite_token_invalid" });
    }

    if (tokenPayload.userId !== userId) {
      throw new Error("Invite token is not for this user");
    }

    const invite = await loadInviteByTokenId(ctx, tokenPayload.tokenId);
    if (!invite) {
      throw new Error("Invite token is no longer valid");
    }

    if (invite.status === "expired") {
      throw new Error("Invite token has expired");
    }

    if (invite.status !== "pending") {
      throw new Error("Invite token is no longer valid");
    }

    if (invite.expiresAt <= Date.now()) {
      await ctx.db.patch(invite._id, {
        status: "expired",
      });
      throw new Error("Invite token has expired");
    }

    if (
      invite.groupId !== tokenPayload.groupId ||
      invite.membershipId !== tokenPayload.membershipId ||
      invite.userId !== tokenPayload.userId ||
      invite.inviterId !== tokenPayload.inviterId ||
      invite.issuedAt !== tokenPayload.issuedAt ||
      invite.expiresAt !== tokenPayload.expiresAt
    ) {
      throw new Error("Invite token is no longer valid");
    }

    const group = await loadGroup(ctx, invite.groupId);
    if (!group) {
      throw new ConvexError({ code: "not_found" });
    }

    const membership = await loadMembershipByGroupAndUser(ctx, group._id, userId);
    if (!membership || membership._id !== invite.membershipId) {
      throw new ConvexError({ code: "not_found" });
    }

    if (membership.status === "accepted") {
      await markInviteRedeemed(ctx, invite, Date.now());
      return {
        membershipId: membership._id,
        created: false,
        status: membership.status,
      };
    }

    if (membership.status !== "invited") {
      throw new ConvexError({ code: "social_invite_not_pending" });
    }

    const now = Date.now();
    await acceptInviteMembership(ctx, membership, now);
    await markInviteRedeemed(ctx, invite, now);

    return {
      membershipId: membership._id,
      created: false,
      status: "accepted" as const,
    };
  },
});

export const expireGroupInviteToken = internalMutation({
  args: {
    inviteId: v.id("social_group_invites"),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const invite = await ctx.db.get(args.inviteId);
    if (!invite) {
      return { inviteId: args.inviteId, status: "missing" as const };
    }

    if (invite.expiresAt !== args.expiresAt) {
      return {
        inviteId: invite._id,
        status: invite.status,
      };
    }

    if (invite.status !== "pending") {
      return {
        inviteId: invite._id,
        status: invite.status,
      };
    }

    if (Date.now() < invite.expiresAt) {
      return {
        inviteId: invite._id,
        status: invite.status,
      };
    }

    await ctx.db.patch(invite._id, {
      status: "expired",
    });

    return {
      inviteId: invite._id,
      status: "expired" as const,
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
      throw new ConvexError({ code: "unauthenticated" });
    }

    const group = await loadGroup(ctx, args.groupId);
    if (!group) {
      throw new ConvexError({ code: "not_found" });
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
      throw new ConvexError({ code: "unauthenticated" });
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
      throw new ConvexError({ code: "unauthenticated" });
    }

    const group = await loadGroup(ctx, args.groupId);
    if (!group) {
      throw new ConvexError({ code: "not_found" });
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
