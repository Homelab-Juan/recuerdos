import { describe, expect, it } from "vitest";

import {
  computeRealizedForCategoryPillar,
  computeRealizedForPillar,
  sumFilteredRealized,
} from "./filteredRealized";

describe("sumFilteredRealized (bubble redesign)", () => {
  it("returns 0 for an empty list", () => {
    expect(sumFilteredRealized([], [])).toBe(0);
  });

  it("sums pending recurrings by their kind (Math.abs + sign from kind)", () => {
    const result = sumFilteredRealized(
      [
        { amount: 3200, kind: "income" },
        { amount: 450, kind: "income" },
      ],
      [],
    );
    expect(result).toBe(3650);
  });

  it(
    "flips the sign of pending recurrings when kind=expense, even if " +
      "the amount is stored unsigned",
    () => {
      const result = sumFilteredRealized(
        [{ amount: 5, kind: "expense" }],
        [],
      );
      expect(result).toBe(-5);
    },
  );

  it("sums transactions with the Math.abs convention (signed and unsigned both work)", () => {
    // First tx: income stored with positive amount (unsigned corpus).
    // Second tx: expense stored with negative amount (signed corpus).
    // Both should be added with the right sign from `kind`.
    const result = sumFilteredRealized(
      [],
      [
        {
          items: [
            { tx: { amount: 30, kind: "income" } },
            { tx: { amount: 50, kind: "income" } },
          ],
        },
        {
          items: [{ tx: { amount: -5, kind: "expense" } }],
        },
      ],
    );
    expect(result).toBe(75); // 30 + 50 − 5
  });

  it("ignores initial_balance transactions (they're an account opening, not a movement)", () => {
    const result = sumFilteredRealized(
      [],
      [
        {
          items: [
            { tx: { amount: 1000, kind: "initial_balance" } },
            { tx: { amount: 30, kind: "income" } },
          ],
        },
      ],
    );
    expect(result).toBe(30);
  });

  it(
    "produces -10 for the Alquiler leaf case (user-reported bug): " +
      "−5 pending expense rule + −5 realized expense tx, " +
      "while the engine's node R is +40 because it also includes " +
      "the +50 income tx (which is filtered out of the popup)",
    () => {
      const result = sumFilteredRealized(
        [{ amount: 5, kind: "expense" }],
        [{ items: [{ tx: { amount: 5, kind: "expense" } }] }],
      );
      expect(result).toBe(-10);
    },
  );

  it(
    "produces 3730 for the Ingresos aggregate case (user-reported bug): " +
      "3200 pending Nomina + 450 pending Alquiler (different cat) + " +
      "50 income tx + 30 income tx, while the engine's pillarNodes " +
      "sum is 3230 because it excludes the mixed-pillar categories",
    () => {
      const result = sumFilteredRealized(
        [
          { amount: 3200, kind: "income" }, // Nomina pending
          { amount: 450, kind: "income" }, // Alquiler rule, but on a different (income-classified) cat
        ],
        [
          {
            items: [
              { tx: { amount: 50, kind: "income" } }, // alquiler cat
              { tx: { amount: 30, kind: "income" } }, // Nomina
            ],
          },
        ],
      );
      expect(result).toBe(3730);
    },
  );
});

describe("computeRealizedForCategoryPillar (bubble redesign)", () => {
  it("returns -10 for the Alquiler leaf case (user-reported bug)", () => {
    // Same shape the popup uses: listRecurring's `recurring` and
    // useTransactions' transactions, filtered by the canvas to
    // a single categoryId + pillar.
    const result = computeRealizedForCategoryPillar(
      "alquiler",
      "expense",
      [
        { amount: 5, kind: "expense", dayKey: "2026-06-20", categoryId: "alquiler" },
        { amount: 50, kind: "income", dayKey: "2026-06-13", categoryId: "alquiler" },
      ],
      {
        recurring: [
          {
            recurringId: "r1",
            amount: 5,
            kind: "expense",
            categoryId: "alquiler",
            actualAmount: 0,
          },
          {
            recurringId: "r2",
            amount: 450,
            kind: "income",
            categoryId: "rentals", // different category — filtered out
            actualAmount: 0,
          },
        ],
      },
    );
    // Only the expense side of the alquiler category:
    // pending -5 (rule) + realized -5 (tx) = -10. The +50
    // income tx and the +450 rentals rule are filtered out.
    expect(result).toBe(-10);
  });

  it("returns 0 when the category has no items of the requested pillar", () => {
    const result = computeRealizedForCategoryPillar(
      "alquiler",
      "expense",
      [
        { amount: 50, kind: "income", dayKey: "2026-06-13", categoryId: "alquiler" },
      ],
      {
        recurring: [
          {
            recurringId: "r1",
            amount: 450,
            kind: "income",
            categoryId: "alquiler",
            actualAmount: 0,
          },
        ],
      },
    );
    expect(result).toBe(0);
  });

  it("includes loan-linked recurrings (loan cuota counts as a budgeted expense)", () => {
    // The auto-recurring cron materializes the loan's
    // installments as real transactions. While the pending
    // portion is still unpaid (actualAmount < amount), the
    // loan's cuota should appear in the budget bubble's R
    // (realized) the same way any other recurring does — this
    // matches the design rule "shared-account everything is
    // shared". The actualAmount > 0 exclusion already keeps
    // already-paid cuotas out (so there's no double-counting
    // once the cron writes the real transaction).
    const result = computeRealizedForCategoryPillar(
      "x",
      "expense",
      [],
      {
        recurring: [
          {
            recurringId: "loan",
            amount: 100,
            kind: "expense",
            loanId: "loan-1",
            categoryId: "x",
            actualAmount: 0,
          },
        ],
      },
    );
    expect(result).toBe(-100);
  });

  it("excludes the already-paid portion of a loan-linked recurring (no double-counting once the cron writes the real tx)", () => {
    // After the auto-recurring cron writes the real transaction
    // for this month, actualAmount equals the monthly cuota.
    // The remaining-pending filter (amount > actualAmount) keeps
    // it out of the bubble so the real transaction (and only the
    // real transaction) counts toward R.
    const result = computeRealizedForCategoryPillar(
      "x",
      "expense",
      [],
      {
        recurring: [
          {
            recurringId: "loan",
            amount: 100,
            kind: "expense",
            loanId: "loan-1",
            categoryId: "x",
            actualAmount: 100,
          },
        ],
      },
    );
    expect(result).toBe(0);
  });

  it("excludes recurring when actualAmount < amount but a transaction exists (user-reported Crunchyroll bug)", () => {
    // The user created a manual transaction of 8.83. The recurring
    // amount is 10. actualAmount reflects the sum of linked
    // transactions (8.83 < 10). The leaf override must NOT add the
    // full recurring amount to pending — the transaction is already
    // in the transactions sum. R should be just the transaction
    // amount, not double-counted.
    const result = computeRealizedForCategoryPillar(
      "crunchyroll",
      "expense",
      [
        { amount: 8.83, kind: "expense", dayKey: "2026-07-02", categoryId: "crunchyroll" },
      ],
      {
        recurring: [
          {
            recurringId: "r-crunchy",
            amount: 10,
            kind: "expense",
            categoryId: "crunchyroll",
            actualAmount: 8.83,
          },
        ],
      },
    );
    // Only the transaction: -8.83. The recurring (10) must not be
    // added to pending because actualAmount > 0.
    expect(result).toBe(-8.83);
  });

  it("includes full recurring amount when actualAmount is undefined (no month data)", () => {
    // When listRecurring is called without monthKey, no actualAmount
    // is computed. The recurring should still appear in pending.
    const result = computeRealizedForCategoryPillar(
      "netflix",
      "expense",
      [],
      {
        recurring: [
          {
            recurringId: "r-netflix",
            amount: 15,
            kind: "expense",
            categoryId: "netflix",
            // actualAmount omitted = undefined
          },
        ],
      },
    );
    expect(result).toBe(-15);
  });
});

describe("computeRealizedForPillar (bubble redesign)", () => {
  it("returns 3730 for the Ingresos aggregate (user-reported bug)", () => {
    const result = computeRealizedForPillar(
      "income",
      [
        { amount: 30, kind: "income", dayKey: "2026-06-13", categoryId: "nomina" },
        { amount: 50, kind: "income", dayKey: "2026-06-13", categoryId: "alquiler" },
        { amount: 50, kind: "expense", dayKey: "2026-06-16", categoryId: "gasolina" },
      ],
      {
        recurring: [
          { recurringId: "n", amount: 3200, kind: "income", categoryId: "nomina", actualAmount: 0 },
          { recurringId: "a", amount: 450, kind: "income", categoryId: "rentals", actualAmount: 0 },
          { recurringId: "e", amount: 5, kind: "expense", categoryId: "alquiler", actualAmount: 0 },
        ],
      },
    );
    // 3200 (nomina pending) + 450 (rentals pending) + 50 (alquiler income) + 30 (nomina realized) = 3730
    expect(result).toBe(3730);
  });

  it("excludes recurrings with actualAmount > 0 across all categories (same double-counting guard)", () => {
    // An expense recurring has actualAmount = 8.83 < amount = 10,
    // and there's a matching transaction. The aggregate pillar sum
    // must NOT add the recurring's full amount to pending.
    const result = computeRealizedForPillar(
      "expense",
      [
        { amount: 8.83, kind: "expense", dayKey: "2026-07-02", categoryId: "crunchyroll" },
      ],
      {
        recurring: [
          { recurringId: "r-crunchy", amount: 10, kind: "expense", categoryId: "crunchyroll", actualAmount: 8.83 },
        ],
      },
    );
    // Only the transaction: -8.83. The recurring must not be added.
    expect(result).toBe(-8.83);
  });
});
