/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import type { Id } from "../_generated/dataModel";
import {
  loadUserVisibleAccountIds,
  loadUserVisibleCategoryIds,
} from "../finance/visibilityLoader";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function insertUser(
  t: ReturnType<typeof convexTest>,
): Promise<Id<"users">> {
  return await t.run(async (ctx) => ctx.db.insert("users", {}));
}

async function insertAccount(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    groupId?: Id<"finance_groups">;
    name?: string;
    isDeleted?: boolean;
  },
): Promise<Id<"finance_accounts">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: args.userId,
      ...(args.groupId ? { groupId: args.groupId } : {}),
      name: args.name ?? "Test account",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: args.isDeleted ?? false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertCategory(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    groupId?: Id<"finance_groups">;
    name?: string;
    isDeleted?: boolean;
    parentIds?: Id<"finance_categories">[];
  },
): Promise<Id<"finance_categories">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: args.userId,
      ...(args.groupId ? { groupId: args.groupId } : {}),
      ...(args.parentIds ? { parentIds: args.parentIds } : {}),
      name: args.name ?? "Test category",
      isDeleted: args.isDeleted ?? false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertTransaction(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    groupId?: Id<"finance_groups">;
    accountId: Id<"finance_accounts">;
    categoryId?: Id<"finance_categories">;
    dayKey?: string;
  },
): Promise<Id<"finance_transactions">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("finance_transactions", {
      userId: args.userId,
      ...(args.groupId ? { groupId: args.groupId } : {}),
      accountId: args.accountId,
      ...(args.categoryId ? { categoryId: args.categoryId } : {}),
      dayKey: args.dayKey ?? "2026-01-15",
      occurredAt: 0,
      kind: "expense",
      amount: 10,
      isSplit: false,
      excludeFromBudget: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

async function insertActiveGrant(
  t: ReturnType<typeof convexTest>,
  args: {
    ownerId: Id<"users">;
    granteeId: Id<"users">;
    entityType: "account" | "category" | "store";
    entityId: string;
  },
): Promise<Id<"social_share_grants">> {
  return await t.run(async (ctx) =>
    ctx.db.insert("social_share_grants", {
      ownerId: args.ownerId,
      granterId: args.ownerId,
      granteeId: args.granteeId,
      root: {
        domainId: "finance",
        entityType: args.entityType,
        entityId: args.entityId,
      },
      isActive: true,
      grantedAt: 0,
    }),
  );
}

describe("visibilityLoader: loadUserVisibleAccountIds", () => {
  it("returns the user's own account", async () => {
    const t = convexTest({ schema, modules });
    const userId = await insertUser(t);
    const accountId = await insertAccount(t, { userId });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, userId, []),
    );

    expect(ids).toContain(accountId);
    expect(ids.length).toBe(1);
  });

  it("returns the user's own account even when soft-deleted accounts are excluded", async () => {
    const t = convexTest({ schema, modules });
    const userId = await insertUser(t);
    const liveAccountId = await insertAccount(t, { userId, name: "Live" });
    await insertAccount(t, { userId, name: "Deleted", isDeleted: true });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, userId, []),
    );

    expect(ids).toContain(liveAccountId);
    expect(ids.length).toBe(1);
  });

  it("adds an account reachable through an active bilateral grant", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const ownersAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Owner's account",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: ownersAccountId,
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, granteeId, []),
    );

    expect(ids).toContain(ownersAccountId);
    expect(ids.length).toBe(1);
  });

  it("does not add an account whose grant is revoked", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const ownersAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Owner's account",
    });
    const grantId = await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: ownersAccountId,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(grantId, { revokedAt: 1 });
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, granteeId, []),
    );

    expect(ids).not.toContain(ownersAccountId);
    expect(ids.length).toBe(0);
  });

  it("does not add an account whose grant is inactive", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const ownersAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Owner's account",
    });
    const grantId = await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: ownersAccountId,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(grantId, { isActive: false });
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, granteeId, []),
    );

    expect(ids).not.toContain(ownersAccountId);
  });

  it("ignores category-root and store-root grants (only account-root is treated as an account grant)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const categoryId = await insertCategory(t, { userId: ownerId });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "category",
      entityId: categoryId,
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, granteeId, []),
    );

    expect(ids.length).toBe(0);
  });

  it("unions own accounts and grant-reachable accounts with dedup", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const ownAccountId = await insertAccount(t, {
      userId: granteeId,
      name: "Own",
    });
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, granteeId, []),
    );

    expect(ids).toContain(ownAccountId);
    expect(ids).toContain(sharedAccountId);
    expect(ids.length).toBe(2);
  });

  it("does not include accounts owned by a different user without a grant", async () => {
    const t = convexTest({ schema, modules });
    const userId = await insertUser(t);
    const otherUserId = await insertUser(t);
    const othersAccountId = await insertAccount(t, {
      userId: otherUserId,
      name: "Other's account",
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, userId, []),
    );

    expect(ids).not.toContain(othersAccountId);
    expect(ids.length).toBe(0);
  });

  it("returns the granted id even when the account is soft-deleted (caller must re-check liveness)", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const accountId = await insertAccount(t, {
      userId: ownerId,
      name: "Soft-deleted",
      isDeleted: true,
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: accountId,
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleAccountIds(ctx, granteeId, []),
    );

    // The helper trusts the grant and returns the id. Consumers must
    // re-check `account.isDeleted` before using it. This documents
    // the contract: the helper returns ids; liveness is the
    // caller's responsibility.
    expect(ids).toContain(accountId);
  });
});

describe("visibilityLoader: loadUserVisibleCategoryIds", () => {
  it("returns the user's own category", async () => {
    const t = convexTest({ schema, modules });
    const userId = await insertUser(t);
    const categoryId = await insertCategory(t, { userId });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, userId, []),
    );

    expect(ids).toContain(categoryId);
    expect(ids.length).toBe(1);
  });

  it("returns categories owned by users on other accounts when a grant exposes the account", async () => {
    // Setup: B creates a private category. A owns an account. A
    // grants B the account. B creates a transaction on A's account
    // using the private category. createTransaction reattributes
    // the transaction to A. The owner (A) should be able to see
    // B's category via the visible-account derivation.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const ownersAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Owner's account",
    });
    const granteesCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Grantee's category",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: ownersAccountId,
    });
    await insertTransaction(t, {
      userId: ownerId, // reattributed to account owner
      accountId: ownersAccountId,
      categoryId: granteesCategoryId,
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, ownerId, []),
    );

    expect(ids).toContain(granteesCategoryId);
  });

  it("does NOT include a grantee's category used only on a private account", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const granteesPrivateAccountId = await insertAccount(t, {
      userId: granteeId,
      name: "Grantee's private",
    });
    const categoryOnSharedId = await insertCategory(t, {
      userId: granteeId,
      name: "Used on shared",
    });
    const categoryOnPrivateId = await insertCategory(t, {
      userId: granteeId,
      name: "Used on private only",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: categoryOnSharedId,
    });
    await insertTransaction(t, {
      userId: granteeId,
      accountId: granteesPrivateAccountId,
      categoryId: categoryOnPrivateId,
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, ownerId, []),
    );

    expect(ids).toContain(categoryOnSharedId);
    expect(ids).not.toContain(categoryOnPrivateId);
  });

  it("returns categories from group membership", async () => {
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const memberId = await insertUser(t);
    const groupId = await t.run(async (ctx) =>
      ctx.db.insert("finance_groups", {
        name: "Test group",
        ownerId,
        createdAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_group_members", {
        groupId,
        userId: memberId,
        role: "member",
        createdAt: 0,
      }),
    );
    const groupCategoryId = await insertCategory(t, {
      userId: ownerId,
      groupId,
      name: "Group category",
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, memberId, [groupId]),
    );

    expect(ids).toContain(groupCategoryId);
  });

  it("ignores soft-deleted categories", async () => {
    const t = convexTest({ schema, modules });
    const userId = await insertUser(t);
    const liveCategoryId = await insertCategory(t, {
      userId,
      name: "Live",
    });
    await insertCategory(t, { userId, name: "Deleted", isDeleted: true });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, userId, []),
    );

    expect(ids).toContain(liveCategoryId);
    expect(ids.length).toBe(1);
  });

  it("ignores soft-deleted transactions when deriving from visible accounts", async () => {
    // The category must NOT be owned by the user — otherwise the
    // OWNED path would surface it regardless of transaction
    // liveness. Here the category is owned by a grantee; the only
    // way the user could see it is through the visible-account
    // derivation. A transaction marked deletedAt should not count
    // as a usage.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const categoryUsedByLiveTxId = await insertCategory(t, {
      userId: granteeId,
      name: "Used by live tx",
    });
    const categoryUsedByDeletedTxId = await insertCategory(t, {
      userId: granteeId,
      name: "Used by deleted tx only",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: categoryUsedByLiveTxId,
    });
    const deletedTxId = await insertTransaction(t, {
      userId: ownerId,
      accountId: sharedAccountId,
      categoryId: categoryUsedByDeletedTxId,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch(deletedTxId, { deletedAt: 1 });
    });

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, ownerId, []),
    );

    expect(ids).toContain(categoryUsedByLiveTxId);
    expect(ids).not.toContain(categoryUsedByDeletedTxId);
  });

  it("returns an empty array when the user has nothing", async () => {
    const t = convexTest({ schema, modules });
    const userId = await insertUser(t);

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, userId, []),
    );

    expect(ids.length).toBe(0);
  });

  it("includes a grantee's category used only by a recurring on the shared account (not by a transaction)", async () => {
    // The previous version of the helper only scanned
    // transactions, so a category the grantee attached to a
    // recurring (but never used in a transaction) on the owner's
    // shared account was invisible to the owner. This is the
    // exact shape of the dev-DB scenario: B's recurrings
    // (Hipoteca Cuenca, Prestamo coche, Alquiler Cuenca, Nomina J)
    // sit on A's Sabadell account; the only transaction is the
    // 30€ one with Gasolina. The owner was missing 4 of the 5
    // categories they should see.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const categoryOnlyInRecurringId = await insertCategory(t, {
      userId: granteeId,
      name: "Only-in-recurring",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    // No transaction on the shared account. Only a recurring.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: granteeId,
        accountId: sharedAccountId,
        categoryId: categoryOnlyInRecurringId,
        name: "Recurring only",
        amount: 100,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 15,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, ownerId, []),
    );

    expect(ids).toContain(categoryOnlyInRecurringId);
  });

  it("includes a grantee's category used by a loan's associated recurring on the shared account", async () => {
    // Loans don't have a categoryId directly — the category lives
    // on the loan's associated recurring. Verify the loan +
    // recurring case is reachable through the recurring scan.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const loanCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Loan category",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId: granteeId,
        accountId: sharedAccountId,
        name: "Loan",
        startDate: "2026-01-01",
        termMonths: 12,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 100,
        firstInstallment: 100,
        firstInstallmentDayKey: "2026-01-01",
        remainingPrincipal: 1000,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: granteeId,
        accountId: sharedAccountId,
        categoryId: loanCategoryId,
        loanId,
        name: "Loan payment",
        amount: 100,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, ownerId, []),
    );

    expect(ids).toContain(loanCategoryId);
  });

  it("does not include a grantee's category if their recurring/loan is on a private account not reachable by the owner", async () => {
    // The recurring is on B's private account, not on A's shared
    // account. Even though A is a grantee on the shared account,
    // the private account is not visible to A. So the category
    // attached to the private recurring should not surface.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const granteesPrivateAccountId = await insertAccount(t, {
      userId: granteeId,
      name: "Grantee's private",
    });
    const privateCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "On private only",
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: granteeId,
        accountId: granteesPrivateAccountId,
        categoryId: privateCategoryId,
        name: "Private recurring",
        amount: 50,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 15,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, ownerId, []),
    );

    expect(ids).not.toContain(privateCategoryId);
  });

  it("includes the parent of a visible category (orphan-aware parent walk)", async () => {
    // The dev-DB scenario: A sees a child category ("Gasolina",
    // child of "Coche") used on a shared account. The parent
    // ("Coche") is owned by the grantee, lives on the grantee's
    // private account, and is NOT in A's visible set otherwise.
    // Without the parent walk, the categories view renders
    // "Gasolina" as an orphan leaf. With the walk, the parent
    // "Coche" is also visible so the tree renders correctly.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const parentCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Coche",
    });
    const childCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Gasolina",
      parentIds: [parentCategoryId],
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    // Child is used on the shared account (recurring), so it's
    // in the visible set. Parent is only included because of
    // the parent walk.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: granteeId,
        accountId: sharedAccountId,
        categoryId: childCategoryId,
        name: "Recurring",
        amount: 50,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, ownerId, []),
    );

    expect(ids).toContain(childCategoryId);
    expect(ids).toContain(parentCategoryId);
  });

  it("walks multiple levels up the parent chain", async () => {
    // Grandparent → parent → grandchild. The grandchild is
    // visible (used on a shared account). The parent and
    // grandparent should also be visible via the chain.
    const t = convexTest({ schema, modules });
    const ownerId = await insertUser(t);
    const granteeId = await insertUser(t);
    const sharedAccountId = await insertAccount(t, {
      userId: ownerId,
      name: "Shared",
    });
    const grandparentCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Grandparent",
    });
    const parentCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Parent",
      parentIds: [grandparentCategoryId],
    });
    const grandchildCategoryId = await insertCategory(t, {
      userId: granteeId,
      name: "Grandchild",
      parentIds: [parentCategoryId],
    });
    await insertActiveGrant(t, {
      ownerId,
      granteeId,
      entityType: "account",
      entityId: sharedAccountId,
    });
    await t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: granteeId,
        accountId: sharedAccountId,
        categoryId: grandchildCategoryId,
        name: "Recurring",
        amount: 25,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 1,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: 0,
        updatedAt: 0,
      }),
    );

    const ids = await t.run(async (ctx) =>
      loadUserVisibleCategoryIds(ctx, ownerId, []),
    );

    expect(ids).toContain(grandchildCategoryId);
    expect(ids).toContain(parentCategoryId);
    expect(ids).toContain(grandparentCategoryId);
  });
});
