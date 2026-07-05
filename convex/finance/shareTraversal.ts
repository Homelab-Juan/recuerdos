import type { Doc, Id } from "../_generated/dataModel";
import type { EntityRef, EntityRootRef, ResolvedGrant } from "../shared/social";

export const FINANCE_SHARE_DOMAIN_ID = "finance";
export const FINANCE_SHARE_ROOT_ENTITY_TYPE = "account";
export const FINANCE_SHARE_CATEGORY_ENTITY_TYPE = "category";
export const FINANCE_SHARE_STORE_ENTITY_TYPE = "store";
export const FINANCE_SHARE_BUDGET_ENTITY_TYPE = "budget";
export const FINANCE_SHARE_MAX_DEPTH = 3;
export const FINANCE_SHARE_MAX_FANOUT = 100;

export type FinanceShareEntityType =
  | "account"
  | "transaction"
  | "category"
  | "loan"
  | "recurring"
  | "budget_rule"
  | "goal"
  | "store"
  | "budget";

export interface FinanceShareTraversalLookup {
  getAccount(
    accountId: Id<"finance_accounts">,
  ): Promise<Doc<"finance_accounts"> | null>;

  getCategory(
    categoryId: Id<"finance_categories">,
  ): Promise<Doc<"finance_categories"> | null>;

  getStore(
    storeId: Id<"finance_stores">,
  ): Promise<Doc<"finance_stores"> | null>;

  getBudget?(
    budgetId: Id<"finance_budgets">,
  ): Promise<Doc<"finance_budgets"> | null>;

  listTransactionsByAccount(
    accountId: Id<"finance_accounts">,
    limit: number,
  ): Promise<readonly Doc<"finance_transactions">[]>;

  listCategoriesByIds(
    categoryIds: readonly Id<"finance_categories">[],
    limit: number,
  ): Promise<readonly Doc<"finance_categories">[]>;

  listCategoriesByParentId(
    parentId: Id<"finance_categories">,
    limit: number,
  ): Promise<readonly Doc<"finance_categories">[]>;

  listLoansByIds(
    loanIds: readonly Id<"finance_loans">[],
    limit: number,
  ): Promise<readonly Doc<"finance_loans">[]>;

  listLoansByAccountId(
    accountId: Id<"finance_accounts">,
    limit: number,
  ): Promise<readonly Doc<"finance_loans">[]>;

  listRecurringByAccountId(
    accountId: Id<"finance_accounts">,
    limit: number,
  ): Promise<readonly Doc<"finance_recurring">[]>;

  listBudgetRulesByCategoryIds(
    categoryIds: readonly Id<"finance_categories">[],
    limit: number,
  ): Promise<readonly Doc<"finance_budget_rules">[]>;

  listBudgetRulesByBudgetId?(
    budgetId: Id<"finance_budgets">,
    limit: number,
  ): Promise<readonly Doc<"finance_budget_rules">[]>;

  listGoalsByIds(
    goalIds: readonly Id<"finance_goals">[],
    limit: number,
  ): Promise<readonly Doc<"finance_goals">[]>;

  listStoresByIds(
    storeIds: readonly Id<"finance_stores">[],
    limit: number,
  ): Promise<readonly Doc<"finance_stores">[]>;
}

export interface FinanceShareTraversalOptions {
  maxDepth?: number;
  maxFanout?: number;
}

export interface FinanceShareTraversalDocs {
  transactions: readonly Doc<"finance_transactions">[];
  categories: readonly Doc<"finance_categories">[];
  loans: readonly Doc<"finance_loans">[];
  recurring: readonly Doc<"finance_recurring">[];
  budgetRules: readonly Doc<"finance_budget_rules">[];
  goals: readonly Doc<"finance_goals">[];
  stores: readonly Doc<"finance_stores">[];
  budgets: readonly Doc<"finance_budgets">[];
}

export interface FinanceShareTraversalResult {
  account: EntityRef | null;
  transactions: EntityRef[];
  categories: EntityRef[];
  loans: EntityRef[];
  recurring: EntityRef[];
  budgetRules: EntityRef[];
  goals: EntityRef[];
  stores: EntityRef[];
  budgets: EntityRef[];
  /** Docs already fetched during traversal — use these instead of re-fetching. */
  loadedDocs: FinanceShareTraversalDocs;
}

function createEntityRef(
  ownerId: Id<"users">,
  entityType: FinanceShareEntityType,
  entityId: string,
): EntityRef {
  return {
    domainId: FINANCE_SHARE_DOMAIN_ID,
    entityType,
    entityId,
    ownerId,
  };
}

function isFinanceAccountRoot(root: EntityRootRef): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_ROOT_ENTITY_TYPE;
}

function isFinanceCategoryRoot(root: EntityRootRef): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_CATEGORY_ENTITY_TYPE;
}

function isFinanceStoreRoot(root: EntityRootRef): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_STORE_ENTITY_TYPE;
}

function isFinanceBudgetRoot(root: EntityRootRef): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_BUDGET_ENTITY_TYPE;
}

function dedupeRefs(refs: readonly EntityRef[]): EntityRef[] {
  const seen = new Set<string>();
  const deduped: EntityRef[] = [];

  for (const ref of refs) {
    const key = `${ref.ownerId}:${ref.domainId}:${ref.entityType}:${ref.entityId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(ref);
  }

  return deduped;
}

function coerceAccountRef(account: Doc<"finance_accounts">): EntityRef {
  return createEntityRef(account.userId, "account", account._id);
}

function coerceTransactionRef(
  ownerId: Id<"users">,
  transaction: Doc<"finance_transactions">,
): EntityRef {
  return createEntityRef(ownerId, "transaction", transaction._id);
}

function coerceCategoryRef(category: Doc<"finance_categories">): EntityRef {
  return createEntityRef(category.userId, "category", category._id);
}

function coerceLoanRef(loan: Doc<"finance_loans">): EntityRef {
  return createEntityRef(loan.userId, "loan", loan._id);
}

function coerceRecurringRef(recurring: Doc<"finance_recurring">): EntityRef {
  return createEntityRef(recurring.userId, "recurring", recurring._id);
}

function coerceBudgetRuleRef(rule: Doc<"finance_budget_rules">): EntityRef {
  return createEntityRef(rule.userId, "budget_rule", rule._id);
}

function coerceGoalRef(goal: Doc<"finance_goals">): EntityRef {
  return createEntityRef(goal.userId, "goal", goal._id);
}

function coerceStoreRef(store: Doc<"finance_stores">): EntityRef {
  return createEntityRef(store.userId, "store", store._id);
}

function coerceBudgetRef(budget: Doc<"finance_budgets">): EntityRef {
  return createEntityRef(budget.userId, "budget", budget._id);
}

function emptyResult(): FinanceShareTraversalResult {
  return {
    account: null,
    transactions: [],
    categories: [],
    loans: [],
    recurring: [],
    budgetRules: [],
    goals: [],
    stores: [],
    budgets: [],
    loadedDocs: {
      transactions: [],
      categories: [],
      loans: [],
      recurring: [],
      budgetRules: [],
      goals: [],
      stores: [],
      budgets: [],
    },
  };
}

async function resolveCategoryVisibleEntities(
  grant: ResolvedGrant,
  lookup: FinanceShareTraversalLookup,
  maxDepth: number,
  maxFanout: number,
): Promise<FinanceShareTraversalResult> {
  const categoryId = grant.root.entityId as Id<"finance_categories">;
  const category = await lookup.getCategory(categoryId);
  if (!category || category.userId !== grant.ownerId || category.isDeleted) {
    return emptyResult();
  }

  const categoryRef = coerceCategoryRef(category);
  const categoryRefs: EntityRef[] = [categoryRef];
  let allCategoryDocs: Doc<"finance_categories">[] = [category];
  let allRuleDocs: readonly Doc<"finance_budget_rules">[] = [];
  let allGoalDocs: readonly Doc<"finance_goals">[] = [];

  if (maxDepth >= 1) {
    const childDocs = await lookup.listCategoriesByParentId(category._id, maxFanout);
    for (const child of childDocs) {
      if (!child.isDeleted && child.parentIds?.includes(category._id)) {
        categoryRefs.push(coerceCategoryRef(child));
        allCategoryDocs.push(child);
      }
    }
  }

  if (maxDepth >= 2) {
    allRuleDocs = await lookup.listBudgetRulesByCategoryIds(
      categoryRefs.map((c) => c.entityId as Id<"finance_categories">),
      maxFanout,
    );
    const ruleRefs = allRuleDocs
      .filter((r) => !r.isDeleted)
      .slice(0, maxFanout)
      .map(coerceBudgetRuleRef);
    const goalIds = new Set<Id<"finance_goals">>();
    for (const r of allRuleDocs) {
      if (!r.isDeleted && r.kind === "goal" && r.goalId) {
        goalIds.add(r.goalId);
      }
    }
    allGoalDocs = goalIds.size > 0
      ? await lookup.listGoalsByIds(Array.from(goalIds), maxFanout)
      : [];
    const goalRefs = allGoalDocs
      .filter((g) => !g.isDeleted)
      .slice(0, maxFanout)
      .map(coerceGoalRef);

    return {
      account: null,
      transactions: [],
      categories: dedupeRefs(categoryRefs),
      loans: [],
      recurring: [],
      budgetRules: dedupeRefs(ruleRefs),
      goals: dedupeRefs(goalRefs),
      stores: [],
      budgets: [],
      loadedDocs: {
        transactions: [],
        categories: allCategoryDocs.filter((c) => !c.isDeleted),
        loans: [],
        recurring: [],
        budgetRules: allRuleDocs.filter((r) => !r.isDeleted),
        goals: allGoalDocs.filter((g) => !g.isDeleted),
        stores: [],
        budgets: [],
      },
    };
  }

  return {
    account: null,
    transactions: [],
    categories: dedupeRefs(categoryRefs),
    loans: [],
    recurring: [],
    budgetRules: [],
      goals: [],
      stores: [],
      budgets: [],
    loadedDocs: {
      transactions: [],
      categories: allCategoryDocs.filter((c) => !c.isDeleted),
      loans: [],
      recurring: [],
      budgetRules: [],
      goals: [],
      stores: [],
      budgets: [],
    },
    };
  }

async function resolveStoreRootVisibleEntities(
  grant: ResolvedGrant,
  lookup: FinanceShareTraversalLookup,
): Promise<FinanceShareTraversalResult> {
  const storeId = grant.root.entityId as Id<"finance_stores">;
  const store = await lookup.getStore(storeId);
  if (!store || store.userId !== grant.ownerId || store.isDeleted) {
    return emptyResult();
  }

  return {
    account: null,
    transactions: [],
    categories: [],
    loans: [],
    recurring: [],
    budgetRules: [],
    goals: [],
    stores: [coerceStoreRef(store)],
    budgets: [],
    loadedDocs: {
      transactions: [],
      categories: [],
      loans: [],
      recurring: [],
      budgetRules: [],
      goals: [],
      stores: [store],
      budgets: [],
    },
  };
}

/**
 * Budget-root share cascade. When user A shares a budget with
 * user B, B sees the budget, all its rules, and the categories
 * those rules reference. Goals referenced by goal-kind rules are
 * included too. The cascade does NOT include transactions,
 * recurrings, loans, accounts, or stores — those are surfaced by
 * the account-root or category-root cascades, not the budget
 * root. Write access is granted (per the user's "B sees the
 * budget as if it were theirs" answer).
 */
async function resolveBudgetRootVisibleEntities(
  grant: ResolvedGrant,
  lookup: FinanceShareTraversalLookup,
  maxDepth: number,
  maxFanout: number,
): Promise<FinanceShareTraversalResult> {
  if (!lookup.getBudget || !lookup.listBudgetRulesByBudgetId) {
    // The lookup doesn't support budgets (older code path).
    // Return an empty result so the contract is at least type-safe.
    return emptyResult();
  }
  const budgetId = grant.root.entityId as Id<"finance_budgets">;
  const budget = await lookup.getBudget(budgetId);
  if (!budget || budget.userId !== grant.ownerId || budget.isDeleted) {
    return emptyResult();
  }

  const budgetRef = coerceBudgetRef(budget);

  // The rule scan is the heart of the budget cascade: rules
  // belong to the budget, and each rule references a category.
  // Walking rules gives us the categories; walking rules of
  // kind "goal" gives us the goals.
  const ruleDocs = await lookup.listBudgetRulesByBudgetId(budgetId, maxFanout);
  const ruleRefs = ruleDocs
    .filter((r) => !r.isDeleted && r.isActive)
    .slice(0, maxFanout)
    .map(coerceBudgetRuleRef);

  const categoryIds = new Set<Id<"finance_categories">>();
  const goalIds = new Set<Id<"finance_goals">>();
  for (const r of ruleDocs) {
    if (r.isDeleted || !r.isActive) continue;
    if (r.categoryId) categoryIds.add(r.categoryId);
    if (r.kind === "goal" && r.goalId) goalIds.add(r.goalId);
  }

  // Categories are intentionally NOT shared through a budget-root
  // grant (see return below). Skip loading them entirely.
  const goalDocs = goalIds.size > 0
    ? await lookup.listGoalsByIds(Array.from(goalIds), maxFanout)
    : [];
  const goalRefs = goalDocs
    .filter((g) => !g.isDeleted)
    .slice(0, maxFanout)
    .map(coerceGoalRef);

  // `maxDepth` is unused for budget-root (we don't recurse into
  // accounts/transactions/recurrings from a budget). The arg
  // is kept so the resolver signature matches the other root
  // resolvers; a future expansion (e.g. "include the budget's
  // linked recurrings") would use it.
  void maxDepth;

  // Note: categories intentionally omitted. Budget-root grants share
  // the budget structure (rules, goals) but NOT the categories those
  // rules reference — categories belong to accounts the grantee may
  // not have access to. The budget engine and tree load categories
  // through the grantee's own visible set + account/category-root
  // grants instead.
  return {
    account: null,
    transactions: [],
    categories: [],
    loans: [],
    recurring: [],
    budgetRules: dedupeRefs(ruleRefs),
    goals: dedupeRefs(goalRefs),
    stores: [],
    budgets: [budgetRef],
    loadedDocs: {
      transactions: [],
      categories: [],
      loans: [],
      recurring: [],
      budgetRules: ruleDocs.filter((r) => !r.isDeleted && r.isActive),
      goals: goalDocs.filter((g) => !g.isDeleted),
      stores: [],
      budgets: [budget],
    },
  };
}

export async function resolveFinanceVisibleEntities(
  grant: ResolvedGrant,
  requesterId: Id<"users">,
  lookup: FinanceShareTraversalLookup,
  options: FinanceShareTraversalOptions = {},
): Promise<FinanceShareTraversalResult> {
  const maxDepth = options.maxDepth ?? FINANCE_SHARE_MAX_DEPTH;
  const maxFanout = options.maxFanout ?? FINANCE_SHARE_MAX_FANOUT;

  if (!grant.isActive || maxDepth < 0) {
    return emptyResult();
  }

  if (isFinanceCategoryRoot(grant.root)) {
    return resolveCategoryVisibleEntities(grant, lookup, maxDepth, maxFanout);
  }

  if (isFinanceStoreRoot(grant.root)) {
    return resolveStoreRootVisibleEntities(grant, lookup);
  }

  if (isFinanceBudgetRoot(grant.root)) {
    return resolveBudgetRootVisibleEntities(grant, lookup, maxDepth, maxFanout);
  }

  if (!isFinanceAccountRoot(grant.root)) {
    return emptyResult();
  }

  const accountId = grant.root.entityId as Id<"finance_accounts">;
  const account = await lookup.getAccount(accountId);
  if (!account || account.userId !== grant.ownerId || account.isDeleted) {
    return emptyResult();
  }

  void requesterId;

  const accountRef = coerceAccountRef(account);
  if (maxDepth === 0) {
    return {
      account: accountRef,
      transactions: [],
      categories: [],
      loans: [],
      recurring: [],
      budgetRules: [],
      goals: [],
      stores: [],
      budgets: [],
      loadedDocs: {
        transactions: [],
        categories: [],
        loans: [],
        recurring: [],
        budgetRules: [],
        goals: [],
        stores: [],
        budgets: [],
      },
    };
  }

  const transactionDocs = (await lookup.listTransactionsByAccount(account._id, maxFanout)).slice(0, maxFanout);
  const transactionRefs: EntityRef[] = [];
  const categoryIds = new Set<Id<"finance_categories">>();
  const loanIds = new Set<Id<"finance_loans">>();
  const storeIds = new Set<Id<"finance_stores">>();

  for (const transaction of transactionDocs) {
    if (
      transaction.accountId !== account._id ||
      transaction.deletedAt
    ) {
      continue;
    }

    transactionRefs.push(coerceTransactionRef(account.userId, transaction));
    if (transaction.categoryId) {
      categoryIds.add(transaction.categoryId);
    }
    if (transaction.loanId) {
      loanIds.add(transaction.loanId);
    }
    if (transaction.storeId) {
      storeIds.add(transaction.storeId);
    }
  }

  const accountLoanDocs = await lookup.listLoansByAccountId(account._id, maxFanout);
  for (const loan of accountLoanDocs) {
    if (!loan.isDeleted && loan.accountId === account._id) {
      loanIds.add(loan._id);
    }
  }

  if (maxDepth === 1) {
    // Stores reachable at depth 1 (via transactions) are visible.
    const storeDocs = storeIds.size > 0
      ? await lookup.listStoresByIds(Array.from(storeIds), maxFanout)
      : [];
    const storeRefs = storeDocs
      .filter((s) => storeIds.has(s._id) && !s.isDeleted)
      .slice(0, maxFanout)
      .map(coerceStoreRef);
    return {
      account: accountRef,
      transactions: dedupeRefs(transactionRefs),
      categories: [],
      loans: [],
      recurring: [],
      budgetRules: [],
      goals: [],
      stores: [],
      budgets: [],
      loadedDocs: {
        transactions: transactionDocs.filter((t) => !t.deletedAt),
        categories: [],
        loans: [],
        recurring: [],
        budgetRules: [],
        goals: [],
        stores: storeDocs.filter((s) => !s.isDeleted),
        budgets: [],
      },
    };
  }

  const categoryDocs =
    categoryIds.size > 0
      ? await lookup.listCategoriesByIds(Array.from(categoryIds), maxFanout)
      : [];
  const categoryRefs = categoryDocs
    .filter((category) => categoryIds.has(category._id) && !category.isDeleted)
    .slice(0, maxFanout)
    .map(coerceCategoryRef);

  if (maxDepth === 2) {
    const storeDocs = storeIds.size > 0
      ? await lookup.listStoresByIds(Array.from(storeIds), maxFanout)
      : [];
    const storeRefs = storeDocs
      .filter((s) => storeIds.has(s._id) && !s.isDeleted)
      .slice(0, maxFanout)
      .map(coerceStoreRef);
    return {
      account: accountRef,
      transactions: dedupeRefs(transactionRefs),
      categories: dedupeRefs(categoryRefs),
      loans: [],
      recurring: [],
      budgetRules: [],
      goals: [],
      stores: [],
      budgets: [],
      loadedDocs: {
        transactions: transactionDocs.filter((t) => !t.deletedAt),
        categories: categoryDocs.filter((c) => !c.isDeleted),
        loans: [],
        recurring: [],
        budgetRules: [],
        goals: [],
        stores: storeDocs.filter((s) => !s.isDeleted),
        budgets: [],
      },
    };
  }

  const loanDocs =
    loanIds.size > 0
      ? await lookup.listLoansByIds(Array.from(loanIds), maxFanout)
      : [];
  const loanRefs = loanDocs
    .filter((loan) => loanIds.has(loan._id) && !loan.isDeleted)
    .slice(0, maxFanout)
    .map(coerceLoanRef);

  const recurringDocs = await lookup.listRecurringByAccountId(account._id, maxFanout);
  const recurringRefs = recurringDocs
    .filter((r) => !r.isDeleted && r.isActive && r.accountId === account._id)
    .slice(0, maxFanout)
    .map(coerceRecurringRef);

  for (const recurring of recurringDocs) {
    if (!recurring.isDeleted && recurring.isActive && recurring.accountId === account._id && recurring.categoryId) {
      categoryIds.add(recurring.categoryId);
    }
  }

  const recurringCategoryDocs =
    categoryIds.size > 0
      ? await lookup.listCategoriesByIds(Array.from(categoryIds), maxFanout)
      : [];
  const allCategoryRefs = dedupeRefs([
    ...categoryRefs,
    ...recurringCategoryDocs
      .filter((c) => categoryIds.has(c._id) && !c.isDeleted)
      .slice(0, maxFanout)
      .map(coerceCategoryRef),
  ]);

  // First, fetch all rules reachable from this account (the lookup
  // returns the full set when called with an empty category list).
  const allRuleDocs = await lookup.listBudgetRulesByCategoryIds([], maxFanout);

  // Discover additional categories reachable through the account's
  // budget rules: a category may not appear in any transaction but
  // still own a rule (which the grantee should be able to see).
  const extraCategoryIds = new Set<Id<"finance_categories">>();
  for (const r of allRuleDocs) {
    if (!r.isDeleted) {
      extraCategoryIds.add(r.categoryId);
    }
  }
  const extraCategoryDocs = extraCategoryIds.size > 0
    ? await lookup.listCategoriesByIds(Array.from(extraCategoryIds), maxFanout)
    : [];
  const extraCategoryRefs = extraCategoryDocs
    .filter((c) => !c.isDeleted)
    .slice(0, maxFanout)
    .map(coerceCategoryRef);
  const allCategoryRefsWithRules = dedupeRefs([
    ...allCategoryRefs,
    ...extraCategoryRefs,
  ]);

  const ruleRefs = allRuleDocs
    .filter((r) => !r.isDeleted)
    .slice(0, maxFanout)
    .map(coerceBudgetRuleRef);

  const goalIds = new Set<Id<"finance_goals">>();
  for (const r of allRuleDocs) {
    if (!r.isDeleted && r.kind === "goal" && r.goalId) {
      goalIds.add(r.goalId);
    }
  }
  const goalDocs = goalIds.size > 0
    ? await lookup.listGoalsByIds(Array.from(goalIds), maxFanout)
    : [];
  const goalRefs = goalDocs
    .filter((g) => !g.isDeleted)
    .slice(0, maxFanout)
    .map(coerceGoalRef);

  // Stores reachable from the account's transactions. Includes the
  // group-scope transactions as well (handled by the lookup).
  const storeDocs = storeIds.size > 0
    ? await lookup.listStoresByIds(Array.from(storeIds), maxFanout)
    : [];
  const storeRefs = storeDocs
    .filter((s) => storeIds.has(s._id) && !s.isDeleted)
    .slice(0, maxFanout)
    .map(coerceStoreRef);

  return {
    account: accountRef,
    transactions: dedupeRefs(transactionRefs),
    categories: allCategoryRefs,
    loans: dedupeRefs(loanRefs),
    recurring: dedupeRefs(recurringRefs),
    budgetRules: dedupeRefs(ruleRefs),
    goals: dedupeRefs(goalRefs),
    stores: dedupeRefs(storeRefs),
    budgets: [],
    loadedDocs: {
      transactions: transactionDocs.filter((t) => !t.deletedAt),
      categories: [...categoryDocs, ...recurringCategoryDocs, ...extraCategoryDocs].filter((c) => !c.isDeleted),
      loans: loanDocs.filter((l) => !l.isDeleted),
      recurring: recurringDocs.filter((r) => !r.isDeleted && r.isActive),
      budgetRules: allRuleDocs.filter((r) => !r.isDeleted),
      goals: goalDocs.filter((g) => !g.isDeleted),
      stores: storeDocs.filter((s) => !s.isDeleted),
      budgets: [],
    },
  };
}

export function flattenFinanceVisibleEntities(
  result: FinanceShareTraversalResult,
): EntityRef[] {
  return dedupeRefs([
    ...(result.account ? [result.account] : []),
    ...result.transactions,
    ...result.categories,
    ...result.loans,
    ...result.recurring,
    ...result.budgetRules,
    ...result.goals,
    ...result.stores,
    ...result.budgets,
  ]);
}
