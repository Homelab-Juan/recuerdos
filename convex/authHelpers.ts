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
