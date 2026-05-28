import { describe, expect, it, vi } from "vitest";

import type { Id } from "../_generated/dataModel";

import {
    createAccessResolver,
    createBilateralResolvedGrant,
    createEntityRef,
    createEntityRootRef,
    createGroupResolvedGrant,
} from "../shared/social";

function createRequest(overrides: {
  ownerId?: Id<"users">;
  requesterId?: Id<"users">;
  root?: ReturnType<typeof createEntityRootRef>;
  requiredCapabilities?: readonly string[];
  visibleEntities?: ReturnType<typeof createEntityRef>[];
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
  const visibleEntities = overrides.visibleEntities ?? [
    createEntityRef({
      domainId: root.domainId,
      entityType: root.entityType,
      entityId: root.entityId,
      ownerId,
    }),
  ];

  return {
    ownerId,
    requesterId,
    root,
    requiredCapabilities: overrides.requiredCapabilities,
    contract: {
      domainId: root.domainId,
      bounds: {
        maxFanout: 100,
        maxVisibleEntities: 100,
      },
      resolveVisibleEntities: vi.fn(async () => visibleEntities),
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
    expect(result.visibleEntities).toEqual([
      expect.objectContaining({
        domainId: "finance",
        entityType: "account",
        entityId: "account-1",
        ownerId: "user-owner",
      }),
    ]);
    expect(dependencies.findBilateralGrants).toHaveBeenCalledTimes(1);
    expect(dependencies.findGroupGrants).not.toHaveBeenCalled();
    expect(dependencies.isGroupMember).not.toHaveBeenCalled();
    expect(request.contract.resolveVisibleEntities).toHaveBeenCalledTimes(1);
    expect(request.contract.resolveVisibleEntities).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "bilateral",
        grantTable: "social_share_grants",
      }),
      request.requesterId,
    );
  });

  it("allows active group grants after membership verification", async () => {
    const grant = createGroupResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      groupId: "group-1",
      scope: { type: "domain", domainId: "workouts" },
      capabilities: ["workout.steps"],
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
    expect(result.visibleEntities).toEqual([
      expect.objectContaining({
        domainId: "workouts",
        entityType: "session",
        entityId: "session-1",
        ownerId: "user-owner",
      }),
    ]);
    expect(dependencies.findBilateralGrants).toHaveBeenCalledTimes(1);
    expect(dependencies.findGroupGrants).toHaveBeenCalledTimes(1);
    expect(dependencies.isGroupMember).toHaveBeenCalledWith(
      "group-1",
      request.requesterId,
    );
    expect(request.contract.resolveVisibleEntities).toHaveBeenCalledTimes(1);
    expect(request.contract.resolveVisibleEntities).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "group",
        capabilities: ["workout.steps"],
      }),
      request.requesterId,
    );
  });

  it("denies active group grants when required capabilities are missing", async () => {
    const grant = createGroupResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      groupId: "group-1",
      scope: { type: "domain", domainId: "workouts" },
      capabilities: ["workout.steps"],
      isActive: true,
    });
    const request = createRequest({
      root: createEntityRootRef({
        domainId: "workouts",
        entityType: "session",
        entityId: "session-1",
      }),
      requiredCapabilities: ["workout.steps", "workout.sessions"],
    });
    const dependencies = createDependencies({
      groupGrants: [grant],
      memberships: { "group-1": true },
    });
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("capability-missing");
    expect(result.grant).toEqual(grant);
    expect(request.contract.resolveVisibleEntities).not.toHaveBeenCalled();
    expect(request.contract.adaptReadModel).not.toHaveBeenCalled();
  });

  it("projects allowed group grants to the requested capabilities", async () => {
    const grant = createGroupResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      groupId: "group-1",
      scope: { type: "domain", domainId: "workouts" },
      capabilities: ["workout.steps", "workout.sessions"],
      isActive: true,
    });
    const request = createRequest({
      root: createEntityRootRef({
        domainId: "workouts",
        entityType: "session",
        entityId: "session-1",
      }),
      requiredCapabilities: ["workout.steps"],
    });
    const dependencies = createDependencies({
      groupGrants: [grant],
      memberships: { "group-1": true },
    });
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess(request);

    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("group-grant");
    expect(result.grant).toMatchObject({
      ...grant,
      capabilities: ["workout.steps"],
    });
    expect(request.contract.resolveVisibleEntities).toHaveBeenCalledTimes(1);
    expect(request.contract.resolveVisibleEntities).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "group",
        capabilities: ["workout.steps"],
      }),
      request.requesterId,
    );
    expect(request.contract.adaptReadModel).not.toHaveBeenCalled();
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
    expect(result.visibleEntities).toEqual([]);
  });

  it("denies when the contract domain does not match the requested root", async () => {
    const request = createRequest({
      root: createEntityRootRef({
        domainId: "finance",
        entityType: "account",
        entityId: "account-1",
      }),
    });
    const dependencies = createDependencies();
    const resolver = createAccessResolver(dependencies);

    const result = await resolver.resolveAccess({
      ...request,
      contract: {
        ...request.contract,
        domainId: "workouts",
      },
    });

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("domain-mismatch");
    expect(result.visibleEntities).toEqual([]);
    expect(request.contract.resolveVisibleEntities).not.toHaveBeenCalled();
    expect(request.contract.adaptReadModel).not.toHaveBeenCalled();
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
    expect(request.contract.resolveVisibleEntities).toHaveBeenCalledTimes(1);
    expect(request.contract.resolveVisibleEntities).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "bilateral",
        grantTable: "social_share_grants",
      }),
      request.requesterId,
    );
    expect(request.contract.adaptReadModel).not.toHaveBeenCalled();
  });
});
