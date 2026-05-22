import { describe, expect, it, vi } from "vitest";

import type { Id } from "../_generated/dataModel";

import {
    createContractComplianceHarness,
    createGroupResolvedGrant,
} from "../shared/social";
import {
    createWorkoutDomainShareContract,
    WORKOUT_SESSIONS_CAPABILITY,
    WORKOUT_SHARE_DOMAIN_ID,
    WORKOUT_SHARE_MAX_FANOUT,
    WORKOUT_STEPS_CAPABILITY,
    type WorkoutSessionSource,
    type WorkoutShareLookup,
    type WorkoutStepSource,
    type WorkoutWeeklyReadProjection,
    type WorkoutWeekProjection,
} from "../workout/shareContract";

type WorkoutGraph = {
  steps: WorkoutStepSource[];
  sessions: WorkoutSessionSource[];
};

function matchesScope(
  scope: { type: "domain"; domainId: string } | { type: "entity"; root: WorkoutStepSource["root"] },
  root: WorkoutStepSource["root"],
): boolean {
  if (scope.type === "domain") {
    return scope.domainId === root.domainId;
  }

  return (
    scope.root.domainId === root.domainId &&
    scope.root.entityType === root.entityType &&
    scope.root.entityId === root.entityId
  );
}

function createStepSource(
  overrides: Partial<WorkoutStepSource> & {
    entryId: string;
    ownerId: Id<"users">;
  },
): WorkoutStepSource {
  return {
    entryId: overrides.entryId,
    ownerId: overrides.ownerId,
    root: overrides.root ?? {
      domainId: WORKOUT_SHARE_DOMAIN_ID,
      entityType: "member",
      entityId: `member-${overrides.ownerId}`,
    },
    occurredAt: overrides.occurredAt ?? Date.UTC(2026, 4, 17, 8, 0, 0),
    steps: overrides.steps ?? 8000,
    timezoneOffsetMinutes: overrides.timezoneOffsetMinutes,
    sourceId: overrides.sourceId,
    updatedAt: overrides.updatedAt,
  };
}

function createSessionSource(
  overrides: Partial<WorkoutSessionSource> & {
    entryId: string;
    ownerId: Id<"users">;
  },
): WorkoutSessionSource {
  return {
    entryId: overrides.entryId,
    ownerId: overrides.ownerId,
    root: overrides.root ?? {
      domainId: WORKOUT_SHARE_DOMAIN_ID,
      entityType: "member",
      entityId: `member-${overrides.ownerId}`,
    },
    startedAt: overrides.startedAt ?? Date.UTC(2026, 4, 17, 9, 0, 0),
    endedAt: overrides.endedAt ?? Date.UTC(2026, 4, 17, 10, 0, 0),
    name: overrides.name ?? "Workout",
    timezoneOffsetMinutes: overrides.timezoneOffsetMinutes,
    sourceId: overrides.sourceId,
    updatedAt: overrides.updatedAt,
  };
}

function createLookup(graph: WorkoutGraph): WorkoutShareLookup {
  return {
    listStepsByScope: vi.fn(async (ownerId, scope, limit) =>
      graph.steps
        .filter((step) => step.ownerId === ownerId && matchesScope(scope, step.root))
        .slice(0, limit),
    ),
    listSessionsByScope: vi.fn(async (ownerId, scope, limit) =>
      graph.sessions
        .filter((session) => session.ownerId === ownerId && matchesScope(scope, session.root))
        .slice(0, limit),
    ),
  };
}

function createGroupGrant(overrides: {
  ownerId: Id<"users">;
  granteeId: Id<"users">;
  capabilities: readonly string[];
}) {
  return createGroupResolvedGrant({
    ownerId: overrides.ownerId,
    granterId: overrides.ownerId,
    groupId: "group-1",
    scope: { type: "domain", domainId: WORKOUT_SHARE_DOMAIN_ID },
    capabilities: overrides.capabilities,
    root: {
      domainId: WORKOUT_SHARE_DOMAIN_ID,
      entityType: "member",
      entityId: `member-${overrides.ownerId}`,
    },
    isActive: true,
  });
}

describe("workout domain share contract", () => {
  it("exposes explicit traversal bounds metadata", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const lookup = createLookup({
      steps: [createStepSource({ entryId: "step-1", ownerId })],
      sessions: [createSessionSource({ entryId: "session-1", ownerId })],
    });
    const contract = createWorkoutDomainShareContract(lookup);

    expect(contract.bounds).toMatchObject({
      maxFanout: expect.any(Number),
      maxVisibleEntities: expect.any(Number),
    });
  });

  function getDay(week: WorkoutWeekProjection, dayKey: string) {
    return week.members[0].days.find((day) => day.dayKey === dayKey);
  }

  it("enforces capabilities independently for steps and sessions", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const requesterId = "user-requester" as Id<"users">;
    const lookup = createLookup({
      steps: [createStepSource({ entryId: "step-1", ownerId, steps: 6100 })],
      sessions: [createSessionSource({ entryId: "session-1", ownerId, name: "Ride" })],
    });
    const contract = createWorkoutDomainShareContract(lookup);

    const stepsGrant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_STEPS_CAPABILITY],
    });
    const stepsVisible = await contract.resolveVisibleEntities(stepsGrant, requesterId);
    const stepsProjection = (await contract.adaptReadModel(
      stepsVisible,
      requesterId,
    )) as WorkoutWeeklyReadProjection;

    expect(stepsVisible).toEqual([
      expect.objectContaining({ entityType: "steps", entityId: "step-1", ownerId }),
    ]);
    expect(lookup.listStepsByScope).toHaveBeenCalledWith(ownerId, stepsGrant.scope, WORKOUT_SHARE_MAX_FANOUT);
    expect(stepsProjection.weeks).toHaveLength(1);
    expect(getDay(stepsProjection.weeks[0], "2026-05-17")?.steps).toMatchObject({
      ownerId,
      steps: 6100,
    });
    expect(getDay(stepsProjection.weeks[0], "2026-05-17")?.sessions).toBeUndefined();

    const sessionsGrant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_SESSIONS_CAPABILITY],
    });
    const sessionsVisible = await contract.resolveVisibleEntities(sessionsGrant, requesterId);
    const sessionsProjection = (await contract.adaptReadModel(
      sessionsVisible,
      requesterId,
    )) as WorkoutWeeklyReadProjection;

    expect(sessionsVisible).toEqual([
      expect.objectContaining({ entityType: "session", entityId: "session-1", ownerId }),
    ]);
    expect(lookup.listSessionsByScope).toHaveBeenCalledWith(ownerId, sessionsGrant.scope, WORKOUT_SHARE_MAX_FANOUT);
    expect(getDay(sessionsProjection.weeks[0], "2026-05-17")?.steps).toBeUndefined();
    expect(getDay(sessionsProjection.weeks[0], "2026-05-17")?.sessions).toHaveLength(1);
  });

  it("builds projections without shared mutable state between resolve calls", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const requesterId = "user-requester" as Id<"users">;
    const lookup = createLookup({
      steps: [createStepSource({ entryId: "step-1", ownerId, steps: 7300 })],
      sessions: [createSessionSource({ entryId: "session-1", ownerId, name: "Upper body" })],
    });
    const contract = createWorkoutDomainShareContract(lookup);

    const stepsGrant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_STEPS_CAPABILITY],
    });
    const sessionsGrant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_SESSIONS_CAPABILITY],
    });

    const stepsVisible = await contract.resolveVisibleEntities(stepsGrant, requesterId);
    const sessionsVisible = await contract.resolveVisibleEntities(sessionsGrant, requesterId);

    const stepsProjection = (await contract.adaptReadModel(
      stepsVisible,
      requesterId,
    )) as WorkoutWeeklyReadProjection;
    const sessionsProjection = (await contract.adaptReadModel(
      sessionsVisible,
      requesterId,
    )) as WorkoutWeeklyReadProjection;

    expect(getDay(stepsProjection.weeks[0], "2026-05-17")?.steps).toMatchObject({
      ownerId,
      steps: 7300,
    });
    expect(getDay(stepsProjection.weeks[0], "2026-05-17")?.sessions).toBeUndefined();
    expect(getDay(sessionsProjection.weeks[0], "2026-05-17")?.steps).toBeUndefined();
    expect(getDay(sessionsProjection.weeks[0], "2026-05-17")?.sessions).toHaveLength(1);
  });

  it("keeps attribution on the original owner in the weekly projection", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const requesterId = "user-requester" as Id<"users">;
    const lookup = createLookup({
      steps: [createStepSource({ entryId: "step-1", ownerId, steps: 7300 })],
      sessions: [createSessionSource({ entryId: "session-1", ownerId, name: "Upper body" })],
    });
    const contract = createWorkoutDomainShareContract(lookup);
    const grant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_STEPS_CAPABILITY, WORKOUT_SESSIONS_CAPABILITY],
    });

    const visibleEntities = await contract.resolveVisibleEntities(grant, requesterId);
    const projection = (await contract.adaptReadModel(
      visibleEntities,
      requesterId,
    )) as WorkoutWeeklyReadProjection;

    expect(projection.requesterId).toBe(requesterId);
    expect(projection.domainId).toBe(WORKOUT_SHARE_DOMAIN_ID);
    expect(projection.weeks[0].members[0].ownerId).toBe(ownerId);
    expect(getDay(projection.weeks[0], "2026-05-17")?.steps).toMatchObject({ ownerId });
    expect(getDay(projection.weeks[0], "2026-05-17")?.sessions?.[0]).toMatchObject({ ownerId });
  });

  it("keeps visible data isolated to the granted owner", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const otherOwnerId = "user-other" as Id<"users">;
    const requesterId = "user-requester" as Id<"users">;
    const lookup = createLookup({
      steps: [
        createStepSource({ entryId: "step-owner", ownerId, steps: 5100 }),
        createStepSource({ entryId: "step-other", ownerId: otherOwnerId, steps: 9900 }),
      ],
      sessions: [
        createSessionSource({ entryId: "session-owner", ownerId, name: "Rowing" }),
        createSessionSource({ entryId: "session-other", ownerId: otherOwnerId, name: "Cycling" }),
      ],
    });
    const contract = createWorkoutDomainShareContract(lookup);
    const grant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_STEPS_CAPABILITY, WORKOUT_SESSIONS_CAPABILITY],
    });

    const visibleEntities = await contract.resolveVisibleEntities(grant, requesterId);
    const projection = (await contract.adaptReadModel(
      visibleEntities,
      requesterId,
    )) as WorkoutWeeklyReadProjection;

    expect(visibleEntities.every((entity) => entity.ownerId === ownerId)).toBe(true);
    expect(
      projection.weeks.flatMap((week) => week.members).every((member) => member.ownerId === ownerId),
    ).toBe(true);
    expect(JSON.stringify(projection)).not.toContain(otherOwnerId);
  });

  it("normalizes timestamps into the owner-local day buckets", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const requesterId = "user-requester" as Id<"users">;
    const lookup = createLookup({
      steps: [
        createStepSource({
          entryId: "step-tz",
          ownerId,
          occurredAt: Date.UTC(2026, 4, 17, 22, 30, 0),
          timezoneOffsetMinutes: 120,
          steps: 4200,
        }),
      ],
      sessions: [
        createSessionSource({
          entryId: "session-tz",
          ownerId,
          startedAt: Date.UTC(2026, 4, 17, 22, 0, 0),
          endedAt: Date.UTC(2026, 4, 17, 23, 0, 0),
          timezoneOffsetMinutes: 120,
          name: "Late session",
        }),
      ],
    });
    const contract = createWorkoutDomainShareContract(lookup);
    const grant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_STEPS_CAPABILITY, WORKOUT_SESSIONS_CAPABILITY],
    });

    const visibleEntities = await contract.resolveVisibleEntities(grant, requesterId);
    const projection = (await contract.adaptReadModel(
      visibleEntities,
      requesterId,
    )) as WorkoutWeeklyReadProjection;

    const firstWeek = projection.weeks[0];
    const dayKeys = firstWeek.members[0].days.map((day) => day.dayKey);
    expect(dayKeys).toContain("2026-05-18");
    expect(firstWeek.members[0].days.find((day) => day.dayKey === "2026-05-18")?.steps).toMatchObject({
      steps: 4200,
    });
    expect(firstWeek.members[0].days.find((day) => day.dayKey === "2026-05-18")?.sessions).toHaveLength(1);
  });

  it("removes duplicate uploads before shaping the weekly projection", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const requesterId = "user-requester" as Id<"users">;
    const lookup = createLookup({
      steps: [
        createStepSource({
          entryId: "step-duplicate-a",
          ownerId,
          sourceId: "upload-1",
          steps: 5000,
          updatedAt: Date.UTC(2026, 4, 17, 8, 0, 0),
        }),
        createStepSource({
          entryId: "step-duplicate-b",
          ownerId,
          sourceId: "upload-1",
          steps: 6500,
          updatedAt: Date.UTC(2026, 4, 17, 9, 0, 0),
        }),
      ],
      sessions: [
        createSessionSource({
          entryId: "session-duplicate-a",
          ownerId,
          sourceId: "session-upload-1",
          name: "Duplicate session",
          updatedAt: Date.UTC(2026, 4, 17, 10, 0, 0),
        }),
        createSessionSource({
          entryId: "session-duplicate-b",
          ownerId,
          sourceId: "session-upload-1",
          name: "Duplicate session",
          updatedAt: Date.UTC(2026, 4, 17, 11, 0, 0),
        }),
      ],
    });
    const contract = createWorkoutDomainShareContract(lookup);
    const grant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_STEPS_CAPABILITY, WORKOUT_SESSIONS_CAPABILITY],
    });

    const visibleEntities = await contract.resolveVisibleEntities(grant, requesterId);
    const projection = (await contract.adaptReadModel(
      visibleEntities,
      requesterId,
    )) as WorkoutWeeklyReadProjection;

    const day = projection.weeks[0].members[0].days.find((candidate) => candidate.dayKey === "2026-05-17");
    expect(day?.steps?.steps).toBe(6500);
    expect(day?.sessions).toHaveLength(1);
  });

  it("drops overlapping sessions using the conflict winner rules", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const requesterId = "user-requester" as Id<"users">;
    const lookup = createLookup({
      steps: [],
      sessions: [
        createSessionSource({
          entryId: "session-short",
          ownerId,
          sourceId: "session-short",
          startedAt: Date.UTC(2026, 4, 17, 9, 0, 0),
          endedAt: Date.UTC(2026, 4, 17, 9, 30, 0),
          name: "Short session",
        }),
        createSessionSource({
          entryId: "session-long",
          ownerId,
          sourceId: "session-long",
          startedAt: Date.UTC(2026, 4, 17, 9, 15, 0),
          endedAt: Date.UTC(2026, 4, 17, 10, 30, 0),
          name: "Long session",
        }),
      ],
    });
    const contract = createWorkoutDomainShareContract(lookup);
    const grant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_SESSIONS_CAPABILITY],
    });

    const visibleEntities = await contract.resolveVisibleEntities(grant, requesterId);
    const projection = (await contract.adaptReadModel(
      visibleEntities,
      requesterId,
    )) as WorkoutWeeklyReadProjection;

    const sessionBucket = projection.weeks[0].members[0].days.find((candidate) => candidate.dayKey === "2026-05-17")?.sessions;
    expect(sessionBucket).toHaveLength(1);
    expect(sessionBucket?.[0]).toMatchObject({
      sessionId: "session-long",
      name: "Long session",
    });
  });

  it("registers cleanly with the contract compliance harness", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const requesterId = "user-requester" as Id<"users">;
    const lookup = createLookup({
      steps: [createStepSource({ entryId: "step-1", ownerId, steps: 4800 })],
      sessions: [createSessionSource({ entryId: "session-1", ownerId, name: "Harness run" })],
    });
    const contract = createWorkoutDomainShareContract(lookup);
    const harness = createContractComplianceHarness(contract);
    const grant = createGroupGrant({
      ownerId,
      granteeId: requesterId,
      capabilities: [WORKOUT_STEPS_CAPABILITY, WORKOUT_SESSIONS_CAPABILITY],
    });

    harness.registerCase({
      name: "workout weekly share",
      requesterId,
      grant,
      expected: { allowed: true, reason: "group-grant" },
    });

    expect(harness.contract.domainId).toBe(WORKOUT_SHARE_DOMAIN_ID);
    expect(harness.cases).toHaveLength(1);

    const visibleEntities = await contract.resolveVisibleEntities(grant, requesterId);
    const projection = (await contract.adaptReadModel(
      visibleEntities,
      requesterId,
    )) as WorkoutWeeklyReadProjection;
    expect(projection.weeks).toHaveLength(1);
  });
});
