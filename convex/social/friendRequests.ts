import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, mutation } from "../_generated/server";
import { canonicalFriendPair } from "../shared/social";

const FRIEND_REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOOKUP_LIMIT = 2;

function pairToken(a: Id<"users">, b: Id<"users">): string {
  const [userLow, userHigh] = canonicalFriendPair(a, b);
  return `${userLow}:${userHigh}`;
}

function resolvedRequestToken(requestId: Id<"social_friend_requests">): string {
  return `resolved:${requestId}`;
}

async function loadFriendship(
  ctx: MutationCtx,
  userA: Id<"users">,
  userB: Id<"users">,
): Promise<Doc<"social_friends"> | null> {
  const [userLow, userHigh] = canonicalFriendPair(userA, userB);
  const friendships = await ctx.db
    .query("social_friends")
    .withIndex("by_pair", (q: any) => q.eq("userLow", userLow).eq("userHigh", userHigh))
    .take(LOOKUP_LIMIT);

  if (friendships.length > 1) {
    throw new Error("Duplicate friendship row detected");
  }

  return friendships[0] ?? null;
}

async function loadActiveRequestByPair(
  ctx: MutationCtx,
  userA: Id<"users">,
  userB: Id<"users">,
): Promise<Doc<"social_friend_requests"> | null> {
  const requests = await ctx.db
    .query("social_friend_requests")
    .withIndex("by_inviteToken", (q: any) => q.eq("inviteToken", pairToken(userA, userB)))
    .take(LOOKUP_LIMIT);

  if (requests.length > 1) {
    throw new Error("Duplicate active friend request detected");
  }

  return requests[0] ?? null;
}

function markResolvedRequest(
  ctx: MutationCtx,
  requestId: Id<"social_friend_requests">,
  status: "accepted" | "rejected" | "expired",
  respondedAt: number,
) {
  return ctx.db.patch(requestId, {
    status,
    respondedAt,
    inviteToken: resolvedRequestToken(requestId),
  });
}

export const sendFriendRequest = mutation({
  args: {
    toUserId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const fromUserId = await getAuthUserId(ctx);
    if (!fromUserId) {
      throw new Error("Not authenticated");
    }
    if (fromUserId === args.toUserId) {
      throw new Error("Cannot send a friend request to yourself");
    }

    const existingFriendship = await loadFriendship(ctx, fromUserId, args.toUserId);
    if (existingFriendship) {
      throw new Error("Users are already friends");
    }

    const existingRequest = await loadActiveRequestByPair(ctx, fromUserId, args.toUserId);
    if (existingRequest) {
      if (
        existingRequest.status === "pending" &&
        existingRequest.fromUserId === fromUserId &&
        existingRequest.toUserId === args.toUserId
      ) {
        return {
          requestId: existingRequest._id,
          created: false,
        };
      }

      throw new Error("A friend request is already pending for this pair");
    }

    const now = Date.now();
    const requestId = await ctx.db.insert("social_friend_requests", {
      fromUserId,
      toUserId: args.toUserId,
      status: "pending",
      inviteToken: pairToken(fromUserId, args.toUserId),
      createdAt: now,
      expiresAt: now + FRIEND_REQUEST_TTL_MS,
    });

    return {
      requestId,
      created: true,
    };
  },
});

export const acceptFriendRequest = mutation({
  args: {
    requestId: v.id("social_friend_requests"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const request = await ctx.db.get(args.requestId);
    if (!request) {
      throw new Error("Friend request not found");
    }
    if (request.toUserId !== userId) {
      throw new Error("Not authorized to accept this request");
    }

    const existingFriendship = await loadFriendship(ctx, request.fromUserId, request.toUserId);
    if (request.status === "accepted" && existingFriendship) {
      return {
        requestId: request._id,
        friendshipId: existingFriendship._id,
        created: false,
      };
    }

    if (request.status !== "pending") {
      throw new Error("Friend request is no longer pending");
    }

    const now = Date.now();
    if (existingFriendship) {
      await markResolvedRequest(ctx, request._id, "accepted", now);
      return {
        requestId: request._id,
        friendshipId: existingFriendship._id,
        created: false,
      };
    }

    const [userLow, userHigh] = canonicalFriendPair(request.fromUserId, request.toUserId);
    const friendshipId = await ctx.db.insert("social_friends", {
      userLow,
      userHigh,
      friendSince: now,
    });

    await markResolvedRequest(ctx, request._id, "accepted", now);

    return {
      requestId: request._id,
      friendshipId,
      created: true,
    };
  },
});

export const rejectFriendRequest = mutation({
  args: {
    requestId: v.id("social_friend_requests"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const request = await ctx.db.get(args.requestId);
    if (!request) {
      throw new Error("Friend request not found");
    }
    if (request.toUserId !== userId) {
      throw new Error("Not authorized to reject this request");
    }

    if (request.status === "pending") {
      await markResolvedRequest(ctx, request._id, "rejected", Date.now());
      return {
        requestId: request._id,
        status: "rejected" as const,
      };
    }

    return {
      requestId: request._id,
      status: request.status,
    };
  },
});

export const expireFriendRequest = internalMutation({
  args: {
    requestId: v.id("social_friend_requests"),
  },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request) {
      return { requestId: args.requestId, status: "missing" as const };
    }

    if (request.status === "pending") {
      await markResolvedRequest(ctx, request._id, "expired", Date.now());
      return {
        requestId: request._id,
        status: "expired" as const,
      };
    }

    return {
      requestId: request._id,
      status: request.status,
    };
  },
});

export const removeFriend = mutation({
  args: {
    friendUserId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }
    if (userId === args.friendUserId) {
      throw new Error("Cannot remove yourself as a friend");
    }

    const friendship = await loadFriendship(ctx, userId, args.friendUserId);
    if (!friendship) {
      return { removed: false };
    }

    await ctx.db.delete(friendship._id);
    return { removed: true };
  },
});
