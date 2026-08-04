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

function uuid() {
  return crypto.randomUUID();
}

describe("applyChanges foreign-key remapping for loans (Finding #4, loans only)", () => {
  it("remaps loanId on rate periods and amortization events inserted in the same batch", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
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
    ) as Id<"finance_accounts">;

    const loanUuid = uuid();
    const rpUuid = uuid();
    const aeUuid = uuid();
    const txUuid = uuid();
    const feeTxUuid = uuid();

    const loanPayload = {
      userId,
      accountId,
      // Local SQLite keeps the loan's category for the form/lifecycle, but
      // Convex stores that relationship on the linked recurring row.
      categoryId: uuid(),
      name: "Car loan",
      startDate: "2026-01-01",
      termMonths: 12,
      paymentDay: 15,
      rateType: "fixed",
      initialRate: 5,
      currentInstallment: 900,
      firstInstallment: 900,
      firstInstallmentDayKey: "2026-01-15",
      remainingPrincipal: 10000,
      originalPrincipal: 10000,
      createdAt: now,
      updatedAt: now,
    };

    const txPayload = (name: string) => ({
      userId,
      accountId,
      name,
      amount: 2000,
      kind: "expense",
      dayKey: "2026-08-15",
      occurredAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [
        { tableName: "finance_loans", recordId: loanUuid, operation: "insert", payload: loanPayload, clientId: "", clientTimestamp: now },
        { tableName: "finance_transactions", recordId: txUuid, operation: "insert", payload: txPayload("principal"), clientId: "", clientTimestamp: now },
        { tableName: "finance_transactions", recordId: feeTxUuid, operation: "insert", payload: txPayload("fee"), clientId: "", clientTimestamp: now },
        {
          tableName: "finance_loan_rate_periods",
          recordId: rpUuid,
          operation: "insert",
          payload: {
            userId,
            loanId: loanUuid,
            startDate: "2026-07-01",
            rate: 6,
            origin: "review",
            createdAt: now,
          },
          clientId: "",
          clientTimestamp: now,
        },
        {
          tableName: "finance_loan_amortization_events",
          recordId: aeUuid,
          operation: "insert",
          payload: {
            userId,
            loanId: loanUuid,
            dayKey: "2026-08-15",
            amount: 2000,
            type: "partial",
            strategy: "reduce_installment",
            fee: { type: "fixed", value: 50 },
            principalTransactionId: txUuid,
            feeTransactionId: feeTxUuid,
            createdAt: now,
          },
          clientId: "",
          clientTimestamp: now,
        },
      ],
    });

    expect(result.rejected).toEqual([]);
    expect(result.accepted).toHaveLength(5);

    const realLoanId = result.insertIdMap[loanUuid];
    const realTxId = result.insertIdMap[txUuid];
    const realFeeTxId = result.insertIdMap[feeTxUuid];

    // Every child must now reference the parent's REAL Convex _id.
    const rp = await t.run(async (ctx) => ctx.db.get("finance_loan_rate_periods", result.insertIdMap[rpUuid] as Id<"finance_loan_rate_periods">));
    expect(rp?.loanId).toBe(realLoanId);

    const loan = await t.run(async (ctx) => ctx.db.get("finance_loans", realLoanId as Id<"finance_loans">));
    expect(loan).not.toHaveProperty("categoryId");

    const ae = await t.run(async (ctx) => ctx.db.get("finance_loan_amortization_events", result.insertIdMap[aeUuid] as Id<"finance_loan_amortization_events">));
    expect(ae?.loanId).toBe(realLoanId);
    expect(ae?.principalTransactionId).toBe(realTxId);
    expect(ae?.feeTransactionId).toBe(realFeeTxId);

    // And the loan's own _id is the remapped target.
    expect(realLoanId).not.toBe(loanUuid);
  });

  it("rejects a rate period whose loanId is not in the batch (no cross-batch mapping)", async () => {
    const t = convexTest({ schema, modules });
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">;
    const now = Date.now();

    // Loan created in an earlier, separate batch → its real _id exists server-side.
    const existingLoan = await t.run(async (ctx) =>
      ctx.db.insert("finance_loans", {
        userId,
        name: "Existing loan",
        startDate: "2026-01-01",
        termMonths: 12,
        paymentDay: 15,
        rateType: "fixed",
        initialRate: 5,
        currentInstallment: 900,
        firstInstallment: 900,
        firstInstallmentDayKey: "2026-01-15",
        remainingPrincipal: 10000,
        createdAt: now,
        updatedAt: now,
      })
    ) as Id<"finance_loans">;

    // This batch only pushes a rate period referencing the OLD client UUID of
    // the loan (a UUID is not a valid Convex _id). The remap can only resolve
    // IDs inserted in the SAME batch, so this must be rejected — not silently
    // stored with a bogus loanId.
    const rpUuid = uuid();
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [{
        tableName: "finance_loan_rate_periods",
        recordId: rpUuid,
        operation: "insert",
        payload: {
          userId,
          loanId: "not-a-real-convex-id",
          startDate: "2026-07-01",
          rate: 6,
          origin: "review",
          createdAt: now,
        },
        clientId: "",
        clientTimestamp: now,
      }],
    });

    expect(result.rejected).toEqual([rpUuid]);

    // A rate period that legitimately references the real loan _id still works.
    const okUuid = uuid();
    const ok = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, {
      changes: [{
        tableName: "finance_loan_rate_periods",
        recordId: okUuid,
        operation: "insert",
        payload: {
          userId,
          loanId: existingLoan,
          startDate: "2026-07-01",
          rate: 6,
          origin: "review",
          createdAt: now,
        },
        clientId: "",
        clientTimestamp: now,
      }],
    });
    expect(ok.accepted).toEqual([okUuid]);
  });
});
