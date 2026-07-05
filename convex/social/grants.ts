import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import {
    FINANCE_SHARE_BUDGET_ENTITY_TYPE,
    FINANCE_SHARE_CATEGORY_ENTITY_TYPE,
    FINANCE_SHARE_DOMAIN_ID,
    FINANCE_SHARE_ROOT_ENTITY_TYPE,
    FINANCE_SHARE_STORE_ENTITY_TYPE,
} from "../finance/shareTraversal";
import { entityRootValidator } from "../shared/social";

const LOOKUP_LIMIT = 200;

export interface FinanceGrantListItem {
  grantId: Id<"social_share_grants">;
  ownerId: Id<"users">;
  granterId: Id<"users">;
  granteeId: Id<"users">;
  root: {
    domainId: string;
    entityType: string;
    entityId: string;
  };
  isActive: true;
  grantedAt: number;
}

function isFinanceAccountRoot(root: {
  domainId: string;
  entityType: string;
  entityId: string;
}): boolean {
  return (
    root.domainId === FINANCE_SHARE_DOMAIN_ID &&
    root.entityType === FINANCE_SHARE_ROOT_ENTITY_TYPE
  );
}

function isFinanceCategoryRoot(root: {
  domainId: string;
  entityType: string;
  entityId: string;
}): boolean {
  return (
    root.domainId === FINANCE_SHARE_DOMAIN_ID &&
    root.entityType === FINANCE_SHARE_CATEGORY_ENTITY_TYPE
  );
}

function isFinanceStoreRoot(root: {
  domainId: string;
  entityType: string;
  entityId: string;
}): boolean {
  return (
    root.domainId === FINANCE_SHARE_DOMAIN_ID &&
    root.entityType === FINANCE_SHARE_STORE_ENTITY_TYPE
  );
}

function isFinanceBudgetRoot(root: {
  domainId: string;
  entityType: string;
  entityId: string;
}): boolean {
  return (
    root.domainId === FINANCE_SHARE_DOMAIN_ID &&
    root.entityType === FINANCE_SHARE_BUDGET_ENTITY_TYPE
  );
}

function isFinanceGrantRoot(root: {
  domainId: string;
  entityType: string;
  entityId: string;
}): boolean {
  return isFinanceAccountRoot(root) || isFinanceBudgetRoot(root) || isFinanceCategoryRoot(root) || isFinanceStoreRoot(root);
}

async function requireCurrentUser(ctx: QueryCtx | MutationCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new ConvexError({ code: "unauthenticated" });
  }

  return userId;
}

async function loadFinanceAccount(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"finance_accounts">,
): Promise<Doc<"finance_accounts"> | null> {
  return await ctx.db.get(accountId);
}

async function loadFinanceCategory(
  ctx: QueryCtx | MutationCtx,
  categoryId: Id<"finance_categories">,
): Promise<Doc<"finance_categories"> | null> {
  return await ctx.db.get(categoryId);
}

async function loadFinanceStore(
  ctx: QueryCtx | MutationCtx,
  storeId: Id<"finance_stores">,
): Promise<Doc<"finance_stores"> | null> {
  return await ctx.db.get(storeId);
}

async function loadFinanceBudget(
  ctx: QueryCtx | MutationCtx,
  budgetId: Id<"finance_budgets">,
): Promise<Doc<"finance_budgets"> | null> {
  return await ctx.db.get(budgetId);
}

async function loadMatchingGrantRows(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
  granteeId: Id<"users">,
): Promise<Doc<"social_share_grants">[]> {
  return await ctx.db
    .query("social_share_grants")
    .withIndex("by_granter_grantee_domain", (q: any) =>
      q.eq("granterId", ownerId)
        .eq("granteeId", granteeId)
        .eq("root.domainId", FINANCE_SHARE_DOMAIN_ID),
    )
    .take(LOOKUP_LIMIT);
}

export async function loadOwnerGrantRows(
  ctx: QueryCtx | MutationCtx,
  ownerId: Id<"users">,
): Promise<Doc<"social_share_grants">[]> {
  return await ctx.db
    .query("social_share_grants")
    .withIndex("by_granter_grantee_domain", (q: any) => q.eq("granterId", ownerId))
    .take(LOOKUP_LIMIT);
}

function serializeGrant(grant: Doc<"social_share_grants">): FinanceGrantListItem {
  return {
    grantId: grant._id,
    ownerId: grant.ownerId,
    granterId: grant.granterId,
    granteeId: grant.granteeId,
    root: grant.root,
    isActive: true,
    grantedAt: grant.grantedAt,
  };
}

function sortByGrantRecency(
  left: { grantedAt: number; grantId: Id<"social_share_grants"> },
  right: { grantedAt: number; grantId: Id<"social_share_grants"> },
) {
  if (left.grantedAt !== right.grantedAt) {
    return right.grantedAt - left.grantedAt;
  }

  return left.grantId < right.grantId ? -1 : left.grantId > right.grantId ? 1 : 0;
}

export const createFinanceGrant = mutation({
  args: {
    granteeId: v.id("users"),
    root: entityRootValidator,
  },
  handler: async (ctx, args) => {
    const ownerId = await requireCurrentUser(ctx);

    if (!isFinanceGrantRoot(args.root)) {
      throw new ConvexError({ code: "social_grant_invalid_target" });
    }

    if (args.granteeId === ownerId) {
      throw new ConvexError({ code: "social_grant_self" });
    }

    if (isFinanceAccountRoot(args.root)) {
      const accountId = args.root.entityId as Id<"finance_accounts">;
      const account = await loadFinanceAccount(ctx, accountId);
      if (!account || account.userId !== ownerId) {
        throw new ConvexError({ code: "no_access" });
      }
    } else if (isFinanceCategoryRoot(args.root)) {
      const categoryId = args.root.entityId as Id<"finance_categories">;
      const category = await loadFinanceCategory(ctx, categoryId);
      if (!category || category.userId !== ownerId) {
        throw new ConvexError({ code: "no_access" });
      }
    } else if (isFinanceStoreRoot(args.root)) {
      const storeId = args.root.entityId as Id<"finance_stores">;
      const store = await loadFinanceStore(ctx, storeId);
      if (!store || store.userId !== ownerId) {
        throw new ConvexError({ code: "no_access" });
      }
    } else if (isFinanceBudgetRoot(args.root)) {
      const budgetId = args.root.entityId as Id<"finance_budgets">;
      const budget = await loadFinanceBudget(ctx, budgetId);
      if (!budget || budget.userId !== ownerId) {
        throw new ConvexError({ code: "no_access" });
      }
    }

    const matchingGrants = await loadMatchingGrantRows(ctx, ownerId, args.granteeId);
    const matchingRootGrants = matchingGrants.filter(
      (grant) =>
        grant.ownerId === ownerId &&
        grant.granterId === ownerId &&
        grant.granteeId === args.granteeId &&
        grant.root.domainId === args.root.domainId &&
        grant.root.entityType === args.root.entityType &&
        grant.root.entityId === args.root.entityId,
    );

    const activeGrants = matchingRootGrants.filter((grant) => grant.isActive);

    if (activeGrants.length > 1) {
      throw new Error("Duplicate active grant detected");
    }

    if (activeGrants.length === 1) {
      return {
        grantId: activeGrants[0]._id,
        created: false,
      };
    }

    const now = Date.now();
    const grantId = await ctx.db.insert("social_share_grants", {
      ownerId,
      granterId: ownerId,
      granteeId: args.granteeId,
      root: args.root,
      isActive: true,
      grantedAt: now,
    });

    return {
      grantId,
      created: true,
    };
  },
});

export const listGrantsForFinanceEntity = query({
  args: {
    root: entityRootValidator,
  },
  handler: async (ctx, args) => {
    const ownerId = await requireCurrentUser(ctx);

    if (!isFinanceGrantRoot(args.root)) {
      throw new ConvexError({ code: "social_grant_invalid_target" });
    }

    if (isFinanceAccountRoot(args.root)) {
      const accountId = args.root.entityId as Id<"finance_accounts">;
      const account = await loadFinanceAccount(ctx, accountId);
      if (!account || account.userId !== ownerId) {
        throw new ConvexError({ code: "no_access" });
      }
    } else if (isFinanceCategoryRoot(args.root)) {
      const categoryId = args.root.entityId as Id<"finance_categories">;
      const category = await loadFinanceCategory(ctx, categoryId);
      if (!category || category.userId !== ownerId) {
        throw new ConvexError({ code: "no_access" });
      }
    } else if (isFinanceStoreRoot(args.root)) {
      const storeId = args.root.entityId as Id<"finance_stores">;
      const store = await loadFinanceStore(ctx, storeId);
      if (!store || store.userId !== ownerId) {
        throw new ConvexError({ code: "no_access" });
      }
    } else if (isFinanceBudgetRoot(args.root)) {
      const budgetId = args.root.entityId as Id<"finance_budgets">;
      const budget = await loadFinanceBudget(ctx, budgetId);
      if (!budget || budget.userId !== ownerId) {
        throw new ConvexError({ code: "no_access" });
      }
    }

    const grants = await loadOwnerGrantRows(ctx, ownerId);
    return grants
      .filter((grant) =>
        grant.ownerId === ownerId &&
        grant.granterId === ownerId &&
        grant.isActive &&
        grant.root.domainId === args.root.domainId &&
        grant.root.entityType === args.root.entityType &&
        grant.root.entityId === args.root.entityId,
      )
      .map(serializeGrant)
      .sort(sortByGrantRecency);
  },
});

export const listGrantsCreatedByUser = query({
  args: {},
  handler: async (ctx) => {
    const ownerId = await requireCurrentUser(ctx);
    const grants = await loadOwnerGrantRows(ctx, ownerId);

    return grants
      .filter((grant) => grant.ownerId === ownerId && grant.granterId === ownerId && grant.isActive)
      .map(serializeGrant)
      .sort(sortByGrantRecency);
  },
});
