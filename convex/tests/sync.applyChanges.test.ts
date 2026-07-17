/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

describe("applyChanges", () => {
  it("accepts a valid insert for finance_transactions", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "test-tx-1",
            operation: "insert" as const,
            payload: {
              userId,
              accountId,
              amount: 50,
              kind: "income",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual(["test-tx-1"]);
    expect(result.rejected).toEqual([]);
  });

  it("rejects an insert with wrong userId", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: userA,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userA })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "finance_transactions",
            recordId: "test-tx-1",
            operation: "insert" as const,
            payload: {
              userId: userB,
              accountId,
              amount: 50,
              kind: "income",
              occurredAt: now,
              dayKey: "2026-07-01",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["test-tx-1"]);
  });

  it("rejects an unknown table name", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "nonexistent_table",
            recordId: "test-1",
            operation: "insert" as const,
            payload: { userId },
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["test-1"]);
  });

  it("accepts an update on an existing doc", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const docId = await t.run(async (ctx) =>
      ctx.db.insert("finance_categories", {
        userId,
        name: "Groceries",
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "finance_categories",
            recordId: docId,
            operation: "update" as const,
            payload: { name: "Food" },
            clientId: "client-1",
            clientTimestamp: now + 1000,
          },
        ],
      });

    expect(result.accepted).toEqual([docId]);
    expect(result.rejected).toEqual([]);

    const updated = await t.run(async (ctx) => ctx.db.get(docId));
    expect(updated!.name).toBe("Food");
  });

  it("rejects an update on a nonexistent doc", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "finance_categories",
            recordId: "nonexistent-id",
            operation: "update" as const,
            payload: { name: "Food" },
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["nonexistent-id"]);
  });

  it("deletes an existing doc", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const docId = await t.run(async (ctx) =>
      ctx.db.insert("finance_stores", {
        userId,
        name: "Supermarket",
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "finance_stores",
            recordId: docId,
            operation: "delete" as const,
            payload: {},
            clientId: "client-1",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([docId]);
    expect(result.rejected).toEqual([]);

    const deleted = await t.run(async (ctx) => ctx.db.get(docId));
    expect(deleted).toBeNull();
  });

  it("handles a mixed batch with interleaved accept/reject (P2 regression test)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          // Item 0: unknown table → rejected
          {
            tableName: "unknown_table",
            recordId: "item-0",
            operation: "insert" as const,
            payload: { userId },
            clientId: "c",
            clientTimestamp: now,
          },
          // Item 1: valid account insert → accepted
          {
            tableName: "finance_accounts",
            recordId: "item-1",
            operation: "insert" as const,
            payload: {
              userId,
              name: "Savings",
              type: "savings",
              currency: "EUR",
              initialBalance: 0,
              currentBalance: 0,
              createdAt: now,
              updatedAt: now,
            },
            clientId: "c",
            clientTimestamp: now,
          },
          // Item 2: nonexistent update → rejected
          {
            tableName: "finance_accounts",
            recordId: "nonexistent",
            operation: "update" as const,
            payload: { name: "Nope" },
            clientId: "c",
            clientTimestamp: now,
          },
          // Item 3: valid category insert → accepted
          {
            tableName: "finance_categories",
            recordId: "item-3",
            operation: "insert" as const,
            payload: {
              userId,
              name: "New Cat",
              createdAt: now,
              updatedAt: now,
            },
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(new Set(result.accepted)).toEqual(new Set(["item-1", "item-3"]));
    expect(new Set(result.rejected)).toEqual(new Set(["item-0", "nonexistent"]));
  });

  it("accepts inserts for the three newly registered tables (P1)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId,
        name: "Cash",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    const loanId = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        name: "Test Loan",
        startDate: "2026-01-01",
        termMonths: 12,
        paymentDay: 1,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 100,
        firstInstallment: 100,
        firstInstallmentDayKey: "2026-02-01",
        remainingPrincipal: 1200,
        createdAt: now,
        updatedAt: now,
      })
    );

    const txId = await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId,
        accountId,
        amount: 100,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      })
    );

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "finance_split_items",
            recordId: "split-1",
            operation: "insert" as const,
            payload: {
              transactionId: txId,
              userId,
              order: 0,
              amount: 25,
            },
            clientId: "c",
            clientTimestamp: now,
          },
          {
            tableName: "finance_notifications",
            recordId: "notif-1",
            operation: "insert" as const,
            payload: {
              userId,
              kind: "loan_rate_review",
              loanId,
              dayKey: "2026-07-01",
              createdAt: now,
            },
            clientId: "c",
            clientTimestamp: now,
          },
          {
            tableName: "share_grants",
            recordId: "grant-1",
            operation: "insert" as const,
            payload: {
              ownerId: userId,
              granteeId: otherUser,
              domain: "finance",
              resourceType: "budget",
              resourceId: "budget-1",
              createdAt: now,
            },
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(new Set(result.accepted)).toEqual(new Set(["split-1", "notif-1", "grant-1"]));
    expect(result.rejected).toEqual([]);
  });

  it("rejects share_grants insert when ownerId != caller", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const result = await t
      .withIdentity({ subject: userA })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "share_grants",
            recordId: "grant-1",
            operation: "insert" as const,
            payload: {
              ownerId: userB,
              granteeId: otherUser,
              domain: "finance",
              resourceType: "budget",
              resourceId: "budget-1",
            },
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual(["grant-1"]);
  });

  it("validates ownership on update/delete for share_grants", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const otherUser = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    // userA creates a grant
    const grantId = await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: otherUser,
        domain: "finance",
        resourceType: "account",
        resourceId: "acc-1",
        createdAt: now,
      })
    );

    // userB tries to delete it → should reject
    const result = await t
      .withIdentity({ subject: userB })
      .mutation(api["sync/index"].applyChanges, {
        changes: [
          {
            tableName: "share_grants",
            recordId: grantId,
            operation: "delete" as const,
            payload: {},
            clientId: "c",
            clientTimestamp: now,
          },
        ],
      });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([grantId]);
  });
});
