import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { ConvexError } from "convex/values";

type ReadCtx = QueryCtx | MutationCtx;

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
  if (!routine || routine.userId !== userId) throw new ConvexError({ code: "no_access" });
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
  if (!exercise || exercise.deletedAt) throw new ConvexError({ code: "not_found" });
  const routine = await ctx.db.get(exercise.routineId);
  if (!routine || routine.userId !== userId) throw new ConvexError({ code: "no_access" });
  return { exercise, routine };
}
