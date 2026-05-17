import type { Id } from "../../_generated/dataModel";

import type { DomainShareContract } from "./contracts";
import { canonicalFriendPair } from "./helpers";
import type {
    AccessResolutionAllowedResult,
    AccessResolutionDeniedResult,
    AccessResolutionResult,
    BilateralResolvedGrant,
    EntityRef,
    EntityRootRef,
    GroupResolvedGrant,
    ResolvedGrant,
} from "./types";

export interface ContractComplianceCase {
  name: string;
  requesterId: Id<"users">;
  grant: ResolvedGrant;
  expected: Pick<AccessResolutionResult, "allowed" | "reason">;
}

export interface ContractComplianceHarness {
  contract: DomainShareContract;
  cases: ContractComplianceCase[];
  registerCase(testCase: ContractComplianceCase): void;
}

export interface ResolverTestHelpers {
  createEntityRootRef(overrides?: Partial<EntityRootRef>): EntityRootRef;
  createEntityRef(overrides?: Partial<EntityRef>): EntityRef;
  createBilateralResolvedGrant(
    overrides?: Partial<BilateralResolvedGrant>,
  ): BilateralResolvedGrant;
  createGroupResolvedGrant(
    overrides?: Partial<GroupResolvedGrant>,
  ): GroupResolvedGrant;
  createAllowedAccessResolutionResult(
    overrides?: Partial<Omit<AccessResolutionAllowedResult, "allowed">>,
  ): AccessResolutionAllowedResult;
  createDeniedAccessResolutionResult(
    overrides?: Partial<Omit<AccessResolutionDeniedResult, "allowed">>,
  ): AccessResolutionDeniedResult;
  createContractComplianceHarness(
    contract: DomainShareContract,
  ): ContractComplianceHarness;
}

const DEFAULT_OWNER_ID = "user-owner" as Id<"users">;
const DEFAULT_REQUESTER_ID = "user-requester" as Id<"users">;

export function createEntityRootRef(
  overrides: Partial<EntityRootRef> = {},
): EntityRootRef {
  return {
    domainId: overrides.domainId ?? "social",
    entityType: overrides.entityType ?? "entity",
    entityId: overrides.entityId ?? "entity-id",
  };
}

export function createEntityRef(
  overrides: Partial<EntityRef> = {},
): EntityRef {
  return {
    ...createEntityRootRef(overrides),
    ownerId: overrides.ownerId ?? DEFAULT_OWNER_ID,
  };
}

export function createBilateralResolvedGrant(
  overrides: Partial<BilateralResolvedGrant> = {},
): BilateralResolvedGrant {
  return {
    kind: "bilateral",
    grantTable: "social_share_grants",
    grantId: overrides.grantId ?? "grant-id",
    ownerId: overrides.ownerId ?? DEFAULT_OWNER_ID,
    granterId: overrides.granterId ?? DEFAULT_OWNER_ID,
    granteeId: overrides.granteeId ?? DEFAULT_REQUESTER_ID,
    root: overrides.root ?? createEntityRootRef(),
    isActive: overrides.isActive ?? true,
    grantedAt: overrides.grantedAt ?? 0,
    revokedAt: overrides.revokedAt,
  };
}

export function createGroupResolvedGrant(
  overrides: Partial<GroupResolvedGrant> = {},
): GroupResolvedGrant {
  return {
    kind: "group",
    grantTable: "social_group_grants",
    grantId: overrides.grantId ?? "grant-id",
    ownerId: overrides.ownerId ?? DEFAULT_OWNER_ID,
    granterId: overrides.granterId ?? DEFAULT_OWNER_ID,
    groupId: overrides.groupId ?? "group-id",
    root: overrides.root ?? createEntityRootRef(),
    scope:
      overrides.scope ??
      {
        type: "domain",
        domainId: overrides.root?.domainId ?? "social",
      },
    capabilities: overrides.capabilities ?? [],
    isActive: overrides.isActive ?? true,
    grantedAt: overrides.grantedAt ?? 0,
    revokedAt: overrides.revokedAt,
  };
}

export function createAllowedAccessResolutionResult(
  overrides: Partial<Omit<AccessResolutionAllowedResult, "allowed">> = {},
): AccessResolutionAllowedResult {
  return {
    allowed: true,
    requesterId: overrides.requesterId ?? DEFAULT_REQUESTER_ID,
    root: overrides.root ?? createEntityRootRef(),
    reason: overrides.reason ?? "owner",
    grant: overrides.grant,
    visibleEntities: overrides.visibleEntities ?? [],
  };
}

export function createDeniedAccessResolutionResult(
  overrides: Partial<Omit<AccessResolutionDeniedResult, "allowed">> = {},
): AccessResolutionDeniedResult {
  return {
    allowed: false,
    requesterId: overrides.requesterId ?? DEFAULT_REQUESTER_ID,
    root: overrides.root ?? createEntityRootRef(),
    reason: overrides.reason ?? "no-active-grant",
    grant: overrides.grant,
    visibleEntities: overrides.visibleEntities ?? [],
  };
}

export function createContractComplianceHarness(
  contract: DomainShareContract,
): ContractComplianceHarness {
  const cases: ContractComplianceCase[] = [];

  return {
    contract,
    cases,
    registerCase(testCase) {
      cases.push(testCase);
    },
  };
}

export function createResolverTestHelpers(): ResolverTestHelpers {
  return {
    createEntityRootRef,
    createEntityRef,
    createBilateralResolvedGrant,
    createGroupResolvedGrant,
    createAllowedAccessResolutionResult,
    createDeniedAccessResolutionResult,
    createContractComplianceHarness,
  };
}

export { canonicalFriendPair };
