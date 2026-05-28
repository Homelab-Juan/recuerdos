import type { Id } from "../_generated/dataModel";
import { addDays, getWeekStartDayKey, toDayKey } from "../shared/dateUtils";
import type {
  DomainShareContract,
  EntityRef,
  GroupGrantScope,
  GroupResolvedGrant,
  ResolvedGrant,
} from "../shared/social";

export const WORKOUT_SHARE_DOMAIN_ID = "workouts";
export const WORKOUT_STEPS_CAPABILITY = "workout.steps";
export const WORKOUT_SESSIONS_CAPABILITY = "workout.sessions";

const WORKOUT_CAPABILITIES = [WORKOUT_STEPS_CAPABILITY, WORKOUT_SESSIONS_CAPABILITY] as const;
export const WORKOUT_SHARE_MAX_FANOUT = 100;
export const WORKOUT_CONTRACT_BOUNDS = {
  maxFanout: WORKOUT_SHARE_MAX_FANOUT,
  maxVisibleEntities: WORKOUT_SHARE_MAX_FANOUT * 2,
} as const;

export type WorkoutCapability = (typeof WORKOUT_CAPABILITIES)[number];

export interface WorkoutStepSource {
  entryId: string;
  ownerId: Id<"users">;
  root: {
    domainId: string;
    entityType: string;
    entityId: string;
  };
  occurredAt: number;
  steps: number;
  timezoneOffsetMinutes?: number;
  sourceId?: string;
  updatedAt?: number;
}

export interface WorkoutSessionSource {
  entryId: string;
  ownerId: Id<"users">;
  root: {
    domainId: string;
    entityType: string;
    entityId: string;
  };
  startedAt: number;
  endedAt: number;
  name: string;
  timezoneOffsetMinutes?: number;
  sourceId?: string;
  updatedAt?: number;
}

export interface WorkoutShareLookup {
  listStepsByScope(
    ownerId: Id<"users">,
    scope: GroupGrantScope,
    limit: number,
  ): Promise<readonly WorkoutStepSource[]>;
  listSessionsByScope(
    ownerId: Id<"users">,
    scope: GroupGrantScope,
    limit: number,
  ): Promise<readonly WorkoutSessionSource[]>;
}

export interface WorkoutStepsProjection {
  ownerId: Id<"users">;
  dayKey: string;
  steps: number;
  sourceEntityId: string;
  timezoneOffsetMinutes: number;
}

export interface WorkoutSessionProjection {
  ownerId: Id<"users">;
  dayKey: string;
  sessionId: string;
  name: string;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
  sourceEntityId: string;
  timezoneOffsetMinutes: number;
}

export interface WorkoutDayProjection {
  dayKey: string;
  steps?: WorkoutStepsProjection;
  sessions?: WorkoutSessionProjection[];
}

export interface WorkoutWeekMemberProjection {
  ownerId: Id<"users">;
  capabilities: readonly WorkoutCapability[];
  days: WorkoutDayProjection[];
}

export interface WorkoutWeekProjection {
  weekStartDayKey: string;
  weekEndDayKey: string;
  members: WorkoutWeekMemberProjection[];
}

export interface WorkoutWeeklyReadProjection {
  domainId: typeof WORKOUT_SHARE_DOMAIN_ID;
  requesterId: Id<"users">;
  weeks: WorkoutWeekProjection[];
}

export interface WorkoutDomainShareContractDependencies extends WorkoutShareLookup {}

interface NormalizedWorkoutEntryBase {
  ownerId: Id<"users">;
  dayKey: string;
  weekStartDayKey: string;
  sourceEntityId: string;
  timezoneOffsetMinutes: number;
}

interface NormalizedWorkoutStepEntry extends NormalizedWorkoutEntryBase {
  kind: "steps";
  steps: number;
}

interface NormalizedWorkoutSessionEntry extends NormalizedWorkoutEntryBase {
  kind: "session";
  sessionId: string;
  name: string;
  startedAt: number;
  endedAt: number;
  durationSeconds: number;
}

type NormalizedWorkoutEntry = NormalizedWorkoutStepEntry | NormalizedWorkoutSessionEntry;
type WorkoutVisibleEntityRef = EntityRef & {
  workoutEntry: NormalizedWorkoutEntry;
};

const ROOT_DOMAIN = WORKOUT_SHARE_DOMAIN_ID;

function makeEntityRef(
  ownerId: Id<"users">,
  entityType: "steps" | "session",
  entityId: string,
): EntityRef {
  return {
    domainId: WORKOUT_SHARE_DOMAIN_ID,
    entityType,
    entityId,
    ownerId,
  };
}

function makeWorkoutVisibleEntityRef(entry: NormalizedWorkoutEntry): WorkoutVisibleEntityRef {
  return {
    ...makeEntityRef(entry.ownerId, entry.kind === "steps" ? "steps" : "session", entry.sourceEntityId),
    workoutEntry: entry,
  };
}

function isWorkoutVisibleEntityRef(entity: EntityRef): entity is WorkoutVisibleEntityRef {
  return "workoutEntry" in entity;
}

function normalizeTimezoneOffsetMinutes(value?: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return 0;
  }

  return Math.trunc(value);
}

function normalizeDayKey(timestamp: number, timezoneOffsetMinutes?: number): string {
  const normalizedOffset = normalizeTimezoneOffsetMinutes(timezoneOffsetMinutes);
  return toDayKey(new Date(timestamp + normalizedOffset * 60_000));
}

function getRecordWeekStartDayKey(dayKey: string): string {
  return getWeekStartDayKey(dayKey);
}

function matchesGrantScope(
  grant: GroupResolvedGrant,
  root: { domainId: string; entityType: string; entityId: string },
): boolean {
  if (grant.scope.type === "domain") {
    return grant.scope.domainId === ROOT_DOMAIN && root.domainId === ROOT_DOMAIN;
  }

  return (
    grant.scope.root.domainId === root.domainId &&
    grant.scope.root.entityType === root.entityType &&
    grant.scope.root.entityId === root.entityId
  );
}

function sameSourceKey(entry: { sourceId?: string; entryId: string }): string {
  return entry.sourceId?.trim() || entry.entryId;
}

function compareStepEntries(left: WorkoutStepSource, right: WorkoutStepSource): number {
  const leftUpdatedAt = left.updatedAt ?? left.occurredAt;
  const rightUpdatedAt = right.updatedAt ?? right.occurredAt;

  if (leftUpdatedAt !== rightUpdatedAt) {
    return rightUpdatedAt - leftUpdatedAt;
  }

  if (left.occurredAt !== right.occurredAt) {
    return right.occurredAt - left.occurredAt;
  }

  if (left.steps !== right.steps) {
    return right.steps - left.steps;
  }

  return sameSourceKey(left).localeCompare(sameSourceKey(right));
}

function compareSessionEntries(left: WorkoutSessionSource, right: WorkoutSessionSource): number {
  const leftDuration = left.endedAt - left.startedAt;
  const rightDuration = right.endedAt - right.startedAt;

  if (leftDuration !== rightDuration) {
    return rightDuration - leftDuration;
  }

  if (left.startedAt !== right.startedAt) {
    return left.startedAt - right.startedAt;
  }

  const leftUpdatedAt = left.updatedAt ?? left.endedAt;
  const rightUpdatedAt = right.updatedAt ?? right.endedAt;
  if (leftUpdatedAt !== rightUpdatedAt) {
    return rightUpdatedAt - leftUpdatedAt;
  }

  return sameSourceKey(left).localeCompare(sameSourceKey(right));
}

function isOverlap(left: WorkoutSessionSource, right: WorkoutSessionSource): boolean {
  return left.startedAt < right.endedAt && right.startedAt < left.endedAt;
}

function dedupeStepUploads(records: readonly WorkoutStepSource[]): WorkoutStepSource[] {
  const bySource = new Map<string, WorkoutStepSource>();

  for (const record of records) {
    const key = sameSourceKey(record);
    const current = bySource.get(key);

    if (!current || compareStepEntries(current, record) > 0) {
      bySource.set(key, record);
    }
  }

  return Array.from(bySource.values());
}

function selectWinningStepsByDay(records: readonly WorkoutStepSource[]): WorkoutStepSource[] {
  const perDay = new Map<string, WorkoutStepSource>();

  for (const record of dedupeStepUploads(records)) {
    const dayKey = normalizeDayKey(record.occurredAt, record.timezoneOffsetMinutes);
    const current = perDay.get(dayKey);

    if (!current || compareStepEntries(current, record) > 0) {
      perDay.set(dayKey, record);
    }
  }

  return Array.from(perDay.values()).sort((left, right) => {
    const leftDay = normalizeDayKey(left.occurredAt, left.timezoneOffsetMinutes);
    const rightDay = normalizeDayKey(right.occurredAt, right.timezoneOffsetMinutes);
    return leftDay.localeCompare(rightDay);
  });
}

function dedupeSessions(records: readonly WorkoutSessionSource[]): WorkoutSessionSource[] {
  const bySource = new Map<string, WorkoutSessionSource>();

  for (const record of records) {
    if (record.endedAt <= record.startedAt) {
      continue;
    }

    const key = sameSourceKey(record);
    const current = bySource.get(key);

    if (!current || compareSessionEntries(current, record) > 0) {
      bySource.set(key, record);
    }
  }

  return Array.from(bySource.values());
}

function selectNonOverlappingSessions(records: readonly WorkoutSessionSource[]): WorkoutSessionSource[] {
  const sorted = [...records].sort((left, right) => {
    const leftDay = normalizeDayKey(left.startedAt, left.timezoneOffsetMinutes);
    const rightDay = normalizeDayKey(right.startedAt, right.timezoneOffsetMinutes);

    if (leftDay !== rightDay) {
      return leftDay.localeCompare(rightDay);
    }

    return compareSessionEntries(left, right);
  });

  const selected: WorkoutSessionSource[] = [];

  for (const candidate of sorted) {
    const overlaps = selected.filter((session) => isOverlap(session, candidate));
    if (overlaps.length === 0) {
      selected.push(candidate);
      continue;
    }

    const winner = [...overlaps, candidate].sort(compareSessionEntries)[0];
    const survivors = selected.filter((session) => !overlaps.includes(session));

    if (!survivors.includes(winner)) {
      survivors.push(winner);
    }

    selected.length = 0;
    selected.push(...survivors);
  }

  return selected.sort((left, right) => {
    const leftDay = normalizeDayKey(left.startedAt, left.timezoneOffsetMinutes);
    const rightDay = normalizeDayKey(right.startedAt, right.timezoneOffsetMinutes);

    if (leftDay !== rightDay) {
      return leftDay.localeCompare(rightDay);
    }

    return left.startedAt - right.startedAt;
  });
}

function isSupportedGrant(grant: ResolvedGrant): grant is GroupResolvedGrant {
  return grant.kind === "group" && grant.isActive;
}

function hasCapability(grant: GroupResolvedGrant, capability: WorkoutCapability): boolean {
  return grant.capabilities.includes(capability);
}

function createEmptyWeek(weekStartDayKey: string): WorkoutWeekProjection {
  return {
    weekStartDayKey,
    weekEndDayKey: addDays(weekStartDayKey, 6),
    members: [],
  };
}

function createDayBuckets(weekStartDayKey: string): WorkoutDayProjection[] {
  return Array.from({ length: 7 }, (_, index) => ({
    dayKey: addDays(weekStartDayKey, index),
  }));
}

export function createWorkoutDomainShareContract(
  dependencies: WorkoutDomainShareContractDependencies,
): DomainShareContract & {
  adaptReadModel(entities: EntityRef[], requesterId: Id<"users">): Promise<WorkoutWeeklyReadProjection>;
} {
  return {
    domainId: WORKOUT_SHARE_DOMAIN_ID,
    bounds: WORKOUT_CONTRACT_BOUNDS,

    async resolveVisibleEntities(
      grant: ResolvedGrant,
      _requesterId: Id<"users">,
    ): Promise<EntityRef[]> {
      if (!isSupportedGrant(grant)) {
        return [];
      }

      if (!matchesGrantScope(grant, grant.root)) {
        return [];
      }

      const visibleEntities: EntityRef[] = [];

      if (hasCapability(grant, WORKOUT_STEPS_CAPABILITY)) {
        const stepRecords = await dependencies.listStepsByScope(
          grant.ownerId,
          grant.scope,
          WORKOUT_SHARE_MAX_FANOUT,
        );
        for (const stepRecord of selectWinningStepsByDay(stepRecords)
          .filter((record) => matchesGrantScope(grant, record.root))
          .slice(0, WORKOUT_SHARE_MAX_FANOUT)) {
          const dayKey = normalizeDayKey(stepRecord.occurredAt, stepRecord.timezoneOffsetMinutes);
          const normalizedOffset = normalizeTimezoneOffsetMinutes(stepRecord.timezoneOffsetMinutes);
          const ref = makeWorkoutVisibleEntityRef({
            kind: "steps",
            ownerId: stepRecord.ownerId,
            dayKey,
            weekStartDayKey: getRecordWeekStartDayKey(dayKey),
            sourceEntityId: stepRecord.entryId,
            timezoneOffsetMinutes: normalizedOffset,
            steps: Math.round(stepRecord.steps),
          });
          visibleEntities.push(ref);
        }
      }

      if (hasCapability(grant, WORKOUT_SESSIONS_CAPABILITY)) {
        const sessionRecords = await dependencies.listSessionsByScope(
          grant.ownerId,
          grant.scope,
          WORKOUT_SHARE_MAX_FANOUT,
        );
        for (const sessionRecord of selectNonOverlappingSessions(
          dedupeSessions(sessionRecords)
            .filter((record) => matchesGrantScope(grant, record.root))
            .slice(0, WORKOUT_SHARE_MAX_FANOUT),
        )) {
          const dayKey = normalizeDayKey(sessionRecord.startedAt, sessionRecord.timezoneOffsetMinutes);
          const normalizedOffset = normalizeTimezoneOffsetMinutes(sessionRecord.timezoneOffsetMinutes);
          const ref = makeWorkoutVisibleEntityRef({
            kind: "session",
            ownerId: sessionRecord.ownerId,
            dayKey,
            weekStartDayKey: getRecordWeekStartDayKey(dayKey),
            sourceEntityId: sessionRecord.entryId,
            timezoneOffsetMinutes: normalizedOffset,
            sessionId: sessionRecord.sourceId?.trim() || sessionRecord.entryId,
            name: sessionRecord.name,
            startedAt: sessionRecord.startedAt,
            endedAt: sessionRecord.endedAt,
            durationSeconds: Math.max(0, Math.round((sessionRecord.endedAt - sessionRecord.startedAt) / 1000)),
          });
          visibleEntities.push(ref);
        }
      }

      return visibleEntities.sort((left, right) => {
        const leftEntry = isWorkoutVisibleEntityRef(left) ? left.workoutEntry : null;
        const rightEntry = isWorkoutVisibleEntityRef(right) ? right.workoutEntry : null;

        if (leftEntry && rightEntry) {
          if (leftEntry.dayKey !== rightEntry.dayKey) {
            return leftEntry.dayKey.localeCompare(rightEntry.dayKey);
          }

          if (leftEntry.kind !== rightEntry.kind) {
            return leftEntry.kind.localeCompare(rightEntry.kind);
          }

          return leftEntry.sourceEntityId.localeCompare(rightEntry.sourceEntityId);
        }

        return left.entityId.localeCompare(right.entityId);
      });
    },

    async adaptReadModel(
      entities: EntityRef[],
      requesterId: Id<"users">,
    ): Promise<WorkoutWeeklyReadProjection> {
      const weekMap = new Map<string, WorkoutWeekProjection>();
      const memberMapByWeek = new Map<string, Map<Id<"users">, WorkoutWeekMemberProjection>>();

      for (const entity of entities) {
        if (!isWorkoutVisibleEntityRef(entity)) {
          continue;
        }

        const entry = entity.workoutEntry;

        const weekStartDayKey = entry.weekStartDayKey;
        const weekKey = weekStartDayKey;
        let week = weekMap.get(weekKey);
        if (!week) {
          week = createEmptyWeek(weekStartDayKey);
          weekMap.set(weekKey, week);
          memberMapByWeek.set(weekKey, new Map());
        }

        const memberMap = memberMapByWeek.get(weekKey)!;
        let member = memberMap.get(entry.ownerId);
        if (!member) {
          member = {
            ownerId: entry.ownerId,
            capabilities: [],
            days: createDayBuckets(weekStartDayKey),
          };
          memberMap.set(entry.ownerId, member);
          week.members.push(member);
        }

        if (entry.kind === "steps") {
          const nextCapabilities = new Set(member.capabilities);
          nextCapabilities.add(WORKOUT_STEPS_CAPABILITY);
          member.capabilities = Array.from(nextCapabilities);

          const day = member.days.find((candidate) => candidate.dayKey === entry.dayKey);
          if (day) {
            day.steps = {
              ownerId: entry.ownerId,
              dayKey: entry.dayKey,
              steps: entry.steps,
              sourceEntityId: entry.sourceEntityId,
              timezoneOffsetMinutes: entry.timezoneOffsetMinutes,
            };
          }
        } else {
          const nextCapabilities = new Set(member.capabilities);
          nextCapabilities.add(WORKOUT_SESSIONS_CAPABILITY);
          member.capabilities = Array.from(nextCapabilities);

          const day = member.days.find((candidate) => candidate.dayKey === entry.dayKey);
          if (day) {
            const sessions = day.sessions ?? [];
            sessions.push({
              ownerId: entry.ownerId,
              dayKey: entry.dayKey,
              sessionId: entry.sessionId,
              name: entry.name,
              startedAt: entry.startedAt,
              endedAt: entry.endedAt,
              durationSeconds: entry.durationSeconds,
              sourceEntityId: entry.sourceEntityId,
              timezoneOffsetMinutes: entry.timezoneOffsetMinutes,
            });
            day.sessions = sessions;
          }
        }
      }

      const weeks = Array.from(weekMap.values()).sort((left, right) => left.weekStartDayKey.localeCompare(right.weekStartDayKey));
      for (const week of weeks) {
        week.members.sort((left, right) => left.ownerId.localeCompare(right.ownerId));
        for (const member of week.members) {
          member.capabilities = [...member.capabilities].sort();
          member.days.sort((left, right) => left.dayKey.localeCompare(right.dayKey));
          for (const day of member.days) {
            if (day.sessions) {
              day.sessions.sort((left, right) => {
                if (left.startedAt !== right.startedAt) {
                  return left.startedAt - right.startedAt;
                }

                return left.sessionId.localeCompare(right.sessionId);
              });
            }
          }
        }
      }

      return {
        domainId: WORKOUT_SHARE_DOMAIN_ID,
        requesterId,
        weeks,
      };
    },
  };
}
