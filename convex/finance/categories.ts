import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { loadSharedCategorySnapshots, loadSharedFinanceSnapshots } from "./sharedVisibility";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("El nombre es obligatorio");
  }
  return name;
}

export type FinanceCategoryData = {
  name: string;
  type: "income" | "expense" | "saving" | "loan" | "investment";
  parentId?: Id<"finance_categories">;
  color?: string;
  icon?: string;
  monthlyBudget?: number;
};

const CATEGORY_TYPES = ["income", "expense", "saving", "loan", "investment"] as const;
const CATEGORY_TYPE_SET = new Set<string>(CATEGORY_TYPES);
const MAX_SCOPED_QUERY_ROWS = 300;

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new Error("Elemento no encontrado");
}

function assertSameScope(
  entityLabel: string,
  expectedGroupId: Id<"finance_groups"> | undefined,
  actualGroupId: Id<"finance_groups"> | undefined,
): void {
  if (expectedGroupId === actualGroupId) return;
  throw new Error(`${entityLabel} debe pertenecer al mismo scope`);
}

async function requireOwnedCategory(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await ctx.db.get(categoryId);
  if (!category || category.isDeleted) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(category, userId, userGroupIds);
  return category;
}

export function readCategoryData(item: Doc<"finance_categories">): FinanceCategoryData {
  return {
    name: item.name,
    type: item.type,
    ...(item.parentId ? { parentId: item.parentId } : {}),
    ...(item.color ? { color: item.color } : {}),
    ...(item.icon ? { icon: item.icon } : {}),
    ...(item.monthlyBudget !== undefined ? { monthlyBudget: item.monthlyBudget } : {}),
  };
}

export async function getFinanceCategories(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_categories">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const accountSnapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    const categorySnapshots = await loadSharedCategorySnapshots(ctx, userId, normalizedScope);
    const accountCategories = accountSnapshots.flatMap((s) => s.categories ?? []);
    const sharedCategories = categorySnapshots.flatMap((s) => s.categories ?? []);
    return [...accountCategories, ...sharedCategories];
  }

  const [accountSnapshots, categorySnapshots, ownedRows] = await Promise.all([
    loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    loadSharedCategorySnapshots(ctx, userId, normalizedScope),
    (async () => {
      if (normalizedScope.scope === "personal") {
        return await ctx.db
          .query("finance_categories")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      if (normalizedScope.scope === "group") {
        await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
        return await ctx.db
          .query("finance_categories")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      const [personalRows, groupedRows] = await Promise.all([
        ctx.db
          .query("finance_categories")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
        Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("finance_categories")
              .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        ),
      ]);

      return [...personalRows, ...groupedRows.flat()];
    })(),
  ]);

  const accountCategories = accountSnapshots.flatMap((s) => s.categories ?? []);
  const sharedCategories = categorySnapshots.flatMap((s) => s.categories ?? []);
  const seen = new Set<string>();
  return [...ownedRows, ...accountCategories, ...sharedCategories].filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

export const createCategory = mutation({
  args: {
    name: v.string(),
    type: v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan"), v.literal("investment")),
    groupId: v.optional(v.id("finance_groups")),
    parentId: v.optional(v.id("finance_categories")),
    color: v.optional(v.string()),
    icon: v.optional(v.string()),
    monthlyBudget: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!CATEGORY_TYPE_SET.has(args.type)) throw new Error("Tipo de categoria invalido");

    if (args.parentId) {
      const parent = await requireOwnedCategory(ctx, userId, userGroupIds, args.parentId);
      assertSameScope("La categoria padre", args.groupId, parent.groupId);
      if (parent.type !== args.type) {
        throw new Error("La categoria hija debe tener el mismo tipo que el padre");
      }
    }

    const now = Date.now();

    const id = await ctx.db.insert("finance_categories", {
      userId,
      groupId: args.groupId,
      name: normalizeName(args.name),
      type: args.type,
      ...(args.parentId ? { parentId: args.parentId } : {}),
      ...(args.color?.trim() ? { color: args.color.trim() } : {}),
      ...(args.icon?.trim() ? { icon: args.icon.trim() } : {}),
      ...(args.monthlyBudget !== undefined ? { monthlyBudget: args.monthlyBudget } : {}),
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
    type: v.optional(v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan"), v.literal("investment"))),
    parentId: v.optional(v.union(v.id("finance_categories"), v.null())),
    color: v.optional(v.union(v.string(), v.null())),
    icon: v.optional(v.union(v.string(), v.null())),
    monthlyBudget: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const category = await requireOwnedCategory(ctx, userId, userGroupIds, args.categoryId);
    if (args.groupId !== undefined && args.groupId !== category.groupId) {
      throw new Error("No se permite mover categorias entre scopes");
    }
    const nextType = args.type ?? category.type;

    let nextParentId: Id<"finance_categories"> | undefined = category.parentId;
    if (args.parentId !== undefined) {
      if (args.parentId === null) {
        nextParentId = undefined;
      } else {
        if (args.parentId === category._id) {
          throw new Error("Una categoria no puede ser su propio padre");
        }
        const parent = await requireOwnedCategory(ctx, userId, userGroupIds, args.parentId);
        assertSameScope("La categoria padre", category.groupId, parent.groupId);
        if (parent.type !== nextType) {
          throw new Error("La categoria hija debe tener el mismo tipo que el padre");
        }
        nextParentId = args.parentId;
      }
    }

    await ctx.db.patch(category._id, {
      name: args.name !== undefined ? normalizeName(args.name) : category.name,
      type: nextType,
      parentId: nextParentId,
      ...(args.color === undefined ? {} : args.color ? { color: args.color } : { color: undefined }),
      ...(args.icon === undefined ? {} : args.icon ? { icon: args.icon } : { icon: undefined }),
      ...(args.monthlyBudget !== undefined ? { monthlyBudget: args.monthlyBudget ?? undefined } : {}),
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
    const category = await requireOwnedCategory(ctx, userId, userGroupIds, args.categoryId);

    const children = await ctx.db
      .query("finance_categories")
      .withIndex("by_parentId", (q) => q.eq("parentId", args.categoryId))
      .filter((q) => q.eq(q.field("isDeleted"), false))
      .collect();

    if (children.length > 0) {
      throw new Error("No se puede eliminar una categoría con subcategorías. Elimina primero las subcategorías.");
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
      if (!category.parentId) continue;
      const current = childrenCountByParent.get(category.parentId) ?? 0;
      childrenCountByParent.set(category.parentId, current + 1);
    }

    return categories.map((category) => {
      return {
        id: category._id,
        name: category.name,
        type: category.type,
        groupId: category.groupId,
        parentId: category.parentId,
        color: category.color,
        icon: category.icon,
        monthlyBudget: category.monthlyBudget,
        isLeaf: (childrenCountByParent.get(category._id) ?? 0) === 0,
      };
    });
  },
});

export const setCategoryBudget = mutation({
  args: {
    categoryId: v.id("finance_categories"),
    monthlyBudget: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    await requireOwnedCategory(ctx, userId, userGroupIds, args.categoryId);
    await ctx.db.patch(args.categoryId, {
      monthlyBudget: args.monthlyBudget,
      updatedAt: Date.now(),
    });
    return { id: args.categoryId };
  },
});
