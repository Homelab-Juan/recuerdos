import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
    createAccessResolver,
    type AccessResolutionRequest,
    type AccessResolutionResult,
} from "../shared/social";
import { findBilateralGrants, findGroupGrants, isGroupMember } from "../social/grantLookups";
import { matchesScope, type ScopeArgs } from "./scope";
import { createFinanceDomainShareContract } from "./shareContract";
import {
    FINANCE_SHARE_BUDGET_ENTITY_TYPE,
    FINANCE_SHARE_CATEGORY_ENTITY_TYPE,
    FINANCE_SHARE_DOMAIN_ID,
    FINANCE_SHARE_ROOT_ENTITY_TYPE,
    FINANCE_SHARE_STORE_ENTITY_TYPE,
    flattenFinanceVisibleEntities,
    resolveFinanceVisibleEntities,
    type FinanceShareTraversalLookup,
} from "./shareTraversal";

const MAX_SHARED_GRANTS = 100;
const MAX_SCOPED_QUERY_ROWS = 300;

export type SharedFinanceSnapshot = {
  ownerId: Id<"users">;
  access: AccessResolutionResult;
  account: Doc<"finance_accounts"> | null;
  transactions: readonly Doc<"finance_transactions">[];
  categories: readonly Doc<"finance_categories">[];
  loans: readonly Doc<"finance_loans">[];
  recurring: readonly Doc<"finance_recurring">[];
  budgetRules: readonly Doc<"finance_budget_rules">[];
  goals: readonly Doc<"finance_goals">[];
  stores: readonly Doc<"finance_stores">[];
  budgets: readonly Doc<"finance_budgets">[];
};

type SharedCategorySnapshot = {
  ownerId: Id<"users">;
  access: AccessResolutionResult;
  categories: readonly Doc<"finance_categories">[];
};

function isFinanceAccountRoot(root: AccessResolutionRequest["root"]): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_ROOT_ENTITY_TYPE;
}

function isFinanceCategoryRoot(root: AccessResolutionRequest["root"]): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_CATEGORY_ENTITY_TYPE;
}

function isFinanceStoreRoot(root: AccessResolutionRequest["root"]): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_STORE_ENTITY_TYPE;
}

function isFinanceBudgetRoot(root: AccessResolutionRequest["root"]): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_BUDGET_ENTITY_TYPE;
}

function sortByVisibilityDate(
  left: Doc<"social_share_grants">,
  right: Doc<"social_share_grants">,
): number {
  if (left.grantedAt !== right.grantedAt) {
    return right.grantedAt - left.grantedAt;
  }

  return left._id < right._id ? -1 : left._id > right._id ? 1 : 0;
}

function dedupeById<T extends { _id: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  const deduped: T[] = [];

  for (const row of rows) {
    if (seen.has(row._id)) {
      continue;
    }

    seen.add(row._id);
    deduped.push(row);
  }

  return deduped;
}

function createAccessDependencies(ctx: QueryCtx) {
  return {
    findBilateralGrants: async (request: AccessResolutionRequest) => await findBilateralGrants(ctx, request),
    findGroupGrants: async (request: AccessResolutionRequest) => await findGroupGrants(ctx, request),
    isGroupMember: async (groupId: string, requesterId: Id<"users">) =>
      await isGroupMember(ctx, groupId as Id<"social_groups">, requesterId),
  };
}

export function createFinanceTraversalLookup(
  ctx: QueryCtx,
  account: Doc<"finance_accounts">,
): FinanceShareTraversalLookup {
  return {
    getAccount: async (accountId) => await ctx.db.get(accountId),
    getCategory: async (categoryId) => await ctx.db.get(categoryId),
    getStore: async (storeId) => await ctx.db.get(storeId),
    getBudget: async (budgetId) => await ctx.db.get(budgetId),
    listTransactionsByAccount: async (accountId, limit) => {
      if (accountId !== account._id) {
        return [];
      }

      const [ownedRows, groupedRows, accountRows] = await Promise.all([
        ctx.db
          .query("finance_transactions")
          .withIndex("by_user_account_time", (q) =>
            q.eq("userId", account.userId).eq("accountId", accountId),
          )
          .take(limit),
        account.groupId
          ? ctx.db
              .query("finance_transactions")
              .withIndex("by_group_account_time", (q) =>
                q.eq("groupId", account.groupId!).eq("accountId", accountId),
              )
              .take(limit)
          : Promise.resolve([] as Doc<"finance_transactions">[]),
        // Catch transactions on this account by other users (shared writes).
        // by_account_day index was designed for this — it reaches rows no
        // user/group index can (see schema.ts line 515-516).
        ctx.db
          .query("finance_transactions")
          .withIndex("by_account_day", (q) => q.eq("accountId", accountId))
          .take(limit),
      ]);

      return dedupeById([...ownedRows, ...groupedRows, ...accountRows]).slice(0, limit);
    },
    listCategoriesByIds: async (categoryIds, limit) =>
      await Promise.all(categoryIds.slice(0, limit).map((categoryId) => ctx.db.get(categoryId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_categories"> => row !== null),
      ),
    listCategoriesByParentId: async (parentId, limit) => {
      const parent = await ctx.db.get(parentId);
      if (!parent) return [];
      const allCats = await ctx.db
        .query("finance_categories")
        .withIndex("by_userId_isDeleted", (q) => q.eq("userId", parent.userId).eq("isDeleted", false))
        .take(MAX_SCOPED_QUERY_ROWS);
      return allCats.filter((c) => c.parentIds?.includes(parentId)).slice(0, limit);
    },
    listLoansByIds: async (loanIds, limit) =>
      await Promise.all(loanIds.slice(0, limit).map((loanId) => ctx.db.get(loanId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_loans"> => row !== null),
      ),
    listLoansByAccountId: async (accountId, limit) => {
      if (accountId !== account._id) {
        return [];
      }

      return await ctx.db
        .query("finance_loans")
        .withIndex("by_accountId_isDeleted", (q) =>
          q.eq("accountId", accountId).eq("isDeleted", false),
        )
        .take(limit);
    },
    listRecurringByAccountId: async (accountId, limit) => {
      if (accountId !== account._id) {
        return [];
      }

      return await ctx.db
        .query("finance_recurring")
        .withIndex("by_userId_accountId", (q) =>
          q.eq("userId", account.userId).eq("accountId", accountId),
        )
        .take(limit);
    },
    listBudgetRulesByCategoryIds: async (categoryIds, limit) => {
      const result: Doc<"finance_budget_rules">[] = [];
      if (categoryIds.length === 0) {
        // No categories provided — return all active rules for this
        // user so the traversal can discover their categories too.
        const rows = await ctx.db
          .query("finance_budget_rules")
          .withIndex("by_user_category", (q) =>
            q.eq("userId", account.userId),
          )
          .take(limit);
        for (const r of rows) {
          if (!r.isDeleted) result.push(r);
          if (result.length >= limit) return result;
        }
        return result;
      }
      const uniqueIds = Array.from(new Set(categoryIds));
      for (const cid of uniqueIds) {
        const rows = await ctx.db
          .query("finance_budget_rules")
          .withIndex("by_user_category", (q) =>
            q.eq("userId", account.userId).eq("categoryId", cid),
          )
          .take(limit);
        for (const r of rows) {
          if (!r.isDeleted) result.push(r);
          if (result.length >= limit) return result;
        }
      }
      return result;
    },
    listBudgetRulesByBudgetId: async (budgetId, limit) => {
      const rows = await ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetId))
        .take(limit);
      return rows;
    },
    listGoalsByIds: async (goalIds, limit) =>
      await Promise.all(goalIds.slice(0, limit).map((goalId) => ctx.db.get(goalId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_goals"> => row !== null),
      ),
    listStoresByIds: async (storeIds, limit) =>
      await Promise.all(storeIds.slice(0, limit).map((storeId) => ctx.db.get(storeId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_stores"> => row !== null),
      ),
  };
}

function createFinanceAccessResolver(ctx: QueryCtx) {
  return createAccessResolver(createAccessDependencies(ctx));
}

async function loadActiveShareGrantsForRequester(
  ctx: QueryCtx,
  requesterId: Id<"users">,
): Promise<Doc<"social_share_grants">[]> {
  const grants = await ctx.db
    .query("social_share_grants")
    .withIndex("by_grantee_domain", (q) =>
      q.eq("granteeId", requesterId).eq("root.domainId", FINANCE_SHARE_DOMAIN_ID),
    )
    .take(MAX_SHARED_GRANTS);

  return grants
    .filter((grant) => grant.isActive && !grant.revokedAt)
    .sort(sortByVisibilityDate);
}

export async function loadSharedCategorySnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
): Promise<SharedCategorySnapshot[]> {
  const resolver = createFinanceAccessResolver(ctx);
  const grants = await loadActiveShareGrantsForRequester(ctx, requesterId);
  const snapshots: SharedCategorySnapshot[] = [];
  const seenRoots = new Set<string>();

  for (const grant of grants) {
    if (!isFinanceCategoryRoot(grant.root)) continue;

    const categoryId = grant.root.entityId as Id<"finance_categories">;
    const category = await ctx.db.get(categoryId);
    if (!category || category.isDeleted || category.userId !== grant.ownerId) {
      continue;
    }

    if (scopeArgs.scope !== "shared" && !matchesScope(category.groupId, scopeArgs)) {
      continue;
    }

    const rootKey = `${grant.ownerId}:${grant.root.domainId}:${grant.root.entityType}:${grant.root.entityId}`;
    if (seenRoots.has(rootKey)) {
      continue;
    }
    seenRoots.add(rootKey);

    const categoryLookup = createCategoryTraversalLookup(ctx, category);

    const traversalResult = await resolveFinanceVisibleEntities(
      grant as any,
      requesterId,
      categoryLookup,
    );

    snapshots.push({
      ownerId: grant.ownerId,
      access: { allowed: true, reason: "bilateral-grant", requesterId, root: grant.root, visibleEntities: flattenFinanceVisibleEntities(traversalResult) } as any,
      categories: traversalResult.loadedDocs.categories,
    });
  }

  return snapshots;
}

export function createStoreRootTraversalLookup(
  ctx: QueryCtx,
  store: Doc<"finance_stores">,
): FinanceShareTraversalLookup {
  return {
    getAccount: async () => null,
    getCategory: async () => null,
    getStore: async (storeId) => {
      if (storeId !== store._id) return null;
      return store;
    },
    listTransactionsByAccount: async () => [],
    listCategoriesByIds: async () => [],
    listCategoriesByParentId: async () => [],
    listLoansByIds: async () => [],
    listLoansByAccountId: async () => [],
    listRecurringByAccountId: async () => [],
    listBudgetRulesByCategoryIds: async () => [],
    listGoalsByIds: async () => [],
    listStoresByIds: async (storeIds, limit) =>
      await Promise.all(storeIds.slice(0, limit).map((storeId) => ctx.db.get(storeId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_stores"> => row !== null),
      ),
  };
}

/**
 * Lookup for budget-root share cascades. Resolves getBudget and
 * listBudgetRulesByBudgetId (the new PR-3 capabilities); returns
 * empty for everything else (the budget root cascade is shallow).
 */
export function createBudgetRootTraversalLookup(
  ctx: QueryCtx,
  budget: Doc<"finance_budgets">,
): FinanceShareTraversalLookup {
  return {
    getAccount: async () => null,
    getCategory: async (categoryId) => await ctx.db.get(categoryId),
    getStore: async () => null,
    getBudget: async (budgetId) => {
      if (budgetId !== budget._id) return null;
      return budget;
    },
    listTransactionsByAccount: async () => [],
    listCategoriesByIds: async (categoryIds, limit) =>
      await Promise.all(categoryIds.slice(0, limit).map((categoryId) => ctx.db.get(categoryId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_categories"> => row !== null),
      ),
    listCategoriesByParentId: async () => [],
    listLoansByIds: async () => [],
    listLoansByAccountId: async () => [],
    listRecurringByAccountId: async () => [],
    listBudgetRulesByCategoryIds: async () => [],
    listBudgetRulesByBudgetId: async (budgetId, limit) => {
      if (budgetId !== budget._id) return [];
      const rows = await ctx.db
        .query("finance_budget_rules")
        .withIndex("by_budget", (q) => q.eq("budgetId", budgetId))
        .take(limit);
      return rows;
    },
    listGoalsByIds: async (goalIds, limit) =>
      await Promise.all(goalIds.slice(0, limit).map((goalId) => ctx.db.get(goalId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_goals"> => row !== null),
      ),
    listStoresByIds: async () => [],
  };
}

export type SharedStoreSnapshot = {
  ownerId: Id<"users">;
  access: AccessResolutionResult;
  store: Doc<"finance_stores">;
};

export async function loadSharedStoreSnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
): Promise<SharedStoreSnapshot[]> {
  const resolver = createFinanceAccessResolver(ctx);
  const grants = await loadActiveShareGrantsForRequester(ctx, requesterId);
  const snapshots: SharedStoreSnapshot[] = [];
  const seenRoots = new Set<string>();

  for (const grant of grants) {
    if (!isFinanceStoreRoot(grant.root)) continue;

    const storeId = grant.root.entityId as Id<"finance_stores">;
    const store = await ctx.db.get(storeId);
    if (!store || store.isDeleted || store.userId !== grant.ownerId) {
      continue;
    }

    if (scopeArgs.scope !== "shared" && !matchesScope(store.groupId, scopeArgs)) {
      continue;
    }

    const rootKey = `${grant.ownerId}:${grant.root.domainId}:${grant.root.entityType}:${grant.root.entityId}`;
    if (seenRoots.has(rootKey)) {
      continue;
    }
    seenRoots.add(rootKey);

    const contract = createFinanceDomainShareContract(createStoreRootTraversalLookup(ctx, store));

    const access = await resolver.resolveAccess({
      requesterId,
      ownerId: grant.ownerId,
      root: grant.root,
      contract,
    });

    if (!access.allowed) {
      continue;
    }

    snapshots.push({
      ownerId: grant.ownerId,
      access,
      store,
    });
  }

  return snapshots;
}

export function createCategoryTraversalLookup(
  ctx: QueryCtx,
  category: Doc<"finance_categories">,
): FinanceShareTraversalLookup {
  return {
    getAccount: async () => null,
    getCategory: async (categoryId) => await ctx.db.get(categoryId),
    getStore: async (storeId) => await ctx.db.get(storeId),
    listTransactionsByAccount: async () => [],
    listCategoriesByIds: async (categoryIds, limit) =>
      await Promise.all(categoryIds.slice(0, limit).map((categoryId) => ctx.db.get(categoryId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_categories"> => row !== null),
      ),
    listCategoriesByParentId: async (parentId, limit) => {
      const parent = await ctx.db.get(parentId);
      if (!parent) return [];
      const allCats = await ctx.db
        .query("finance_categories")
        .withIndex("by_userId_isDeleted", (q) => q.eq("userId", parent.userId).eq("isDeleted", false))
        .take(MAX_SCOPED_QUERY_ROWS);
      return allCats.filter((c) => c.parentIds?.includes(parentId)).slice(0, limit);
    },
    listLoansByIds: async () => [],
    listLoansByAccountId: async () => [],
    listRecurringByAccountId: async () => [],
    listBudgetRulesByCategoryIds: async (categoryIds, limit) => {
      const result: Doc<"finance_budget_rules">[] = [];
      for (const cid of categoryIds) {
        const rows = await ctx.db
          .query("finance_budget_rules")
          .withIndex("by_user_category", (q) =>
            q.eq("userId", category.userId).eq("categoryId", cid),
          )
          .take(limit);
        for (const r of rows) {
          if (!r.isDeleted) result.push(r);
          if (result.length >= limit) return result;
        }
      }
      return result;
    },
    listGoalsByIds: async (goalIds, limit) =>
      await Promise.all(goalIds.slice(0, limit).map((goalId) => ctx.db.get(goalId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_goals"> => row !== null),
      ),
    listStoresByIds: async () => [],
  };
}

export async function loadSharedFinanceSnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
): Promise<SharedFinanceSnapshot[]> {
  const resolver = createFinanceAccessResolver(ctx);
  const grants = await loadActiveShareGrantsForRequester(ctx, requesterId);
  const snapshots: SharedFinanceSnapshot[] = [];
  const seenRoots = new Set<string>();

  for (const grant of grants) {
    // Support both account-root and category-root grants so the
    // grantee can read shared budget_rules, finance_goals, recurrings,
    // and loans reachable through either root.
    if (isFinanceAccountRoot(grant.root)) {
      const accountId = grant.root.entityId as Id<"finance_accounts">;
      const account = await ctx.db.get(accountId);
      if (!account || account.isDeleted || account.userId !== grant.ownerId) {
        continue;
      }

      if (scopeArgs.scope !== "shared" && !matchesScope(account.groupId, scopeArgs)) {
        continue;
      }

      const rootKey = `${grant.ownerId}:${grant.root.domainId}:${grant.root.entityType}:${grant.root.entityId}`;
      if (seenRoots.has(rootKey)) {
        continue;
      }
      seenRoots.add(rootKey);

      const lookup = createFinanceTraversalLookup(ctx, account);

      // Bypass the resolver/contract: we already validated grant ownership
      // and scope above. Call the traversal directly to avoid the double-fetch
      // (the resolver returns EntityRef[] — we need the loaded docs).
      const traversalResult = await resolveFinanceVisibleEntities(
        grant as any,
        requesterId,
        lookup,
      );

      const { loadedDocs } = traversalResult;

      snapshots.push({
        ownerId: grant.ownerId,
        access: { allowed: true, reason: "bilateral-grant", requesterId, root: grant.root, visibleEntities: flattenFinanceVisibleEntities(traversalResult) } as any,
        account,
        transactions: loadedDocs.transactions,
        categories: loadedDocs.categories,
        loans: loadedDocs.loans,
        recurring: loadedDocs.recurring,
        budgetRules: loadedDocs.budgetRules,
        goals: loadedDocs.goals,
        stores: loadedDocs.stores,
        budgets: [],
      });
      continue;
    }

    if (isFinanceCategoryRoot(grant.root)) {
      const categoryId = grant.root.entityId as Id<"finance_categories">;
      const category = await ctx.db.get(categoryId);
      if (!category || category.isDeleted || category.userId !== grant.ownerId) {
        continue;
      }

      if (scopeArgs.scope !== "shared" && !matchesScope(category.groupId, scopeArgs)) {
        continue;
      }

      const rootKey = `${grant.ownerId}:${grant.root.domainId}:${grant.root.entityType}:${grant.root.entityId}`;
      if (seenRoots.has(rootKey)) {
        continue;
      }
      seenRoots.add(rootKey);

      const categoryLookup = createCategoryTraversalLookup(ctx, category);

      const traversalResult = await resolveFinanceVisibleEntities(
        grant as any,
        requesterId,
        categoryLookup,
      );

      const { loadedDocs } = traversalResult;

      snapshots.push({
        ownerId: grant.ownerId,
        access: { allowed: true, reason: "bilateral-grant", requesterId, root: grant.root, visibleEntities: flattenFinanceVisibleEntities(traversalResult) } as any,
        account: null,
        transactions: [],
        categories: loadedDocs.categories,
        loans: [],
        recurring: [],
        budgetRules: loadedDocs.budgetRules,
        goals: loadedDocs.goals,
        stores: [],
        budgets: [],
      });
      continue;
    }

    if (isFinanceStoreRoot(grant.root)) {
      const storeId = grant.root.entityId as Id<"finance_stores">;
      const store = await ctx.db.get(storeId);
      if (!store || store.isDeleted || store.userId !== grant.ownerId) {
        continue;
      }

      if (scopeArgs.scope !== "shared" && !matchesScope(store.groupId, scopeArgs)) {
        continue;
      }

      const rootKey = `${grant.ownerId}:${grant.root.domainId}:${grant.root.entityType}:${grant.root.entityId}`;
      if (seenRoots.has(rootKey)) {
        continue;
      }
      seenRoots.add(rootKey);

      const contract = createFinanceDomainShareContract(createStoreRootTraversalLookup(ctx, store));

      const access = await resolver.resolveAccess({
        requesterId,
        ownerId: grant.ownerId,
        root: grant.root,
        contract,
      });

      if (!access.allowed) {
        continue;
      }

      snapshots.push({
        ownerId: grant.ownerId,
        access,
        account: null,
        transactions: [],
        categories: [],
        loans: [],
        recurring: [],
        budgetRules: [],
        goals: [],
        stores: [store],
        budgets: [],
      });
      continue;
    }

    if (isFinanceBudgetRoot(grant.root)) {
      const budgetId = grant.root.entityId as Id<"finance_budgets">;
      const budget = await ctx.db.get(budgetId);
      if (!budget || budget.isDeleted || budget.userId !== grant.ownerId) {
        continue;
      }

      if (scopeArgs.scope !== "shared" && !matchesScope(budget.groupId, scopeArgs)) {
        continue;
      }

      const rootKey = `${grant.ownerId}:${grant.root.domainId}:${grant.root.entityType}:${grant.root.entityId}`;
      if (seenRoots.has(rootKey)) {
        continue;
      }
      seenRoots.add(rootKey);

      const budgetLookup = createBudgetRootTraversalLookup(ctx, budget);

      const traversalResult = await resolveFinanceVisibleEntities(
        grant as any,
        requesterId,
        budgetLookup,
      );

      const { loadedDocs } = traversalResult;

      snapshots.push({
        ownerId: grant.ownerId,
        access: { allowed: true, reason: "bilateral-grant", requesterId, root: grant.root, visibleEntities: flattenFinanceVisibleEntities(traversalResult) } as any,
        account: null,
        transactions: [],
        categories: loadedDocs.categories,
        loans: [],
        recurring: [],
        budgetRules: loadedDocs.budgetRules,
        goals: loadedDocs.goals,
        stores: [],
        budgets: loadedDocs.budgets,
      });
      continue;
    }
  }

  return snapshots;
}

/**
 * Lightweight variant of `loadSharedFinanceSnapshots` that loads only
 * transaction docs (plus the account doc for scope filtering). Skips
 * the 6 extra Promise.all calls for categories, loans, recurring,
 * budget rules, goals, and stores that the full variant makes —
 * saving ~4-12 KB per grant when only transactions are needed.
 */
export async function loadSharedTransactionDocs(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_transactions">[]> {
  const resolver = createFinanceAccessResolver(ctx);
  const grants = await loadActiveShareGrantsForRequester(ctx, requesterId);
  const results: Doc<"finance_transactions">[] = [];
  const seenTxIds = new Set<string>();
  const seenRoots = new Set<string>();

  for (const grant of grants) {
    if (!isFinanceAccountRoot(grant.root)) continue;

    const accountId = grant.root.entityId as Id<"finance_accounts">;
    const account = await ctx.db.get(accountId);
    if (!account || account.isDeleted || account.userId !== grant.ownerId) continue;
    if (scopeArgs.scope !== "shared" && !matchesScope(account.groupId, scopeArgs)) continue;

    const rootKey = `${grant.ownerId}:${grant.root.domainId}:${grant.root.entityType}:${grant.root.entityId}`;
    if (seenRoots.has(rootKey)) continue;
    seenRoots.add(rootKey);

    const lookup = createFinanceTraversalLookup(ctx, account);

    const traversalResult = await resolveFinanceVisibleEntities(
      grant as any,
      requesterId,
      lookup,
    );

    const docs = traversalResult.loadedDocs.transactions;
    for (const doc of docs) {
      if (seenTxIds.has(doc._id)) continue;
      seenTxIds.add(doc._id);
      results.push(doc);
    }
  }

  return results;
}

export function collectSharedDocs<T extends { _id: string }>(
  snapshots: readonly SharedFinanceSnapshot[],
  selector: (snapshot: SharedFinanceSnapshot) => readonly T[],
): T[] {
  // Dedupe by `_id` so a doc reachable through multiple grants (e.g. an
  // account-root grant AND a category-root grant that both resolve to
  // the same budget rule) is surfaced exactly once. The previous
  // flatMap-only behavior caused downstream per-occurrence accumulators
  // (notably the planned-per-category sum in the year grid) to multiply
  // a single rule by the number of grants the grantee holds.
  const seen = new Set<string>();
  const result: T[] = [];
  for (const snapshot of snapshots) {
    for (const doc of selector(snapshot)) {
      if (seen.has(doc._id)) continue;
      seen.add(doc._id);
      result.push(doc);
    }
  }
  return result;
}
