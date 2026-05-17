import type { Id } from "../../_generated/dataModel";

import type { AccessResolutionRequest } from "./contracts";
import type {
    AccessResolutionResult,
    BilateralResolvedGrant,
    EntityRef,
    EntityRootRef,
    GroupResolvedGrant,
    ResolvedGrant,
} from "./types";

export interface AccessResolverDependencies {
  findBilateralGrants(
    request: AccessResolutionRequest,
  ): Promise<readonly BilateralResolvedGrant[]>;

  findGroupGrants(
    request: AccessResolutionRequest,
  ): Promise<readonly GroupResolvedGrant[]>;

  isGroupMember(
    groupId: string,
    requesterId: Id<"users">,
  ): Promise<boolean>;
}

export function createAccessResolver(
  dependencies: AccessResolverDependencies,
) {
  return {
    resolveAccess(request: AccessResolutionRequest): Promise<AccessResolutionResult> {
      return resolveAccess(request, dependencies);
    },
  };
}

function matchesRoot(left: EntityRootRef, right: EntityRootRef): boolean {
  return (
    left.domainId === right.domainId &&
    left.entityType === right.entityType &&
    left.entityId === right.entityId
  );
}

function classifyInactiveGrantReason(
  grant: { revokedAt?: number },
): "inactive-grant" | "revoked-grant" {
  return grant.revokedAt === undefined ? "inactive-grant" : "revoked-grant";
}

function normalizeRequestedCapabilities(
  requestedCapabilities?: readonly string[],
): readonly string[] | null {
  if (!requestedCapabilities || requestedCapabilities.length === 0) {
    return null;
  }

  return Array.from(new Set(requestedCapabilities.filter((capability) => capability.trim().length > 0)));
}

function hasRequestedCapabilities(
  grant: GroupResolvedGrant,
  requestedCapabilities: readonly string[],
): boolean {
  return requestedCapabilities.every((capability) => grant.capabilities.includes(capability));
}

function projectGroupGrantCapabilities(
  grant: GroupResolvedGrant,
  requestedCapabilities: readonly string[],
): GroupResolvedGrant {
  if (requestedCapabilities.length === 0) {
    return grant;
  }

  return {
    ...grant,
    capabilities: grant.capabilities.filter((capability) => requestedCapabilities.includes(capability)),
  };
}

function createAllowedResult(
  request: AccessResolutionRequest,
  reason: "owner" | "bilateral-grant" | "group-grant",
  grant?: ResolvedGrant,
  visibleEntities: readonly EntityRef[] = [],
): AccessResolutionResult {
  return {
    allowed: true,
    requesterId: request.requesterId,
    root: request.root,
    reason,
    grant,
    visibleEntities,
  };
}

function createDeniedResult(
  request: AccessResolutionRequest,
  reason:
    | "inactive-grant"
    | "revoked-grant"
    | "no-active-grant"
    | "group-membership-missing"
    | "capability-missing"
    | "contract-denied"
    | "domain-mismatch",
  grant?: ResolvedGrant,
): AccessResolutionResult {
  return {
    allowed: false,
    requesterId: request.requesterId,
    root: request.root,
    reason,
    grant,
    visibleEntities: [],
  };
}

function selectBilateralGrant(
  grants: readonly BilateralResolvedGrant[],
  root: EntityRootRef,
):
  | { state: "active"; grant: BilateralResolvedGrant }
  | { state: "inactive"; grant: BilateralResolvedGrant }
  | { state: "missing" } {
  let inactiveGrant: BilateralResolvedGrant | null = null;

  for (const grant of grants) {
    if (!matchesRoot(grant.root, root)) {
      continue;
    }

    if (grant.isActive) {
      return { state: "active", grant };
    }

    if (!inactiveGrant) {
      inactiveGrant = grant;
    }
  }

  if (inactiveGrant) {
    return { state: "inactive", grant: inactiveGrant };
  }

  return { state: "missing" };
}

async function resolveGroupGrant(
  request: AccessResolutionRequest,
  grants: readonly GroupResolvedGrant[],
  dependencies: AccessResolverDependencies,
): Promise<
  | { state: "active"; grant: GroupResolvedGrant }
  | { state: "membership-missing"; grant: GroupResolvedGrant }
  | { state: "inactive"; grant: GroupResolvedGrant }
  | { state: "missing" }
> {
  const activeGrants: GroupResolvedGrant[] = [];
  let inactiveGrant: GroupResolvedGrant | null = null;

  for (const grant of grants) {
    const isDomainScoped =
      grant.scope.type === "domain" &&
      grant.scope.domainId === request.root.domainId;
    const isEntityScoped =
      grant.scope.type === "entity" && matchesRoot(grant.scope.root, request.root);

    if (!isDomainScoped && !isEntityScoped) {
      continue;
    }

    if (grant.isActive) {
      activeGrants.push(grant);
      continue;
    }

    if (!inactiveGrant) {
      inactiveGrant = grant;
    }
  }

  for (const grant of activeGrants) {
    if (await dependencies.isGroupMember(grant.groupId, request.requesterId)) {
      return { state: "active", grant };
    }
  }

  if (activeGrants.length > 0) {
    return { state: "membership-missing", grant: activeGrants[0] };
  }

  if (inactiveGrant) {
    return { state: "inactive", grant: inactiveGrant };
  }

  return { state: "missing" };
}

export async function resolveAccess(
  request: AccessResolutionRequest,
  dependencies: AccessResolverDependencies,
): Promise<AccessResolutionResult> {
  const requestedCapabilities = normalizeRequestedCapabilities(request.requiredCapabilities);

  if (request.contract.domainId !== request.root.domainId) {
    return createDeniedResult(request, "domain-mismatch");
  }

  if (request.requesterId === request.ownerId) {
    return createAllowedResult(request, "owner");
  }

  const bilateralGrants = await dependencies.findBilateralGrants(request);
  const bilateralSelection = selectBilateralGrant(bilateralGrants, request.root);

  if (bilateralSelection.state === "active") {
    const visibleEntities = await request.contract.resolveVisibleEntities(
      bilateralSelection.grant,
      request.requesterId,
    );

    return createAllowedResult(
      request,
      "bilateral-grant",
      bilateralSelection.grant,
      visibleEntities,
    );
  }

  const groupGrants = await dependencies.findGroupGrants(request);
  const groupSelection = await resolveGroupGrant(
    request,
    groupGrants,
    dependencies,
  );

  if (groupSelection.state === "active") {
    const grantForContract = requestedCapabilities
      ? projectGroupGrantCapabilities(groupSelection.grant, requestedCapabilities)
      : groupSelection.grant;

    if (requestedCapabilities && !hasRequestedCapabilities(groupSelection.grant, requestedCapabilities)) {
      return createDeniedResult(
        request,
        "capability-missing",
        groupSelection.grant,
      );
    }

    const visibleEntities = await request.contract.resolveVisibleEntities(
      grantForContract,
      request.requesterId,
    );

    return createAllowedResult(
      request,
      "group-grant",
      grantForContract,
      visibleEntities,
    );
  }

  if (groupSelection.state === "membership-missing") {
    return createDeniedResult(
      request,
      "group-membership-missing",
      groupSelection.grant,
    );
  }

  if (bilateralSelection.state === "inactive") {
    return createDeniedResult(
      request,
      classifyInactiveGrantReason(bilateralSelection.grant),
      bilateralSelection.grant,
    );
  }

  if (groupSelection.state === "inactive") {
    return createDeniedResult(
      request,
      classifyInactiveGrantReason(groupSelection.grant),
      groupSelection.grant,
    );
  }

  return createDeniedResult(request, "no-active-grant");
}
