import type { Doc, Id } from "../_generated/dataModel";
import type { EntityRef, EntityRootRef, ResolvedGrant } from "../shared/social";

export const FINANCE_SHARE_DOMAIN_ID = "finance";
export const FINANCE_SHARE_ROOT_ENTITY_TYPE = "account";
export const FINANCE_SHARE_MAX_DEPTH = 3;
export const FINANCE_SHARE_MAX_FANOUT = 100;
const FINANCE_SHARE_TRACKER_TYPE = "finance_transaction";

export type FinanceShareEntityType =
  | "account"
  | "transaction"
  | "category"
  | "plan"
  | "loan";

export interface FinanceShareTraversalLookup {
  getAccount(
    accountId: Id<"finance_accounts">,
  ): Promise<Doc<"finance_accounts"> | null>;

  listTransactionsByAccount(
    accountId: Id<"finance_accounts">,
    limit: number,
  ): Promise<readonly Doc<"trackerEvents">[]>;

  listCategoriesByIds(
    categoryIds: readonly Id<"finance_categories">[],
    limit: number,
  ): Promise<readonly Doc<"finance_categories">[]>;

  listPlansByCategoryIds(
    categoryIds: readonly Id<"finance_categories">[],
    limit: number,
  ): Promise<readonly Doc<"finance_plans">[]>;

  listLoansByIds(
    loanIds: readonly Id<"finance_loans">[],
    limit: number,
  ): Promise<readonly Doc<"finance_loans">[]>;
}

export interface FinanceShareTraversalOptions {
  maxDepth?: number;
  maxFanout?: number;
}

export interface FinanceShareTraversalResult {
  account: EntityRef | null;
  transactions: EntityRef[];
  categories: EntityRef[];
  plans: EntityRef[];
  loans: EntityRef[];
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

function isFinanceGrantRoot(root: EntityRootRef): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_ROOT_ENTITY_TYPE;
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
  transaction: Doc<"trackerEvents">,
): EntityRef {
  return createEntityRef(ownerId, "transaction", transaction._id);
}

function coerceCategoryRef(category: Doc<"finance_categories">): EntityRef {
  return createEntityRef(category.userId, "category", category._id);
}

function coercePlanRef(plan: Doc<"finance_plans">): EntityRef {
  return createEntityRef(plan.userId, "plan", plan._id);
}

function coerceLoanRef(loan: Doc<"finance_loans">): EntityRef {
  return createEntityRef(loan.userId, "loan", loan._id);
}

export async function resolveFinanceVisibleEntities(
  grant: ResolvedGrant,
  requesterId: Id<"users">,
  lookup: FinanceShareTraversalLookup,
  options: FinanceShareTraversalOptions = {},
): Promise<FinanceShareTraversalResult> {
  const maxDepth = options.maxDepth ?? FINANCE_SHARE_MAX_DEPTH;
  const maxFanout = options.maxFanout ?? FINANCE_SHARE_MAX_FANOUT;

  if (!grant.isActive || !isFinanceGrantRoot(grant.root) || maxDepth < 0) {
    return {
      account: null,
      transactions: [],
      categories: [],
      plans: [],
      loans: [],
    };
  }

  const accountId = grant.root.entityId as Id<"finance_accounts">;
  const account = await lookup.getAccount(accountId);
  if (!account || account.userId !== grant.ownerId || account.isDeleted) {
    return {
      account: null,
      transactions: [],
      categories: [],
      plans: [],
      loans: [],
    };
  }

  void requesterId;

  const accountRef = coerceAccountRef(account);
  if (maxDepth === 0) {
    return {
      account: accountRef,
      transactions: [],
      categories: [],
      plans: [],
      loans: [],
    };
  }

  const transactionDocs = (await lookup.listTransactionsByAccount(account._id, maxFanout)).slice(0, maxFanout);
  const transactionRefs: EntityRef[] = [];
  const categoryIds = new Set<Id<"finance_categories">>();
  const loanIds = new Set<Id<"finance_loans">>();

  for (const transaction of transactionDocs) {
    if (
      transaction.accountId !== account._id ||
      transaction.deletedAt ||
      transaction.trackerType !== FINANCE_SHARE_TRACKER_TYPE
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
  }

  if (maxDepth === 1) {
    return {
      account: accountRef,
      transactions: dedupeRefs(transactionRefs),
      categories: [],
      plans: [],
      loans: [],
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
    return {
      account: accountRef,
      transactions: dedupeRefs(transactionRefs),
      categories: dedupeRefs(categoryRefs),
      plans: [],
      loans: [],
    };
  }

  const planDocs =
    categoryIds.size > 0
      ? await lookup.listPlansByCategoryIds(Array.from(categoryIds), maxFanout)
      : [];
  const planRefs = planDocs
    .filter((plan) => categoryIds.has(plan.categoryId) && !plan.isDeleted)
    .slice(0, maxFanout)
    .map(coercePlanRef);

  const loanDocs =
    loanIds.size > 0
      ? await lookup.listLoansByIds(Array.from(loanIds), maxFanout)
      : [];
  const loanRefs = loanDocs
    .filter((loan) => loanIds.has(loan._id) && !loan.isDeleted)
    .slice(0, maxFanout)
    .map(coerceLoanRef);

  return {
    account: accountRef,
    transactions: dedupeRefs(transactionRefs),
    categories: dedupeRefs(categoryRefs),
    plans: dedupeRefs(planRefs),
    loans: dedupeRefs(loanRefs),
  };
}

export function flattenFinanceVisibleEntities(
  result: FinanceShareTraversalResult,
): EntityRef[] {
  return dedupeRefs([
    ...(result.account ? [result.account] : []),
    ...result.transactions,
    ...result.categories,
    ...result.plans,
    ...result.loans,
  ]);
}
