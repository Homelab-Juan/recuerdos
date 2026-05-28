import { getAuthUserId } from "@convex-dev/auth/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

type ReadCtx = QueryCtx | MutationCtx;

/**
 * Returns the authenticated userId or throws "Not authenticated".
 * Use in mutations where authentication is required.
 */
export async function requireAuth(ctx: ReadCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Not authenticated");
  return userId;
}

/**
 * Validates that `userId` owns the given routine.
 * Throws "Not authorized" if ownership fails.
 */
export async function requireRoutineOwner(
  ctx: ReadCtx,
  routineId: Id<"fitness_routines">,
  userId: Id<"users">,
) {
  const routine = await ctx.db.get(routineId);
  if (!routine || routine.userId !== userId) throw new Error("Not authorized");
  return routine;
}

/**
 * Validates that `userId` owns the exercise (via its parent routine).
 * Throws if the exercise or routine is missing or not owned by the user.
 * Returns `{ exercise, routine }` for the caller to use.
 */
export async function requireExerciseOwner(
  ctx: ReadCtx,
  exerciseId: Id<"fitness_exercises">,
  userId: Id<"users">,
) {
  const exercise = await ctx.db.get(exerciseId);
  if (!exercise || exercise.deletedAt) throw new Error("Exercise not found");
  const routine = await ctx.db.get(exercise.routineId);
  if (!routine || routine.userId !== userId) throw new Error("Not authorized");
  return { exercise, routine };
}

/**
 * Validates that `userId` owns the given health event.
 * Throws if the event is missing, deleted, or not owned by the user.
 * Returns the event document.
 */
export async function requireHealthEventOwner(
  ctx: ReadCtx,
  userId: Id<"users">,
  eventId: Id<"health_events">,
): Promise<Doc<"health_events">> {
  const event = await ctx.db.get(eventId);
  if (!event || event.deletedAt || event.userId !== userId) {
    throw new Error("Event not found");
  }
  return event;
}
