import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { listGrantsForGrantee } from "../shared/sharing/grants";

// ── Finance access resolution ─────────────────────────────────────────
//
// The single source of truth for "what finance data can this user read?".
//
// Authorization is at the resource root (account / category / store /
// budget). Everything account-scoped (transactions, loans, recurring)
// cascades by `accountId`; a child doc (category / store) referenced by an
// authorized transaction is resolved by id for display without needing its
// own grant.
//
// `mode = "mine"` → only the user's own entities.
// `mode = "all"`  → own entities plus everything shared *to* the user.
//
// Owner and grantee both read through the SAME id sets with the SAME
// bounds, so visibility is symmetric by construction.

export const FINANCE_DOMAIN = "finance";

export type FinanceAccessMode = "mine" | "all";

export type FinanceResourceType = "account" | "category" | "store" | "budget";

export type FinanceAccess = {
  mode: FinanceAccessMode;
  userId: Id<"users">;
  /** Accounts the user may read (owned + shared). Drives tx/loan/recurring reads. */
  accountIds: Set<Id<"finance_accounts">>;
  /** Categories the user may manage (owned + directly shared). */
  categoryIds: Set<Id<"finance_categories">>;
  /** Stores the user may manage (owned + directly shared). */
  storeIds: Set<Id<"finance_stores">>;
  /** Budgets the user may read (owned + directly shared). */
  budgetIds: Set<Id<"finance_budgets">>;
  /** Owner of each accessible account (self for owned, granter for shared). */
  accountOwner: Map<Id<"finance_accounts">, Id<"users">>;
};

// Bounds each owned-entity scan. Matches the app's other scoped reads.
const MAX_OWNED_ROWS = 500;

function isFinanceResourceType(value: string): value is FinanceResourceType {
  return (
    value === "account" ||
    value === "category" ||
    value === "store" ||
    value === "budget"
  );
}

async function loadOwnedIds(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<{
  accounts: Doc<"finance_accounts">[];
  categories: Doc<"finance_categories">[];
  stores: Doc<"finance_stores">[];
  budgets: Doc<"finance_budgets">[];
}> {
  const [accounts, categories, stores, budgets] = await Promise.all([
    ctx.db
      .query("finance_accounts")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_OWNED_ROWS),
    ctx.db
      .query("finance_categories")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_OWNED_ROWS),
    ctx.db
      .query("finance_stores")
      .withIndex("by_userId_isDeleted", (q) =>
        q.eq("userId", userId).eq("isDeleted", false),
      )
      .take(MAX_OWNED_ROWS),
    ctx.db
      .query("finance_budgets")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_OWNED_ROWS),
  ]);
  return { accounts, categories, stores, budgets };
}

/**
 * Resolve the full set of finance entity ids a user may read.
 *
 * Call this ONCE per query and thread the result through every sub-read so
 * the grant lookup and owned-entity scans happen a single time.
 */
export async function resolveFinanceAccess(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  mode: FinanceAccessMode,
): Promise<FinanceAccess> {
  const owned = await loadOwnedIds(ctx, userId);

  const accountIds = new Set<Id<"finance_accounts">>();
  const categoryIds = new Set<Id<"finance_categories">>();
  const storeIds = new Set<Id<"finance_stores">>();
  const budgetIds = new Set<Id<"finance_budgets">>();
  const accountOwner = new Map<Id<"finance_accounts">, Id<"users">>();

  for (const account of owned.accounts) {
    accountIds.add(account._id);
    accountOwner.set(account._id, account.userId);
  }
  for (const category of owned.categories) categoryIds.add(category._id);
  for (const store of owned.stores) storeIds.add(store._id);
  for (const budget of owned.budgets) {
    if (!budget.isDeleted) budgetIds.add(budget._id);
  }

  if (mode === "all") {
    const grants = await listGrantsForGrantee(ctx, userId, FINANCE_DOMAIN);
    await Promise.all(
      grants.map(async (grant) => {
        if (!isFinanceResourceType(grant.resourceType)) return;
        await addGrantToAccess(ctx, grant, {
          accountIds,
          categoryIds,
          storeIds,
          budgetIds,
          accountOwner,
        });
      }),
    );
  }

  return { mode, userId, accountIds, categoryIds, storeIds, budgetIds, accountOwner };
}

async function addGrantToAccess(
  ctx: QueryCtx | MutationCtx,
  grant: Doc<"share_grants">,
  sets: {
    accountIds: Set<Id<"finance_accounts">>;
    categoryIds: Set<Id<"finance_categories">>;
    storeIds: Set<Id<"finance_stores">>;
    budgetIds: Set<Id<"finance_budgets">>;
    accountOwner: Map<Id<"finance_accounts">, Id<"users">>;
  },
): Promise<void> {
  const resourceType = grant.resourceType as FinanceResourceType;

  switch (resourceType) {
    case "account": {
      const id = grant.resourceId as Id<"finance_accounts">;
      const account = await ctx.db.get(id);
      if (!account || account.isDeleted || account.userId !== grant.ownerId) return;
      sets.accountIds.add(id);
      sets.accountOwner.set(id, account.userId);
      return;
    }
    case "category": {
      const id = grant.resourceId as Id<"finance_categories">;
      const category = await ctx.db.get(id);
      if (!category || category.isDeleted || category.userId !== grant.ownerId) return;
      sets.categoryIds.add(id);
      return;
    }
    case "store": {
      const id = grant.resourceId as Id<"finance_stores">;
      const store = await ctx.db.get(id);
      if (!store || store.isDeleted || store.userId !== grant.ownerId) return;
      sets.storeIds.add(id);
      return;
    }
    case "budget": {
      const id = grant.resourceId as Id<"finance_budgets">;
      const budget = await ctx.db.get(id);
      if (!budget || budget.isDeleted || budget.userId !== grant.ownerId) return;
      sets.budgetIds.add(id);
      return;
    }
  }
}

/** True if the user may write to (act as owner of) the given account. */
export function canAccessAccount(
  access: FinanceAccess,
  accountId: Id<"finance_accounts">,
): boolean {
  return access.accountIds.has(accountId);
}
