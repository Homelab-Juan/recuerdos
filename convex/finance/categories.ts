import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { loadSharedCategorySnapshots, loadSharedFinanceSnapshots } from "./sharedVisibility";
import { loadUserVisibleCategoryIds } from "./visibilityLoader";
import { requireAccessibleCategory } from "./transactionHelpers";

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
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new ConvexError({ code: "not_found" });
}

function assertSameScope(
  entityLabel: string,
  expectedGroupId: Id<"finance_groups"> | undefined,
  actualGroupId: Id<"finance_groups"> | undefined,
): void {
  if (expectedGroupId === actualGroupId) return;
  throw new ConvexError({ code: "finance_same_scope_required" });
}

async function requireAccessibleParentCategory(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<{ category: Doc<"finance_categories">; isShared: boolean; ownerId: Id<"users"> }> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) {
    throw new ConvexError({ code: "not_found" });
  }

  if (category.userId === userId) {
    return { category, isShared: false, ownerId: userId };
  }

  if (category.groupId && userGroupIds.includes(category.groupId)) {
    return { category, isShared: false, ownerId: category.userId };
  }

  const grant = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_entity", (q) =>
      q.eq("granteeId", userId)
        .eq("root.domainId", "finance")
        .eq("root.entityType", "category")
        .eq("root.entityId", categoryId),
    )
    .take(1);

  if (grant.length > 0 && grant[0].isActive && !grant[0].revokedAt) {
    return { category, isShared: true, ownerId: category.userId };
  }

  throw new ConvexError({ code: "not_found" });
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
    if (!parent || parent.isDeleted) continue;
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
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_categories">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  // The owner-side visibility set is computed in every scope (not
  // just "all") because the default UI scope is "personal" and
  // the owner's "personal" scope should still include categories
  // a grantee created and used on the owner's own shared account
  // — otherwise the category picker on a transaction the owner
  // is looking at has no entry for the grantee's category. The
  // set is bounded by the user's own data volume.
  const visibleCategoryIdsPromise = loadUserVisibleCategoryIds(
    ctx,
    userId,
    userGroupIds,
  );

  if (normalizedScope.scope === "shared") {
    // Grantee-side path: the snapshot gives us categories from all
    // grant types (account, category, budget, store). Budget-root
    // grant categories must be excluded — they belong to accounts
    // the grantee may not have access to. Use the visible-derived
    // set as a filter: categories from account-root and category-root
    // grants are already in the set (via transactions/recurrings on
    // visible accounts), while budget-root categories are not.
    const [accountSnapshots, categorySnapshots, visibleCategoryIds] = await Promise.all([
      loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
      loadSharedCategorySnapshots(ctx, userId, normalizedScope),
      loadUserVisibleCategoryIds(ctx, userId, userGroupIds),
    ]);
    const visibleSet = new Set(visibleCategoryIds);
    // accountSnapshots come from loadSharedFinanceSnapshots which
    // includes ALL grant types (account, budget, store). Filter out
    // budget-root categories — only keep those the grantee can see
    // through own + account-root visibility. categorySnapshots are
    // direct category-root grants, so they're always included.
    const accountCategories = accountSnapshots
      .flatMap((s) => s.categories ?? [])
      .filter((c) => visibleSet.has(c._id));
    const sharedCategories = categorySnapshots.flatMap((s) => s.categories ?? []);

    // Also include the user's own categories that are visible through
    // shared accounts (e.g. subcategories the user created under a
    // shared parent). These are in visibleCategoryIds but not in any
    // snapshot, so they would be dropped otherwise.
    const seen = new Set<string>();
    for (const c of [...accountCategories, ...sharedCategories]) {
      seen.add(c._id);
    }

    // Load the missing visible categories from the database.
    const missingDocs = await Promise.all(
      visibleCategoryIds.filter((id) => !seen.has(id)).map((id) => ctx.db.get(id)),
    );
    const ownCategories = missingDocs.filter(
      (doc): doc is Doc<"finance_categories"> => doc !== null && !doc.isDeleted,
    );

    return [...accountCategories, ...sharedCategories, ...ownCategories];
  }

  const [accountSnapshots, categorySnapshots, ownedRows, visibleCategoryIds] =
    await Promise.all([
      loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
      loadSharedCategorySnapshots(ctx, userId, normalizedScope),
      (async () => {
        if (normalizedScope.scope === "personal") {
          return await ctx.db
            .query("finance_categories")
            .withIndex("by_userId_isDeleted", (q) =>
              q.eq("userId", userId).eq("isDeleted", false),
            )
            .take(MAX_SCOPED_QUERY_ROWS);
        }

        if (normalizedScope.scope === "group") {
          await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
          return await ctx.db
            .query("finance_categories")
            .withIndex("by_groupId_isDeleted", (q) =>
              q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false),
            )
            .take(MAX_SCOPED_QUERY_ROWS);
        }

        const [personalRows, groupedRows] = await Promise.all([
          ctx.db
            .query("finance_categories")
            .withIndex("by_userId_isDeleted", (q) =>
              q.eq("userId", userId).eq("isDeleted", false),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
          Promise.all(
            userGroupIds.map((groupId) =>
              ctx.db
                .query("finance_categories")
                .withIndex("by_groupId_isDeleted", (q) =>
                  q.eq("groupId", groupId).eq("isDeleted", false),
                )
                .take(MAX_SCOPED_QUERY_ROWS),
            ),
          ),
        ]);

        return [...personalRows, ...groupedRows.flat()];
      })(),
      visibleCategoryIdsPromise,
    ]);

  const accountCategories = accountSnapshots.flatMap((s) => s.categories ?? []);
  const sharedCategories = categorySnapshots.flatMap((s) => s.categories ?? []);

  // Build a map from already-fetched docs to avoid redundant
  // db.get() calls (the visible set is a superset of owned +
  // shared categories; re-fetching them individually is the
  // main I/O cost for this function).
  const ownedMap = new Map<Id<"finance_categories">, Doc<"finance_categories">>();
  for (const row of ownedRows) ownedMap.set(row._id, row);
  for (const row of accountCategories) ownedMap.set(row._id, row);
  for (const row of sharedCategories) ownedMap.set(row._id, row);

  // Only fetch docs not already in the map.
  const missingIds = visibleCategoryIds.filter((id) => !ownedMap.has(id));
  const missingDocs = (
    await Promise.all(missingIds.map((id) => ctx.db.get(id)))
  ).filter((row): row is Doc<"finance_categories"> => row !== null && !row.isDeleted);

  const seen = new Set<string>();
  return [...ownedRows, ...accountCategories, ...sharedCategories, ...missingDocs]
    .filter((row) => {
      // System categories (auto-created anchors, e.g. the billing-
      // cycle placeholder) are hidden from the user's category UI.
      // The user can still reference one by id if some other code
      // path exposes it, but they can't navigate to it from any
      // list or pick it from a form picker. Applied here (the
      // canonical helper) so every consumer — listCategories, the
      // dashboard's category rollups, the share-traversal snapshot
      // — gets the same filter for free.
      if (row.isSystem === true) return false;
      if (seen.has(row._id)) return false;
      seen.add(row._id);
      return true;
    });
}

export const createCategory = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    parentIds: v.optional(v.array(v.id("finance_categories"))),
    color: v.optional(v.string()),
    icon: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }

    if (args.parentIds && args.parentIds.length > 0) {
      for (const parentId of args.parentIds) {
        const { category: parent } = await requireAccessibleParentCategory(ctx, userId, userGroupIds, parentId);
        assertSameScope("La categoria padre", args.groupId, parent.groupId);
      }
    }

    const now = Date.now();

    const id = await ctx.db.insert("finance_categories", {
      userId,
      groupId: args.groupId,
      name: normalizeName(args.name),
      ...(args.parentIds && args.parentIds.length > 0 ? { parentIds: args.parentIds } : {}),
      ...(args.color?.trim() ? { color: args.color.trim() } : {}),
      ...(args.icon?.trim() ? { icon: args.icon.trim() } : {}),
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const updateCategory = mutation({
  args: {
    categoryId: v.id("finance_categories"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.optional(v.string()),
    parentIds: v.optional(v.union(v.array(v.id("finance_categories")), v.null())),
    color: v.optional(v.union(v.string(), v.null())),
    icon: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const { category } = await requireAccessibleCategory(ctx, userId, userGroupIds, args.categoryId);
    if (args.groupId !== undefined && args.groupId !== category.groupId) {
      throw new ConvexError({ code: "finance_scope_move_forbidden" });
    }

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
        const { category: parent } = await requireAccessibleParentCategory(ctx, userId, userGroupIds, parentId);
          assertSameScope("La categoria padre", category.groupId, parent.groupId);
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

    return { ok: true };
  },
});

export const deleteCategory = mutation({
  args: {
    categoryId: v.id("finance_categories"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const { category } = await requireAccessibleCategory(ctx, userId, userGroupIds, args.categoryId);

    const allCategories = await ctx.db
      .query("finance_categories")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", category.userId).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS);

    const children = allCategories.filter(
      (c) => c.parentIds && c.parentIds.includes(args.categoryId),
    );

    if (children.length > 0) {
      throw new ConvexError({ code: "finance_category_has_subcategories" });
    }

    await ctx.db.patch(category._id, {
      isDeleted: true,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const listCategories = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope, groupId: args.groupId };
    const categories = await getFinanceCategories(ctx, userId, userGroupIds, scopeArgs);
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
        groupId: category.groupId,
        parentIds: category.parentIds,
        color: category.color,
        icon: category.icon,
        userId: category.userId,
        isLeaf: (childrenCountByParent.get(category._id) ?? 0) === 0,
      };
    });
  },
});
