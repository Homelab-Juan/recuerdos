import type { Id } from "../../_generated/dataModel";

import type {
    ActiveResolvedGrant,
    BilateralResolvedGrant,
    EntityRef,
    EntityRootRef,
    GroupResolvedGrant,
    ResolvedGrant,
} from "./types";

const GROUP_MEMBERSHIP_STATUSES = ["invited", "accepted", "removed"] as const;

export type SocialGroupMembershipStatus =
  (typeof GROUP_MEMBERSHIP_STATUSES)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every(isString);
}

export function canonicalFriendPair(
  a: Id<"users">,
  b: Id<"users">,
): [Id<"users">, Id<"users">] {
  return a < b ? [a, b] : [b, a];
}

export function isEntityRootRef(value: unknown): value is EntityRootRef {
  return (
    isRecord(value) &&
    isString(value.domainId) &&
    isString(value.entityType) &&
    isString(value.entityId)
  );
}

export function isEntityRef(value: unknown): value is EntityRef {
  return isEntityRootRef(value) && isRecord(value) && isString(value.ownerId);
}

function isGroupGrantScope(value: unknown): boolean {
  if (!isRecord(value) || !isString(value.type)) {
    return false;
  }

  if (value.type === "domain") {
    return isString(value.domainId);
  }

  if (value.type === "entity") {
    return isEntityRootRef(value.root);
  }

  return false;
}

export function isResolvedGrant(value: unknown): value is ResolvedGrant {
  if (!isRecord(value) || !isString(value.kind)) {
    return false;
  }

  const hasCommonFields =
    isString(value.grantId) &&
    isString(value.ownerId) &&
    isString(value.granterId) &&
    isEntityRootRef(value.root) &&
    typeof value.isActive === "boolean" &&
    isNumber(value.grantedAt) &&
    (value.revokedAt === undefined || isNumber(value.revokedAt));

  if (!hasCommonFields) {
    return false;
  }

  if (value.kind === "bilateral") {
    return (
      value.grantTable === "social_share_grants" &&
      isString(value.granteeId)
    );
  }

  if (value.kind === "group") {
    return (
      value.grantTable === "social_group_grants" &&
      isString(value.groupId) &&
      isGroupGrantScope(value.scope) &&
      isStringArray(value.capabilities)
    );
  }

  return false;
}

export function isBilateralResolvedGrant(
  value: unknown,
): value is BilateralResolvedGrant {
  return isResolvedGrant(value) && value.kind === "bilateral";
}

export function isGroupResolvedGrant(
  value: unknown,
): value is GroupResolvedGrant {
  return isResolvedGrant(value) && value.kind === "group";
}

export function isActiveResolvedGrant(
  grant: ResolvedGrant,
): grant is ActiveResolvedGrant {
  return grant.isActive;
}

export function isSocialGroupMembershipStatus(
  value: unknown,
): value is SocialGroupMembershipStatus {
  return (
    isString(value) &&
    GROUP_MEMBERSHIP_STATUSES.includes(value as SocialGroupMembershipStatus)
  );
}

export function isAcceptedGroupMembershipStatus(
  value: unknown,
): value is "accepted" {
  return value === "accepted";
}

export function isActiveGroupMembership(value: {
  status: unknown;
}): value is { status: "accepted" } {
  return isAcceptedGroupMembershipStatus(value.status);
}
