import { describe, expect, it, vi } from "vitest";

import type { Id } from "../_generated/dataModel";

import {
    createAccessResolver,
    createBilateralResolvedGrant,
    createEntityRootRef,
    createGroupResolvedGrant,
} from "../shared/social";

function createRequest(overrides: {
  ownerId?: Id<"users">;
  requesterId?: Id<"users">;
  root?: ReturnType<typeof createEntityRootRef>;
} = {}) {
  const ownerId = overrides.ownerId ?? ("user-owner" as Id<"users">);
  const requesterId = overrides.requesterId ?? ("user-requester" as Id<"users">);
  const root =
    overrides.root ??
    createEntityRootRef({
      domainId: "finance",
      entityType: "account",
      entityId: "account-1",
    });

  return {
    ownerId,
    requesterId,
    root,
    contract: {
      domainId: root.domainId,
      resolveVisibleEntities: vi.fn(async () => {
        throw new Error("Traversal must not be called by the resolver");
      }),
      adaptReadModel: vi.fn(async () => {
        throw new Error("Projection shaping must not be called by the resolver");
      }),
    },
  };
}

function createDependencies(overrides: {
  bilateralGrants?: ReturnType<typeof createBilateralResolvedGrant>[];
  groupGrants?: ReturnType<typeof createGroupResolvedGrant>[];
  memberships?: Record<string, boolean>;
} = {}) {
  const memberships = overrides.memberships ?? {};

  return {
    findBilateralGrants: vi.fn(async () => overrides.bilateralGrants ?? []),
    findGroupGrants: vi.fn(async () => overrides.groupGrants ?? []),
    isGroupMember: vi.fn(async (groupId: string) => memberships[groupId] ?? false),
  };
}

describe("access resolver core", () => {
  it("allows owners before any lookup", async () => {
    const request = createRequest({ requesterId: "user-owner" as Id<"users"> });
    const dependencies = createDependencies();
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("owner");
    expect(dependencies.findBilateralGrants).not.toHaveBeenCalled();
    expect(dependencies.findGroupGrants).not.toHaveBeenCalled();
    expect(dependencies.isGroupMember).not.toHaveBeenCalled();
    expect(request.contract.resolveVisibleEntities).not.toHaveBeenCalled();
    expect(request.contract.adaptReadModel).not.toHaveBeenCalled();
  });

  it("allows active bilateral grants", async () => {
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root: createEntityRootRef({
        domainId: "finance",
        entityType: "account",
        entityId: "account-1",
      }),
      isActive: true,
    });
    const request = createRequest();
    const dependencies = createDependencies({ bilateralGrants: [grant] });
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("bilateral-grant");
    expect(result.grant).toEqual(grant);
    expect(dependencies.findBilateralGrants).toHaveBeenCalledTimes(1);
    expect(dependencies.findGroupGrants).not.toHaveBeenCalled();
    expect(dependencies.isGroupMember).not.toHaveBeenCalled();
  });

  it("allows active group grants after membership verification", async () => {
    const grant = createGroupResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      groupId: "group-1",
      scope: { type: "domain", domainId: "workouts" },
      isActive: true,
    });
    const request = createRequest({
      root: createEntityRootRef({
        domainId: "workouts",
        entityType: "session",
        entityId: "session-1",
      }),
    });
    const dependencies = createDependencies({
      groupGrants: [grant],
      memberships: { "group-1": true },
    });
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("group-grant");
    expect(result.grant).toEqual(grant);
    expect(dependencies.findBilateralGrants).toHaveBeenCalledTimes(1);
    expect(dependencies.findGroupGrants).toHaveBeenCalledTimes(1);
    expect(dependencies.isGroupMember).toHaveBeenCalledWith(
      "group-1",
      request.requesterId,
    );
  });

  it("denies inactive grants with an inactive reason", async () => {
    const root = createEntityRootRef({
      domainId: "finance",
      entityType: "account",
      entityId: "account-1",
    });
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root,
      isActive: false,
    });
    const request = createRequest({ root });
    const dependencies = createDependencies({ bilateralGrants: [grant] });
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("inactive-grant");
    expect(result.grant).toEqual(grant);
  });

  it("denies revoked grants with a revoked reason", async () => {
    const root = createEntityRootRef({
      domainId: "finance",
      entityType: "account",
      entityId: "account-1",
    });
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root,
      isActive: false,
      revokedAt: 123,
    });
    const request = createRequest({ root });
    const dependencies = createDependencies({ bilateralGrants: [grant] });
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("revoked-grant");
    expect(result.grant).toEqual(grant);
  });

  it("denies active group grants when membership is missing", async () => {
    const grant = createGroupResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      groupId: "group-1",
      scope: { type: "domain", domainId: "workouts" },
      isActive: true,
    });
    const request = createRequest({
      root: createEntityRootRef({
        domainId: "workouts",
        entityType: "session",
        entityId: "session-1",
      }),
    });
    const dependencies = createDependencies({
      groupGrants: [grant],
      memberships: { "group-1": false },
    });
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("group-membership-missing");
    expect(result.grant).toEqual(grant);
    expect(dependencies.isGroupMember).toHaveBeenCalledWith(
      "group-1",
      request.requesterId,
    );
  });

  it("denies when no grant path matches", async () => {
    const request = createRequest();
    const dependencies = createDependencies();
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("no-active-grant");
    expect(result.grant).toBeUndefined();
  });

  it("delegates only to lookup callbacks and never traversal or projection shaping", async () => {
    const root = createEntityRootRef({
      domainId: "finance",
      entityType: "account",
      entityId: "account-1",
    });
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root,
      isActive: true,
    });
    const request = createRequest({ root });
    const dependencies = createDependencies({ bilateralGrants: [grant] });
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("bilateral-grant");
    expect(dependencies.findBilateralGrants).toHaveBeenCalledTimes(1);
    expect(dependencies.findGroupGrants).not.toHaveBeenCalled();
    expect(dependencies.isGroupMember).not.toHaveBeenCalled();
    expect(request.contract.resolveVisibleEntities).not.toHaveBeenCalled();
    expect(request.contract.adaptReadModel).not.toHaveBeenCalled();
  });
});
