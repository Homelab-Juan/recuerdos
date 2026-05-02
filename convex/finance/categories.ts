import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
  getScopedRows,
  getUserGroupIds,
  requireGroupMembership,
  type ScopeArgs,
} from "./scope";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("El nombre es obligatorio");
  }
  return name;
}

export type { FinanceCategoryData };

const FINANCE_TRACKER_TYPES = {
  category: "finance_category",
} as const;

const CATEGORY_TYPES = ["income", "expense", "saving", "loan"] as const;
const CATEGORY_TYPE_SET = new Set<string>(CATEGORY_TYPES);
const MAX_SCOPED_QUERY_ROWS = 300;

type FinanceCategoryData = {
  name: string;
  type: (typeof CATEGORY_TYPES)[number];
  parentId?: Id<"trackerItems">;
  color?: string;
  icon?: string;
};

type FinanceScope = "personal" | "group" | "all";

async function ensureTrackerByType(
  ctx: any,
  userId: Id<"users">,
  type: string,
  name: string,
): Promise<Doc<"userTrackers">> {
  const existing = await getTrackerByType(ctx, userId, type);
  if (existing) return existing;

  const now = Date.now();
  const trackerId = await ctx.db.insert("userTrackers", {
    userId,
    type,
    name,
    enabled: true,
    sortOrder: 0,
    config: { currency: "EUR" },
    lastEventAt: undefined,
    archivedAt: undefined,
  });
  const created = await ctx.db.get(trackerId);
  if (!created) {
    throw new Error("No se pudo crear el tracker financiero");
  }

  await ctx.db.patch(trackerId, {
    lastEventAt: created.lastEventAt,
    archivedAt: created.archivedAt,
    config: { ...created.config, initializedAt: now },
  });

  const patched = await ctx.db.get(trackerId);
  if (!patched) throw new Error("No se pudo inicializar el tracker financiero");
  return patched;
}

async function getTrackerByType(
  ctx: any,
  userId: Id<"users">,
  type: string,
): Promise<Doc<"userTrackers"> | null> {
  return await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q: any) => q.eq("userId", userId).eq("type", type))
    .unique();
}

async function requireOwnedItem(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  itemId: Id<"trackerItems">,
  expectedType?: string,
): Promise<Doc<"trackerItems">> {
  const item = await ctx.db.get(itemId);
  if (!item || item.deletedAt) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(item, userId, userGroupIds);
  if (expectedType && item.trackerType !== expectedType) {
    throw new Error("Tipo de elemento invalido");
  }
  return item;
}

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

export function readCategoryData(item: Doc<"trackerItems">): FinanceCategoryData {
  return item.attributes as FinanceCategoryData;
}

export async function getFinanceCategories(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"trackerItems">[]> {
  const categories = await getScopedRows<Doc<"trackerItems">>(
    ctx,
    userId,
    userGroupIds,
    scopeArgs,
    () =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_user_tracker_type", (q: any) =>
          q.eq("userId", userId).eq("trackerType", FINANCE_TRACKER_TYPES.category),
        )
        .take(MAX_SCOPED_QUERY_ROWS),
    (groupId: Id<"finance_groups">) =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_group_tracker_type", (q: any) =>
          q.eq("groupId", groupId).eq("trackerType", FINANCE_TRACKER_TYPES.category),
        )
        .take(MAX_SCOPED_QUERY_ROWS),
  );

  return categories.filter((item: Doc<"trackerItems">) => !item.deletedAt);
}

export const createCategory = mutation({
  args: {
    name: v.string(),
    type: v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan")),
    groupId: v.optional(v.id("finance_groups")),
    parentId: v.optional(v.id("trackerItems")),
    color: v.optional(v.string()),
    icon: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!CATEGORY_TYPE_SET.has(args.type)) throw new Error("Tipo de categoria invalido");

    if (args.parentId) {
      const parent = await requireOwnedItem(ctx, userId, userGroupIds, args.parentId, FINANCE_TRACKER_TYPES.category);
      assertSameScope("La categoria padre", args.groupId, parent.groupId);
      const parentData = readCategoryData(parent);
      if (parentData.type !== args.type) {
        throw new Error("La categoria hija debe tener el mismo tipo que el padre");
      }
    }

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.category, "Finance Categories");
    const now = Date.now();

    const data: FinanceCategoryData = {
      name: normalizeName(args.name),
      type: args.type,
      ...(args.parentId ? { parentId: args.parentId } : {}),
      ...(args.color?.trim() ? { color: args.color.trim() } : {}),
      ...(args.icon?.trim() ? { icon: args.icon.trim() } : {}),
    };

    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: tracker._id,
      trackerType: FINANCE_TRACKER_TYPES.category,
      parentId: args.parentId,
      name: data.name,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const updateCategory = mutation({
  args: {
    categoryId: v.id("trackerItems"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.optional(v.string()),
    type: v.optional(v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan"))),
    parentId: v.optional(v.union(v.id("trackerItems"), v.null())),
    color: v.optional(v.union(v.string(), v.null())),
    icon: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const category = await requireOwnedItem(ctx, userId, userGroupIds, args.categoryId, FINANCE_TRACKER_TYPES.category);
    if (args.groupId !== undefined && args.groupId !== category.groupId) {
      throw new Error("No se permite mover categorias entre scopes");
    }
    const current = readCategoryData(category);
    const nextType = args.type ?? current.type;

    if (args.type !== undefined && args.type !== current.type) {
      const txDocs = category.groupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_tracker_time", (q: any) =>
              q.eq("groupId", category.groupId).eq("trackerType", FINANCE_TRACKER_TYPES.category),
            )
            .take(MAX_SCOPED_QUERY_ROWS)
        : (() => {
            return getTrackerByType(ctx, userId, "finance_transaction").then(async (txTracker: any) => {
              if (!txTracker) return [] as Doc<"trackerEvents">[];
              return await ctx.db
                .query("trackerEvents")
                .withIndex("by_user_tracker_time", (q: any) => q.eq("userId", userId).eq("trackerId", txTracker._id))
                .take(MAX_SCOPED_QUERY_ROWS);
            });
          })();

      for (const tx of await txDocs) {
        if (tx.deletedAt) continue;
        if (tx.categoryId === args.categoryId) {
          throw new Error("Cannot change category type while transactions are assigned to it");
        }
      }
    }

    let nextParentId: Id<"trackerItems"> | undefined = category.parentId;
    if (args.parentId !== undefined) {
      if (args.parentId === null) {
        nextParentId = undefined;
      } else {
        if (args.parentId === category._id) {
          throw new Error("Una categoria no puede ser su propio padre");
        }
        const parent = await requireOwnedItem(ctx, userId, userGroupIds, args.parentId, FINANCE_TRACKER_TYPES.category);
        assertSameScope("La categoria padre", category.groupId, parent.groupId);
        const parentData = readCategoryData(parent);
        if (parentData.type !== nextType) {
          throw new Error("La categoria hija debe tener el mismo tipo que el padre");
        }
        nextParentId = args.parentId;
      }
    }

    const data: FinanceCategoryData = {
      ...current,
      ...(args.name !== undefined ? { name: normalizeName(args.name) } : {}),
      type: nextType,
      ...(nextParentId ? { parentId: nextParentId } : {}),
      ...(args.color === undefined ? (current.color ? { color: current.color } : {}) : args.color ? { color: args.color } : {}),
      ...(args.icon === undefined ? (current.icon ? { icon: current.icon } : {}) : args.icon ? { icon: args.icon } : {}),
    };

    await ctx.db.patch(category._id, {
      name: data.name,
      parentId: nextParentId,
      attributes: data,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const listCategories = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };
    const categories = await getFinanceCategories(ctx, userId, userGroupIds, scopeArgs);
    const childrenCountByParent = new Map<Id<"trackerItems">, number>();

    for (const category of categories) {
      if (!category.parentId) continue;
      const current = childrenCountByParent.get(category.parentId) ?? 0;
      childrenCountByParent.set(category.parentId, current + 1);
    }

    return categories.map((category) => {
      const data = readCategoryData(category);
      return {
        id: category._id,
        name: data.name,
        type: data.type,
        groupId: category.groupId,
        parentId: category.parentId,
        color: data.color,
        icon: data.icon,
        isLeaf: (childrenCountByParent.get(category._id) ?? 0) === 0,
      };
    });
  },
});
