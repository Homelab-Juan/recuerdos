/**
 * Grant/access-control helpers for `applyChanges` and `getChangesSince`.
 *
 * Extracted from sync/index.ts as part of the strangler-fig refactor.
 */
import { type MutationCtx, type QueryCtx } from '../_generated/server'
import { type Id } from '../_generated/dataModel'
import { listGrantsForGrantee } from '../shared/sharing/grants'
import { FINANCE_DOMAIN } from '../finance/access'

/**
 * True if `userId` holds an active budget-root grant on `budgetId`.
 * Mirrors the legacy `assertUserCanWrite` budget branch: a grantee who
 * can read a shared budget may also write it, its rules, and the
 * categories those rules reference.
 */
export async function hasBudgetGrant(
  ctx: MutationCtx,
  userId: Id<"users">,
  budgetId: Id<"finance_budgets"> | undefined,
): Promise<boolean> {
  if (!budgetId) return false;
  const grants = await listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN);
  return grants.some(
    (g) => g.resourceType === "budget" && g.resourceId === budgetId,
  );
}

/**
 * Load `share_grants` rows where the caller is either the owner or the
 * grantee. Both sides need the grant in their local database.
 */
export async function loadOwnerOrGranteeChanges(
  ctx: QueryCtx,
  userId: Id<"users">,
  since: number,
  timeField: "updatedAt" | "_creationTime",
): Promise<Array<{ _id: string; _creationTime: number } & Record<string, unknown>>> {
  const [owned, granted] = await Promise.all([
    ctx.db
      .query("share_grants")
      .withIndex("by_owner_updatedAt", (q) => q.eq("ownerId", userId).gte(timeField as any, since))
      .collect(),
    ctx.db
      .query("share_grants")
      .withIndex("by_grantee_updatedAt", (q) => q.eq("granteeId", userId).gte(timeField as any, since))
      .collect(),
  ]);

  const seen = new Set<string>();
  const out: Array<{ _id: string; _creationTime: number } & Record<string, unknown>> = [];

  for (const row of owned) {
    seen.add(row._id);
    out.push(row);
  }
  for (const row of granted) {
    if (seen.has(row._id)) continue;
    seen.add(row._id);
    out.push(row);
  }

  return out;
}
