/// <reference types="vite/client" />

// Phase 2b — Finding #1 regression tests.
//
// The sync pull uses `.gte("updatedAt", since)` on an indexed field
// (convex/sync/index.ts loadUserTableChanges) to find rows changed since the
// last pull. Legacy, pre-migration Convex mutation paths used to insert/patch
// synced tables WITHOUT setting `updatedAt`, so those rows were invisible to
// later pulls. This file asserts that every legacy write path now stamps
// `updatedAt` with a fresh server timestamp on the synced tables it touches.
//
// Before the Phase 2b fix each of these mutations produced documents whose
// `updatedAt` was `undefined`; every test below failed with
// "expected undefined to be a number" (or similar).

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

type Ctx = ReturnType<typeof convexTest>;

async function setupUser(t: Ctx): Promise<{ userId: Id<"users"> }> {
  const userId = await t.run((ctx) => ctx.db.insert("users", {}));
  return { userId };
}

async function setupFinance(
  t: Ctx,
  userId: Id<"users">,
): Promise<{
  accountId: Id<"finance_accounts">;
  categoryId: Id<"finance_categories">;
}> {
  const accountId = await t.run((ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Checking",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  const categoryId = await t.run((ctx) =>
    ctx.db.insert("finance_categories", {
      userId,
      name: "Food",
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { accountId, categoryId };
}

function assertFreshUpdatedAt(
  doc: { updatedAt?: number } | undefined | null,
  label: string,
): void {
  expect(doc, `${label} should exist`).not.toBeNull();
  expect(doc, `${label} should exist`).toBeDefined();
  expect(typeof doc!.updatedAt, `${label} should stamp updatedAt`).toBe("number");
  const now = Date.now();
  expect(
    Math.abs(doc!.updatedAt! - now),
    `${label} updatedAt should be a fresh timestamp (within 5 min)`,
  ).toBeLessThan(5 * 60 * 1000);
}

describe("sync: legacy mutations stamp updatedAt (Finding #1)", () => {
  it("routines: createRoutine + renameRoutine stamp updatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);

    const routineId = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.createRoutine, { name: "Push" });
    assertFreshUpdatedAt(await t.run((ctx) => ctx.db.get("fitness_routines", routineId)), "createRoutine");

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.renameRoutine, { routineId, name: "Upper" });
    assertFreshUpdatedAt(await t.run((ctx) => ctx.db.get("fitness_routines", routineId)), "renameRoutine");
  });

  it("routines: addExercise + updateExercise + deleteExercise + reorderExercises stamp updatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);

    const routineId = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.createRoutine, { name: "Legs" });

    const exerciseId = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.addExercise, {
        routineId,
        name: "Squat",
        sets: 3,
        reps: 10,
      });
    assertFreshUpdatedAt(await t.run((ctx) => ctx.db.get("fitness_exercises", exerciseId)), "addExercise");

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.updateExercise, { exerciseId, notes: "heavy" });
    assertFreshUpdatedAt(await t.run((ctx) => ctx.db.get("fitness_exercises", exerciseId)), "updateExercise");

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.reorderExercises, {
        exercises: [{ id: exerciseId, order: 5 }],
      });
    assertFreshUpdatedAt(await t.run((ctx) => ctx.db.get("fitness_exercises", exerciseId)), "reorderExercises");

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.deleteExercise, { exerciseId });
    const softDeleted = await t.run((ctx) => ctx.db.get("fitness_exercises", exerciseId));
    expect(softDeleted?.deletedAt).toBeTypeOf("number");
    assertFreshUpdatedAt(softDeleted, "deleteExercise (soft-delete)");
  });

  it("calendar: assignRoutine (insert + reassign patch) stamps updatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);

    const routineId = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.createRoutine, { name: "Cardio" });

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.calendar.assignRoutine, { dayKey: "2026-08-01", routineId });
    const rows = await t.run((ctx) =>
      ctx.db.query("fitness_calendar_assignments").withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", "2026-08-01")).unique());
    assertFreshUpdatedAt(rows ?? undefined, "assignRoutine insert");

    const routine2Id = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.createRoutine, { name: "Strength" });
    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.calendar.assignRoutine, { dayKey: "2026-08-01", routineId: routine2Id });
    const patched = await t.run((ctx) =>
      ctx.db.query("fitness_calendar_assignments").withIndex("by_user_day", (q) =>
        q.eq("userId", userId).eq("dayKey", "2026-08-01")).unique());
    assertFreshUpdatedAt(patched ?? undefined, "assignRoutine patch");
  });

  it("workoutLogs: logSet (insert + update) stamps updatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);

    const routineId = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.createRoutine, { name: "Arms" });
    const exerciseId = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.addExercise, {
        routineId,
        name: "Curl",
        sets: 3,
        reps: 12,
      });

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.workoutLogs.logSet, {
        exerciseId,
        dayKey: "2026-08-01",
        setNumber: 1,
        reps: 12,
        weight: 20,
      });
    const log = await t.run((ctx) =>
      ctx.db.query("fitness_workout_logs").withIndex("by_exercise_day_set", (q) =>
        q.eq("exerciseId", exerciseId).eq("dayKey", "2026-08-01").eq("setNumber", 1)).first());
    assertFreshUpdatedAt(log ?? undefined, "logSet insert");

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.workoutLogs.logSet, {
        exerciseId,
        dayKey: "2026-08-01",
        setNumber: 1,
        reps: 10,
        weight: 22,
      });
    const patched = await t.run((ctx) =>
      ctx.db.query("fitness_workout_logs").withIndex("by_exercise_day_set", (q) =>
        q.eq("exerciseId", exerciseId).eq("dayKey", "2026-08-01").eq("setNumber", 1)).first());
    assertFreshUpdatedAt(patched ?? undefined, "logSet patch");
  });

  it("workoutLogs: upsertExerciseNote (insert + patch) stamps updatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);

    const routineId = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.createRoutine, { name: "Core" });
    const exerciseId = await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.routines.addExercise, {
        routineId,
        name: "Plank",
        sets: 3,
        reps: 1,
      });

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.workoutLogs.upsertExerciseNote, {
        exerciseId,
        dayKey: "2026-08-02",
        notes: "hold form",
      });
    const note = await t.run((ctx) =>
      ctx.db.query("fitness_exercise_notes").withIndex("by_exercise_day", (q) =>
        q.eq("userId", userId).eq("exerciseId", exerciseId).eq("dayKey", "2026-08-02")).first());
    assertFreshUpdatedAt(note ?? undefined, "upsertExerciseNote insert");

    await t
      .withIdentity({ subject: userId })
      .mutation(api.workout.workoutLogs.upsertExerciseNote, {
        exerciseId,
        dayKey: "2026-08-02",
        notes: "harder now",
      });
    const patched = await t.run((ctx) =>
      ctx.db.query("fitness_exercise_notes").withIndex("by_exercise_day", (q) =>
        q.eq("userId", userId).eq("exerciseId", exerciseId).eq("dayKey", "2026-08-02")).first());
    assertFreshUpdatedAt(patched ?? undefined, "upsertExerciseNote patch");
  });

  it("health: saveSetup → ensureTracker stamps updatedAt on health_trackers", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);

    await t
      .withIdentity({ subject: userId })
      .mutation(api.health.weight.saveSetup, {
        currentWeight: 80,
        goalWeight: 75,
        desiredLossRate: 0.5,
        measurementFields: ["weight", "waist"],
        dailyGoalCalories: 2000,
        medication: "none",
        dayKey: "2026-08-01",
      } as never);

    const trackers = await t.run((ctx) =>
      ctx.db.query("health_trackers").withIndex("by_user", (q) => q.eq("userId", userId)).collect());
    expect(trackers.length).toBeGreaterThan(0);
    for (const tracker of trackers) {
      assertFreshUpdatedAt(tracker, `ensureTracker (${tracker.type})`);
    }
  });

  it("splits: createTransactionAndSplit stamps updatedAt on finance_split_items", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);
    const { accountId, categoryId } = await setupFinance(t, userId);

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.splits.createTransactionAndSplit, {
        dayKey: "2026-08-03",
        accountId,
        name: "Split lunch",
        amount: 30,
        kind: "expense",
        items: [
          { amount: 10, categoryId },
          { amount: 20, categoryId },
        ],
      });

    const items = await t.run((ctx) =>
      ctx.db
        .query("finance_split_items")
        .withIndex("by_transaction_order", (q) => q.eq("transactionId", result.id))
        .collect());
    expect(items.length).toBe(2);
    for (const item of items) {
      assertFreshUpdatedAt(item, "finance_split_items insert");
    }
  });

  it("loans: createLoan seeds the initial rate period with updatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);
    const { accountId, categoryId } = await setupFinance(t, userId);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Car",
        principal: 10_000,
        accountId,
        categoryId,
        startDate: "2026-08-15",
        termMonths: 60,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 3,
      });

    const periods = await t.run((ctx) =>
      ctx.db.query("finance_loan_rate_periods").withIndex("by_loanId", (q) => q.eq("loanId", loanId)).collect());
    expect(periods.length).toBeGreaterThan(0);
    for (const p of periods) {
      assertFreshUpdatedAt(p, "initial rate period");
    }
  });

  it("loans: applyRateReview inserts the review rate period with updatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);
    const { accountId, categoryId } = await setupFinance(t, userId);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Variable",
        principal: 10_000,
        accountId,
        categoryId,
        startDate: "2026-08-15",
        termMonths: 60,
        paymentDay: 15,
        rateType: "variable",
        initialRate: 3,
        nextReviewDate: "2027-08-15",
      });

    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.applyRateReview, {
        loanId,
        newRate: 4,
        reviewDayKey: "2027-08-15",
      });

    const periods = await t.run((ctx) =>
      ctx.db.query("finance_loan_rate_periods").withIndex("by_loanId", (q) => q.eq("loanId", loanId)).collect());
    const review = periods.find((p) => p.origin === "review");
    assertFreshUpdatedAt(review ?? undefined, "review rate period");
  });

  it("loans: recordAmortization inserts the amortization event with updatedAt", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setupUser(t);
    const { accountId, categoryId } = await setupFinance(t, userId);

    const { id: loanId } = await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.createLoan, {
        name: "Mortgage",
        principal: 100_000,
        accountId,
        categoryId,
        startDate: "2026-08-15",
        termMonths: 360,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 2,
      });

    await t
      .withIdentity({ subject: userId })
      .mutation(api.finance.loans.recordAmortization, {
        loanId,
        dayKey: "2026-09-01",
        amount: 5000,
        type: "partial",
        strategy: "reduce_installment",
        feeType: "fixed",
        feeValue: 0,
      } as never);

    const events = await t.run((ctx) =>
      ctx.db.query("finance_loan_amortization_events").withIndex("by_loanId", (q) => q.eq("loanId", loanId)).collect());
    expect(events.length).toBeGreaterThan(0);
    for (const ev of events) {
      assertFreshUpdatedAt(ev, "amortization event");
    }
  });
});
