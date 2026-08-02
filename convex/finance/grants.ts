import type { QueryCtx, MutationCtx } from "../_generated/server";
import { listGrantsForResource } from "../shared/sharing/grants";
import { bumpWatermark } from "../sync/watermark";
import { FINANCE_DOMAIN, type FinanceResourceType } from "./access";

/**
 * Look up every active grant on a finance resource and bump the watermark
 * of every grantee. Call this at the end of any mutation that mutates a
 * finance row that may be shared, so grantees are notified immediately.
 */
export async function bumpWatermarksForResource(
  ctx: QueryCtx | MutationCtx,
  resourceType: FinanceResourceType,
  resourceId: string,
): Promise<void> {
  const grants = await listGrantsForResource(ctx, {
    domain: FINANCE_DOMAIN,
    resourceType,
    resourceId,
  });
  const seen = new Set<string>();
  for (const grant of grants) {
    if (seen.has(grant.granteeId)) continue;
    seen.add(grant.granteeId);
    await bumpWatermark(ctx, grant.granteeId);
  }
}
