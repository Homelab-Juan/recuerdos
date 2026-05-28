import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

import { canonicalFriendPair } from "./helpers";

const LOOKUP_LIMIT = 2;

export function friendPairToken(a: Id<"users">, b: Id<"users">): string {
  const [userLow, userHigh] = canonicalFriendPair(a, b);
  return `${userLow}:${userHigh}`;
}

async function loadSingleRow<T>(rowsPromise: Promise<T[]>, duplicateMessage: string): Promise<T | null> {
  const rows = await rowsPromise;

  if (rows.length > 1) {
    throw new Error(duplicateMessage);
  }

  return rows[0] ?? null;
}

export async function loadFriendship(
  ctx: QueryCtx | MutationCtx,
  userA: Id<"users">,
  userB: Id<"users">,
): Promise<Doc<"social_friends"> | null> {
  const [userLow, userHigh] = canonicalFriendPair(userA, userB);
  return await loadSingleRow(
    ctx.db
      .query("social_friends")
      .withIndex("by_pair", (q: any) => q.eq("userLow", userLow).eq("userHigh", userHigh))
      .take(LOOKUP_LIMIT),
    "Duplicate friendship row detected",
  );
}

export async function loadFriendRequestLockByPair(
  ctx: QueryCtx | MutationCtx,
  userA: Id<"users">,
  userB: Id<"users">,
): Promise<Doc<"social_friend_request_locks"> | null> {
  return await loadSingleRow(
    ctx.db
      .query("social_friend_request_locks")
      .withIndex("by_pairToken", (q: any) => q.eq("pairToken", friendPairToken(userA, userB)))
      .take(LOOKUP_LIMIT),
    "Duplicate friend request lock detected",
  );
}

export async function loadPendingRequestByPair(
  ctx: QueryCtx | MutationCtx,
  userA: Id<"users">,
  userB: Id<"users">,
): Promise<Doc<"social_friend_requests"> | null> {
  const lock = await loadFriendRequestLockByPair(ctx, userA, userB);
  if (!lock?.activeRequestId) {
    return null;
  }

  const request = await ctx.db.get(lock.activeRequestId);
  if (!request || request.status !== "pending") {
    return null;
  }

  return request;
}
