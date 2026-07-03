import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
    createAccessResolver,
    type AccessResolutionRequest,
    type AccessResolutionResult
} from "../shared/social";
import { findBilateralGrants, findGroupGrants, isGroupMember } from "../social/grantLookups";
import { getFinanceAccounts, readAccountData } from "./accounts";
import { getFinanceCategories } from "./categories";
import { getFinanceLoans } from "./loans";
import { getFinanceSavings } from "./savings";
import { getUserGroupIds, matchesScope, type ScopeArgs } from "./scope";
import { createFinanceDomainShareContract } from "./shareContract";
import {
    FINANCE_SHARE_DOMAIN_ID,
    FINANCE_SHARE_ROOT_ENTITY_TYPE,
    FINANCE_SHARE_STORE_ENTITY_TYPE,
    type FinanceShareTraversalLookup,
} from "./shareTraversal";
import {
    getMonthRange,
    listAllFinanceTransactions,
    listFinanceTransactionsInMonth,
    listSharedFinanceTransactions,
} from "./transactionHelpers";
import { batchLoadSplitItems, expandSplits, type ExpandedLine } from "./splitExpansion";

const MAX_VISIBLE_ROWS = 300;
const MAX_SCOPED_QUERY_ROWS = 300;
const MAX_SHARED_GRANTS = 100;
const VISIBLE_TRANSACTION_KINDS = new Set([
  "income",
  "expense",
  "transfer",
]);

type VisibleTransactionRow = ExpandedLine;

type VisibleScopeArgs = ScopeArgs;

type SharedEntitySnapshot = {
  ownerId: Id<"users">;
  access: AccessResolutionResult;
  account: Doc<"finance_accounts">;
  transactions: Doc<"finance_transactions">[];
  categories: Doc<"finance_categories">[];
  loans: Doc<"finance_loans">[];
  recurring: Doc<"finance_recurring">[];
  stores: Doc<"finance_stores">[];
};

function isFinanceAccountRoot(root: AccessResolutionRequest["root"]): boolean {
  return (
    root.domainId === FINANCE_SHARE_DOMAIN_ID &&
    root.entityType === FINANCE_SHARE_ROOT_ENTITY_TYPE
  );
}

function isFinanceStoreRoot(root: AccessResolutionRequest["root"]): boolean {
  return (
    root.domainId === FINANCE_SHARE_DOMAIN_ID &&
    root.entityType === FINANCE_SHARE_STORE_ENTITY_TYPE
  );
}

function createScopeArgs(args: VisibleScopeArgs): ScopeArgs {
  return {
    scope: args.scope,
    groupId: args.groupId,
  };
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

function projectTransactionRow(doc: Doc<"finance_transactions">): VisibleTransactionRow | null {
  if (!VISIBLE_TRANSACTION_KINDS.has(doc.kind)) {
    return null;
  }
  if (doc.deletedAt) return null;
  if (!(doc.amount > 0)) return null;
  if (doc.isSplit === true) {
    // Split parents are surfaced as their child lines.
    return null;
  }
  return {
    id: doc._id,
    parentId: doc._id,
    isSplitChild: false,
    occurredAt: doc.occurredAt,
    dayKey: doc.dayKey,
    amount: doc.amount,
    ...(doc.categoryId ? { categoryId: doc.categoryId } : {}),
    ...(doc.toAccountId ? { toAccountId: doc.toAccountId } : {}),
    ...(doc.loanId ? { loanId: doc.loanId } : {}),
    ...(doc.recurringId ? { recurringId: doc.recurringId } : {}),
    ...(doc.storeId ? { storeId: doc.storeId } : {}),
    ...(doc.splitGroupId ? { splitGroupId: doc.splitGroupId } : {}),
    ...(doc.splitStatus ? { splitStatus: doc.splitStatus } : {}),
    ...(doc.savingId ? { savingId: doc.savingId as unknown as Id<"finance_goals"> } : {}),
    accountId: doc.accountId,
    kind: doc.kind,
    ...(doc.pillar ? { pillar: doc.pillar as ExpandedLine["pillar"] } : {}),
    ...(doc.goalAllocations && doc.goalAllocations.length > 0
      ? { goalAllocations: doc.goalAllocations }
      : {}),
    // Credit-card cycle / budget-inclusion flags. Added in Phase 0
    // (schema) and Phase 6 (badge). These power the
    // TransactionAttributeBadge in the list. Without this
    // projection the badge component would see `undefined` for
    // every row.
    ...(doc.excludeFromBudget ? { excludeFromBudget: true } : {}),
    ...(doc.cycleAttributionStatus ? { cycleAttributionStatus: doc.cycleAttributionStatus } : {}),
    // Wall-clock time-of-day (HH:mm in device tz). Informational
    // only. Phase: HH:MM feature.
    ...(doc.transactionTime ? { transactionTime: doc.transactionTime } : {}),
  };
}

function createAccessDependencies(ctx: QueryCtx) {
  return {
    findBilateralGrants: async (request: AccessResolutionRequest) => await findBilateralGrants(ctx, request),
    findGroupGrants: async (request: AccessResolutionRequest) => await findGroupGrants(ctx, request),
    isGroupMember: async (groupId: string, requesterId: Id<"users">) => await isGroupMember(ctx, groupId as Id<"social_groups">, requesterId),
  };
}

function createFinanceTraversalLookup(
  ctx: QueryCtx,
  account: Doc<"finance_accounts">,
): FinanceShareTraversalLookup {
  return {
    getAccount: async (accountId) => await ctx.db.get(accountId),
    getCategory: async (categoryId) => await ctx.db.get(categoryId),
    getStore: async (storeId) => await ctx.db.get(storeId),
    listTransactionsByAccount: async (accountId, limit) => {
      if (accountId !== account._id) {
        return [];
      }

      const [ownedRows, groupedRows] = await Promise.all([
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
      ]);

      return dedupeById([...ownedRows, ...groupedRows]).slice(0, limit);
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
      const uniqueIds = Array.from(new Set(categoryIds));
      const result: Doc<"finance_budget_rules">[] = [];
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
    .filter((grant) => grant.isActive && !grant.revokedAt && isFinanceAccountRoot(grant.root))
    .sort(sortByVisibilityDate);
}

async function loadSharedSnapshots(
  ctx: QueryCtx,
  requesterId: Id<"users">,
  scopeArgs: ScopeArgs,
): Promise<SharedEntitySnapshot[]> {
  const resolver = createFinanceAccessResolver(ctx);
  const grants = await loadActiveShareGrantsForRequester(ctx, requesterId);
  const snapshots: SharedEntitySnapshot[] = [];
  const seenRoots = new Set<string>();

  for (const grant of grants) {
    const accountId = grant.root.entityId as Id<"finance_accounts">;
    const account = await ctx.db.get(accountId);
    if (!account || account.isDeleted || account.userId !== grant.ownerId) {
      continue;
    }

    if (!matchesScope(account.groupId, scopeArgs)) {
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
    const transactionIds = new Set<Id<"finance_transactions">>();
    const categoryIds = new Set<Id<"finance_categories">>();
    const loanIds = new Set<Id<"finance_loans">>();
    const recurringIds = new Set<Id<"finance_recurring">>();
    const storeIds = new Set<Id<"finance_stores">>();

    for (const entity of visibleRefs) {
      if (entity.entityType === "transaction") {
        transactionIds.add(entity.entityId as Id<"finance_transactions">);
      } else if (entity.entityType === "category") {
        categoryIds.add(entity.entityId as Id<"finance_categories">);
      } else if (entity.entityType === "loan") {
        loanIds.add(entity.entityId as Id<"finance_loans">);
      } else if (entity.entityType === "recurring") {
        recurringIds.add(entity.entityId as Id<"finance_recurring">);
      } else if (entity.entityType === "store") {
        storeIds.add(entity.entityId as Id<"finance_stores">);
      }
    }

    const [transactions, categories, loans, recurring, stores] = await Promise.all([
      Promise.all(Array.from(transactionIds).map((transactionId) => ctx.db.get(transactionId))),
      Promise.all(Array.from(categoryIds).map((categoryId) => ctx.db.get(categoryId))),
      Promise.all(Array.from(loanIds).map((loanId) => ctx.db.get(loanId))),
      Promise.all(Array.from(recurringIds).map((recurringId) => ctx.db.get(recurringId))),
      Promise.all(Array.from(storeIds).map((storeId) => ctx.db.get(storeId))),
    ]);

    snapshots.push({
      ownerId: grant.ownerId,
      access,
      account,
      transactions: transactions.filter((row): row is Doc<"finance_transactions"> => row !== null),
      categories: categories.filter((row): row is Doc<"finance_categories"> => row !== null),
      loans: loans.filter((row): row is Doc<"finance_loans"> => row !== null),
      recurring: recurring.filter((row): row is Doc<"finance_recurring"> => row !== null && !row.isDeleted),
      stores: stores.filter((row): row is Doc<"finance_stores"> => row !== null && !row.isDeleted),
    });
  }

  return snapshots;
}

function applyTransactionToAccountBalance(
  tx: VisibleTransactionRow,
  accountId: Id<"finance_accounts">,
): number {
  if (tx.kind === "transfer") {
    if (tx.accountId === accountId) return -tx.amount;
    if (tx.toAccountId === accountId) return tx.amount;
    return 0;
  }

  if (tx.accountId !== accountId) {
    return 0;
  }

  if (tx.kind === "income" || tx.kind === "initial_balance") return tx.amount;
  return -tx.amount;
}

function groupTotalsByCategory(
  categories: Doc<"finance_categories">[],
  baseTotals: Map<Id<"finance_categories">, number>,
): {
  rows: {
    categoryId: Id<"finance_categories">;
    parentIds?: Id<"finance_categories">[];
    name: string;
    total: number;
    isLeaf: boolean;
  }[];
} {
  const categoryMap = new Map<Id<"finance_categories">, Doc<"finance_categories">>();
  const childrenMap = new Map<Id<"finance_categories">, Id<"finance_categories">[]>();

  for (const category of categories) {
    categoryMap.set(category._id, category);
    for (const parentId of category.parentIds ?? []) {
      const list = childrenMap.get(parentId) ?? [];
      list.push(category._id);
      childrenMap.set(parentId, list);
    }
  }

  const totals = new Map<Id<"finance_categories">, number>(baseTotals);

  const nodesByDepth = [...categories].sort((a, b) => {
    const depthOf = (item: Doc<"finance_categories">, visited = new Set<Id<"finance_categories">>()): number => {
      const parentIds = item.parentIds ?? [];
      if (parentIds.length === 0) return 0;
      if (visited.has(item._id)) return 0;
      visited.add(item._id);
      let maxDepth = 0;
      for (const parentId of parentIds) {
        const parent = categoryMap.get(parentId);
        if (parent) {
          maxDepth = Math.max(maxDepth, depthOf(parent, visited) + 1);
        }
      }
      return maxDepth;
    };
    return depthOf(b) - depthOf(a);
  });

  for (const node of nodesByDepth) {
    for (const parentId of node.parentIds ?? []) {
      totals.set(parentId, (totals.get(parentId) ?? 0) + (totals.get(node._id) ?? 0));
    }
  }

  const rows = categories.map((category) => ({
    categoryId: category._id,
    ...(category.parentIds?.length ? { parentIds: category.parentIds } : {}),
    name: category.name,
    total: totals.get(category._id) ?? 0,
    isLeaf: (childrenMap.get(category._id) ?? []).length === 0,
  }));

  rows.sort((a, b) => b.total - a.total);
  return { rows };
}

function collectSharedDocs<T extends { _id: string }>(
  snapshots: readonly SharedEntitySnapshot[],
  selector: (snapshot: SharedEntitySnapshot) => readonly T[],
): T[] {
  return dedupeById(snapshots.flatMap((snapshot) => selector(snapshot)));
}

function filterVisibleTransactions(
  transactions: readonly VisibleTransactionRow[],
  args: {
    accountId?: Id<"finance_accounts">;
    categoryId?: Id<"finance_categories">;
    kind?: VisibleTransactionRow["kind"];
    splitGroupId?: string;
    monthKey?: string;
    scope: ScopeArgs;
  },
): VisibleTransactionRow[] {
  let rows = transactions;

  if (args.accountId) {
    rows = rows.filter((row) => row.accountId === args.accountId || row.toAccountId === args.accountId);
  }

  if (args.categoryId) {
    rows = rows.filter((row) => row.categoryId === args.categoryId);
  }

  if (args.kind) {
    rows = rows.filter((row) => row.kind === args.kind);
  }

  if (args.splitGroupId) {
    rows = rows.filter((row) => row.splitGroupId === args.splitGroupId);
  }

  if (args.monthKey) {
    const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
    rows = rows.filter((row) => row.occurredAt >= startMs && row.occurredAt < endMsExclusive);
  }

  rows = rows.slice().sort((a, b) => {
    const byTime = b.occurredAt - a.occurredAt;
    if (byTime !== 0) return byTime;
    const ta = a.transactionTime ?? '';
    const tb = b.transactionTime ?? '';
    return tb.localeCompare(ta);
  });
  return rows.slice(0, MAX_VISIBLE_ROWS);
}

export const listVisibleAccounts = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = createScopeArgs(args);
    if (scopeArgs.scope === "shared") {
      return (await getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs))
        .filter((account) => !account.isDeleted)
        .map((account) => ({
          id: account._id,
          groupId: account.groupId,
          ...readAccountData(account),
        }));
    }

    // Lightweight shared-account load — replaces the previous
    // loadSharedSnapshots which fetched ALL entity types (transactions,
    // categories, loans, stores, recurring) from every grant but only
    // the account docs were used. We query grants directly and only
    // load the referenced account docs.
    const grants = await loadActiveShareGrantsForRequester(ctx, userId);
    const sharedAccountIds = new Set<Id<"finance_accounts">>();
    for (const grant of grants) {
      if (!grant.isActive || grant.revokedAt) continue;
      if (grant.root.entityType !== "account") continue;
      const accountId = grant.root.entityId as Id<"finance_accounts">;
      sharedAccountIds.add(accountId);
    }
    const rawSharedAccounts = (
      await Promise.all(
        Array.from(sharedAccountIds).map((id) => ctx.db.get(id)),
      )
    ).filter((a): a is Doc<"finance_accounts"> => a !== null && !a.isDeleted);
    // Apply the same scope filter the original loadSharedSnapshots used.
    const sharedAccounts = rawSharedAccounts.filter((a) => matchesScope(a.groupId, scopeArgs));
    const ownedAccounts = await getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs);

    const rows = dedupeById([...ownedAccounts, ...sharedAccounts])
      .filter((account) => !account.isDeleted)
      .map((account) => ({
        id: account._id,
        groupId: account.groupId,
        ...readAccountData(account),
      }));

    return rows;
  },
});

export const listVisibleTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    monthKey: v.optional(v.string()),
    accountId: v.optional(v.id("finance_accounts")),
    categoryId: v.optional(v.id("finance_categories")),
    kind: v.optional(
      v.union(
        v.literal("income"),
        v.literal("expense"),
        v.literal("transfer"),
      ),
    ),
    splitGroupId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = createScopeArgs(args);
    if (scopeArgs.scope === "shared") {
      const sharedTransactions = await listSharedFinanceTransactions(ctx, userId, scopeArgs, {
        monthKey: args.monthKey,
        accountId: args.accountId,
        categoryId: args.categoryId,
        kind: args.kind,
        splitGroupId: args.splitGroupId,
      });

      return sharedTransactions;
    }

    const ownedTransactions = args.monthKey
      ? await listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey)
      : await listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs);
    const sharedSnapshots = await loadSharedSnapshots(ctx, userId, scopeArgs);
    const sharedParentDocs = collectSharedDocs(sharedSnapshots, (snapshot) => snapshot.transactions)
      .filter((row) => row.isSplit !== true && !row.deletedAt);
    const sharedItemsByParent = await batchLoadSplitItems(
      ctx,
      sharedParentDocs.map((r) => r._id),
    );
    const sharedLines = expandSplits(sharedParentDocs, sharedItemsByParent);

    const rows = filterVisibleTransactions([...ownedTransactions, ...sharedLines], {
      accountId: args.accountId,
      categoryId: args.categoryId,
      kind: args.kind,
      splitGroupId: args.splitGroupId,
      monthKey: args.monthKey,
      scope: scopeArgs,
    });

    return rows;
  },
});

export const listVisibleDashboardData = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        monthKey: args.monthKey,
        summary: {
          monthKey: args.monthKey,
          income: 0,
          expense: 0,
          netBalance: 0,
          categories: [],
        },
        accounts: {
          currency: "EUR",
          netWorth: 0,
          accounts: [],
        },
        loans: {
          currency: "EUR",
          loans: [],
        },
        savings: [],
      };
    }

    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = createScopeArgs(args);
    if (scopeArgs.scope === "shared") {
      const [categories, loans, savings, ownedMonthTransactions, ownedAllTransactions, ownedAccounts] = await Promise.all([
        getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
        getFinanceLoans(ctx, userId, userGroupIds, scopeArgs),
        getFinanceSavings(ctx, userId, userGroupIds, scopeArgs),
        listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
        listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
        getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs),
      ]);

      const monthTransactions = filterVisibleTransactions(ownedMonthTransactions, {
        monthKey: args.monthKey,
        scope: scopeArgs,
      });
      const allTransactions = filterVisibleTransactions(ownedAllTransactions, {
        scope: scopeArgs,
      });

      let income = 0;
      let expense = 0;
      let creditExpense = 0;
      const baseTotals = new Map<Id<"finance_categories">, number>();
      const accountTypeMap = new Map<Id<"finance_accounts">, string>();
      for (const account of ownedAccounts) {
        accountTypeMap.set(account._id, account.type);
      }

      for (const tx of monthTransactions) {
        if (tx.kind === "transfer") {
          continue;
        }

        if (tx.kind === "initial_balance") continue;

        if (tx.kind === "income") income += tx.amount;
        if (tx.kind === "expense") {
          const accountType = accountTypeMap.get(tx.accountId);
          if (accountType === "credit") {
            creditExpense += tx.amount;
          } else {
            expense += tx.amount;
          }
        }
        if (!tx.categoryId) continue;

        baseTotals.set(tx.categoryId, (baseTotals.get(tx.categoryId) ?? 0) + tx.amount);
      }

      const summary = {
        monthKey: args.monthKey,
        income,
        expense,
        creditExpense,
        netBalance: income - expense,
        categories: groupTotalsByCategory(categories, baseTotals).rows,
      };

    const activeAccounts = ownedAccounts.filter((account) => !account.isDeleted);
    const accountRows = activeAccounts.map((account) => {
      const movement = allTransactions.reduce((sum, tx) => sum + applyTransactionToAccountBalance(tx, account._id), 0);
      return {
        accountId: account._id,
        name: account.name,
        type: account.type,
        currency: account.currency,
        initialBalance: account.initialBalance,
        movement,
        balance: account.initialBalance + movement,
        parentAccountId: account.parentAccountId,
        creditLimit: account.creditLimit,
        paymentDay: account.paymentDay,
        resetDay: account.resetDay,
        installmentMonths: account.installmentMonths,
        interestRate: account.interestRate,
        closingTime: account.closingTime,
        timezone: account.timezone,
      };
    });

      const paidByLoan = new Map<Id<"finance_loans">, number>();
      for (const tx of allTransactions) {
        if (!(tx.kind === "expense" && tx.loanId)) {
          continue;
        }

        paidByLoan.set(tx.loanId, (paidByLoan.get(tx.loanId) ?? 0) + tx.amount);
      }

      const loansProjection = loans
        .filter((loan) => !loan.isDeleted)
        .map((loan) => {
          const totalPaid = paidByLoan.get(loan._id) ?? 0;
          const originalPrincipal = loan.remainingPrincipal + totalPaid;
          const remainingPrincipal = loan.remainingPrincipal;
          return {
            loanId: loan._id,
            name: loan.name,
            principal: originalPrincipal,
            interestRate: loan.initialRate,
            termMonths: loan.termMonths,
            startDate: loan.startDate,
            type: loan.rateType,
            totalPaid,
            remainingPrincipal,
            progress: originalPrincipal <= 0 ? 0 : Math.min(totalPaid / originalPrincipal, 1),
          };
        });

      const savingsProjection = savings
        .filter((saving) => !saving.isDeleted)
        .map((saving) => ({
          savingId: saving._id,
          name: saving.name,
          targetAmount: saving.targetAmount,
          targetDate: saving.targetDate,
          totalSaved: 0,
          remaining: saving.targetAmount,
          progress: 0,
        }));

      return {
        monthKey: args.monthKey,
        summary,
        accounts: {
          currency: "EUR",
          netWorth: accountRows.reduce((sum, row) => sum + row.balance, 0),
          accounts: accountRows,
        },
        loans: {
          currency: "EUR",
          loans: loansProjection,
        },
        savings: savingsProjection,
      };
    }

    const [ownedCategories, ownedLoans, ownedSavings, ownedMonthTransactions, ownedAllTransactions, ownedAccounts, sharedSnapshots] =
      await Promise.all([
        getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
        getFinanceLoans(ctx, userId, userGroupIds, scopeArgs),
        getFinanceSavings(ctx, userId, userGroupIds, scopeArgs),
        listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
        listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
        getFinanceAccounts(ctx, userId, userGroupIds, scopeArgs),
        loadSharedSnapshots(ctx, userId, scopeArgs),
      ]);

    const sharedAccounts = collectSharedDocs(sharedSnapshots, (snapshot) => [snapshot.account]);
    const sharedCategories = collectSharedDocs(sharedSnapshots, (snapshot) => snapshot.categories);
    const sharedLoans = collectSharedDocs(sharedSnapshots, (snapshot) => snapshot.loans);

    const categories = dedupeById([...ownedCategories, ...sharedCategories]);
    const loans = dedupeById([...ownedLoans, ...sharedLoans]);
    const accounts = dedupeById([...ownedAccounts, ...sharedAccounts]);
    const monthTransactions = filterVisibleTransactions(ownedMonthTransactions, {
      monthKey: args.monthKey,
      scope: scopeArgs,
    });
    const allTransactions = filterVisibleTransactions(ownedAllTransactions, {
      scope: scopeArgs,
    });

    let income = 0;
    let expense = 0;
    let creditExpense = 0;
    const baseTotals = new Map<Id<"finance_categories">, number>();
    const accountTypeMap = new Map<Id<"finance_accounts">, string>();
    for (const account of accounts) {
      accountTypeMap.set(account._id, account.type);
    }

    for (const tx of monthTransactions) {
      if (tx.kind === "transfer") {
        continue;
      }

      if (tx.kind === "initial_balance") continue;

      if (tx.kind === "income") income += tx.amount;
      if (tx.kind === "expense") {
        const accountType = accountTypeMap.get(tx.accountId);
        if (accountType === "credit") {
          creditExpense += tx.amount;
        } else {
          expense += tx.amount;
        }
      }
      if (!tx.categoryId) continue;

      baseTotals.set(tx.categoryId, (baseTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const summary = {
      monthKey: args.monthKey,
      income,
      expense,
      creditExpense,
      netBalance: income - expense,
      categories: groupTotalsByCategory(categories, baseTotals).rows,
    };

    const activeAccounts = accounts.filter((account) => !account.isDeleted);
    const accountRows = activeAccounts.map((account) => {
      const movement = allTransactions.reduce((sum, tx) => sum + applyTransactionToAccountBalance(tx, account._id), 0);
      return {
        accountId: account._id,
        name: account.name,
        type: account.type,
        currency: account.currency,
        initialBalance: account.initialBalance,
        movement,
        balance: account.initialBalance + movement,
        parentAccountId: account.parentAccountId,
        creditLimit: account.creditLimit,
        paymentDay: account.paymentDay,
        resetDay: account.resetDay,
        installmentMonths: account.installmentMonths,
        interestRate: account.interestRate,
        closingTime: account.closingTime,
        timezone: account.timezone,
      };
    });

    const paidByLoan = new Map<Id<"finance_loans">, number>();
    for (const tx of allTransactions) {
      if (!(tx.kind === "expense" && tx.loanId)) {
        continue;
      }

      paidByLoan.set(tx.loanId, (paidByLoan.get(tx.loanId) ?? 0) + tx.amount);
    }

    const loansProjection = loans
      .filter((loan) => !loan.isDeleted)
      .map((loan) => {
        const totalPaid = paidByLoan.get(loan._id) ?? 0;
        const originalPrincipal = loan.remainingPrincipal + totalPaid;
        const remainingPrincipal = loan.remainingPrincipal;
        return {
          loanId: loan._id,
          name: loan.name,
          principal: originalPrincipal,
          interestRate: loan.initialRate,
          termMonths: loan.termMonths,
          startDate: loan.startDate,
          type: loan.rateType,
          totalPaid,
          remainingPrincipal,
          progress: originalPrincipal <= 0 ? 0 : Math.min(totalPaid / originalPrincipal, 1),
        };
      });

    const savingsByGoal = new Map<string, number>();
    for (const tx of allTransactions) {
      if (!(tx.kind === "expense" && tx.savingId)) {
        continue;
      }

      const key = tx.savingId as unknown as string;
      savingsByGoal.set(key, (savingsByGoal.get(key) ?? 0) + tx.amount);
    }

    const savingsProjection = ownedSavings
      .filter((saving) => !saving.isDeleted)
      .map((saving) => {
        const totalSaved = savingsByGoal.get(saving._id as unknown as string) ?? 0;
        return {
          savingId: saving._id,
          name: saving.name,
          targetAmount: saving.targetAmount,
          targetDate: saving.targetDate,
          totalSaved,
          remaining: Math.max(saving.targetAmount - totalSaved, 0),
          progress: saving.targetAmount > 0 ? Math.min(totalSaved / saving.targetAmount, 1) : 0,
        };
      });

    return {
      monthKey: args.monthKey,
      summary,
      accounts: {
        currency: "EUR",
        netWorth: accountRows.reduce((sum, row) => sum + row.balance, 0),
        accounts: accountRows,
      },
      loans: {
        currency: "EUR",
        loans: loansProjection,
      },
      savings: savingsProjection,
    };
  },
});
