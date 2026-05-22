import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";

import {
    canonicalFriendPair,
    createAllowedAccessResolutionResult,
    createBilateralResolvedGrant,
    createContractComplianceHarness,
    createDeniedAccessResolutionResult,
    createEntityRef,
    createEntityRootRef,
    createGroupResolvedGrant,
    createResolverTestHelpers,
    isAcceptedGroupMembershipStatus,
    isActiveGroupMembership,
    isActiveResolvedGrant,
    isEntityRef,
    isEntityRootRef,
    isGroupResolvedGrant,
    isResolvedGrant,
    isSocialGroupMembershipStatus,
} from "../shared/social";

describe("social sharing foundations", () => {
  describe("canonicalFriendPair", () => {
    it("orders every pair canonically", () => {
      const ids: readonly Id<"users">[] = [
        "user_a" as Id<"users">,
        "user_b" as Id<"users">,
        "user_c" as Id<"users">,
      ];

      for (const left of ids) {
        for (const right of ids) {
          const [first, second] = canonicalFriendPair(left, right);

          expect(first <= second).toBe(true);
          expect(new Set([first, second])).toEqual(new Set([left, right]));

          const [swappedFirst, swappedSecond] = canonicalFriendPair(
            right,
            left,
          );

          expect([first, second]).toEqual([swappedFirst, swappedSecond]);
        }
      }
    });

    it("preserves identical ids", () => {
      const sameId = "user_same" as Id<"users">;
      const pair = canonicalFriendPair(sameId, sameId);

      expect(pair).toEqual([sameId, sameId]);
    });
  });

  describe("shared validation helpers", () => {
    it("validates entity roots and refs", () => {
      const root = createEntityRootRef();
      const ref = createEntityRef();

      expect(isEntityRootRef(root)).toBe(true);
      expect(isEntityRef(ref)).toBe(true);
      expect(
        isEntityRootRef({ domainId: 1, entityType: "a", entityId: "b" }),
      ).toBe(false);
    });

    it("validates resolved grants", () => {
      const bilateralGrant = createBilateralResolvedGrant();
      const groupGrant = createGroupResolvedGrant();

      expect(isResolvedGrant(bilateralGrant)).toBe(true);
      expect(isResolvedGrant(groupGrant)).toBe(true);
      expect(isGroupResolvedGrant(groupGrant)).toBe(true);
      expect(isActiveResolvedGrant(bilateralGrant)).toBe(true);
      expect(isResolvedGrant({ kind: "group" })).toBe(false);
    });

    it("validates group membership state", () => {
      expect(isSocialGroupMembershipStatus("accepted")).toBe(true);
      expect(isAcceptedGroupMembershipStatus("accepted")).toBe(true);
      expect(isActiveGroupMembership({ status: "accepted" })).toBe(true);
      expect(isSocialGroupMembershipStatus("pending")).toBe(false);
    });
  });

  describe("test infrastructure", () => {
    it("creates contract compliance harnesses", () => {
      const harness = createContractComplianceHarness({
        domainId: "social",
        bounds: {
          maxFanout: 100,
          maxVisibleEntities: 100,
        },
        resolveVisibleEntities: async () => [],
        adaptReadModel: async () => null,
      });

      const grant = createBilateralResolvedGrant();

      harness.registerCase({
        name: "owner access",
        requesterId: "user_requester" as Id<"users">,
        grant,
        expected: { allowed: true, reason: "owner" },
      });

      expect(harness.contract.domainId).toBe("social");
      expect(harness.cases).toHaveLength(1);
    });

    it("creates resolver fixtures", () => {
      const helpers = createResolverTestHelpers();

      expect(helpers.createEntityRootRef()).toEqual(createEntityRootRef());
      expect(helpers.createAllowedAccessResolutionResult()).toEqual(
        createAllowedAccessResolutionResult(),
      );
      expect(helpers.createDeniedAccessResolutionResult()).toEqual(
        createDeniedAccessResolutionResult(),
      );
    });
  });
});
