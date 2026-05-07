import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { query } from "../_generated/server";
import { canonicalFriendPair } from "../shared/social";

const LOOKUP_LIMIT = 2;
const FRIEND_LIST_LIMIT = 100;
const REQUEST_LIST_LIMIT = 100;

function pairToken(a: Id<"users">, b: Id<"users">): string {
  const [userLow, userHigh] = canonicalFriendPair(a, b);
  return `${userLow}:${userHigh}`;
}

async function loadFriendship(
  ctx: QueryCtx,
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

async function loadPendingRequestByPair(
  ctx: QueryCtx,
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

  const request = requests[0] ?? null;
  if (request && request.status !== "pending") {
    return null;
  }

  return request;
}

async function loadFriendProfile(
  ctx: QueryCtx,
  ownerUserId: Id<"users">,
  friendUserId: Id<"users">,
): Promise<Doc<"social_friend_profiles"> | null> {
  const profiles = await ctx.db
    .query("social_friend_profiles")
    .withIndex("by_owner_friend", (q: any) => q.eq("ownerUserId", ownerUserId).eq("friendUserId", friendUserId))
    .take(LOOKUP_LIMIT);

  if (profiles.length > 1) {
    throw new Error("Duplicate friend profile row detected");
  }

  return profiles[0] ?? null;
}

function serializeFriendProfile(profile: Doc<"social_friend_profiles"> | null) {
  if (!profile) {
    return null;
  }

  return {
    nickname: profile.nickname ?? null,
    muted: profile.muted ?? false,
    archived: profile.archived ?? false,
  };
}

export const listFriends = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const friendships = [
      ...(await ctx.db
        .query("social_friends")
        .withIndex("by_userLow", (q: any) => q.eq("userLow", userId))
        .order("desc")
        .take(FRIEND_LIST_LIMIT)),
      ...(await ctx.db
        .query("social_friends")
        .withIndex("by_userHigh", (q: any) => q.eq("userHigh", userId))
        .order("desc")
        .take(FRIEND_LIST_LIMIT)),
    ];

    const seenPairs = new Set<string>();
    const friends = await Promise.all(
      friendships.map(async (friendship) => {
        const friendUserId = friendship.userLow === userId ? friendship.userHigh : friendship.userLow;
        const pairKey = `${friendship.userLow}:${friendship.userHigh}`;

        if (seenPairs.has(pairKey)) {
          throw new Error("Duplicate friendship row detected");
        }

        seenPairs.add(pairKey);

        const profile = await loadFriendProfile(ctx, userId, friendUserId);
        return {
          friendUserId,
          friendSince: friendship.friendSince,
          profile: serializeFriendProfile(profile),
        };
      }),
    );

    friends.sort((left, right) => {
      if (left.friendSince !== right.friendSince) {
        return right.friendSince - left.friendSince;
      }

      return left.friendUserId < right.friendUserId ? -1 : left.friendUserId > right.friendUserId ? 1 : 0;
    });

    return friends;
  },
});

export const listPendingIncomingRequests = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const requests = await ctx.db
      .query("social_friend_requests")
      .withIndex("by_toUser_status", (q: any) => q.eq("toUserId", userId).eq("status", "pending"))
      .order("desc")
      .take(REQUEST_LIST_LIMIT);

    return requests.map((request) => ({
      requestId: request._id,
      fromUserId: request.fromUserId,
      createdAt: request.createdAt,
      expiresAt: request.expiresAt,
    }));
  },
});

export const listPendingOutgoingRequests = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const requests = await ctx.db
      .query("social_friend_requests")
      .withIndex("by_fromUser", (q: any) => q.eq("fromUserId", userId))
      .order("desc")
      .take(REQUEST_LIST_LIMIT);

    return requests
      .filter((request) => request.status === "pending")
      .map((request) => ({
        requestId: request._id,
        toUserId: request.toUserId,
        createdAt: request.createdAt,
        expiresAt: request.expiresAt,
      }));
  },
});

export const getFriendshipStatus = query({
  args: {
    otherUserId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const friendship = await loadFriendship(ctx, userId, args.otherUserId);
    if (friendship) {
      return {
        status: "friends" as const,
        friendSince: friendship.friendSince,
      };
    }

    const request = await loadPendingRequestByPair(ctx, userId, args.otherUserId);
    if (!request) {
      return {
        status: "none" as const,
      };
    }

    if (request.fromUserId === userId) {
      return {
        status: "pending-outgoing" as const,
        requestId: request._id,
        toUserId: request.toUserId,
        createdAt: request.createdAt,
        expiresAt: request.expiresAt,
      };
    }

    return {
      status: "pending-incoming" as const,
      requestId: request._id,
      fromUserId: request.fromUserId,
      createdAt: request.createdAt,
      expiresAt: request.expiresAt,
    };
  },
});
