/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";

import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { createAccessResolver, createBilateralResolvedGrant, createEntityRootRef } from "../shared/social";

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

async function loadInviteByMembership(
  t: TestContext["t"],
  membershipId: Id<"social_group_members">,
) {
  return await t.run(async (ctx) => {
    return await ctx.db
      .query("social_group_invites")
      .withIndex("by_membership", (q: any) => q.eq("membershipId", membershipId))
      .unique();
  });
}

async function loadRevocationByGrantId(t: TestContext["t"], grantId: string) {
  return await t.run(async (ctx) => {
    return await ctx.db
      .query("social_share_revocations")
      .withIndex("by_grant", (q: any) => q.eq("grantId", grantId))
      .unique();
  });
}

describe("group invite hardening", () => {
  it("issues a signed 72h invite token and rejects tampering or wrong-user redemption", async () => {
    const { t, userA, userB, userC } = await createTestContext();
    const owner = asUser(t, userA);

    const group = await owner.mutation(api.social.groups.createGroup, {
      name: "Invite hardening",
    });

    const invite = await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });

    const membership = await t.run(async (ctx) => ctx.db.get(invite.membershipId));
    const inviteToken = invite.inviteToken!;
    const inviteExpiresAt = invite.inviteExpiresAt!;

    expect(inviteToken).toEqual(expect.any(String));
    expect(inviteExpiresAt - (membership?.invitedAt ?? 0)).toBe(72 * 60 * 60 * 1000);

    await expect(
      asUser(t, userC).mutation(api.social.groups.redeemGroupInviteToken, {
        token: inviteToken,
      }),
    ).rejects.toThrow("Invite token is not for this user");

    await expect(
      asUser(t, userB).mutation(api.social.groups.redeemGroupInviteToken, {
        token: `${inviteToken}x`,
      }),
    ).rejects.toThrow("social_invite_token_invalid");
  });

  it("redeems invite tokens once and rejects replay attempts", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);
    const invitee = asUser(t, userB);

    const group = await owner.mutation(api.social.groups.createGroup, {
      name: "Replay check",
    });

    const invite = await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });
    const inviteToken = invite.inviteToken!;

    const first = await invitee.mutation(api.social.groups.redeemGroupInviteToken, {
      token: inviteToken,
    });

    await expect(
      invitee.mutation(api.social.groups.redeemGroupInviteToken, {
        token: inviteToken,
      }),
    ).rejects.toThrow("Invite token is no longer valid");

    const membershipRows = await t.run(async (ctx) => {
      return await ctx.db
        .query("social_group_members")
        .withIndex("by_group_user", (q: any) => q.eq("groupId", group.groupId).eq("userId", userB))
        .take(2);
    });

    expect(first).toMatchObject({
      membershipId: invite.membershipId,
      status: "accepted",
    });
    expect(membershipRows).toHaveLength(1);
    expect(membershipRows[0]).toMatchObject({
      status: "accepted",
    });

    const inviteRow = await loadInviteByMembership(t, invite.membershipId);
    expect(inviteRow).toMatchObject({
      status: "redeemed",
      redeemedAt: expect.any(Number),
    });
  });

  it("expires invite tokens before redemption", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);
    const invitee = asUser(t, userB);

    const group = await owner.mutation(api.social.groups.createGroup, {
      name: "Expiry check",
    });

    const invite = await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });
    const inviteToken = invite.inviteToken!;
    const inviteExpiresAt = invite.inviteExpiresAt!;

    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(inviteExpiresAt + 1);

    try {
      const inviteRow = await loadInviteByMembership(t, invite.membershipId);
      expect(inviteRow).not.toBeNull();
      await owner.mutation(internal.social.groups.expireGroupInviteToken, {
        inviteId: inviteRow!._id,
        expiresAt: inviteExpiresAt,
      });

      await expect(
        invitee.mutation(api.social.groups.redeemGroupInviteToken, {
          token: inviteToken,
        }),
      ).rejects.toThrow("Invite token has expired");

      const expiredRow = await loadInviteByMembership(t, invite.membershipId);
      expect(expiredRow).toMatchObject({
        status: "expired",
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("reuses an active pending invite without reissuing expiry", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);

    const group = await owner.mutation(api.social.groups.createGroup, {
      name: "Reissue dedupe",
    });

    const firstInvite = await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });

    const secondInvite = await owner.mutation(api.social.groups.inviteToGroup, {
      groupId: group.groupId,
      userId: userB,
    });

    expect(secondInvite).toMatchObject({
      membershipId: firstInvite.membershipId,
      created: false,
      status: "invited",
      inviteToken: firstInvite.inviteToken,
      inviteExpiresAt: firstInvite.inviteExpiresAt,
    });
  });

  it("revokes grants immediately and preserves cleanup tracking", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);

    const grantId = await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: userA,
        granterId: userA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "account",
          entityId: "account-1",
        },
        isActive: true,
        grantedAt: Date.now(),
      });
    });

    const revoked = await owner.mutation(api.social.revocations.revokeGrant, {
      grantTable: "social_share_grants",
      grantId,
    });

    const grantRow = await t.run(async (ctx) => ctx.db.get(grantId));
    const revocationRow = await loadRevocationByGrantId(t, grantId);

    const resolver = createAccessResolver({
      findBilateralGrants: async () => [
        createBilateralResolvedGrant({
          grantId,
          ownerId: userA,
          granterId: userA,
          granteeId: userB,
          root: createEntityRootRef({
            domainId: "finance",
            entityType: "account",
            entityId: "account-1",
          }),
          isActive: grantRow?.isActive ?? false,
          revokedAt: grantRow?.revokedAt,
        }),
      ],
      findGroupGrants: async () => [],
      isGroupMember: async () => false,
    });

    const accessResult = await resolver.resolveAccess({
      requesterId: userB,
      ownerId: userA,
      root: createEntityRootRef({
        domainId: "finance",
        entityType: "account",
        entityId: "account-1",
      }),
      contract: {
        domainId: "finance",
        bounds: {
          maxFanout: 100,
          maxVisibleEntities: 100,
        },
        resolveVisibleEntities: async () => [],
        adaptReadModel: async () => null,
      },
    });

    expect(revoked).toMatchObject({
      revoked: true,
      cleanupStatus: "pending",
    });
    expect(grantRow).toMatchObject({
      isActive: false,
      revokedAt: expect.any(Number),
    });
    expect(accessResult).toMatchObject({
      allowed: false,
      reason: "revoked-grant",
    });
    expect(revocationRow).toMatchObject({
      cleanupStatus: "pending",
      revokedBy: userA,
    });

    const secondRevocation = await owner.mutation(api.social.revocations.revokeGrant, {
      grantTable: "social_share_grants",
      grantId,
    });

    expect(secondRevocation).toMatchObject({
      revoked: false,
      cleanupStatus: "pending",
    });
  });

  it("completes grant revocation cleanup asynchronously", async () => {
    const { t, userA, userB } = await createTestContext();
    const owner = asUser(t, userA);

    const grantId = await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: userA,
        granterId: userA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "account",
          entityId: "account-2",
        },
        isActive: true,
        grantedAt: Date.now(),
      });
    });

    await owner.mutation(api.social.revocations.revokeGrant, {
      grantTable: "social_share_grants",
      grantId,
    });

    const completed = await owner.mutation(internal.social.revocations.completeGrantRevocationCleanup, {
      grantId,
    });
    const revocationRow = await loadRevocationByGrantId(t, grantId);

    expect(completed).toMatchObject({
      cleanupStatus: "complete",
      attemptCount: expect.any(Number),
    });
    expect(revocationRow).toMatchObject({
      cleanupStatus: "complete",
      cleanupAttemptCount: expect.any(Number),
      cleanupLastAttemptAt: expect.any(Number),
    });
  });
});
