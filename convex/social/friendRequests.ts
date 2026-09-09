import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { mutation } from "../_generated/server";
import { collectAllPaginated } from "../shared/paginate";
import { deleteGrant } from "../shared/sharing/grants";
import { canonicalFriendPair, friendPairToken, loadFriendRequestLockByPair, loadFriendship } from "../shared/social";
import { recordDeletion } from "../sync/applyChanges";
import { bumpWatermark } from "../sync/watermark";

const FRIEND_REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function resolvedRequestToken(requestId: Id<"social_friend_requests">): string {
  return `resolved:${requestId}`;
}

async function loadRequestById(
  ctx: MutationCtx,
  requestId: Id<"social_friend_requests">,
): Promise<Doc<"social_friend_requests"> | null> {
  return await ctx.db.get(requestId);
}

async function clearRequestLock(ctx: MutationCtx, request: Doc<"social_friend_requests">) {
  const lock = await loadFriendRequestLockByPair(ctx, request.fromUserId, request.toUserId);
  if (lock && lock.activeRequestId === request._id) {
    await ctx.db.delete(lock._id);
  }
}

async function markResolvedRequest(
  ctx: MutationCtx,
  request: Doc<"social_friend_requests">,
  status: "accepted" | "rejected" | "expired",
  respondedAt: number,
) {
  await clearRequestLock(ctx, request);

  return ctx.db.patch(request._id, {
    status,
    respondedAt,
    inviteToken: resolvedRequestToken(request._id),
  });
}

// Bilateral grant cascade for removeFriend: friendship is the identity
// backbone for sharing, so ending it revokes every share_grants row in
// either direction (all domains — not just finance — since any domain can
// share by friendship). Deletion goes through the shared deleteGrant
// primitive (hard delete is the documented revocation); tombstones +
// watermark bumps mirror the applyChanges share_grants delete branch so
// both devices pull the removal instead of keeping a stale local row.
async function revokeGrantsBetweenUsers(
  ctx: MutationCtx,
  userA: Id<"users">,
  userB: Id<"users">,
): Promise<void> {
  const grants = [
    ...(await collectAllPaginated<Doc<"share_grants">>(
      ctx,
      "share_grants",
      "by_owner_grantee",
      (q: any) => q.eq("ownerId", userA).eq("granteeId", userB),
    )),
    ...(await collectAllPaginated<Doc<"share_grants">>(
      ctx,
      "share_grants",
      "by_owner_grantee",
      (q: any) => q.eq("ownerId", userB).eq("granteeId", userA),
    )),
  ];

  for (const grant of grants) {
    await deleteGrant(ctx, grant._id);
    await recordDeletion(ctx, grant.ownerId, "share_grants", grant._id);
    await recordDeletion(ctx, grant.granteeId, "share_grants", grant._id);
    await bumpWatermark(ctx, grant.ownerId);
    await bumpWatermark(ctx, grant.granteeId);
  }
}

export const sendFriendRequest = mutation({
  args: {
    toUserId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const fromUserId = await getAuthUserId(ctx);
    if (!fromUserId) {
      throw new ConvexError({ code: "unauthenticated" });
    }
    if (fromUserId === args.toUserId) {
      throw new ConvexError({ code: "social_friend_request_self" });
    }

    const existingFriendship = await loadFriendship(ctx, fromUserId, args.toUserId);
    if (existingFriendship) {
      throw new ConvexError({ code: "social_already_friends" });
    }

    const existingLock = await loadFriendRequestLockByPair(ctx, fromUserId, args.toUserId);
    if (existingLock) {
      if (!existingLock.activeRequestId) {
        await ctx.db.delete(existingLock._id);
      } else {
        const existingRequest = await loadRequestById(ctx, existingLock.activeRequestId);

        if (!existingRequest || existingRequest.status !== "pending") {
          await ctx.db.delete(existingLock._id);
        } else if (existingRequest.expiresAt <= Date.now()) {
          // TTL lapsed: lazily expire so a stale pending can neither be
          // acted on nor block a fresh opposite-direction send.
          // markResolvedRequest clears the lock, so creation below proceeds
          // unlocked. (No cron sweeps requests — expiry is enforced here, on
          // the write path, like other time-based checks in this codebase.)
          await markResolvedRequest(ctx, existingRequest, "expired", Date.now());
        } else if (
          existingRequest.fromUserId === fromUserId &&
          existingRequest.toUserId === args.toUserId
        ) {
          return {
            requestId: existingRequest._id,
            created: false,
          };
        } else {
          throw new ConvexError({ code: "social_request_already_pending" });
        }
      }
    }

    const now = Date.now();
    const requestId = await ctx.db.insert("social_friend_requests", {
      fromUserId,
      toUserId: args.toUserId,
      status: "pending",
      createdAt: now,
      expiresAt: now + FRIEND_REQUEST_TTL_MS,
    });

    await ctx.db.insert("social_friend_request_locks", {
      userLow: canonicalFriendPair(fromUserId, args.toUserId)[0],
      userHigh: canonicalFriendPair(fromUserId, args.toUserId)[1],
      pairToken: friendPairToken(fromUserId, args.toUserId),
      activeRequestId: requestId,
      createdAt: now,
      updatedAt: now,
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
      throw new ConvexError({ code: "unauthenticated" });
    }

    const request = await ctx.db.get(args.requestId);
    if (!request) {
      throw new ConvexError({ code: "not_found" });
    }
    if (request.toUserId !== userId) {
      throw new ConvexError({ code: "no_access" });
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
      throw new ConvexError({ code: "social_request_not_pending" });
    }

    const now = Date.now();
    if (request.expiresAt <= now) {
      // Stale pendings are not actionable: resolve as expired instead of
      // creating a friendship. Returns the terminal status (like reject's
      // non-pending path) rather than throwing, because a throw would roll
      // back the expiry write — mutations are atomic.
      await markResolvedRequest(ctx, request, "expired", now);
      return {
        requestId: request._id,
        status: "expired" as const,
      };
    }

    if (existingFriendship) {
      await markResolvedRequest(ctx, request, "accepted", now);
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

    await markResolvedRequest(ctx, request, "accepted", now);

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
      throw new ConvexError({ code: "unauthenticated" });
    }

    const request = await ctx.db.get(args.requestId);
    if (!request) {
      throw new ConvexError({ code: "not_found" });
    }
    if (request.toUserId !== userId) {
      throw new ConvexError({ code: "no_access" });
    }

    if (request.status === "pending") {
      const now = Date.now();
      if (request.expiresAt <= now) {
        await markResolvedRequest(ctx, request, "expired", now);
        return {
          requestId: request._id,
          status: "expired" as const,
        };
      }
      await markResolvedRequest(ctx, request, "rejected", now);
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

export const removeFriend = mutation({
  args: {
    friendUserId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError({ code: "unauthenticated" });
    }
    if (userId === args.friendUserId) {
      throw new ConvexError({ code: "social_remove_self" });
    }

    const friendship = await loadFriendship(ctx, userId, args.friendUserId);
    if (!friendship) {
      return { removed: false };
    }

    await ctx.db.delete(friendship._id);
    await revokeGrantsBetweenUsers(ctx, userId, args.friendUserId);
    return { removed: true };
  },
});
