import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";
import { bumpWatermarksForResource } from "./grants";
import { normalizeScopeArgs, type ScopeArgs } from "./scope";
import { loadSharedCategorySnapshots, loadSharedFinanceSnapshots, type SharedFinanceSnapshot } from "./sharedAccess";
import { requireAccessibleCategory } from "./transactionHelpers";
import { loadUserVisibleCategoryIds } from "./visibilityLoader";
import { listGrantsByOwner, listGrantsForGrantee } from "../shared/sharing/grants";
import { FINANCE_DOMAIN } from "./access";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new ConvexError({ code: "finance_name_required" });
  }
  return name;
}

export type FinanceCategoryData = {
  name: string;
  parentIds?: Id<"finance_categories">[];
  color?: string;
  icon?: string;
};

const MAX_SCOPED_QUERY_ROWS = 300;

function assertUserHasAccess(
  record: { userId: Id<"users"> },
  userId: Id<"users">,
): void {
  if (record.userId === userId) return;
  throw new ConvexError({ code: "not_found" });
}

async function requireAccessibleParentCategory(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  categoryId: Id<"finance_categories">,
): Promise<{ category: Doc<"finance_categories">; isShared: boolean; ownerId: Id<"users"> }> {
  return await requireAccessibleCategory(ctx, userId, categoryId);
}

async function wouldCreateCycle(
  ctx: QueryCtx | MutationCtx,
  categoryId: Id<"finance_categories">,
  newParentIds: Id<"finance_categories">[],
): Promise<boolean> {
  const visited = new Set<string>();
  const queue = [...newParentIds];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (currentId === categoryId) return true;
    if (visited.has(currentId)) continue;
    visited.add(currentId);

    const parent = await ctx.db.get(currentId);
    if (!parent) continue;
    if (parent.parentIds) {
      for (const gpId of parent.parentIds) {
        if (!visited.has(gpId)) queue.push(gpId);
      }
    }
  }
  return false;
}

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

export const createCategory = mutation({
  args: {
    name: v.string(),
    parentIds: v.optional(v.array(v.id("finance_categories"))),
    color: v.optional(v.string()),
    icon: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    if (args.parentIds && args.parentIds.length > 0) {
      for (const parentId of args.parentIds) {
        await requireAccessibleParentCategory(ctx, userId, parentId);
      }
    }

    const now = Date.now();

    const id = await ctx.db.insert("finance_categories", {
      userId,
      name: normalizeName(args.name),
      ...(args.parentIds && args.parentIds.length > 0 ? { parentIds: args.parentIds } : {}),
      ...(args.color?.trim() ? { color: args.color.trim() } : {}),
      ...(args.icon?.trim() ? { icon: args.icon.trim() } : {}),
      createdAt: now,
      updatedAt: now,
    });

    await bumpWatermark(ctx, userId);
    await bumpWatermarksForResource(ctx, "category", id);
    return { id };
  },
});

export const updateCategory = mutation({
  args: {
    categoryId: v.id("finance_categories"),
    name: v.optional(v.string()),
    parentIds: v.optional(v.union(v.array(v.id("finance_categories")), v.null())),
    color: v.optional(v.union(v.string(), v.null())),
    icon: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const { category } = await requireAccessibleCategory(ctx, userId, args.categoryId);

    let nextParentIds: Id<"finance_categories">[] | undefined = category.parentIds;
    if (args.parentIds !== undefined) {
      if (args.parentIds === null) {
        nextParentIds = undefined;
      } else {
        const selfRef = args.parentIds.find((pid) => pid === category._id);
        if (selfRef) {
          throw new ConvexError({ code: "finance_category_self_parent" });
        }
        for (const parentId of args.parentIds) {
          await requireAccessibleParentCategory(ctx, userId, parentId);
        }
        const hasCycle = await wouldCreateCycle(ctx, category._id, args.parentIds);
        if (hasCycle) {
          throw new ConvexError({ code: "finance_category_cycle" });
        }
        nextParentIds = args.parentIds;
      }
    }

    await ctx.db.patch(category._id, {
      name: args.name !== undefined ? normalizeName(args.name) : category.name,
      parentIds: nextParentIds,
      ...(args.color === undefined ? {} : args.color ? { color: args.color } : { color: undefined }),
      ...(args.icon === undefined ? {} : args.icon ? { icon: args.icon } : { icon: undefined }),
      updatedAt: Date.now(),
    });

    await bumpWatermark(ctx, category.userId);
    await bumpWatermarksForResource(ctx, "category", category._id);
    return { ok: true };
  },
});

export const deleteCategory = mutation({
  args: {
    categoryId: v.id("finance_categories"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const { category } = await requireAccessibleCategory(ctx, userId, args.categoryId);

    const allCategories = await ctx.db
      .query("finance_categories")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS);

    const children = allCategories.filter(
      (c) => c.parentIds && c.parentIds.includes(args.categoryId),
    );

    if (children.length > 0) {
      throw new ConvexError({ code: "finance_category_has_subcategories" });
    }

    await ctx.db.delete(category._id);
    await bumpWatermark(ctx, category.userId);
    await bumpWatermarksForResource(ctx, "category", category._id);

    return { ok: true };
  },
});

export const listCategories = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const scopeArgs = { scope: args.scope };
    const categories = await getFinanceCategories(ctx, userId, scopeArgs);
    const childrenCountByParent = new Map<Id<"finance_categories">, number>();

    for (const category of categories) {
      if (!category.parentIds) continue;
      for (const pid of category.parentIds) {
        const current = childrenCountByParent.get(pid) ?? 0;
        childrenCountByParent.set(pid, current + 1);
      }
    }

    return categories.map((category) => {
      return {
        id: category._id,
        name: category.name,
        parentIds: category.parentIds,
        color: category.color,
        icon: category.icon,
        userId: category.userId,
        isLeaf: (childrenCountByParent.get(category._id) ?? 0) === 0,
      };
    });
  },
});
