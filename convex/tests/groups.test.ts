/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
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

async function listGroupMembersRows(
  t: TestContext["t"],
  groupId: Id<"social_groups">,
) {
  return await t.run(async (ctx) => {
    return await ctx.db
      .query("social_group_members")
      .withIndex("by_group", (q: any) => q.eq("groupId", groupId))
      .take(20);
  });
}

async function loadMembership(
  t: TestContext["t"],
  groupId: Id<"social_groups">,
  userId: Id<"users">,
) {
  return await t.run(async (ctx) => {
    return await ctx.db
      .query("social_group_members")
      .withIndex("by_group_user", (q: any) => q.eq("groupId", groupId).eq("userId", userId))
      .unique();
  });
}

describe("social groups", () => {
  it("creates an accepted owner membership row for the creator", async () => {
    const { t, userA } = await createTestContext();
    const owner = asUser(t, userA);

    const result = await owner.mutation(api.social.groups.createGroup, {
      name: "  Study group  ",
    });

    const group = await t.run(async (ctx) => ctx.db.get(result.groupId));
    const membership = await t.run(async (ctx) => ctx.db.get(result.membershipId));
    const list = await owner.query(api.social.groups.listGroups, {});
    const members = await owner.query(api.social.groups.listGroupMembers, {
      groupId: result.groupId,
    });

    expect(group).toMatchObject({
      name: "Study group",
      createdBy: userA,
    });
    expect(membership).toMatchObject({
      groupId: result.groupId,
      userId: userA,
      role: "owner",
      status: "accepted",
      joinedAt: expect.any(Number),
    });
    expect(list).toEqual([
      {
        groupId: result.groupId,
        name: "Study group",
        createdBy: userA,
        createdAt: expect.any(Number),
        role: "owner",
        status: "accepted",
        invitedAt: expect.any(Number),
        joinedAt: expect.any(Number),
      },
    ]);
    expect(members).toEqual([
      {
        membershipId: result.membershipId,
        groupId: result.groupId,
        userId: userA,
        role: "owner",
        status: "accepted",
        invitedAt: expect.any(Number),
        joinedAt: expect.any(Number),
      },
    ]);
  });

  it("requires invitation acceptance before membership becomes visible", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);
    const invitee = asUser(t, userB);

    const group = await owner.mutation(api.social.groups.createGroup, {
      name: "Running club",
    });

    const invite = await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });

    const invitedMembership = await loadMembership(t, group.groupId, userB);
    const listBeforeAccept = await invitee.query(api.social.groups.listGroups, {});

    const accepted = await invitee.mutation(api.social.groups.acceptGroupInvite, {
      groupId: group.groupId,
    });

    const listAfterAccept = await invitee.query(api.social.groups.listGroups, {});
    const members = await invitee.query(api.social.groups.listGroupMembers, {
      groupId: group.groupId,
    });

    expect(invite).toMatchObject({
      created: true,
      status: "invited",
    });
    expect(invitedMembership).toMatchObject({
      groupId: group.groupId,
      userId: userB,
      role: "member",
      status: "invited",
    });
    expect(listBeforeAccept).toEqual([]);
    expect(accepted).toMatchObject({
      created: false,
      status: "accepted",
    });
    expect(listAfterAccept).toEqual([
      {
        groupId: group.groupId,
        name: "Running club",
        createdBy: userA,
        createdAt: expect.any(Number),
        role: "member",
        status: "accepted",
        invitedAt: expect.any(Number),
        joinedAt: expect.any(Number),
      },
    ]);
    expect(members).toEqual([
      {
        membershipId: expect.any(String),
        groupId: group.groupId,
        userId: userA,
        role: "owner",
        status: "accepted",
        invitedAt: expect.any(Number),
        joinedAt: expect.any(Number),
      },
      {
        membershipId: expect.any(String),
        groupId: group.groupId,
        userId: userB,
        role: "member",
        status: "accepted",
        invitedAt: expect.any(Number),
        joinedAt: expect.any(Number),
      },
    ]);
  });

  it("prevents duplicate membership rows when inviting the same user twice", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);

    const group = await owner.mutation(api.social.groups.createGroup, {
      name: "Language exchange",
    });

    const first = await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });
    const second = await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });

    const rows = await listGroupMembersRows(t, group.groupId);

    expect(second).toMatchObject({
      membershipId: first.membershipId,
      created: false,
      status: "invited",
    });
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.userId === userB)).toHaveLength(1);
  });

  it("accepts the same invite concurrently without duplicate memberships", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);
    const invitee = asUser(t, userB);

    const group = await owner.mutation(api.social.groups.createGroup, {
      name: "Concurrent acceptance",
    });

    await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });

    const [first, second] = await Promise.all([
      invitee.mutation(api.social.groups.acceptGroupInvite, {
        groupId: group.groupId,
      }),
      invitee.mutation(api.social.groups.acceptGroupInvite, {
        groupId: group.groupId,
      }),
    ]);

    const rows = await listGroupMembersRows(t, group.groupId);

    expect(first.membershipId).toBe(second.membershipId);
    expect(first.status).toBe("accepted");
    expect(second.status).toBe("accepted");
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.userId === userB)).toHaveLength(1);
    expect(rows.find((row) => row.userId === userB)).toMatchObject({
      status: "accepted",
      joinedAt: expect.any(Number),
    });
  });

  it("tracks membership state transitions through removal", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);
    const invitee = asUser(t, userB);

    const group = await owner.mutation(api.social.groups.createGroup, {
      name: "State transitions",
    });

    await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });

    const invited = await loadMembership(t, group.groupId, userB);
    expect(invited).toMatchObject({
      status: "invited",
    });

    await invitee.mutation(api.social.groups.acceptGroupInvite, {
      groupId: group.groupId,
    });

    const accepted = await loadMembership(t, group.groupId, userB);
    expect(accepted).toMatchObject({
      status: "accepted",
      joinedAt: expect.any(Number),
    });

    const removal = await owner.mutation(api.social.groups.removeGroupMember, {
      groupId: group.groupId,
      userId: userB,
    });

    const removed = await loadMembership(t, group.groupId, userB);
    const listAfterRemoval = await invitee.query(api.social.groups.listGroups, {});

    expect(removal).toMatchObject({
      removed: true,
    });
    expect(removed).toMatchObject({
      status: "removed",
    });
    expect(listAfterRemoval).toEqual([]);
  });
});
