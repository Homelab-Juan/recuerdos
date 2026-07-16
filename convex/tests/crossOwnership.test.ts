/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const financeGrantsApi = api as any;

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

type Actor = "A" | "B" | "C";

interface Fixture {
  t: ReturnType<typeof convexTest>;
  userA: Id<"users">;
  userB: Id<"users">;
  userC: Id<"users">;
  accountA: Id<"finance_accounts">;
  accountB: Id<"finance_accounts">;
  categoryA: Id<"finance_categories">;
  categoryB: Id<"finance_categories">;
  storeA: Id<"finance_stores">;
  storeB: Id<"finance_stores">;
  categoryC: Id<"finance_categories">; // A's private category, NOT shared
  budgetA: Id<"finance_budgets">;
  budgetB: Id<"finance_budgets">;
}

interface TestRow {
  name: string;
  entityCreator: Actor;
  actor: Actor;
  expectSuccess: boolean;
  fkCreators?: Partial<Record<string, Actor>>;
}

// ─────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────

function asUser(
  t: Fixture["t"],
  userId: Id<"users">,
) {
  return t.withIdentity({ subject: userId });
}

function userId(f: Fixture, actor: Actor): Id<"users"> {
  return actor === "A" ? f.userA : actor === "B" ? f.userB : f.userC;
}

function pickId(
  f: Fixture,
  actor: Actor | undefined,
  idA: Id<any>,
  idB: Id<any>,
): Id<any> {
  if (actor === "A") return idA;
  if (actor === "B") return idB;
  return idA;
}

// ─────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────

async function createFixture(): Promise<Fixture> {
  const t = convexTest({ schema, modules });

  const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const userC = await t.run(async (ctx) => ctx.db.insert("users", {}));

  const accountA = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: userA,
      name: "A's account",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  const accountB = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId: userB,
      name: "B's account",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  const categoryA = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: userA,
      name: "A's cat",
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  const categoryB = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: userB,
      name: "B's cat",
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  const categoryC = await t.run(async (ctx) =>
    ctx.db.insert("finance_categories", {
      userId: userA,
      name: "A's private cat",
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  const storeA = await t.run(async (ctx) =>
    ctx.db.insert("finance_stores", {
      userId: userA,
      name: "A's store",
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  const storeB = await t.run(async (ctx) =>
    ctx.db.insert("finance_stores", {
      userId: userB,
      name: "B's store",
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  const budgetA = await t.run(async (ctx) =>
    ctx.db.insert("finance_budgets", {
      userId: userA,
      name: "A's budget",
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  const budgetB = await t.run(async (ctx) =>
    ctx.db.insert("finance_budgets", {
      userId: userB,
      name: "B's budget",
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  // Reciprocal share grants on accounts
  await asUser(t, userA).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
    granteeId: userB,
    resourceType: "account",
    resourceId: accountA,
});

  await asUser(t, userB).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
    granteeId: userA,
    resourceType: "account",
    resourceId: accountB,
});

  // Category-root grants (for FK-access tests)
  await asUser(t, userA).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
    granteeId: userB,
    resourceType: "category",
    resourceId: categoryA,
});
  await asUser(t, userB).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
    granteeId: userA,
    resourceType: "category",
    resourceId: categoryB,
});

  // Store-root grants (for FK-access tests)
  await asUser(t, userA).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
    granteeId: userB,
    resourceType: "store",
    resourceId: storeA,
});
  await asUser(t, userB).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
    granteeId: userA,
    resourceType: "store",
    resourceId: storeB,
});

  // Budget-root grants (for FK-access tests)
  await asUser(t, userA).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
    granteeId: userB,
    resourceType: "budget",
    resourceId: budgetA,
});
  await asUser(t, userB).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
    granteeId: userA,
    resourceType: "budget",
    resourceId: budgetB,
});

  return {
    t,
    userA,
    userB,
    userC,
    accountA,
    accountB,
    categoryA,
    categoryB,
    storeA,
    storeB,
    categoryC,
    budgetA,
    budgetB,
  };
}

type FixtureT = Fixture["t"];

// ─────────────────────────────────────────────────────────────
// Matrix builders (Phase 2)
// ─────────────────────────────────────────────────────────────

/**
 * Zero-FK matrix: only varies entityCreator × actor.
 *   entityCreator: A | B
 *   actor:         A | B | C (C = non-member, always denied)
 *
 * Returns (2 × 2) + (2 × 1) = 6 rows.
 */
function zeroFkMatrix(
  entity: string,
  operation: string,
): TestRow[] {
  const rows: TestRow[] = [];
  for (const ec of ["A", "B"] as Actor[]) {
    for (const a of ["A", "B"] as Actor[]) {
      const expected = !(a === "C");
      rows.push({
        name: `${entity}.${operation}: created by ${ec}, acted by ${a} → ${
          ec === a ? "self" : "cross-share"
        } ${expected ? "succeeds" : "denied"}`,
        entityCreator: ec,
        actor: a,
        expectSuccess: expected,
      });
    }
    rows.push({
      name: `${entity}.${operation}: created by ${ec}, acted by C (non-member) → denied`,
      entityCreator: ec,
      actor: "C",
      expectSuccess: false,
    });
  }
  return rows;
}

/**
 * Multi-FK matrix: varies entityCreator × actor × each FK-creator (A|B).
 *   entityCreator: A | B
 *   actor:         A | B
 *   for each FK:   creator A or B
 *
 * Plus 2 control rows (actor=C).
 *
 * Returns (2 × 2 × 2^N) + 2 = 2^(N+2) + 2 rows.
 */
function multiFkMatrix(
  entity: string,
  operation: string,
  fkNames: string[],
): TestRow[] {
  const N = fkNames.length;
  const rows: TestRow[] = [];

  function* combos(idx: number): Generator<Record<string, Actor>> {
    if (idx === N) {
      yield {};
      return;
    }
    for (const rest of combos(idx + 1)) {
      yield { ...rest, [fkNames[idx]]: "A" as Actor };
      yield { ...rest, [fkNames[idx]]: "B" as Actor };
    }
  }

  for (const ec of ["A", "B"] as Actor[]) {
    for (const a of ["A", "B"] as Actor[]) {
      for (const fk of combos(0)) {
        const label = N > 0 ? ` [fk: ${Object.entries(fk).map(([k, v]) => `${k}=${v}`).join(",")}]` : "";
        rows.push({
          name: `${entity}.${operation}: created by ${ec}, acted by ${a}${label} → succeeds`,
          entityCreator: ec,
          actor: a,
          expectSuccess: true,
          fkCreators: fk,
        });
      }
    }
    rows.push({
      name: `${entity}.${operation}: created by ${ec}, acted by C (non-member) → denied`,
      entityCreator: ec,
      actor: "C",
      expectSuccess: false,
    });
  }
  return rows;
}

// ─────────────────────────────────────────────────────────────
// Shared-account pair for t.run inserts
// ─────────────────────────────────────────────────────────────

function accountFor(f: Fixture, actor: Actor): Id<"finance_accounts"> {
  return actor === "A" ? f.accountA : f.accountB;
}
function categoryFor(f: Fixture, actor: Actor): Id<"finance_categories"> {
  return actor === "A" ? f.categoryA : f.categoryB;
}
function storeFor(f: Fixture, actor: Actor): Id<"finance_stores"> {
  return actor === "A" ? f.storeA : f.storeB;
}
function budgetFor(f: Fixture, actor: Actor): Id<"finance_budgets"> {
  return actor === "A" ? f.budgetA : f.budgetB;
}

function userIdFor(f: Fixture, actor: Actor): Id<"users"> {
  return actor === "A" ? f.userA : actor === "B" ? f.userB : f.userC;
}

// ─────────────────────────────────────────────────────────────
// Tests: Account
// ─────────────────────────────────────────────────────────────

describe("Account", () => {
  describe("updateAccount", () => {
    const rows = zeroFkMatrix("Account", "updateAccount");
    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const caller = asUser(f.t, userIdFor(f, row.actor));

      const accId = accountFor(f, row.entityCreator);

      const call = async () => {
        await caller.mutation(api.finance.accounts.updateAccount, {
          accountId: accId,
          name: "Updated",
        });
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  });

  describe("deleteAccount", () => {
    // Only the owner can delete an account. Build a matrix where
    // expectSuccess = true only when actor === entityCreator.
    const rows: TestRow[] = [];
    for (const ec of ["A", "B"] as Actor[]) {
      for (const a of ["A", "B", "C"] as Actor[]) {
        const expected = a === ec;
        rows.push({
          name: `Account.deleteAccount: created by ${ec}, acted by ${a} → ${
            expected ? "succeeds (owner)" : "denied"
          }`,
          entityCreator: ec,
          actor: a,
          expectSuccess: expected,
        });
      }
    }

    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const caller = asUser(f.t, userIdFor(f, row.actor));
      const accId = accountFor(f, row.entityCreator);

      const call = async () => {
        await caller.mutation(api.finance.accounts.deleteAccount, {
          accountId: accId,
        });
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  });
});

// ─────────────────────────────────────────────────────────────
// Tests: Category
// ─────────────────────────────────────────────────────────────

describe("Category", () => {
  const ops = ["updateCategory", "deleteCategory"] as const;
  for (const op of ops) {
    const rows = zeroFkMatrix("Category", op);
    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const caller = asUser(f.t, userIdFor(f, row.actor));

      const catId = categoryFor(f, row.entityCreator);

      const call = async () => {
        if (op === "updateCategory") {
          await caller.mutation(api.finance.categories.updateCategory, {
            categoryId: catId,
            name: "Updated",
          });
        } else {
          await caller.mutation(api.finance.categories.deleteCategory, {
            categoryId: catId,
          });
        }
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────
// Tests: Store
// ─────────────────────────────────────────────────────────────

describe("Store", () => {
  const ops = ["updateStore", "deleteStore"] as const;
  for (const op of ops) {
    const rows = zeroFkMatrix("Store", op);
    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const caller = asUser(f.t, userIdFor(f, row.actor));

      const storeId = storeFor(f, row.entityCreator);

      const call = async () => {
        if (op === "updateStore") {
          await caller.mutation(api.finance.stores.updateStore, {
            storeId: storeId,
            name: "Updated",
          });
        } else {
          await caller.mutation(api.finance.stores.deleteStore, {
            storeId: storeId,
          });
        }
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────
// Tests: Transaction
// ─────────────────────────────────────────────────────────────

describe("Transaction", () => {
  // createTransaction references accountId, categoryId, storeId → 3 FKs
  const createRows = multiFkMatrix("Transaction", "create", [
    "categoryId",
    "storeId",
  ]);
  it.each(createRows)("$name", async (row) => {
    const f = await createFixture();
    const caller = asUser(f.t, userIdFor(f, row.actor));
    const actorId = userIdFor(f, row.actor);

    // Pick the account based on which user "entityCreator" refers to for the
    // account the transaction lives on. For transaction create, the FK
    // "accountId" is always the shared account A owns (since the share grant
    // from A→B makes it accessible). If entityCreator is B, use B's account.
    const account = accountFor(f, row.entityCreator);
    const cat = row.fkCreators?.categoryId
      ? categoryFor(f, row.fkCreators.categoryId)
      : f.categoryA;
    const store = row.fkCreators?.storeId
      ? storeFor(f, row.fkCreators.storeId)
      : f.storeA;

    const call = async () => {
      await caller.mutation(api.finance.createTransaction.createTransaction, {
        accountId: account,
        categoryId: cat,
        storeId: store,
        amount: 100,
        kind: "expense",
        dayKey: "2026-06-15",
        occurredAt: Date.UTC(2026, 5, 15),
      });
    };

    if (row.expectSuccess) {
      await expect(call()).resolves.not.toThrow();
    } else {
      await expect(call()).rejects.toThrow();
    }
  });

  // updateTransaction + softDeleteTransaction are zero-FK (operate on existing tx)
  for (const op of ["updateTransaction", "deleteTransaction"] as const) {
    const rows = zeroFkMatrix("Transaction", op);
    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const creatorId = userIdFor(f, row.entityCreator);
      const caller = asUser(f.t, userIdFor(f, row.actor));

      const accountId = accountFor(f, row.entityCreator);

      const txId = await f.t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId: creatorId,
          accountId,
          categoryId: f.categoryA,
          amount: 50,
          kind: "expense",
          dayKey: "2026-06-15",
          occurredAt: Date.UTC(2026, 5, 15),
          source: "manual",
          createdAt: 1,
          updatedAt: 1,
        }),
      );

      const call = async () => {
        if (op === "updateTransaction") {
          await caller.mutation(
            api.finance.updateTransaction.updateTransaction,
            { transactionId: txId, amount: 99 },
          );
        } else {
          await caller.mutation(
            api.finance.updateTransaction.deleteTransaction,
            { transactionId: txId },
          );
        }
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  }

  // createTransaction with loanId on shared account — the loan belongs to B,
  // so only B (loan owner) may create the tx, not the account owner (A).
  // Regression: requireOwnedLoan/requireOwnedSaving must use the caller's
  // userId, not transactionUserId (which would be the account owner for
  // shared accounts).
  describe("createTransaction with loanId on shared account", () => {
    it.each([
      { actor: "A" as Actor, expectSuccess: false },
      { actor: "B" as Actor, expectSuccess: true },
      { actor: "C" as Actor, expectSuccess: false },
    ])("actor=$actor → $expectSuccess", async ({ actor, expectSuccess }) => {
      const f = await createFixture();
      const caller = asUser(f.t, userIdFor(f, actor));

      // Create a loan owned by B
      const { id: loanId } = await asUser(f.t, f.userB).mutation(
        api.finance.loans.createLoan,
        {
          name: "B's loan",
          principal: 1000,
          accountId: f.accountB,
          categoryId: f.categoryB,
          startDate: "2026-01-01",
          termMonths: 12,
          paymentDay: 15,
          rateType: "fixed",
          initialRate: 5,
        },
      );

      const call = async () =>
        caller.mutation(api.finance.createTransaction.createTransaction, {
          accountId: f.accountA,
          categoryId: f.categoryA,
          amount: 100,
          kind: "expense",
          dayKey: "2026-06-15",
          occurredAt: Date.UTC(2026, 5, 15),
          loanId,
        });

      if (expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  });

  // updateTransaction with loanId on shared account — the loan belongs to
  // the transaction creator (current.userId), NOT the account owner.
  // Regression: requireOwnedLoan/requireOwnedSaving must use current.userId
  // (not transactionUserId which is the account owner for shared accounts).
  describe("updateTransaction with loanId on shared account", () => {
    it.each([
      { actor: "A" as Actor, expectSuccess: true },
      { actor: "B" as Actor, expectSuccess: true },
      { actor: "C" as Actor, expectSuccess: false },
    ])("actor=$actor → $expectSuccess", async ({ actor, expectSuccess }) => {
      const f = await createFixture();
      const caller = asUser(f.t, userIdFor(f, actor));

      // Create a loan owned by B via createLoan so all schema fields are set
      const { id: loanId } = await asUser(f.t, f.userB).mutation(
        api.finance.loans.createLoan,
        {
          name: "B's loan",
          principal: 1000,
          accountId: f.accountB,
          categoryId: f.categoryB,
          startDate: "2026-01-01",
          termMonths: 12,
          paymentDay: 15,
          rateType: "fixed",
          initialRate: 5,
        },
      );

      // Insert a transaction on A's account with userId=B and loanId=B's loan
      const txId = await f.t.run(async (ctx) =>
        ctx.db.insert("finance_transactions", {
          userId: f.userB,
          accountId: f.accountA,
          categoryId: f.categoryA,
          loanId,
          amount: 100,
          kind: "expense",
          dayKey: "2026-06-15",
          occurredAt: Date.UTC(2026, 5, 15),
          source: "manual",
          createdAt: 1,
          updatedAt: 1,
        }),
      );

      const call = async () =>
        caller.mutation(api.finance.updateTransaction.updateTransaction, {
          transactionId: txId,
          amount: 150,
        });

      if (expectSuccess) {
        await expect(call()).resolves.not.toThrow();
        // Verify the update actually persisted
        const doc = await f.t.run(async (ctx) => ctx.db.get(txId));
        expect(doc?.amount).toBe(150);
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  });
});

// ─────────────────────────────────────────────────────────────
// Tests: Budget
// ─────────────────────────────────────────────────────────────

describe("Budget", () => {
  for (const op of ["updateBudget", "archiveBudget"] as const) {
    const rows = zeroFkMatrix("Budget", op);
    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const caller = asUser(f.t, userIdFor(f, row.actor));

      const budgetId = budgetFor(f, row.entityCreator);

      const call = async () => {
        if (op === "updateBudget") {
          await caller.mutation(api.finance.budgets.updateBudget, {
            budgetId,
            name: "Updated",
          });
        } else {
          await caller.mutation(api.finance.budgets.archiveBudget, {
            budgetId,
          });
        }
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  }

  // getBudget query (bugged for cross-ownership)
  const queryRows = zeroFkMatrix("Budget", "getBudget");
  it.each(queryRows)("$name", async (row) => {
    const f = await createFixture();
    const caller = asUser(f.t, userIdFor(f, row.actor));

    const budgetId = budgetFor(f, row.entityCreator);

    const call = async () => {
      return await caller.query(api.finance.budgets.getBudget, {
        budgetId,
      });
    };

    if (row.expectSuccess) {
      const result = await call();
      expect(result).not.toBeNull();
    } else {
      const result = await call();
      expect(result).toBeNull();
    }
  });
});

// ─────────────────────────────────────────────────────────────
// Edge case: budget rules visibility — grantee sees only rules
// referencing categories they have access to
// ─────────────────────────────────────────────────────────────

describe("Budget rules visibility — shared budget", () => {
  it("B sees only rules referencing accessible categories in A's shared budget", async () => {
    // Minimal fixture: B has budget-root + category-root grants on
    // A's entities, but NOT an account-root grant that would
    // cascade ALL of A's rules.
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const budgetA = await t.run(async (ctx) =>
      ctx.db.insert("finance_budgets", {
        userId: userA, name: "A's budget",
        createdAt: 1, updatedAt: 1,
      }),
    );

    const catA = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: userA, name: "A's shared cat",
        createdAt: 1, updatedAt: 1,
      }),
    );

    const catC = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId: userA, name: "A's private cat",
        createdAt: 1, updatedAt: 1,
      }),
    );

    // Budget-root grant: A shares budgetA with B
    await asUser(t, userA).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
      granteeId: userB,
      resourceType: "budget",
      resourceId: budgetA,
});

    // Category-root grant: A shares catA with B (but NOT catC)
    await asUser(t, userA).mutation(financeGrantsApi["finance/grants"].createShareGrant, {
      granteeId: userB,
      resourceType: "category",
      resourceId: catA,
});

    const aClient = asUser(t, userA);
    const bClient = asUser(t, userB);

    // A creates 2 rules on budgetA:
    // Rule 1: catA (shared with B via category-root grant)
    // Rule 2: catC (A's private, NOT shared with B)
    await aClient.mutation(api.finance.budgetRules.createBudgetRule, {
      categoryId: catA, budgetId: budgetA,
      pillar: "expense", kind: "fixed", amount: 100, frequency: "monthly",
    });
    await aClient.mutation(api.finance.budgetRules.createBudgetRule, {
      categoryId: catC, budgetId: budgetA,
      pillar: "expense", kind: "fixed", amount: 200, frequency: "monthly",
    });

    // A sees both rules as own
    const aRules = await aClient.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "personal", budgetId: budgetA },
    );
    expect(aRules).toHaveLength(2);
    expect(aRules.every((r: any) => r.isShared === false)).toBe(true);

    // B sees only the rule referencing catA (accessible via
    // category-root grant). The rule for catC (A's private
    // category) is filtered out — B has no grant to it.
    const bRules = await bClient.query(
      api.finance.budgetRules.listBudgetRules,
      { scope: "shared", budgetId: budgetA },
    );
    expect(bRules).toHaveLength(1);
    expect((bRules[0] as any).categoryId).toBe(catA);
    expect((bRules[0] as any).isShared).toBe(true);
    expect((bRules[0] as any).ownerId).toBe(userA);
  });
});

// ─────────────────────────────────────────────────────────────
// Tests: Recurring
// ─────────────────────────────────────────────────────────────

describe("Recurring", () => {
  const createRows = multiFkMatrix("Recurring", "createRecurring", [
    "categoryId",
  ]);
  it.each(createRows)("$name", async (row) => {
    const f = await createFixture();
    const caller = asUser(f.t, userIdFor(f, row.actor));

    const account = accountFor(f, row.entityCreator);
    const cat = row.fkCreators?.categoryId
      ? categoryFor(f, row.fkCreators.categoryId)
      : f.categoryA;

    const call = async () => {
      await caller.mutation(api.finance.recurring.createRecurring, {
        accountId: account,
        categoryId: cat,
        name: "Test recurring",
        amount: 50,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 15,
        hour: 0,
      });
    };

    if (row.expectSuccess) {
      await expect(call()).resolves.not.toThrow();
    } else {
      await expect(call()).rejects.toThrow();
    }
  });

  for (const op of ["updateRecurring", "deleteRecurring"] as const) {
    const rows = zeroFkMatrix("Recurring", op);
    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const creatorId = userIdFor(f, row.entityCreator);
      const caller = asUser(f.t, userIdFor(f, row.actor));

      const account = accountFor(f, row.entityCreator);

      const recId = await f.t.run(async (ctx) =>
        ctx.db.insert("finance_recurring", {
          userId: creatorId,
          accountId: account,
          categoryId: f.categoryA,
          name: "Test rec",
          amount: 50,
          kind: "expense",
          frequency: "monthly",
          dayOfMonth: 15,
          hour: 0,
          isActive: true,
          createdAt: 1,
          updatedAt: 1,
        }),
      );

      const call = async () => {
        if (op === "updateRecurring") {
          await caller.mutation(api.finance.recurring.updateRecurring, {
            recurringId: recId,
            name: "Updated",
          });
        } else {
          await caller.mutation(api.finance.recurring.deleteRecurring, {
            recurringId: recId,
          });
        }
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────
// Tests: Goal (financeGoals)
// ─────────────────────────────────────────────────────────────

describe("Goal", () => {
  const createRows = multiFkMatrix("Goal", "createGoal", ["categoryId"]);
  it.each(createRows)("$name", async (row) => {
    const f = await createFixture();
    const caller = asUser(f.t, userIdFor(f, row.actor));

    const cat = row.fkCreators?.categoryId
      ? categoryFor(f, row.fkCreators.categoryId)
      : f.categoryA;

    const call = async () => {
      await caller.mutation(api.finance.financeGoals.createGoal, {
        name: "Test goal",
        pillar: "savings",
        targetAmount: 1000,
        startDayKey: "2026-01-01",
        categoryId: cat,
      });
    };

    if (row.expectSuccess) {
      await expect(call()).resolves.not.toThrow();
    } else {
      await expect(call()).rejects.toThrow();
    }
  });

  for (const op of ["updateGoal", "archiveGoal"] as const) {
    const rows = zeroFkMatrix("Goal", op);
    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const creatorId = userIdFor(f, row.entityCreator);
      const caller = asUser(f.t, userIdFor(f, row.actor));

      const cat = row.entityCreator === "A" ? f.categoryA : f.categoryB;

      const goalId = await f.t.run(async (ctx) =>
        ctx.db.insert("finance_goals", {
          userId: creatorId,
          name: "Test goal",
          pillar: "savings",
          targetAmount: 1000,
          startDayKey: "2026-01-01",
          categoryId: cat,
          isActive: true,
          createdAt: 1,
          updatedAt: 1,
        }),
      );

      const call = async () => {
        if (op === "updateGoal") {
          await caller.mutation(api.finance.financeGoals.updateGoal, {
            goalId,
            name: "Updated",
          });
        } else {
          await caller.mutation(api.finance.financeGoals.archiveGoal, {
            goalId,
          });
        }
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  }

  // getGoal query (bugged — owner-only)
  const queryRows = zeroFkMatrix("Goal", "getGoal");
  it.each(queryRows)("$name", async (row) => {
    const f = await createFixture();
    const creatorId = userIdFor(f, row.entityCreator);
    const caller = asUser(f.t, userIdFor(f, row.actor));

    const cat = row.entityCreator === "A" ? f.categoryA : f.categoryB;

    const goalId = await f.t.run(async (ctx) =>
      ctx.db.insert("finance_goals", {
        userId: creatorId,
        name: "Test goal",
        pillar: "savings",
        targetAmount: 1000,
        startDayKey: "2026-01-01",
        categoryId: cat,
        isActive: true,
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    const result = await caller.query(api.finance.financeGoals.getGoal, {
      goalId,
    });

    if (row.expectSuccess) {
      expect(result).not.toBeNull();
    } else {
      expect(result).toBeNull();
    }
  });
});

// ─────────────────────────────────────────────────────────────
// Tests: Saving (legacy savings.ts)
// ─────────────────────────────────────────────────────────────

describe("Saving", () => {
  const rows = zeroFkMatrix("Saving", "createSavingGoal").map((r) => ({
    ...r,
    expectSuccess: true, // create has no FK constraint; any auth'd user can create
  }));
  it.each(rows)("$name", async (row) => {
    const f = await createFixture();
    const caller = asUser(f.t, userIdFor(f, row.actor));

    await expect(
      caller.mutation(api.finance.savings.createSavingGoal, {
        name: "Test saving",
        targetAmount: 5000,
      }),
    ).resolves.not.toThrow();
  });
});

// ─────────────────────────────────────────────────────────────
// Tests: BudgetRule
// ─────────────────────────────────────────────────────────────

describe("BudgetRule", () => {
  const createRows = multiFkMatrix("BudgetRule", "createBudgetRule", [
    "categoryId",
  ]);
  it.each(createRows)("$name", async (row) => {
    const f = await createFixture();
    const caller = asUser(f.t, userIdFor(f, row.actor));
    const actorId = userIdFor(f, row.actor);

    const budget = budgetFor(f, row.entityCreator);
    const cat = row.fkCreators?.categoryId
      ? categoryFor(f, row.fkCreators.categoryId)
      : f.categoryA;

    const call = async () => {
      await caller.mutation(api.finance.budgetRules.createBudgetRule, {
        categoryId: cat,
        budgetId: budget,
        pillar: "expense",
        kind: "fixed",
        amount: 100,
        frequency: "monthly",
      });
    };

    if (row.expectSuccess) {
      await expect(call()).resolves.not.toThrow();
    } else {
      await expect(call()).rejects.toThrow();
    }
  });

  for (const op of ["updateBudgetRule", "archiveBudgetRule"] as const) {
    const rows = zeroFkMatrix("BudgetRule", op);
    it.each(rows)("$name", async (row) => {
      const f = await createFixture();
      const creatorId = userIdFor(f, row.entityCreator);
      const caller = asUser(f.t, userIdFor(f, row.actor));

      const cat = f.categoryA;
      const budget = budgetFor(f, row.entityCreator);

      const ruleId = await f.t.run(async (ctx) =>
        ctx.db.insert("finance_budget_rules", {
          userId: creatorId,
          categoryId: cat,
          budgetId: budget,
          pillar: "expense",
          kind: "fixed",
          amount: 100,
          frequency: "monthly",
          isActive: true,
          createdAt: 1,
          updatedAt: 1,
        }),
      );

      const call = async () => {
        if (op === "updateBudgetRule") {
          await caller.mutation(api.finance.budgetRules.updateBudgetRule, {
            ruleId,
            amount: 200,
          });
        } else {
          await caller.mutation(api.finance.budgetRules.archiveBudgetRule, {
            ruleId,
          });
        }
      };

      if (row.expectSuccess) {
        await expect(call()).resolves.not.toThrow();
      } else {
        await expect(call()).rejects.toThrow();
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────
// Tests: Split
// ─────────────────────────────────────────────────────────────

describe("Split", () => {
  const splitRows = multiFkMatrix("Split", "splitTransaction", [
    "categoryId",
  ]);
  it.each(splitRows)("$name", async (row) => {
    const f = await createFixture();
    const caller = asUser(f.t, userIdFor(f, row.actor));
    const actorId = userIdFor(f, row.actor);

    // Create a parent transaction on the shared account
    const account = accountFor(f, row.entityCreator);
    const parentTxId = await f.t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: userIdFor(f, row.entityCreator),
        accountId: account,
        categoryId: f.categoryA,
        amount: 200,
        kind: "expense",
        dayKey: "2026-06-15",
        occurredAt: Date.UTC(2026, 5, 15),
        source: "manual",
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    const cat = row.fkCreators?.categoryId
      ? categoryFor(f, row.fkCreators.categoryId)
      : f.categoryA;

    const call = async () => {
      await caller.mutation(api.finance.splits.splitTransaction, {
        transactionId: parentTxId,
        items: [
          { amount: 100, categoryId: cat },
          { amount: 100, categoryId: f.categoryB },
        ],
      });
    };

    if (row.expectSuccess) {
      await expect(call()).resolves.not.toThrow();
    } else {
      await expect(call()).rejects.toThrow();
    }
  });
});

// ─────────────────────────────────────────────────────────────
// Edge case: Split with mixed-creator category lines
// ─────────────────────────────────────────────────────────────

describe("Split — mixed-creator category lines", () => {
  it("B splits a transaction on A's account using A's category + B's category", async () => {
    const f = await createFixture();
    const bClient = asUser(f.t, f.userB);

    const parentTxId = await f.t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: f.userA,
        accountId: f.accountA,
        categoryId: f.categoryA,
        amount: 300,
        kind: "expense",
        dayKey: "2026-06-15",
        occurredAt: Date.UTC(2026, 5, 15),
        source: "manual",
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    // B splits using one category from A and one from B
    // Both categories are accessible via share grant on the account
    const result = await bClient.mutation(
      api.finance.splits.splitTransaction,
      {
        transactionId: parentTxId,
        items: [
          { amount: 150, categoryId: f.categoryA },
          { amount: 150, categoryId: f.categoryB },
        ],
      },
    );

    expect(result).toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────
// Edge case: non-member C denied on shared-aware operations
// (regression: these should work for grantees but NOT for C)
// ─────────────────────────────────────────────────────────────

describe("Non-member denied on shared-aware ops", () => {
  it("C cannot create transaction on A's shared account", async () => {
    const f = await createFixture();
    const cClient = asUser(f.t, f.userC);

    await expect(
      cClient.mutation(api.finance.createTransaction.createTransaction, {
        accountId: f.accountA,
        categoryId: f.categoryA,
        amount: 50,
        kind: "expense",
        dayKey: "2026-06-15",
        occurredAt: Date.UTC(2026, 5, 15),
      }),
    ).rejects.toThrow();
  });

  it("C cannot split transaction on A's shared account", async () => {
    const f = await createFixture();
    const cClient = asUser(f.t, f.userC);

    const parentTxId = await f.t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: f.userA,
        accountId: f.accountA,
        categoryId: f.categoryA,
        amount: 100,
        kind: "expense",
        dayKey: "2026-06-15",
        occurredAt: Date.UTC(2026, 5, 15),
        source: "manual",
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    await expect(
      cClient.mutation(api.finance.splits.splitTransaction, {
        transactionId: parentTxId,
        items: [{ amount: 100, categoryId: f.categoryA }],
      }),
    ).rejects.toThrow();
  });

  it("C cannot update recurring on A's account", async () => {
    const f = await createFixture();
    const cClient = asUser(f.t, f.userC);

    const recId = await f.t.run(async (ctx) =>
      ctx.db.insert("finance_recurring", {
        userId: f.userA,
        accountId: f.accountA,
        categoryId: f.categoryA,
        name: "Test rec",
        amount: 50,
        kind: "expense",
        frequency: "monthly",
        dayOfMonth: 15,
        hour: 0,
        isActive: true,
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    await expect(
      cClient.mutation(api.finance.recurring.updateRecurring, {
        recurringId: recId,
        name: "Hacked",
      }),
    ).rejects.toThrow();
  });
});

// ─────────────────────────────────────────────────────────────
// Edge case: Unsharing — after revoke, B is denied
// ─────────────────────────────────────────────────────────────

describe("Unsharing transition", () => {
  async function revokeAGrant(
    f: Fixture,
  ): Promise<void> {
    // Re-create the grant directly so we have the grantId
    const grantResult = await asUser(f.t, f.userA).mutation(
      financeGrantsApi["finance/grants"].createShareGrant,
      {
        granteeId: f.userB,
        resourceType: "account",
        resourceId: f.accountA,
      },
    );

    await asUser(f.t, f.userA).mutation(
      financeGrantsApi["finance/grants"].revokeShareGrant,
      {
        grantId: grantResult.grantId,
},
    );
  }

  const revokedOps: Array<{
    entity: string;
    op: string;
    run: (f: Fixture, caller: ReturnType<typeof asUser>) => Promise<any>;
  }> = [
    {
      entity: "Account",
      op: "updateAccount",
      run: async (f, caller) => {
        await caller.mutation(api.finance.accounts.updateAccount, {
          accountId: f.accountA,
          name: "Hacked",
        });
      },
    },
    {
      entity: "Transaction",
      op: "createTransaction",
      run: async (f, caller) => {
        await caller.mutation(
          api.finance.createTransaction.createTransaction,
          {
            accountId: f.accountA,
            categoryId: f.categoryA,
            amount: 50,
            kind: "expense",
            dayKey: "2026-06-15",
            occurredAt: Date.UTC(2026, 5, 15),
          },
        );
      },
    },
    {
      entity: "Transaction",
      op: "updateTransaction",
      run: async (f, caller) => {
        const txId = await f.t.run(async (ctx) =>
          ctx.db.insert("finance_transactions", {
            userId: f.userA,
            accountId: f.accountA,
            categoryId: f.categoryA,
            amount: 50,
            kind: "expense",
            dayKey: "2026-06-15",
            occurredAt: Date.UTC(2026, 5, 15),
            source: "manual",
            createdAt: 1,
            updatedAt: 1,
          }),
        );
        await caller.mutation(
          api.finance.updateTransaction.updateTransaction,
          { transactionId: txId, amount: 99 },
        );
      },
    },
    {
      entity: "Recurring",
      op: "updateRecurring",
      run: async (f, caller) => {
        const recId = await f.t.run(async (ctx) =>
          ctx.db.insert("finance_recurring", {
            userId: f.userA,
            accountId: f.accountA,
            categoryId: f.categoryA,
            name: "Test rec",
            amount: 50,
            kind: "expense",
            frequency: "monthly",
            dayOfMonth: 15,
            hour: 0,
            isActive: true,
            createdAt: 1,
            updatedAt: 1,
          }),
        );
        await caller.mutation(api.finance.recurring.updateRecurring, {
          recurringId: recId,
          name: "Hacked",
        });
      },
    },
    {
      entity: "Split",
      op: "splitTransaction",
      run: async (f, caller) => {
        const parentTxId = await f.t.run(async (ctx) =>
          ctx.db.insert("finance_transactions", {
            userId: f.userA,
            accountId: f.accountA,
            categoryId: f.categoryA,
            amount: 100,
            kind: "expense",
            dayKey: "2026-06-15",
            occurredAt: Date.UTC(2026, 5, 15),
            source: "manual",
            createdAt: 1,
            updatedAt: 1,
          }),
        );
        await caller.mutation(api.finance.splits.splitTransaction, {
          transactionId: parentTxId,
          items: [{ amount: 100, categoryId: f.categoryA }],
        });
      },
    },
  ];

  it.each(revokedOps)(
    "after revoke: $entity.$op by B (ex-grantee) → denied",
    async ({ run }) => {
      const f = await createFixture();
      await revokeAGrant(f);
      const bClient = asUser(f.t, f.userB);

      await expect(run(f, bClient)).rejects.toThrow();
    },
  );
});
