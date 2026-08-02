import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { normalizeScopeArgs, type ScopeArgs } from "./scope";
import { loadSharedCategorySnapshots, loadSharedFinanceSnapshots, type SharedFinanceSnapshot } from "./sharedAccess";
import { loadUserVisibleCategoryIds } from "./visibilityLoader";
import { listGrantsByOwner, listGrantsForGrantee } from "../shared/sharing/grants";
import { FINANCE_DOMAIN } from "./access";

export type FinanceCategoryData = {
  name: string;
  parentIds?: Id<"finance_categories">[];
  color?: string;
  icon?: string;
};

const MAX_SCOPED_QUERY_ROWS = 300;

export function readCategoryData(item: Doc<"finance_categories">): FinanceCategoryData {
  return {
    name: item.name,
    ...(item.parentIds ? { parentIds: item.parentIds } : {}),
    ...(item.color ? { color: item.color } : {}),
    ...(item.icon ? { icon: item.icon } : {}),
  };
}

export async function getFinanceCategories(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingSharedSnapshots?: SharedFinanceSnapshot[],
): Promise<Doc<"finance_categories">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    // Grantee-side path: no owned-category query needed.
    const visibleCategoryIds = await loadUserVisibleCategoryIds(ctx, userId);
    const [accountSnapshots, categorySnapshots] = await Promise.all([
      existingSharedSnapshots ?? loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
      loadSharedCategorySnapshots(ctx, userId, normalizedScope),
    ]);
    const visibleSet = new Set(visibleCategoryIds);
    const accountCategories = accountSnapshots
      .flatMap((s) => s.categories ?? [])
      .filter((c) => visibleSet.has(c._id));
    const sharedCategories = categorySnapshots.flatMap((s) => s.categories ?? []);

    const seen = new Set<string>();
    for (const c of [...accountCategories, ...sharedCategories]) {
      seen.add(c._id);
    }

    const missingDocs = await Promise.all(
      visibleCategoryIds.filter((id) => !seen.has(id)).map((id) => ctx.db.get(id)),
    );
    const ownCategories = missingDocs.filter(
      (doc): doc is Doc<"finance_categories"> => doc !== null ,
    );

    return [...accountCategories, ...sharedCategories, ...ownCategories];
  }

  // Non-shared scope: query owned categories once and pass downstream.
  const ownedRows = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId", (q) => q.eq("userId", userId),
    )
    .take(MAX_SCOPED_QUERY_ROWS);

  // Load grants once for all downstream consumers.
  const grantsByGrantee = await listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN);
  const grantsByOwner = await listGrantsByOwner(ctx, userId);

  const [accountSnapshots, categorySnapshots] = await Promise.all([
    existingSharedSnapshots ?? loadSharedFinanceSnapshots(ctx, userId, normalizedScope, grantsByGrantee),
    loadSharedCategorySnapshots(ctx, userId, normalizedScope, grantsByGrantee),
  ]);

  // Pass pre-loaded data to visibility loader to skip redundant scans.
  const visibleCategoryIds = await loadUserVisibleCategoryIds(ctx, userId, {
    ownedCategoryDocs: ownedRows,
    sharedAccountSnapshots: accountSnapshots,
    sharedCategorySnapshots: categorySnapshots,
    grantsByGrantee,
    grantsByOwner,
  });

  const accountCategories = accountSnapshots.flatMap((s) => s.categories ?? []);
  const sharedCategories = categorySnapshots.flatMap((s) => s.categories ?? []);

  // Only fetch category docs not already loaded via owned/shared rows.
  const loadedCategoryIds = new Set<string>();
  for (const c of ownedRows) loadedCategoryIds.add(c._id);
  for (const c of accountCategories) loadedCategoryIds.add(c._id);
  for (const c of sharedCategories) loadedCategoryIds.add(c._id);
  const missingCategoryIds = visibleCategoryIds.filter((id) => !loadedCategoryIds.has(id));
  const visibleCategoryDocs = (
    await Promise.all(missingCategoryIds.map((id) => ctx.db.get(id)))
  ).filter((row): row is Doc<"finance_categories"> => row !== null );

  const seen = new Set<string>();
  return [...ownedRows, ...accountCategories, ...sharedCategories, ...visibleCategoryDocs]
    .filter((row) => {
      if (row.isSystem === true) return false;
      if (seen.has(row._id)) return false;
      seen.add(row._id);
      return true;
    });
}
