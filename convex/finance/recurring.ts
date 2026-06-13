import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots } from "./sharedVisibility";
import { listFinanceTransactionsInMonth } from "./transactionHelpers";

const RECURRING_KINDS = ["income", "expense"] as const;
const RECURRING_KIND_SET = new Set<string>(RECURRING_KINDS);
const MAX_SCOPED_QUERY_ROWS = 300;

export type FinanceRecurringData = {
  name: string;
  amount: number;
  kind: (typeof RECURRING_KINDS)[number];
  frequency: "monthly";
  dayOfMonth: number;
  hour: number | undefined;
  accountId: Id<"finance_accounts">;
  categoryId: Id<"finance_categories">;
  loanId?: Id<"finance_loans">;
  groupId?: Id<"finance_groups">;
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

async function requireOwnedRecurring(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  recurringId: Id<"finance_recurring">,
): Promise<Doc<"finance_recurring">> {
  const recurring = await ctx.db.get(recurringId);
  if (!recurring || recurring.isDeleted) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(recurring, userId, userGroupIds);
  return recurring;
}

function readRecurringData(item: Doc<"finance_recurring">): FinanceRecurringData {
  return {
    name: item.name,
    amount: item.amount,
    kind: item.kind,
    frequency: item.frequency,
    dayOfMonth: item.dayOfMonth,
    hour: item.hour,
    accountId: item.accountId,
    categoryId: item.categoryId,
    ...(item.loanId ? { loanId: item.loanId } : {}),
    ...(item.groupId ? { groupId: item.groupId } : {}),
  };
}

export async function getFinanceRecurring(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_recurring">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return collectSharedDocs(snapshots, (snapshot) => snapshot.recurring ?? []);
  }

  const [sharedSnapshots, ownedRows] = await Promise.all([
    loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    (async () => {
      if (normalizedScope.scope === "personal") {
        return await ctx.db
          .query("finance_recurring")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      if (normalizedScope.scope === "group") {
        await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
        return await ctx.db
          .query("finance_recurring")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      const [personalRows, groupedRows] = await Promise.all([
        ctx.db
          .query("finance_recurring")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
        Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("finance_recurring")
              .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        ),
      ]);

      return [...personalRows, ...groupedRows.flat()];
    })(),
  ]);

  const sharedRecurring = collectSharedDocs(sharedSnapshots, (snapshot) => snapshot.recurring ?? []);
  const seen = new Set<string>();
  return [...ownedRows, ...sharedRecurring].filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

export const createRecurring = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.id("finance_accounts"),
    categoryId: v.id("finance_categories"),
    loanId: v.optional(v.id("finance_loans")),
    amount: v.number(),
    kind: v.union(v.literal("income"), v.literal("expense")),
    dayOfMonth: v.number(),
    hour: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!(args.amount > 0)) throw new Error("Importe invalido");
    if (args.dayOfMonth < 0 || args.dayOfMonth > 31) throw new Error("Dia del mes invalido");
    if (args.hour < 0 || args.hour > 23) throw new Error("Hora invalida");
    if (!RECURRING_KIND_SET.has(args.kind)) throw new Error("Tipo invalido");

    const now = Date.now();
    const id = await ctx.db.insert("finance_recurring", {
      userId,
      groupId: args.groupId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      loanId: args.loanId,
      name: args.name.trim(),
      amount: args.amount,
      kind: args.kind,
      frequency: "monthly",
      dayOfMonth: args.dayOfMonth,
      hour: args.hour,
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    if (args.kind === "expense") {
      const category = await ctx.db.get(args.categoryId);
      if (category && !category.isDeleted) {
        await ctx.db.patch(args.categoryId, {
          monthlyBudget: args.amount,
          updatedAt: now,
        });
      }
    }

    return { id };
  },
});

export const updateRecurring = mutation({
  args: {
    recurringId: v.id("finance_recurring"),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.optional(v.id("finance_accounts")),
    categoryId: v.optional(v.id("finance_categories")),
    name: v.optional(v.string()),
    amount: v.optional(v.number()),
    kind: v.optional(v.union(v.literal("income"), v.literal("expense"))),
    dayOfMonth: v.optional(v.number()),
    hour: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const recurring = await requireOwnedRecurring(ctx, userId, userGroupIds, args.recurringId);

    if (recurring.loanId) {
      throw new Error("No se puede editar un pago recurrente vinculado a un prestamo");
    }

    if (args.groupId !== undefined && args.groupId !== recurring.groupId) {
      throw new Error("No se permite mover entre scopes");
    }

    const nextName = args.name !== undefined ? args.name.trim() : recurring.name;
    const nextAmount = args.amount ?? recurring.amount;
    const nextKind = args.kind ?? recurring.kind;
    const nextDayOfMonth = args.dayOfMonth ?? recurring.dayOfMonth;
    const nextHour = args.hour ?? recurring.hour ?? 9;

    if (!(nextAmount > 0)) throw new Error("Importe invalido");
    if (nextDayOfMonth < 0 || nextDayOfMonth > 31) throw new Error("Dia del mes invalido");
    if (nextHour < 0 || nextHour > 23) throw new Error("Hora invalida");
    if (!RECURRING_KIND_SET.has(nextKind)) throw new Error("Tipo invalido");

    const now = Date.now();

    await ctx.db.patch(recurring._id, {
      groupId: args.groupId ?? recurring.groupId,
      accountId: args.accountId ?? recurring.accountId,
      categoryId: args.categoryId ?? recurring.categoryId,
      name: nextName,
      amount: nextAmount,
      kind: nextKind,
      dayOfMonth: nextDayOfMonth,
      hour: nextHour,
      isActive: args.isActive ?? recurring.isActive,
      updatedAt: now,
    });

    const finalCategoryId = args.categoryId ?? recurring.categoryId;
    if (recurring.kind === "expense" && nextKind !== "expense") {
      const category = await ctx.db.get(finalCategoryId);
      if (category && !category.isDeleted) {
        await ctx.db.patch(finalCategoryId, {
          monthlyBudget: undefined,
          updatedAt: now,
        });
      }
    } else if (nextKind === "expense") {
      const category = await ctx.db.get(finalCategoryId);
      if (category && !category.isDeleted) {
        await ctx.db.patch(finalCategoryId, {
          monthlyBudget: nextAmount,
          updatedAt: now,
        });
      }
    }

    return { ok: true };
  },
});

export const deleteRecurring = mutation({
  args: {
    recurringId: v.id("finance_recurring"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const recurring = await requireOwnedRecurring(ctx, userId, userGroupIds, args.recurringId);

    if (recurring.loanId) {
      throw new Error("No se puede eliminar un pago recurrente vinculado a un prestamo");
    }

    const now = Date.now();

    if (recurring.kind === "expense") {
      const category = await ctx.db.get(recurring.categoryId);
      if (category && !category.isDeleted) {
        await ctx.db.patch(recurring.categoryId, {
          monthlyBudget: undefined,
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(recurring._id, {
      isDeleted: true,
      updatedAt: now,
    });

    return { ok: true };
  },
});

export const listRecurring = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    monthKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope, groupId: args.groupId };

    const recurring = await getFinanceRecurring(ctx, userId, userGroupIds, scopeArgs);

    let recurringTxById: Map<Id<"finance_recurring">, number> | undefined;
    if (args.monthKey) {
      const transactions = await listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey);
      recurringTxById = new Map();
      for (const tx of transactions) {
        if (!tx.recurringId) continue;
        recurringTxById.set(tx.recurringId, (recurringTxById.get(tx.recurringId) ?? 0) + tx.amount);
      }
    }

    const rows = recurring
      .filter((r) => !r.isDeleted)
      .map((r) => {
        const data = readRecurringData(r);
        const actualAmount = recurringTxById?.get(r._id);
        return {
          recurringId: r._id,
          userId: r.userId,
          name: data.name,
          amount: data.amount,
          kind: data.kind,
          frequency: data.frequency,
          dayOfMonth: data.dayOfMonth,
          hour: data.hour,
          accountId: data.accountId,
          categoryId: data.categoryId,
          ...(data.loanId ? { loanId: data.loanId } : {}),
          ...(actualAmount !== undefined ? { actualAmount } : {}),
        };
      });

    return { recurring: rows };
  },
});
