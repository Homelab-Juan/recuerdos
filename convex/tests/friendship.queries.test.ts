/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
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

async function addFriendProfile(
  t: TestContext["t"],
  ownerUserId: Id<"users">,
  friendUserId: Id<"users">,
  profile: {
    nickname?: string;
    muted?: boolean;
    archived?: boolean;
  },
) {
  await t.run(async (ctx) => {
    const doc: {
      ownerUserId: Id<"users">;
      friendUserId: Id<"users">;
      nickname?: string;
      muted?: boolean;
      archived?: boolean;
    } = {
      ownerUserId,
      friendUserId,
    };

    if (profile.nickname !== undefined) {
      doc.nickname = profile.nickname;
    }
    if (profile.muted !== undefined) {
      doc.muted = profile.muted;
    }
    if (profile.archived !== undefined) {
      doc.archived = profile.archived;
    }

    await ctx.db.insert("social_friend_profiles", doc);
  });
}

describe("friendship queries", () => {
  it("looks up friendship state symmetrically from either side", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);
    const receiver = asUser(t, userB);

    const request = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });

    await receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
      requestId: request.requestId,
    });

    const listFromA = await sender.query(api.social.friendships.listFriends, {});
    const listFromB = await receiver.query(api.social.friendships.listFriends, {});
    const statusFromA = await sender.query(api.social.friendships.getFriendshipStatus, {
      otherUserId: userB,
    });
    const statusFromB = await receiver.query(api.social.friendships.getFriendshipStatus, {
      otherUserId: userA,
    });

    expect(listFromA).toHaveLength(1);
    expect(listFromA[0]).toMatchObject({
      friendUserId: userB,
      profile: null,
    });
    expect(listFromB).toHaveLength(1);
    expect(listFromB[0]).toMatchObject({
      friendUserId: userA,
      profile: null,
    });
    expect(statusFromA).toMatchObject({ status: "friends" });
    expect(statusFromB).toMatchObject({ status: "friends" });
  });

  it("shows pending requests to the correct owner only", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);
    const receiver = asUser(t, userB);

    const request = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });

    const outgoing = await sender.query(api.social.friendships.listPendingOutgoingRequests, {});
    const incoming = await receiver.query(api.social.friendships.listPendingIncomingRequests, {});
    const outgoingStatus = await sender.query(api.social.friendships.getFriendshipStatus, {
      otherUserId: userB,
    });
    const incomingStatus = await receiver.query(api.social.friendships.getFriendshipStatus, {
      otherUserId: userA,
    });

    expect(outgoing).toEqual([
      {
        requestId: request.requestId,
        toUserId: userB,
        createdAt: expect.any(Number),
        expiresAt: expect.any(Number),
      },
    ]);
    expect(incoming).toEqual([
      {
        requestId: request.requestId,
        fromUserId: userA,
        createdAt: expect.any(Number),
        expiresAt: expect.any(Number),
      },
    ]);
    expect(outgoingStatus).toMatchObject({ status: "pending-outgoing" });
    expect(incomingStatus).toMatchObject({ status: "pending-incoming" });
  });

  it("filters rejected and expired requests from pending reads", async () => {
    const { t, userA, userB, userC } = await createTestContext();
    const sender = asUser(t, userA);
    const receiver = asUser(t, userB);

    const rejectedRequest = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });
    await receiver.mutation(api.social.friendRequests.rejectFriendRequest, {
      requestId: rejectedRequest.requestId,
    });

    const expiredRequest = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userC,
    });
    await sender.mutation(internal.social.friendRequests.expireFriendRequest, {
      requestId: expiredRequest.requestId,
    });

    const outgoing = await sender.query(api.social.friendships.listPendingOutgoingRequests, {});
    const incomingB = await receiver.query(api.social.friendships.listPendingIncomingRequests, {});
    const incomingC = await asUser(t, userC).query(
      api.social.friendships.listPendingIncomingRequests,
      {},
    );
    const statusToB = await sender.query(api.social.friendships.getFriendshipStatus, {
      otherUserId: userB,
    });
    const statusToC = await sender.query(api.social.friendships.getFriendshipStatus, {
      otherUserId: userC,
    });

    expect(outgoing).toEqual([]);
    expect(incomingB).toEqual([]);
    expect(incomingC).toEqual([]);
    expect(statusToB).toEqual({ status: "none" });
    expect(statusToC).toEqual({ status: "none" });
  });

  it("keeps friend profile metadata isolated to the querying owner", async () => {
    const { t, userA, userB } = await createTestContext();
    const sender = asUser(t, userA);
    const receiver = asUser(t, userB);

    const request = await sender.mutation(api.social.friendRequests.sendFriendRequest, {
      toUserId: userB,
    });
    await receiver.mutation(api.social.friendRequests.acceptFriendRequest, {
      requestId: request.requestId,
    });

    await addFriendProfile(t, userA, userB, {
      nickname: "A-private",
      muted: true,
      archived: false,
    });
    await addFriendProfile(t, userB, userA, {
      nickname: "B-private",
      muted: false,
      archived: true,
    });

    const listFromA = await sender.query(api.social.friendships.listFriends, {});
    const listFromB = await receiver.query(api.social.friendships.listFriends, {});
    const statusFromA = await sender.query(api.social.friendships.getFriendshipStatus, {
      otherUserId: userB,
    });

    expect(listFromA).toHaveLength(1);
    expect(listFromA[0]).toMatchObject({
      friendUserId: userB,
      profile: {
        nickname: "A-private",
        muted: true,
        archived: false,
      },
    });
    expect(listFromB).toHaveLength(1);
    expect(listFromB[0]).toMatchObject({
      friendUserId: userA,
      profile: {
        nickname: "B-private",
        muted: false,
        archived: true,
      },
    });
    expect(statusFromA).toEqual({
      status: "friends",
      friendSince: expect.any(Number),
    });
    expect(statusFromA).not.toHaveProperty("profile");
  });
});
