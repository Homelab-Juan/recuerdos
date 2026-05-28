/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import schema from "../schema";
import { createEntityRootRef } from "../shared/social";
import { findBilateralGrants, findGroupGrants, isGroupMember } from "../social/grantLookups";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function createTestContext() {
  const t = convexTest({ schema, modules });
  const owner = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const requester = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const otherRequester = await t.run(async (ctx) => ctx.db.insert("users", {}));

  return { t, owner, requester, otherRequester };
}

describe("social grant lookups", () => {
  it("loads bilateral grants by explicit owner, requester, and root", async () => {
    const { t, owner, requester } = await createTestContext();
    const matchingRoot = createEntityRootRef({
      domainId: "finance",
      entityType: "account",
      entityId: "account-1",
    });
    const otherRoot = createEntityRootRef({
      domainId: "finance",
      entityType: "account",
      entityId: "account-2",
    });

    const matchingGrantId = await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: owner,
        granterId: owner,
        granteeId: requester,
        root: matchingRoot,
        isActive: true,
        grantedAt: 10,
      });
    });

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: owner,
        granterId: owner,
        granteeId: requester,
        root: otherRoot,
        isActive: true,
        grantedAt: 20,
      });
    });

    const grants = await t.run(async (ctx) => {
      return await findBilateralGrants(ctx, {
        requesterId: requester,
        ownerId: owner,
        root: matchingRoot,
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
    });

    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      grantId: matchingGrantId,
      ownerId: owner,
      granterId: owner,
      granteeId: requester,
      root: matchingRoot,
      isActive: true,
    });
  });

  it("detects accepted group membership and ignores invited rows", async () => {
    const { t, owner, requester, otherRequester } = await createTestContext();

    const groupId = await t.run(async (ctx) => ctx.db.insert("social_groups", {
      name: "Lookup Group",
      createdBy: owner,
      createdAt: 1,
    }));

    await t.run(async (ctx) => {
      await ctx.db.insert("social_group_members", {
        groupId,
        userId: requester,
        role: "member",
        status: "accepted",
        invitedAt: 1,
        joinedAt: 2,
      });

      await ctx.db.insert("social_group_members", {
        groupId,
        userId: otherRequester,
        role: "member",
        status: "invited",
        invitedAt: 1,
      });
    });

    await expect(t.run(async (ctx) => isGroupMember(ctx, groupId, requester))).resolves.toBe(true);
    await expect(t.run(async (ctx) => isGroupMember(ctx, groupId, otherRequester))).resolves.toBe(false);
  });

  it("loads group grants only for accepted memberships and matching scopes", async () => {
    const { t, owner, requester, otherRequester } = await createTestContext();
    const matchingRoot = createEntityRootRef({
      domainId: "workouts",
      entityType: "session",
      entityId: "session-1",
    });
    const otherRoot = createEntityRootRef({
      domainId: "workouts",
      entityType: "session",
      entityId: "session-2",
    });

    const acceptedGroupId = await t.run(async (ctx) => ctx.db.insert("social_groups", {
      name: "Accepted",
      createdBy: owner,
      createdAt: 1,
    }));
    const invitedGroupId = await t.run(async (ctx) => ctx.db.insert("social_groups", {
      name: "Invited",
      createdBy: owner,
      createdAt: 1,
    }));

    await t.run(async (ctx) => {
      await ctx.db.insert("social_group_members", {
        groupId: acceptedGroupId,
        userId: requester,
        role: "member",
        status: "accepted",
        invitedAt: 1,
        joinedAt: 2,
      });

      await ctx.db.insert("social_group_members", {
        groupId: invitedGroupId,
        userId: requester,
        role: "member",
        status: "invited",
        invitedAt: 1,
      });

      await ctx.db.insert("social_group_members", {
        groupId: acceptedGroupId,
        userId: otherRequester,
        role: "member",
        status: "accepted",
        invitedAt: 1,
        joinedAt: 2,
      });

      await ctx.db.insert("social_group_grants", {
        ownerId: owner,
        granterId: owner,
        groupId: acceptedGroupId,
        scope: { type: "entity", root: matchingRoot },
        capabilities: ["workout.steps"],
        isActive: true,
        grantedAt: 10,
      });

      await ctx.db.insert("social_group_grants", {
        ownerId: owner,
        granterId: owner,
        groupId: acceptedGroupId,
        scope: { type: "entity", root: otherRoot },
        capabilities: ["workout.sessions"],
        isActive: true,
        grantedAt: 20,
      });

      await ctx.db.insert("social_group_grants", {
        ownerId: owner,
        granterId: owner,
        groupId: invitedGroupId,
        scope: { type: "domain", domainId: "workouts" },
        capabilities: ["workout.steps"],
        isActive: true,
        grantedAt: 30,
      });
    });

    const grants = await t.run(async (ctx) => {
      return await findGroupGrants(ctx, {
        requesterId: requester,
        ownerId: owner,
        root: matchingRoot,
        contract: {
          domainId: "workouts",
          bounds: {
            maxFanout: 100,
            maxVisibleEntities: 100,
          },
          resolveVisibleEntities: async () => [],
          adaptReadModel: async () => null,
        },
      });
    });

    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      ownerId: owner,
      granterId: owner,
      groupId: acceptedGroupId,
      root: matchingRoot,
      scope: { type: "entity", root: matchingRoot },
      capabilities: ["workout.steps"],
      isActive: true,
    });
  });
});
