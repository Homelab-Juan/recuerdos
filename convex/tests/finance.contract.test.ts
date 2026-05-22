import { describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../_generated/dataModel";

import { adaptFinanceReadModel, createFinanceDomainShareContract } from "../finance/shareContract";
import {
    FINANCE_SHARE_DOMAIN_ID,
    resolveFinanceVisibleEntities,
    type FinanceShareTraversalLookup,
} from "../finance/shareTraversal";
import { createBilateralResolvedGrant, createContractComplianceHarness } from "../shared/social";

type FinanceTestGraph = {
  accounts: Map<Id<"finance_accounts">, Doc<"finance_accounts">>;
  transactions: Doc<"trackerEvents">[];
  categories: Doc<"finance_categories">[];
  loans: Doc<"finance_loans">[];
  recurring: Doc<"finance_recurring">[];
};

function createAccount(
  overrides: Partial<Doc<"finance_accounts">> & { _id: Id<"finance_accounts">; userId: Id<"users"> },
): Doc<"finance_accounts"> {
  return {
    groupId: undefined,
    name: "Account",
    type: "bank",
    currency: "EUR",
    initialBalance: 0,
    currentBalance: 0,
    isDeleted: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as Doc<"finance_accounts">;
}

function createTransaction(
  overrides: Partial<Doc<"trackerEvents">> & {
    _id: Id<"trackerEvents">;
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
  },
): Doc<"trackerEvents"> {
  return {
    groupId: undefined,
    trackerId: "tracker-1" as Id<"userTrackers">,
    trackerType: "finance_transaction",
    occurredAt: 0,
    dayKey: "2026-01-01",
    toAccountId: undefined,
    loanId: undefined,
    savingId: undefined,
    transactionKind: "expense",
    amount: 10,
    splitGroupId: undefined,
    splitStatus: undefined,
    externalRef: undefined,
    parentEventId: undefined,
    cycleDay: undefined,
    cycleLength: undefined,
    data: {
      accountId: overrides.accountId,
      amount: overrides.amount ?? 10,
      categoryId: overrides.categoryId,
      kind: (overrides.transactionKind as "income" | "expense" | "transfer" | "loan_payment" | "saving") ?? "expense",
      ...(overrides.toAccountId ? { toAccountId: overrides.toAccountId } : {}),
      ...(overrides.loanId ? { loanId: overrides.loanId } : {}),
      ...(overrides.savingId ? { savingId: overrides.savingId } : {}),
    },
    source: "manual",
    tags: undefined,
    deletedAt: undefined,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as Doc<"trackerEvents">;
}

function createCategory(
  overrides: Partial<Doc<"finance_categories">> & {
    _id: Id<"finance_categories">;
    userId: Id<"users">;
  },
): Doc<"finance_categories"> {
  return {
    groupId: undefined,
    name: "Category",
    type: "expense",
    parentId: undefined,
    color: undefined,
    icon: undefined,
    isDeleted: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as Doc<"finance_categories">;
}

function createRecurring(
  overrides: Partial<Doc<"finance_recurring">> & {
    _id: Id<"finance_recurring">;
    userId: Id<"users">;
    accountId: Id<"finance_accounts">;
    categoryId: Id<"finance_categories">;
  },
): Doc<"finance_recurring"> {
  return {
    groupId: undefined,
    name: "Recurring",
    amount: 1,
    kind: "expense",
    frequency: "monthly",
    dayOfMonth: 1,
    isActive: true,
    isDeleted: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as Doc<"finance_recurring">;
}

function createLoan(
  overrides: Partial<Doc<"finance_loans">> & {
    _id: Id<"finance_loans">;
    userId: Id<"users">;
  },
): Doc<"finance_loans"> {
  return {
    groupId: undefined,
    name: "Loan",
    principal: 1,
    interestRate: 0,
    termMonths: 1,
    startDate: "2026-01-01",
    monthlyPayment: 1,
    type: "external",
    counterpartyId: undefined,
    isDeleted: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as Doc<"finance_loans">;
}

function createLookup(graph: FinanceTestGraph): FinanceShareTraversalLookup {
  return {
    getAccount: vi.fn(async (accountId) => graph.accounts.get(accountId) ?? null),
    getCategory: vi.fn(async (categoryId) => graph.categories.find((c) => c._id === categoryId) ?? null),
    listTransactionsByAccount: vi.fn(async (accountId, limit) =>
      graph.transactions.filter((transaction) => transaction.accountId === accountId).slice(0, limit),
    ),
    listCategoriesByIds: vi.fn(async (categoryIds, limit) =>
      graph.categories.filter((category) => categoryIds.includes(category._id)).slice(0, limit),
    ),
    listCategoriesByParentId: vi.fn(async (parentId, limit) =>
      graph.categories.filter((c) => c.parentId === parentId && !c.isDeleted).slice(0, limit),
    ),
    listLoansByIds: vi.fn(async (loanIds, limit) =>
      graph.loans.filter((loan) => loanIds.includes(loan._id)).slice(0, limit),
    ),
    listLoansByAccountId: vi.fn(async (accountId, limit) =>
      graph.loans.filter((loan) => loan.accountId === accountId).slice(0, limit),
    ),
    listRecurringByAccountId: vi.fn(async (accountId, limit) =>
      graph.recurring.filter((r) => r.accountId === accountId).slice(0, limit),
    ),
  };
}

function createGraph(): FinanceTestGraph {
  const ownerId = "user-owner" as Id<"users">;
  const otherOwnerId = "user-other" as Id<"users">;
  const accountId = "account-1" as Id<"finance_accounts">;
  const otherAccountId = "account-2" as Id<"finance_accounts">;
  const categoryId = "category-1" as Id<"finance_categories">;
  const otherCategoryId = "category-2" as Id<"finance_categories">;
  const recurringId = "recurring-1" as Id<"finance_recurring">;
  const otherRecurringId = "recurring-2" as Id<"finance_recurring">;
  const loanId = "loan-1" as Id<"finance_loans">;
  const otherLoanId = "loan-2" as Id<"finance_loans">;

  return {
    accounts: new Map([
      [accountId, createAccount({ _id: accountId, userId: ownerId })],
      [otherAccountId, createAccount({ _id: otherAccountId, userId: otherOwnerId })],
    ]),
    transactions: [
      createTransaction({
        _id: "tx-1" as Id<"trackerEvents">,
        userId: ownerId,
        accountId,
        categoryId,
        loanId,
      }),
      createTransaction({
        _id: "tx-2" as Id<"trackerEvents">,
        userId: ownerId,
        accountId,
        categoryId,
      }),
      createTransaction({
        _id: "tx-3" as Id<"trackerEvents">,
        userId: otherOwnerId,
        accountId: otherAccountId,
        categoryId: otherCategoryId,
        loanId: otherLoanId,
      }),
    ],
    categories: [
      createCategory({ _id: categoryId, userId: ownerId }),
      createCategory({ _id: otherCategoryId, userId: otherOwnerId }),
    ],
    recurring: [
      createRecurring({ _id: recurringId, userId: ownerId, accountId, categoryId }),
      createRecurring({ _id: otherRecurringId, userId: otherOwnerId, accountId: otherAccountId, categoryId: otherCategoryId }),
    ],
    loans: [
      createLoan({ _id: loanId, userId: ownerId }),
      createLoan({ _id: otherLoanId, userId: otherOwnerId }),
    ],
  };
}

describe("finance domain share contract", () => {
  it("exposes explicit traversal bounds metadata", async () => {
    const graph = createGraph();
    const lookup = createLookup(graph);
    const contract = createFinanceDomainShareContract(lookup);

    expect(contract.bounds).toMatchObject({
      maxDepth: expect.any(Number),
      maxFanout: expect.any(Number),
      maxVisibleEntities: expect.any(Number),
    });
  });

  it("returns only reachable entities from the shared account root", async () => {
    const graph = createGraph();
    const lookup = createLookup(graph);
    const contract = createFinanceDomainShareContract(lookup);
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root: {
        domainId: FINANCE_SHARE_DOMAIN_ID,
        entityType: "account",
        entityId: "account-1",
      },
      isActive: true,
    });

    const visibleEntities = await contract.resolveVisibleEntities(grant, "user-requester" as Id<"users">);

    expect(visibleEntities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entityType: "account", entityId: "account-1", ownerId: "user-owner" }),
        expect.objectContaining({ entityType: "transaction", entityId: "tx-1", ownerId: "user-owner" }),
        expect.objectContaining({ entityType: "transaction", entityId: "tx-2", ownerId: "user-owner" }),
        expect.objectContaining({ entityType: "category", entityId: "category-1", ownerId: "user-owner" }),
        expect.objectContaining({ entityType: "recurring", entityId: "recurring-1", ownerId: "user-owner" }),
        expect.objectContaining({ entityType: "loan", entityId: "loan-1", ownerId: "user-owner" }),
      ]),
    );

    const visibleIds = visibleEntities.map((entity) => entity.entityId);
    expect(visibleIds.includes("account-2")).toBe(false);
    expect(visibleIds.includes("tx-3")).toBe(false);
    expect(visibleIds.includes("category-2")).toBe(false);
    expect(visibleIds.includes("recurring-2")).toBe(false);
    expect(visibleIds.includes("loan-2")).toBe(false);
  });

  it("filters non-finance tracker events from the shared event table", async () => {
    const graph = createGraph();
    graph.transactions.push(
      createTransaction({
        _id: "tx-health" as Id<"trackerEvents">,
        userId: "user-owner" as Id<"users">,
        accountId: "account-1" as Id<"finance_accounts">,
        categoryId: "category-1" as Id<"finance_categories">,
        trackerType: "weight" as Doc<"trackerEvents">["trackerType"],
        data: {
          entryType: "weight",
          weight: 70,
        } as Doc<"trackerEvents">["data"],
      }),
    );

    const lookup = createLookup(graph);
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root: {
        domainId: FINANCE_SHARE_DOMAIN_ID,
        entityType: "account",
        entityId: "account-1",
      },
      isActive: true,
    });

    const visibleEntities = await resolveFinanceVisibleEntities(grant, "user-requester" as Id<"users">, lookup);

    expect(visibleEntities.transactions.some((entity) => entity.entityId === "tx-health")).toBe(false);
  });

  it("filters duplicate traversal outputs through the visited set", async () => {
    const graph = createGraph();
    graph.transactions.push(
      createTransaction({
        _id: "tx-duplicate" as Id<"trackerEvents">,
        userId: "user-owner" as Id<"users">,
        accountId: "account-1" as Id<"finance_accounts">,
        categoryId: "category-1" as Id<"finance_categories">,
        loanId: "loan-1" as Id<"finance_loans">,
      }),
    );
    graph.categories.push(createCategory({ _id: "category-1" as Id<"finance_categories">, userId: "user-owner" as Id<"users"> }));
    graph.recurring.push(createRecurring({ _id: "recurring-1" as Id<"finance_recurring">, userId: "user-owner" as Id<"users">, accountId: "account-1" as Id<"finance_accounts">, categoryId: "category-1" as Id<"finance_categories"> }));
    graph.loans.push(createLoan({ _id: "loan-1" as Id<"finance_loans">, userId: "user-owner" as Id<"users"> }));

    const lookup = createLookup(graph);
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root: {
        domainId: FINANCE_SHARE_DOMAIN_ID,
        entityType: "account",
        entityId: "account-1",
      },
      isActive: true,
    });

    const visibleEntities = await resolveFinanceVisibleEntities(grant, "user-requester" as Id<"users">, lookup);
    const entityIds = visibleEntities.account
      ? [visibleEntities.account, ...visibleEntities.transactions, ...visibleEntities.categories, ...visibleEntities.recurring, ...visibleEntities.loans].map((entity) => entity.entityId)
      : [];

    expect(new Set(entityIds).size).toBe(entityIds.length);
  });

  it("honors traversal bounds for depth and fanout", async () => {
    const ownerId = "user-owner" as Id<"users">;
    const accountId = "account-1" as Id<"finance_accounts">;
    const categoryId = "category-1" as Id<"finance_categories">;
    const loanId = "loan-1" as Id<"finance_loans">;

    const graph: FinanceTestGraph = {
      accounts: new Map([[accountId, createAccount({ _id: accountId, userId: ownerId })]]),
      transactions: Array.from({ length: 12 }, (_, index) =>
        createTransaction({
          _id: `tx-${index}` as Id<"trackerEvents">,
          userId: ownerId,
          accountId,
          categoryId,
          loanId,
        }),
      ),
      categories: [createCategory({ _id: categoryId, userId: ownerId })],
      recurring: [createRecurring({ _id: "recurring-1" as Id<"finance_recurring">, userId: ownerId, accountId, categoryId })],
      loans: [createLoan({ _id: loanId, userId: ownerId })],
    };

    const lookup = createLookup(graph);
    const grant = createBilateralResolvedGrant({
      ownerId,
      granterId: ownerId,
      granteeId: "user-requester" as Id<"users">,
      root: {
        domainId: FINANCE_SHARE_DOMAIN_ID,
        entityType: "account",
        entityId: accountId,
      },
      isActive: true,
    });

    const result = await resolveFinanceVisibleEntities(grant, "user-requester" as Id<"users">, lookup, {
      maxDepth: 1,
      maxFanout: 2,
    });

    expect(result.transactions).toHaveLength(2);
    expect(result.categories).toHaveLength(0);
    expect(result.recurring).toHaveLength(0);
    expect(result.loans).toHaveLength(0);

    expect(lookup.listTransactionsByAccount).toHaveBeenCalledWith(accountId, 2);
    expect(lookup.listCategoriesByIds).not.toHaveBeenCalled();
    expect(lookup.listRecurringByAccountId).not.toHaveBeenCalled();
    expect(lookup.listLoansByIds).not.toHaveBeenCalled();
  });

  it("denies revoked grants by returning no visible entities", async () => {
    const graph = createGraph();
    const lookup = createLookup(graph);
    const contract = createFinanceDomainShareContract(lookup);
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root: {
        domainId: FINANCE_SHARE_DOMAIN_ID,
        entityType: "account",
        entityId: "account-1",
      },
      isActive: false,
      revokedAt: 123,
    });

    const visibleEntities = await contract.resolveVisibleEntities(grant, "user-requester" as Id<"users">);

    expect(visibleEntities).toEqual([]);
  });

  it("keeps shared data partitioned by owner in the read model adapter", async () => {
    const requesterId = "user-requester" as Id<"users">;
    const readModel = adaptFinanceReadModel(
      [
        { domainId: FINANCE_SHARE_DOMAIN_ID, entityType: "account", entityId: "account-1", ownerId: "user-owner" as Id<"users"> },
        { domainId: FINANCE_SHARE_DOMAIN_ID, entityType: "transaction", entityId: "tx-1", ownerId: "user-owner" as Id<"users"> },
        { domainId: FINANCE_SHARE_DOMAIN_ID, entityType: "category", entityId: "category-1", ownerId: "user-owner" as Id<"users"> },
        { domainId: FINANCE_SHARE_DOMAIN_ID, entityType: "account", entityId: "account-2", ownerId: "user-other" as Id<"users"> },
        { domainId: FINANCE_SHARE_DOMAIN_ID, entityType: "recurring", entityId: "recurring-2", ownerId: "user-other" as Id<"users"> },
      ],
      requesterId,
    );

    expect(readModel.domainId).toBe(FINANCE_SHARE_DOMAIN_ID);
    expect(readModel.requesterId).toBe(requesterId);
    expect(readModel.partitions).toHaveLength(2);
    expect(readModel.partitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ownerId: "user-owner",
          account: expect.arrayContaining([expect.objectContaining({ entityId: "account-1" })]),
          transactions: expect.arrayContaining([expect.objectContaining({ entityId: "tx-1" })]),
          categories: expect.arrayContaining([expect.objectContaining({ entityId: "category-1" })]),
        }),
        expect.objectContaining({
          ownerId: "user-other",
          account: expect.arrayContaining([expect.objectContaining({ entityId: "account-2" })]),
          recurring: expect.arrayContaining([expect.objectContaining({ entityId: "recurring-2" })]),
        }),
      ]),
    );
  });

  it("registers cleanly with the contract compliance harness", async () => {
    const graph = createGraph();
    const lookup = createLookup(graph);
    const contract = createFinanceDomainShareContract(lookup);
    const harness = createContractComplianceHarness(contract);
    const grant = createBilateralResolvedGrant({
      ownerId: "user-owner" as Id<"users">,
      granterId: "user-owner" as Id<"users">,
      granteeId: "user-requester" as Id<"users">,
      root: {
        domainId: FINANCE_SHARE_DOMAIN_ID,
        entityType: "account",
        entityId: "account-1",
      },
      isActive: true,
    });

    harness.registerCase({
      name: "finance account share",
      requesterId: "user-requester" as Id<"users">,
      grant,
      expected: { allowed: true, reason: "bilateral-grant" },
    });

    expect(harness.contract.domainId).toBe(FINANCE_SHARE_DOMAIN_ID);
    expect(harness.cases).toHaveLength(1);

    const visibleEntities = await contract.resolveVisibleEntities(grant, "user-requester" as Id<"users">);
    expect(visibleEntities.length).toBeGreaterThan(0);
  });
});
