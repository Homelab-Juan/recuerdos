/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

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
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: userA,
      granteeId: userB,
      domain: "finance",
      resourceType: "account",
      resourceId: accountA,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: userB,
      granteeId: userA,
      domain: "finance",
      resourceType: "account",
      resourceId: accountB,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  // Category-root grants (for FK-access tests)
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: userA,
      granteeId: userB,
      domain: "finance",
      resourceType: "category",
      resourceId: categoryA,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: userB,
      granteeId: userA,
      domain: "finance",
      resourceType: "category",
      resourceId: categoryB,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  // Store-root grants (for FK-access tests)
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: userA,
      granteeId: userB,
      domain: "finance",
      resourceType: "store",
      resourceId: storeA,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: userB,
      granteeId: userA,
      domain: "finance",
      resourceType: "store",
      resourceId: storeB,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

  // Budget-root grants (for FK-access tests)
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: userA,
      granteeId: userB,
      domain: "finance",
      resourceType: "budget",
      resourceId: budgetA,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  await t.run(async (ctx) =>
    ctx.db.insert("share_grants", {
      ownerId: userB,
      granteeId: userA,
      domain: "finance",
      resourceType: "budget",
      resourceId: budgetB,
      createdAt: 1,
      updatedAt: 1,
    }),
  );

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

// Seeds a `finance_loans` row directly (the `createLoan` mutation was
// removed in the needs-decision cleanup; tests only need the doc to
// exist for FK-ownership assertions).
async function seedLoan(
  t: FixtureT,
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
  categoryId: Id<"finance_categories">,
): Promise<Id<"finance_loans">> {
  const loanId = await t.run(async (ctx) => {
    const now = Date.now();
    const id = await ctx.db.insert("finance_loans", {
      userId,
      accountId,
      name: "B's loan",
      startDate: "2026-01-01",
      termMonths: 12,
      paymentDay: 15,
      rateType: "fixed",
      initialRate: 5,
      currentInstallment: 100,
      firstInstallment: 50,
      firstInstallmentDayKey: "2026-01-15",
      remainingPrincipal: 1000,
      originalPrincipal: 1000,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("finance_loan_rate_periods", {
      userId,
      loanId: id,
      startDate: "2026-01-01",
      rate: 5,
      origin: "agreed",
      createdAt: now,
      updatedAt: now,
    });
    void categoryId;
    return id;
  });
  return loanId;
}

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

function userIdFor(f: Fixture, actor: Actor): Id<"users"> {
  return actor === "A" ? f.userA : actor === "B" ? f.userB : f.userC;
}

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

  // updateTransaction + deleteTransaction are zero-FK (operate on existing tx)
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
      const loanId = await seedLoan(f.t, f.userB, f.accountB, f.categoryB);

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

      // Create a loan owned by B via seedLoan so all schema fields are set
      const loanId = await seedLoan(f.t, f.userB, f.accountB, f.categoryB);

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
});
