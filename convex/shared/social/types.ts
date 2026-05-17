import type { Id } from "../../_generated/dataModel";

export interface EntityRootRef {
  domainId: string;
  entityType: string;
  entityId: string;
}

export interface EntityRef extends EntityRootRef {
  ownerId: Id<"users">;
}

export type GroupGrantScope =
  | { type: "domain"; domainId: string }
  | { type: "entity"; root: EntityRootRef };

interface BaseResolvedGrant {
  grantId: string;
  ownerId: Id<"users">;
  granterId: Id<"users">;
  root: EntityRootRef;
  isActive: boolean;
  grantedAt: number;
  revokedAt?: number;
}

export interface BilateralResolvedGrant extends BaseResolvedGrant {
  kind: "bilateral";
  grantTable: "social_share_grants";
  granteeId: Id<"users">;
}

export interface GroupResolvedGrant extends BaseResolvedGrant {
  kind: "group";
  grantTable: "social_group_grants";
  groupId: string;
  scope: GroupGrantScope;
  capabilities: readonly string[];
}

export type ResolvedGrant = BilateralResolvedGrant | GroupResolvedGrant;

export type ActiveResolvedGrant = Extract<ResolvedGrant, { isActive: true }>;

export type AccessResolutionAllowedReason =
  | "owner"
  | "bilateral-grant"
  | "group-grant";

export type AccessResolutionDeniedReason =
  | "not-owner"
  | "inactive-grant"
  | "revoked-grant"
  | "no-active-grant"
  | "group-membership-missing"
  | "capability-missing"
  | "contract-denied"
  | "domain-mismatch";

export type AccessResolutionReason =
  | AccessResolutionAllowedReason
  | AccessResolutionDeniedReason;

interface AccessResolutionBase {
  requesterId: Id<"users">;
  root: EntityRootRef;
  grant?: ResolvedGrant;
  visibleEntities: readonly EntityRef[];
}

export interface AccessResolutionAllowedResult extends AccessResolutionBase {
  allowed: true;
  reason: AccessResolutionAllowedReason;
}

export interface AccessResolutionDeniedResult extends AccessResolutionBase {
  allowed: false;
  reason: AccessResolutionDeniedReason;
}

export type AccessResolutionResult =
  | AccessResolutionAllowedResult
  | AccessResolutionDeniedResult;
