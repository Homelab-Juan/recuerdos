import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { ensureDayKey } from "../shared/dateUtils";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots } from "./sharedVisibility";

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
  categoryId: Id<"finance_categories">;
  amount: number;
  frequency: (typeof PLAN_FREQUENCIES)[number];
  month?: number;
  startDate: string;
  endDate?: string;
  proration: (typeof PLAN_PRORATION)[number];
  variability: "fixed" | "variable";
};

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
  if (!category || category.isDeleted) throw new Error("Elemento no encontrado");
  assertUserHasAccess(category, userId, userGroupIds);
  return category;
}

async function isLeafCategory(
  ctx: QueryCtx | MutationCtx,
  category: Doc<"finance_categories">,
  categoryId: Id<"finance_categories">,
): Promise<boolean> {
  const children = category.groupId
    ? await ctx.db
        .query("finance_categories")
        .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", category.groupId).eq("isDeleted", false))
        .take(MAX_SCOPED_QUERY_ROWS)
    : await ctx.db
        .query("finance_categories")
        .withIndex("by_userId_isDeleted", (q) => q.eq("userId", category.userId).eq("isDeleted", false))
        .take(MAX_SCOPED_QUERY_ROWS);

  return children.some((child) => child.parentId === categoryId) === false;
}

async function ensureCategoryLeaf(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories">> {
  const category = await requireOwnedCategory(ctx, userId, userGroupIds, categoryId);
  const leaf = await isLeafCategory(ctx, category, categoryId);
  if (!leaf) throw new Error("Solo se pueden usar categorias hoja en transacciones");
  return category;
}

export function readPlanData(item: Doc<"finance_plans">): FinancePlanData {
  return {
    type: item.type,
    categoryId: item.categoryId,
    amount: item.amount,
    frequency: item.frequency,
    ...(typeof item.month === "number" ? { month: item.month } : {}),
    startDate: item.startDate,
    ...(item.endDate ? { endDate: item.endDate } : {}),
    proration: item.proration,
    variability: item.variability,
  };
}

export async function getFinancePlans(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_plans">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return collectSharedDocs(snapshots, (snapshot) => snapshot.plans);
  }

  if (normalizedScope.scope === "personal") {
    return await ctx.db
      .query("finance_plans")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS);
  }

  if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    return await ctx.db
      .query("finance_plans")
      .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS);
  }

  const [personalRows, groupedRows] = await Promise.all([
    ctx.db
      .query("finance_plans")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .take(MAX_SCOPED_QUERY_ROWS),
    Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("finance_plans")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
      ),
    ),
  ]);

  return [...personalRows, ...groupedRows.flat()];
}

export const createPlanEntry = mutation({
  args: {
    type: v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan_payment")),
    groupId: v.optional(v.id("finance_groups")),
    categoryId: v.id("finance_categories"),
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
    if (category.type === "loan" && args.type !== "loan_payment") {
      throw new Error("Categorias de prestamo solo admiten planes de pago");
    }

    const now = Date.now();
    const id = await ctx.db.insert("finance_plans", {
      userId,
      groupId: args.groupId,
      categoryId: args.categoryId,
      amount: args.amount,
      frequency: args.frequency,
      ...(args.frequency === "yearly" ? { month: args.month } : {}),
      startDate: args.startDate,
      ...(args.endDate ? { endDate: args.endDate } : {}),
      type: args.type,
      proration: args.proration ?? "none",
      variability: args.variability,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const listPlanEntries = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);

    const plans = await getFinancePlans(ctx, userId, userGroupIds, {
      scope: args.scope,
      groupId: args.groupId,
    });

    return plans.map((plan) => ({
      id: plan._id,
      type: plan.type,
      categoryId: plan.categoryId,
      amount: plan.amount,
      frequency: plan.frequency,
      ...(typeof plan.month === "number" ? { month: plan.month } : {}),
      startDate: plan.startDate,
      ...(plan.endDate ? { endDate: plan.endDate } : {}),
      proration: plan.proration,
      variability: plan.variability,
      kind: plan.type === "loan_payment" ? "loan" : plan.type === "saving" ? "saving" : undefined,
      isRecurring: plan.frequency !== "custom",
    }));
  },
});
