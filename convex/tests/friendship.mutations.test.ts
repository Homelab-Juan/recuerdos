/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

type TestContext = Awaited<ReturnType<typeof createTestContext>>;

async function createTestContext() {
  const t = convexTest({ schema, modules });
  const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const userC = await t.run(async (ctx) => ctx.db.insert("users", {}));

  return { t, userA, userB, userC };
}

function asUser(t: TestContext["t"], userId: Id<"users">) {
  return t.withIdentity({ subject: userId });
}

async function listFriendRequests(t: TestContext["t"]) {
  return await t.run(async (ctx) => {
    return await ctx.db.query("social_friend_requests").take(20);
  });
}

async function listFriendships(t: TestContext["t"]) {
  return await t.run(async (ctx) => {
    return await ctx.db.query("social_friends").take(20);
  });
}

async function findFriendship(
  t: TestContext["t"],
  low: Id<"users">,
  high: Id<"users">,
): Promise<Doc<"social_friends"> | null> {
  return await t.run(async (ctx) => {
    return await ctx.db
      .query("social_friends")
      .withIndex("by_pair", (q: any) => q.eq("userLow", low).eq("userHigh", high))
      .unique();
  });
}

async function findRequestByToken(
  t: TestContext["t"],
  token: string,
): Promise<Doc<"social_friend_requests"> | null> {
  return await t.run(async (ctx) => {
    return await ctx.db
      .query("social_friend_requests")
      .withIndex("by_inviteToken", (q: any) => q.eq("inviteToken", token))
      .unique();
  });
}

describe("friendship mutations", () => {
  it("prevents self friend requests", async () => {
    const { t, userA } = await createTestContext();
    const sender = asUser(t, userA);

    await expect(
      sender.mutation(api.social.friendRequests.sendFriendRequest, {
        toUserId: userA,
      }),
    ).rejects.toThrow(/social_friend_request_self/);
  });

  it("prevents duplicate active requests", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);

    const first = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });
    const second = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });

    expect(second).toEqual({ requestId: first.requestId, created: false });

    const requests = await listFriendRequests(t);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      fromUserId: userA,
      toUserId: userB,
      status: "pending",
    });
  });

  it("prevents concurrent duplicate requests for the same pair", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);

    const [first, second] = await Promise.all([
      sender.mutation(api.social.friendRequests.sendFriendRequest, {
        toUserId: userB,
      }),
      sender.mutation(api.social.friendRequests.sendFriendRequest, {
        toUserId: userB,
      }),
    ]);

    expect(first.requestId).toBe(second.requestId);
    expect([first.created, second.created].sort()).toEqual([false, true]);

    const requests = await listFriendRequests(t);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      fromUserId: userA,
      toUserId: userB,
      status: "pending",
    });
  });

  it("rejects opposite-direction duplicate requests while pending", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);
    const receiver = asUser(t, userB);

    await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });

    await expect(
      receiver.mutation(api.social.friendRequests.sendFriendRequest, {
        toUserId: userA,
      }),
    ).rejects.toThrow(/social_request_already_pending/);
  });

  it("stores canonical ordering when a request is accepted", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userB);
    const receiver = asUser(t, userA);

    const request = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userA,
    });

    await receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
      requestId: request.requestId,
    });

    const friendship = await findFriendship(t, userA, userB);
    expect(friendship).toMatchObject({
      userLow: userA,
      userHigh: userB,
    });
  });

  it("accepts concurrently without duplicate friendship rows", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);
    const receiver = asUser(t, userB);

    const request = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });

    await Promise.all([
      receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
        requestId: request.requestId,
      }),
      receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
        requestId: request.requestId,
      }),
    ]);

    const friendships = await listFriendships(t);
    expect(friendships).toHaveLength(1);
    expect(friendships[0]).toMatchObject({
      userLow: userA,
      userHigh: userB,
    });

    const updatedRequest = await findRequestByToken(t, `resolved:${request.requestId}`);
    expect(updatedRequest).toMatchObject({
      status: "accepted",
      fromUserId: userA,
      toUserId: userB,
    });
  });

  it("keeps repeated acceptance idempotent", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);
    const receiver = asUser(t, userB);

    const request = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });

    const first = await receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
      requestId: request.requestId,
    });
    const second = await receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
      requestId: request.requestId,
    });

    expect(first.friendshipId).toBe(second.friendshipId);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);

    const friendships = await listFriendships(t);
    expect(friendships).toHaveLength(1);
  });

  it("removes a friendship from either side using canonical pair lookup", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);
    const receiver = asUser(t, userB);

    const request = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });
    await receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
      requestId: request.requestId,
    });

    const removal = await receiver.mutation(api.social.friendRequests.removeFriend, {
      friendUserId: userA,
    });

    expect(removal).toEqual({ removed: true });

    const friendships = await listFriendships(t);
    expect(friendships).toHaveLength(0);
  });

  describe("listFriends robustness", () => {
    it("returns every friend past 100 rows on one side (no silent truncation)", async () => {
      const { t, userA } = await createTestContext();

      // Force every friendship onto the by_userLow scan by keeping only
      // users whose id sorts after userA (canonical low/high is id-ordered).
      const candidateIds = await t.run(async (ctx) => {
        const ids: Id<"users">[] = [];
        for (let i = 0; i < 300; i++) {
          ids.push(await ctx.db.insert("users", {}));
        }
        return ids;
      });
      const lowSideIds = candidateIds
        .filter((id) => id > userA)
        .slice(0, 105);
      expect(lowSideIds).toHaveLength(105);

      await t.run(async (ctx) => {
        for (const friendId of lowSideIds) {
          await ctx.db.insert("social_friends", {
            userLow: userA,
            userHigh: friendId,
            friendSince: Date.now(),
          });
        }
      });

      const friends = await asUser(t, userA).query(
        api.social.friendships.listFriends,
        {},
      );
      expect(friends).toHaveLength(105);
    });

    it("skips duplicate friendship rows instead of failing the whole query", async () => {
      const { t, userA, userB } = await createTestContext();
      await t.run(async (ctx) => {
        const [userLow, userHigh] =
          userA < userB ? [userA, userB] : [userB, userA];
        await ctx.db.insert("social_friends", {
          userLow,
          userHigh,
          friendSince: 1,
        });
        await ctx.db.insert("social_friends", {
          userLow,
          userHigh,
          friendSince: 2,
        });
      });

      const friends = await asUser(t, userA).query(
        api.social.friendships.listFriends,
        {},
      );
      expect(friends).toHaveLength(1);
      expect(friends[0].friendUserId).toBe(userB);
    });
  });

  describe("removeFriend revokes share grants", () => {
    it("deletes finance share grants in both directions with sync tombstones", async () => {
      const { t, userA, userB } = await createTestContext();
      const sender = asUser(t, userA);
      const receiver = asUser(t, userB);

      const request = await sender.mutation(
        api.social.friendRequests.sendFriendRequest,
        { toUserId: userB },
      );
      await receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
        requestId: request.requestId,
      });

      const now = Date.now();
      const [grantAtoB, grantBtoA] = await t.run(async (ctx) => {
        const g1 = await ctx.db.insert("share_grants", {
          ownerId: userA,
          granteeId: userB,
          domain: "finance",
          resourceType: "account",
          resourceId: "acct-1",
          createdAt: now,
        });
        const g2 = await ctx.db.insert("share_grants", {
          ownerId: userB,
          granteeId: userA,
          domain: "finance",
          resourceType: "account",
          resourceId: "acct-2",
          createdAt: now,
        });
        return [g1, g2];
      });

      const removal = await sender.mutation(
        api.social.friendRequests.removeFriend,
        { friendUserId: userB },
      );
      expect(removal).toEqual({ removed: true });

      await t.run(async (ctx) => {
        expect(await ctx.db.get(grantAtoB)).toBeNull();
        expect(await ctx.db.get(grantBtoA)).toBeNull();

        const deletions = await ctx.db.query("sync_deletions").collect();
        const grantDeletions = deletions.filter(
          (d) => d.tableName === "share_grants",
        );
        for (const [grantId, userId] of [
          [grantAtoB, userA],
          [grantAtoB, userB],
          [grantBtoA, userA],
          [grantBtoA, userB],
        ] as const) {
          expect(
            grantDeletions.some(
              (d) => d.recordId === grantId && d.userId === userId,
            ),
          ).toBe(true);
        }
      });
    });
  });

  describe("friend-request TTL expiry", () => {
    async function sendThenExpire(
      t: TestContext["t"],
      fromUserId: Id<"users">,
      toUserId: Id<"users">,
    ) {
      const sender = asUser(t, fromUserId);
      const { requestId } = await sender.mutation(
        api.social.friendRequests.sendFriendRequest,
        { toUserId },
      );
      await t.run(async (ctx) => {
        await ctx.db.patch(requestId, { expiresAt: Date.now() - 1000 });
      });
      return requestId;
    }

    async function readRequestStatus(
      t: TestContext["t"],
      requestId: Id<"social_friend_requests">,
    ) {
      return await t.run(async (ctx) => {
        const request = await ctx.db.get(requestId);
        return request?.status;
      });
    }

    it("accepting an expired pending request resolves it as expired without creating a friendship", async () => {
      const { t, userA, userB } = await createTestContext();
      const requestId = await sendThenExpire(t, userA, userB);

      const result = await asUser(t, userB).mutation(
        api.social.friendRequests.acceptFriendRequest,
        { requestId },
      );
      expect(result).toEqual({ requestId, status: "expired" });
      expect(await readRequestStatus(t, requestId)).toBe("expired");

      const friendships = await listFriendships(t);
      expect(friendships).toHaveLength(0);
    });

    it("an expired pending request does not block an opposite-direction send", async () => {
      const { t, userA, userB } = await createTestContext();
      const firstRequestId = await sendThenExpire(t, userA, userB);

      const second = await asUser(t, userB).mutation(
        api.social.friendRequests.sendFriendRequest,
        { toUserId: userA },
      );
      expect(second.created).toBe(true);
      expect(second.requestId).not.toBe(firstRequestId);
      expect(await readRequestStatus(t, firstRequestId)).toBe("expired");
    });

    it("rejecting an expired pending request resolves it as expired", async () => {
      const { t, userA, userB } = await createTestContext();
      const requestId = await sendThenExpire(t, userA, userB);

      const result = await asUser(t, userB).mutation(
        api.social.friendRequests.rejectFriendRequest,
        { requestId },
      );
      expect(result).toEqual({ requestId, status: "expired" });
      expect(await readRequestStatus(t, requestId)).toBe("expired");
    });
  });
});
