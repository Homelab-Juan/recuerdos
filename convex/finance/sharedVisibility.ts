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
    FINANCE_SHARE_DOMAIN_ID,
    FINANCE_SHARE_ROOT_ENTITY_TYPE,
    type FinanceShareTraversalLookup,
} from "./shareTraversal";

const MAX_SHARED_GRANTS = 100;

export type SharedFinanceSnapshot = {
  ownerId: Id<"users">;
  access: AccessResolutionResult;
  account: Doc<"finance_accounts">;
  transactions: Doc<"trackerEvents">[];
  categories: Doc<"finance_categories">[];
  plans: Doc<"finance_plans">[];
  loans: Doc<"finance_loans">[];
};

function isFinanceAccountRoot(root: AccessResolutionRequest["root"]): boolean {
  return root.domainId === FINANCE_SHARE_DOMAIN_ID && root.entityType === FINANCE_SHARE_ROOT_ENTITY_TYPE;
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

function createFinanceTraversalLookup(
  ctx: QueryCtx,
  account: Doc<"finance_accounts">,
): FinanceShareTraversalLookup {
  return {
    getAccount: async (accountId) => await ctx.db.get(accountId),
    listTransactionsByAccount: async (accountId, limit) => {
      if (accountId !== account._id) {
        return [];
      }

      const [ownedRows, groupedRows] = await Promise.all([
        ctx.db
          .query("trackerEvents")
          .withIndex("by_user_account_time", (q) =>
            q.eq("userId", account.userId).eq("accountId", accountId),
          )
          .take(limit),
        account.groupId
          ? ctx.db
              .query("trackerEvents")
              .withIndex("by_group_account_time", (q) =>
                q.eq("groupId", account.groupId!).eq("accountId", accountId),
              )
              .take(limit)
          : Promise.resolve([] as Doc<"trackerEvents">[]),
      ]);

      return dedupeById([...ownedRows, ...groupedRows]).slice(0, limit);
    },
    listCategoriesByIds: async (categoryIds, limit) =>
      await Promise.all(categoryIds.slice(0, limit).map((categoryId) => ctx.db.get(categoryId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_categories"> => row !== null),
      ),
    listPlansByCategoryIds: async (categoryIds, limit) => {
      const categorySet = new Set(categoryIds.slice(0, limit));

      const [ownedPlans, groupedPlans] = await Promise.all([
        Promise.all(
          Array.from(categorySet).map(async (categoryId) => {
            return await ctx.db
              .query("finance_plans")
              .withIndex("by_userId_categoryId", (q) =>
                q.eq("userId", account.userId).eq("categoryId", categoryId),
              )
              .take(limit);
          }),
        ).then((rows) => rows.flat()),
        account.groupId
          ? ctx.db
              .query("finance_plans")
              .withIndex("by_groupId_isDeleted", (q) =>
                q.eq("groupId", account.groupId!).eq("isDeleted", false),
              )
              .take(limit * 2)
          : Promise.resolve([] as Doc<"finance_plans">[]),
      ]);

      return dedupeById([
        ...ownedPlans,
        ...groupedPlans.filter((row) => categorySet.has(row.categoryId)),
      ]).slice(0, limit);
    },
    listLoansByIds: async (loanIds, limit) =>
      await Promise.all(loanIds.slice(0, limit).map((loanId) => ctx.db.get(loanId))).then((rows) =>
        rows.filter((row): row is Doc<"finance_loans"> => row !== null),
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
    .filter((grant) => grant.isActive && !grant.revokedAt && isFinanceAccountRoot(grant.root))
    .sort(sortByVisibilityDate);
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

    const contract = createFinanceDomainShareContract(createFinanceTraversalLookup(ctx, account));

    const access = await resolver.resolveAccess({
      requesterId,
      ownerId: grant.ownerId,
      root: grant.root,
      contract,
    });

    if (!access.allowed) {
      continue;
    }

    const visibleRefs = access.visibleEntities;
    const transactionIds = new Set<Id<"trackerEvents">>();
    const categoryIds = new Set<Id<"finance_categories">>();
    const planIds = new Set<Id<"finance_plans">>();
    const loanIds = new Set<Id<"finance_loans">>();

    for (const entity of visibleRefs) {
      if (entity.entityType === "transaction") {
        transactionIds.add(entity.entityId as Id<"trackerEvents">);
      } else if (entity.entityType === "category") {
        categoryIds.add(entity.entityId as Id<"finance_categories">);
      } else if (entity.entityType === "plan") {
        planIds.add(entity.entityId as Id<"finance_plans">);
      } else if (entity.entityType === "loan") {
        loanIds.add(entity.entityId as Id<"finance_loans">);
      }
    }

    const [transactions, categories, plans, loans] = await Promise.all([
      Promise.all(Array.from(transactionIds).map((transactionId) => ctx.db.get(transactionId))),
      Promise.all(Array.from(categoryIds).map((categoryId) => ctx.db.get(categoryId))),
      Promise.all(Array.from(planIds).map((planId) => ctx.db.get(planId))),
      Promise.all(Array.from(loanIds).map((loanId) => ctx.db.get(loanId))),
    ]);

    snapshots.push({
      ownerId: grant.ownerId,
      access,
      account,
      transactions: transactions.filter((row): row is Doc<"trackerEvents"> => row !== null),
      categories: categories.filter((row): row is Doc<"finance_categories"> => row !== null),
      plans: plans.filter((row): row is Doc<"finance_plans"> => row !== null),
      loans: loans.filter((row): row is Doc<"finance_loans"> => row !== null),
    });
  }

  return snapshots;
}

export function collectSharedDocs<T>(
  snapshots: readonly SharedFinanceSnapshot[],
  selector: (snapshot: SharedFinanceSnapshot) => readonly T[],
): T[] {
  return snapshots.flatMap((snapshot) => selector(snapshot));
}
