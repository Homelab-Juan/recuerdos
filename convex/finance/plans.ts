import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
  getScopedRows,
  requireGroupMembership,
  type ScopeArgs,
} from "./scope";
import { ensureDayKey } from "../shared/dateUtils";

const FINANCE_TRACKER_TYPES = {
  plan: "finance_plan",
  category: "finance_category",
} as const;

const PLAN_TYPES = ["income", "expense", "saving", "loan_payment"] as const;
const PLAN_FREQUENCIES = ["monthly", "yearly", "custom"] as const;
const PLAN_VARIABILITY = ["fixed", "variable"] as const;
const PLAN_PRORATION = ["none", "monthly"] as const;
const PLAN_TYPE_SET = new Set<string>(PLAN_TYPES);
const PLAN_FREQUENCY_SET = new Set<string>(PLAN_FREQUENCIES);
const PLAN_VARIABILITY_SET = new Set<string>(PLAN_VARIABILITY);
const PLAN_PRORATION_SET = new Set<string>(PLAN_PRORATION);
const MAX_SCOPED_QUERY_ROWS = 300;

export type FinancePlanData = {
  type: (typeof PLAN_TYPES)[number];
  categoryId: Id<"trackerItems">;
  amount: number;
  frequency: (typeof PLAN_FREQUENCIES)[number];
  month?: number;
  startDate: string;
  endDate?: string;
  proration: (typeof PLAN_PRORATION)[number];
  variability: "fixed" | "variable";
};

type FinanceCategoryData = {
  name: string;
  type: string;
  parentId?: Id<"trackerItems">;
  color?: string;
  icon?: string;
};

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

async function getUserGroupIds(
  ctx: any,
  userId: Id<"users">,
): Promise<Id<"finance_groups">[]> {
  const [owned, membershipRows] = await Promise.all([
    ctx.db
      .query("finance_groups")
      .withIndex("by_owner", (q: any) => q.eq("ownerId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
    ctx.db
      .query("finance_group_members")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
  ]);

  const ids = new Set<Id<"finance_groups">>();
  for (const g of owned) ids.add(g._id);
  for (const row of membershipRows) ids.add(row.groupId);
  return Array.from(ids);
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

function readCategoryData(item: Doc<"trackerItems">): FinanceCategoryData {
  return item.attributes as FinanceCategoryData;
}

async function isLeafCategory(
  ctx: any,
  category: Doc<"trackerItems">,
  categoryId: Id<"trackerItems">,
): Promise<boolean> {
  const children = category.groupId
    ? await ctx.db
        .query("trackerItems")
        .withIndex("by_group_parent", (q: any) => q.eq("groupId", category.groupId).eq("parentId", categoryId))
        .take(1)
    : await ctx.db
        .query("trackerItems")
        .withIndex("by_user_parent", (q: any) => q.eq("userId", category.userId).eq("parentId", categoryId))
        .take(1);

  return children.filter((child: Doc<"trackerItems">) => !child.deletedAt && child.trackerType === FINANCE_TRACKER_TYPES.category).length === 0;
}

async function ensureCategoryLeaf(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"trackerItems">,
): Promise<Doc<"trackerItems">> {
  const category = await requireOwnedItem(ctx, userId, userGroupIds, categoryId, FINANCE_TRACKER_TYPES.category);
  const leaf = await isLeafCategory(ctx, category, categoryId);
  if (!leaf) {
    throw new Error("Solo se pueden usar categorias hoja en transacciones");
  }
  return category;
}

export function readPlanData(item: Doc<"trackerItems">): FinancePlanData {
  return item.attributes as FinancePlanData;
}

async function listScopedTrackerItems(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  trackerType: string,
  scopeArgs: ScopeArgs,
): Promise<Doc<"trackerItems">[]> {
  const rows = await getScopedRows(
    ctx,
    userId,
    userGroupIds,
    scopeArgs,
    () =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_user_tracker_type", (q: any) => q.eq("userId", userId).eq("trackerType", trackerType))
        .take(MAX_SCOPED_QUERY_ROWS)
        .then((items: Doc<"trackerItems">[]) => items.filter((row: Doc<"trackerItems">) => !row.groupId)),
    (groupId: Id<"finance_groups">) =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_group_tracker_type", (q: any) => q.eq("groupId", groupId).eq("trackerType", trackerType))
        .take(MAX_SCOPED_QUERY_ROWS),
  );

  return rows as Doc<"trackerItems">[];
}

export const createPlanEntry = mutation({
  args: {
    type: v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan_payment")),
    groupId: v.optional(v.id("finance_groups")),
    categoryId: v.id("trackerItems"),
    amount: v.number(),
    frequency: v.union(v.literal("monthly"), v.literal("yearly"), v.literal("custom")),
    month: v.optional(v.number()),
    startDate: v.string(),
    endDate: v.optional(v.string()),
    proration: v.optional(v.union(v.literal("none"), v.literal("monthly"))),
    variability: v.union(v.literal("fixed"), v.literal("variable")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }

    if (!PLAN_TYPE_SET.has(args.type)) throw new Error("Tipo de plan invalido");
    if (!PLAN_FREQUENCY_SET.has(args.frequency)) throw new Error("Frecuencia invalida");
    if (!PLAN_VARIABILITY_SET.has(args.variability)) throw new Error("Variabilidad invalida");
    if (args.proration !== undefined && !PLAN_PRORATION_SET.has(args.proration)) {
      throw new Error("Prorrateo invalido");
    }
    if (!(args.amount > 0)) throw new Error("El importe del plan debe ser positivo");

    if (args.frequency === "yearly") {
      if (typeof args.month !== "number" || args.month < 1 || args.month > 12) {
        throw new Error("El campo month es obligatorio para planes anuales");
      }
    }

    ensureDayKey(args.startDate);

    const category = await ensureCategoryLeaf(ctx, userId, userGroupIds, args.categoryId);
    assertSameScope("La categoria del plan", args.groupId, category.groupId);
    const categoryData = readCategoryData(category);
    if (categoryData.type === "loan" && args.type !== "loan_payment") {
      throw new Error("Categorias de prestamo solo admiten planes de pago");
    }

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.plan, "Finance Planning");
    const now = Date.now();

    const data: FinancePlanData = {
      type: args.type,
      categoryId: args.categoryId,
      amount: args.amount,
      frequency: args.frequency,
      ...(args.frequency === "yearly" ? { month: args.month } : {}),
      startDate: args.startDate,
      ...(args.endDate ? { endDate: args.endDate } : {}),
      proration: args.proration ?? "none",
      variability: args.variability,
    };

    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: tracker._id,
      trackerType: FINANCE_TRACKER_TYPES.plan,
      parentId: undefined,
      name: `${args.type}:${args.categoryId}`,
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

export const listPlanEntries = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);

    const plans = await listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.plan, {
      scope: args.scope as any,
      groupId: args.groupId,
    });

    return plans
      .filter((plan) => !plan.deletedAt)
      .map((plan) => ({
        id: plan._id,
        ...readPlanData(plan),
      }));
  },
});
