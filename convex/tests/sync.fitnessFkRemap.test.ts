/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

function uuid() {
  return crypto.randomUUID();
}

describe("applyChanges foreign-key remapping for fitness (Finding #4, Group A)", () => {
  it("remaps routineId/exerciseId on exercises, assignments, logs and notes inserted in the same batch", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const routineUuid = uuid();
    const exerciseUuid = uuid();
    const assignmentUuid = uuid();
    const logUuid = uuid();
    const noteUuid = uuid();

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "fitness_routines", recordId: routineUuid, operation: "insert", payload: { userId, name: "Push day", updatedAt: now }, clientId: "", clientTimestamp: now },
        {
          tableName: "fitness_exercises",
          recordId: exerciseUuid,
          operation: "insert",
          payload: { userId, routineId: routineUuid, name: "Bench press", sets: 3, reps: 10, order: 1, trackSides: false, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "fitness_calendar_assignments",
          recordId: assignmentUuid,
          operation: "insert",
          payload: { userId, dayKey: "2026-07-17", routineId: routineUuid, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "fitness_workout_logs",
          recordId: logUuid,
          operation: "insert",
          payload: { userId, exerciseId: exerciseUuid, dayKey: "2026-07-17", setNumber: 1, reps: 10, weight: 60, updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "fitness_exercise_notes",
          recordId: noteUuid,
          operation: "insert",
          payload: { userId, exerciseId: exerciseUuid, dayKey: "2026-07-17", notes: "grip wide", updatedAt: now },
          clientId: "",
          clientTimestamp: now,
        },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(5);

    const realRoutineId = result.insertIdMap[routineUuid];
    const realExerciseId = result.insertIdMap[exerciseUuid];
    expect(realRoutineId).not.toBe(routineUuid);
    expect(realExerciseId).not.toBe(exerciseUuid);

    const exercise = await t.run(async (ctx) => ctx.db.get("fitness_exercises", result.insertIdMap[exerciseUuid] as Id<"fitness_exercises">));
    expect(exercise?.routineId).toBe(realRoutineId);

    const assignment = await t.run(async (ctx) => ctx.db.get("fitness_calendar_assignments", result.insertIdMap[assignmentUuid] as Id<"fitness_calendar_assignments">));
    expect(assignment?.routineId).toBe(realRoutineId);

    const log = await t.run(async (ctx) => ctx.db.get("fitness_workout_logs", result.insertIdMap[logUuid] as Id<"fitness_workout_logs">));
    expect(log?.exerciseId).toBe(realExerciseId);

    const note = await t.run(async (ctx) => ctx.db.get("fitness_exercise_notes", result.insertIdMap[noteUuid] as Id<"fitness_exercise_notes">));
    expect(note?.exerciseId).toBe(realExerciseId);
  });

  it("rejects an exercise whose routineId is not in the batch (no cross-batch mapping)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    const exerciseUuid = uuid();
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [{
        tableName: "fitness_exercises",
        recordId: exerciseUuid,
        operation: "insert",
        payload: { userId, routineId: "not-a-real-convex-id", name: "Lone exercise", sets: 3, reps: 10, order: 1, updatedAt: now },
        clientId: "",
        clientTimestamp: now,
      }],
    });

    expect(result.rejected).toEqual([exerciseUuid]);

    // An exercise referencing a real, pre-existing routine still works.
    const realRoutineId = await t.run(async (ctx) =>
      ctx.db.insert("fitness_routines", { userId, name: "Existing routine", updatedAt: now })
    ) as Id<"fitness_routines">;

    const okUuid = uuid();
    const ok = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [{
        tableName: "fitness_exercises",
        recordId: okUuid,
        operation: "insert",
        payload: { userId, routineId: realRoutineId, name: "Attached exercise", sets: 3, reps: 10, order: 2, updatedAt: now },
        clientId: "",
        clientTimestamp: now,
      }],
    });
    expect(ok.accepted).toEqual([okUuid]);
  });
});
