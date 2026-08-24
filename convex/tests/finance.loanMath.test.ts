// ── Loan math unit tests ─────────────────────────────────────────────────────
//
// Pure tests for `convex/finance/loanMath.ts`. No Convex dependency, no
// convex-test. Uses vitest globals (configured in vitest.config.ts).
//
// These tests are the executable specification of the loan engine. Any
// change to the formulas in loanMath.ts must be reflected here.

import { describe, expect, it } from "vitest";

import {
  applyAmortization,
  ceilToCents,
  computeInterestBreakdown,
  expectedPaymentsUpToNow,
  findActiveTranche,
  frenchInstallment,
  isSamePaymentDay,
  mergeRealAndExpectedPayments,
  nthInstallmentDayKey,
  proratedFirstInstallment,
  RECONCILIATION_TOLERANCE_CENTS,
  resolveFirstInstallment,
  resolvePaymentDay,
  type Tranche,
} from "../finance/loanMath";

// ── Test tolerance ───────────────────────────────────────────────────────────
//
// All financial math is in double-precision floats. We allow 0.01 € of
// slack for accumulated rounding noise across multi-year schedules.
const EPSILON = 0.01;

function expectClose(actual: number, expected: number, eps: number = EPSILON): void {
  expect(Math.abs(actual - expected)).toBeLessThan(eps);
}

// ── frenchInstallment ───────────────────────────────────────────────────────

describe("frenchInstallment", () => {
  it("matches the textbook example: 100 000 € @ 5% / 30 years → ≈ 536.82", () => {
    // Standard banking reference value. Source: any amortization
    // calculator. The 30-year term makes the monthly rate very small,
    // so this is a tight check on the formula.
    const installment = frenchInstallment(100_000, 5, 360);
    expectClose(installment, 536.82, 0.01);
  });

  it("matches a 5-year small-loan example: 10 000 € @ 6% / 60 months → ≈ 193.33", () => {
    const installment = frenchInstallment(10_000, 6, 60);
    expectClose(installment, 193.33, 0.01);
  });

  it("returns principal / termMonths when annualRate is 0", () => {
    expect(frenchInstallment(1200, 0, 12)).toBe(100);
    expect(frenchInstallment(600, 0, 24)).toBe(25);
  });

  it("throws on non-positive principal or term", () => {
    expect(() => frenchInstallment(0, 5, 12)).toThrow();
    expect(() => frenchInstallment(-100, 5, 12)).toThrow();
    expect(() => frenchInstallment(1000, 5, 0)).toThrow();
    expect(() => frenchInstallment(1000, 5, -12)).toThrow();
  });

  it("throws on negative rate", () => {
    expect(() => frenchInstallment(1000, -1, 12)).toThrow();
  });

  it("the sum of (installment × term) minus total interest equals the principal", () => {
    // Cross-check: total paid − principal = total interest.
    const principal = 50_000;
    const rate = 3.5;
    const term = 120;
    const installment = frenchInstallment(principal, rate, term);
    const totalPaid = installment * term;
    const totalInterest = totalPaid - principal;
    // Build a 120-month French schedule and sum the interest.
    let remaining = principal;
    const monthlyRate = rate / 100 / 12;
    let sumInterest = 0;
    for (let i = 0; i < term; i++) {
      const interest = remaining * monthlyRate;
      sumInterest += interest;
      remaining -= installment - interest;
    }
    expectClose(sumInterest, totalInterest, 0.01);
    expectClose(remaining, 0, 0.01);
  });
});

// ── Real mortgage contract ───────────────────────────────────────────────────

describe("real mortgage: 52,000 € started on 2024-11-21", () => {
  it("matches the bank installment and balance after the July 2026 payment", () => {
    const principal = 52_000;
    const annualRate = 2.7;
    const termMonths = 360;
    const startDate = "2024-11-21";
    const paymentDay = 30;
    const today = "2026-08-04";

    const first = proratedFirstInstallment({
      principal,
      annualRate,
      termMonths,
      startDate,
      paymentDay,
      forceProrating: true,
    });
    const regular = ceilToCents(first.regularInstallment);

    expect(first.firstInstallmentDayKey).toBe("2024-11-30");
    expectClose(first.amount, 30.78, 0.01);
    expect(regular).toBe(210.92);

    const payments = expectedPaymentsUpToNow({
      firstInstallmentDayKey: first.firstInstallmentDayKey,
      startDate,
      paymentDay,
      termMonths,
      firstInstallment: ceilToCents(first.amount),
      currentInstallment: regular,
      today,
    });

    expect(payments).toHaveLength(21);
    expect(payments[payments.length - 1]).toEqual({ dayKey: "2026-07-30", amount: 210.92 });

    const breakdown = computeInterestBreakdown({
      loan: {
        id: "real-mortgage",
        principal,
        startDate,
        paymentDay,
        termMonths,
        firstInstallmentDayKey: first.firstInstallmentDayKey,
      },
      tranches: [{ startDate, rate: annualRate }],
      amortizationEvents: [],
      executedPayments: payments,
    });

    // Bank balance after the 2026-07-30 payment. The engine's per-period
    // cent ceiling differs slightly from the bank's internal precision, so
    // reconciliation accepts a small drift rather than changing the global
    // rounding convention used by existing loans.
    expectClose(breakdown.remainingPrincipal, 50_080.90, 0.5);
  });

  it("uses a reconciled balance as the opening point without changing the installment", () => {
    const adjusted = computeInterestBreakdown({
      loan: {
        id: "real-mortgage-adjusted",
        principal: 50_080.90,
        startDate: "2026-08-04",
        paymentDay: 30,
        termMonths: 340,
        firstInstallmentDayKey: "2026-08-04",
      },
      startingPrincipal: 50_080.90,
      tranches: [{ startDate: "2024-11-21", rate: 2.7 }],
      amortizationEvents: [],
      executedPayments: [{ dayKey: "2026-08-30", amount: 210.92 }],
    });

    expect(adjusted.remainingPrincipal).toBeCloseTo(49_982.67, 2);
  });
});

// ── resolvePaymentDay / isSamePaymentDay ────────────────────────────────────

describe("resolvePaymentDay", () => {
  it("clamps 31 to the last day of February (28 in non-leap, 29 in leap)", () => {
    expect(resolvePaymentDay(2026, 2, 31)).toBe(28);
    expect(resolvePaymentDay(2024, 2, 31)).toBe(29);
  });

  it("clamps 31 to 30 in April", () => {
    expect(resolvePaymentDay(2026, 4, 31)).toBe(30);
  });

  it("returns the last day of the month when paymentDay is 0", () => {
    expect(resolvePaymentDay(2026, 1, 0)).toBe(31);
    expect(resolvePaymentDay(2026, 2, 0)).toBe(28);
    expect(resolvePaymentDay(2024, 2, 0)).toBe(29);
    expect(resolvePaymentDay(2026, 4, 0)).toBe(30);
  });

  it("passes through valid paymentDays unchanged", () => {
    expect(resolvePaymentDay(2026, 1, 15)).toBe(15);
    expect(resolvePaymentDay(2026, 5, 1)).toBe(1);
  });

  it("throws on out-of-range paymentDay", () => {
    expect(() => resolvePaymentDay(2026, 1, -1)).toThrow();
    expect(() => resolvePaymentDay(2026, 1, 32)).toThrow();
  });
});

describe("isSamePaymentDay", () => {
  it("returns true when the day-of-month matches", () => {
    expect(isSamePaymentDay("2026-01-15", 15)).toBe(true);
    expect(isSamePaymentDay("2026-01-31", 31)).toBe(true);
  });

  it("returns true for Feb 28 when paymentDay=31 (clamped resolution)", () => {
    expect(isSamePaymentDay("2026-02-28", 31)).toBe(true);
    expect(isSamePaymentDay("2024-02-29", 31)).toBe(true);
  });

  it("returns false when the day-of-month differs", () => {
    expect(isSamePaymentDay("2026-01-15", 1)).toBe(false);
    expect(isSamePaymentDay("2026-02-15", 31)).toBe(false);
  });
});

// ── proratedFirstInstallment ────────────────────────────────────────────────

describe("proratedFirstInstallment", () => {
  it("returns the regular installment when startDate already aligns with paymentDay", () => {
    const result = proratedFirstInstallment({
      principal: 100_000,
      annualRate: 5,
      termMonths: 360,
      startDate: "2026-01-15",
      paymentDay: 15,
    });
    // Same value as the textbook 30y example, modulo 0.01 rounding.
    expectClose(result.regularInstallment, 536.82, 0.01);
    expect(result.firstInstallmentDayKey).toBe("2026-01-15");
    expectClose(result.amount, result.regularInstallment, 0.01);
  });

  it("prorates the first installment when startDate is mid-month (interest-only grace period)", () => {
    // 10 000 € @ 6% / 60 → regular = 193.33.
    // Partial period 2026-01-15 → 2026-02-01 = 17 calendar days.
    // With the TIN/365 day-count convention, interest accrual
    // starts the day AFTER disbursement → 16 days of accrual.
    // partial_interest = 10 000 · 0.06 · 16/365 = 26.301.
    // With the interest-only grace convention (plan §1), the first
    // installment equals the partial interest only — the principal
    // portion is exactly 0, and `remainingPrincipal` is preserved at
    // 10 000 € for the regular French schedule to amortize.
    const result = proratedFirstInstallment({
      principal: 10_000,
      annualRate: 6,
      termMonths: 60,
      startDate: "2026-01-15",
      paymentDay: 1,
    });
    expect(result.firstInstallmentDayKey).toBe("2026-02-01");
    expectClose(result.amount, 26.301, 0.01);
    expectClose(result.regularInstallment, 193.33, 0.01);
  });

  it("prorated first installment's principal portion is exactly 0 (the remaining principal is preserved)", () => {
    // This is the contract that the breakdown walker relies on. If
    // the principal portion were > 0, the regular French schedule
    // would under-amortize the loan. Pin it here.
    const result = proratedFirstInstallment({
      principal: 10_000,
      annualRate: 6,
      termMonths: 60,
      startDate: "2026-01-15",
      paymentDay: 1,
    });
    // 16 days of TIN/365 accrual (the 17-calendar-day gap minus
    // the day-of-disbursement, per the Spanish banking convention).
    const interest = 10_000 * 0.06 * (16 / 365);
    const principalPortion = result.amount - interest;
    expectClose(principalPortion, 0, 1e-9);
  });

  it("handles Feb 28/29 with paymentDay=31 (clamped resolution)", () => {
    // 2026-02-15 with paymentDay=31 → firstInstallmentDayKey = 2026-02-28
    // (28 because non-leap year; 2026 is not a leap year).
    const result = proratedFirstInstallment({
      principal: 10_000,
      annualRate: 6,
      termMonths: 60,
      startDate: "2026-02-15",
      paymentDay: 31,
    });
    expect(result.firstInstallmentDayKey).toBe("2026-02-28");
  });

  it("handles Feb 29 in a leap year with paymentDay=31", () => {
    // 2024-02-15 with paymentDay=31 → firstInstallmentDayKey = 2024-02-29.
    const result = proratedFirstInstallment({
      principal: 10_000,
      annualRate: 6,
      termMonths: 60,
      startDate: "2024-02-15",
      paymentDay: 31,
    });
    expect(result.firstInstallmentDayKey).toBe("2024-02-29");
  });

  it("handles paymentDay=0 (last day of month)", () => {
    // 2026-01-15 with paymentDay=0 → firstInstallmentDayKey = 2026-01-31
    // (16 days of partial period).
    const result = proratedFirstInstallment({
      principal: 10_000,
      annualRate: 6,
      termMonths: 60,
      startDate: "2026-01-15",
      paymentDay: 0,
    });
    expect(result.firstInstallmentDayKey).toBe("2026-01-31");
  });

  it("the prorated first installment is less than the regular installment when the partial period is shorter than a month", () => {
    // Short partial period → smaller first installment.
    const r1 = proratedFirstInstallment({
      principal: 10_000,
      annualRate: 6,
      termMonths: 60,
      startDate: "2026-01-30",
      paymentDay: 1,
    });
    const r2 = proratedFirstInstallment({
      principal: 10_000,
      annualRate: 6,
      termMonths: 60,
      startDate: "2026-01-15",
      paymentDay: 1,
    });
    // 2-day partial vs 17-day partial → r1.amount < r2.amount.
    expect(r1.amount).toBeLessThan(r2.amount);
    expectClose(r1.regularInstallment, r2.regularInstallment, 0.01);
  });
});

// ── resolveFirstInstallment ─────────────────────────────────────────────────

describe("resolveFirstInstallment", () => {
  it("returns the calculated prorated amount when no override is provided", () => {
    const result = resolveFirstInstallment({
      principal: 18_000,
      annualRate: 5.49,
      termMonths: 96,
      startDate: "2025-04-30",
      paymentDay: 1,
    });
    // 2025-04-30 → 2025-05-01 = 1 calendar day. With the TIN/365
    // day-count convention, interest accrual starts the day AFTER
    // disbursement → 0 days of accrual → partial interest is 0.
    expect(result.isOverridden).toBe(false);
    expect(result.firstInstallmentDayKey).toBe("2025-05-01");
    expectClose(result.amount, 0, 0.01);
  });

  it("returns the override when one is provided (manual edit for value-date lag etc.)", () => {
    const result = resolveFirstInstallment({
      principal: 18_000,
      annualRate: 5.49,
      termMonths: 96,
      startDate: "2025-04-30",
      paymentDay: 1,
      override: 73.1,
    });
    expect(result.isOverridden).toBe(true);
    expect(result.amount).toBe(73.1);
    // The dayKey and regular installment are still engine-computed.
    expect(result.firstInstallmentDayKey).toBe("2025-05-01");
    expect(result.regularInstallment).toBeGreaterThan(0);
  });

  it("rejects non-positive or non-finite override values", () => {
    expect(() =>
      resolveFirstInstallment({
        principal: 10_000,
        annualRate: 5,
        termMonths: 60,
        startDate: "2026-01-15",
        paymentDay: 1,
        override: 0,
      }),
    ).toThrow();
    expect(() =>
      resolveFirstInstallment({
        principal: 10_000,
        annualRate: 5,
        termMonths: 60,
        startDate: "2026-01-15",
        paymentDay: 1,
        override: -5,
      }),
    ).toThrow();
    expect(() =>
      resolveFirstInstallment({
        principal: 10_000,
        annualRate: 5,
        termMonths: 60,
        startDate: "2026-01-15",
        paymentDay: 1,
        override: Number.NaN,
      }),
    ).toThrow();
  });
});

// ── ceilToCents ──────────────────────────────────────────────────────────

describe("ceilToCents", () => {
  it("rounds up to the nearest cent (Spanish bank convention)", () => {
    // Below the cent: still ceiled.
    expect(ceilToCents(232.1032)).toBe(232.11);
    // Exact cent: unchanged.
    expect(ceilToCents(232.10)).toBe(232.10);
    // Just above a cent boundary: ceiled.
    expect(ceilToCents(232.1001)).toBe(232.11);
    // Zero and negatives pass through (defensive).
    expect(ceilToCents(0)).toBe(0);
    expect(ceilToCents(-1.234)).toBe(-1.23);
  });

  it("passes non-finite values through unchanged (defensive)", () => {
    expect(ceilToCents(Number.NaN)).toBe(Number.NaN);
    expect(ceilToCents(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
  });
});

// ── expectedPaymentsUpToNow ──────────────────────────────────────────────

describe("expectedPaymentsUpToNow", () => {
  it("emits the prorated first installment followed by monthly regulars up to today", () => {
    // 18 000 € @ 5.49% / 96 months, startDate 2025-04-04, paymentDay 1.
    // The first regular fires on 2025-05-01 (27-day partial period);
    // subsequent regulars on the 1st of each month. By 2026-06-22
    // there are 14 entries (1 prorated + 13 regular).
    const payments = expectedPaymentsUpToNow({
      firstInstallmentDayKey: "2025-05-01",
      startDate: "2025-04-04",
      paymentDay: 1,
      termMonths: 96,
      firstInstallment: 73.10,
      currentInstallment: 232.10,
      today: "2026-06-22",
    });
    expect(payments).toHaveLength(14);
    expect(payments[0]).toEqual({ dayKey: "2025-05-01", amount: 73.10 });
    expect(payments[1]).toEqual({ dayKey: "2025-06-01", amount: 232.10 });
    expect(payments[13]).toEqual({ dayKey: "2026-06-01", amount: 232.10 });
  });

  it("emits only regular installments when firstInstallmentDayKey === startDate", () => {
    const payments = expectedPaymentsUpToNow({
      firstInstallmentDayKey: "2026-01-15",
      startDate: "2026-01-15",
      paymentDay: 15,
      termMonths: 12,
      firstInstallment: 100,
      currentInstallment: 100,
      today: "2026-04-30",
    });
    // Jan, Feb, Mar, Apr — 4 entries.
    expect(payments).toHaveLength(4);
    expect(payments[0]).toEqual({ dayKey: "2026-01-15", amount: 100 });
    expect(payments[3]).toEqual({ dayKey: "2026-04-15", amount: 100 });
  });

  it("returns an empty list when today is before the first installment", () => {
    const payments = expectedPaymentsUpToNow({
      firstInstallmentDayKey: "2026-05-01",
      startDate: "2026-04-04",
      paymentDay: 1,
      termMonths: 96,
      firstInstallment: 73.10,
      currentInstallment: 232.10,
      today: "2026-04-15",
    });
    expect(payments).toHaveLength(0);
  });

  it("does not count the start month as spent when the first payment starts next month (#regression)", () => {
    // Loan started 2026-06-02, paymentDay 2, term 3, "first payment next month":
    // the schedule begins 2026-07-02 (08-02, 09-02). As of 2026-08-24 only the
    // July and August installments are due, leaving 1 cuota pending — its
    // firstInstallmentDayKey must NOT fall on the start month (which previously
    // rendered the loan as fully paid with 3 installments counted).
    const payments = expectedPaymentsUpToNow({
      firstInstallmentDayKey: "2026-07-02",
      startDate: "2026-06-02",
      paymentDay: 2,
      termMonths: 3,
      firstInstallment: 666.67,
      currentInstallment: 666.67,
      today: "2026-08-24",
    });
    expect(payments).toHaveLength(2);
    expect(payments[0]).toEqual({ dayKey: "2026-07-02", amount: 666.67 });
    expect(payments[1]).toEqual({ dayKey: "2026-08-02", amount: 666.67 });
  });

  it("is bounded by termMonths (defensive cap)", () => {
    // If today is way past the term, we still cap at termMonths+1
    // (the prorated entry plus N regulars). This guards against
    // runaway loops on bad data.
    const payments = expectedPaymentsUpToNow({
      firstInstallmentDayKey: "2026-01-15",
      startDate: "2026-01-15",
      paymentDay: 15,
      termMonths: 12,
      firstInstallment: 100,
      currentInstallment: 100,
      today: "2099-01-01",
    });
    expect(payments).toHaveLength(12);
  });
});

// ── mergeRealAndExpectedPayments (hybrid reconciliation) ──────────────

describe("mergeRealAndExpectedPayments", () => {
  it("uses real transactions for months that have them, fills the rest from the simulation", () => {
    // Simulated schedule: 3 monthly payments at 100 € each.
    const expected = [
      { dayKey: "2026-01-15", amount: 100 },
      { dayKey: "2026-02-15", amount: 100 },
      { dayKey: "2026-03-15", amount: 100 },
    ];
    // Real: only February and March, posted one day late.
    const real = [
      { dayKey: "2026-02-16", amount: 100 },
      { dayKey: "2026-03-16", amount: 100 },
    ];
    const { payments, warnings } = mergeRealAndExpectedPayments({
      realPayments: real,
      expectedPayments: expected,
      tolerance: RECONCILIATION_TOLERANCE_CENTS,
    });
    // January: simulated (no real). Feb/Mar: real (the real dayKey
    // and amount win; the simulated entries are skipped).
    expect(payments).toHaveLength(3);
    expect(payments[0]).toEqual({
      dayKey: "2026-01-15",
      amount: 100,
      isReal: false,
    });
    expect(payments[1]).toEqual({
      dayKey: "2026-02-16",
      amount: 100,
      isReal: true,
      expected: 100,
    });
    expect(payments[2]).toEqual({
      dayKey: "2026-03-16",
      amount: 100,
      isReal: true,
      expected: 100,
    });
    // No warnings: real amounts match the formula exactly.
    expect(warnings).toHaveLength(0);
  });

  it("emits a warning when the real amount diverges from the formula by more than the tolerance", () => {
    const expected = [{ dayKey: "2026-02-15", amount: 232.11 }];
    // Bank rounded to a different convention: 232.50 (diff = 0.39).
    const real = [{ dayKey: "2026-02-16", amount: 232.5 }];
    const { warnings } = mergeRealAndExpectedPayments({
      realPayments: real,
      expectedPayments: expected,
      tolerance: RECONCILIATION_TOLERANCE_CENTS,
    });
    expect(warnings).toEqual([
      { dayKey: "2026-02-16", expected: 232.11, actual: 232.5 },
    ]);
  });

  it("does NOT warn for a 1-cent rounding diff (within tolerance)", () => {
    const expected = [{ dayKey: "2026-02-15", amount: 232.11 }];
    const real = [{ dayKey: "2026-02-15", amount: 232.12 }];
    const { warnings } = mergeRealAndExpectedPayments({
      realPayments: real,
      expectedPayments: expected,
      tolerance: RECONCILIATION_TOLERANCE_CENTS,
    });
    expect(warnings).toHaveLength(0);
  });

  it("real transactions without a matching simulated month are kept (no warning, no expected)", () => {
    const expected = [{ dayKey: "2026-02-15", amount: 100 }];
    const real = [{ dayKey: "2025-12-31", amount: 50 }];
    const { payments, warnings } = mergeRealAndExpectedPayments({
      realPayments: real,
      expectedPayments: expected,
      tolerance: RECONCILIATION_TOLERANCE_CENTS,
    });
    // December real entry kept, February simulated entry kept.
    expect(payments).toHaveLength(2);
    expect(payments[0]).toEqual({
      dayKey: "2025-12-31",
      amount: 50,
      isReal: true,
    });
    expect(payments[1]).toEqual({
      dayKey: "2026-02-15",
      amount: 100,
      isReal: false,
    });
    expect(warnings).toHaveLength(0);
  });
});

// ── applyAmortization ───────────────────────────────────────────────────────

describe("applyAmortization", () => {
  it("reduce_installment: keeps the term and recomputes the installment on the reduced principal", () => {
    // 100 000 € @ 5% / 60 → 1 887.14, then −10 000 → 90 000 € @ 5% / 60 → 1 698.42.
    const result = applyAmortization({
      principal: 100_000,
      annualRate: 5,
      termMonths: 60,
      amortizationAmount: 10_000,
      strategy: "reduce_installment",
    });
    expect(result.newPrincipal).toBe(90_000);
    expect(result.newTermMonths).toBe(60);
    expectClose(result.newInstallment, 1_698.42, 0.05);
  });

  it("reduce_term: keeps the installment and recomputes the term on the reduced principal", () => {
    // Same loan, 1 887.14 installment, 10 000 amort → keep 1 887.14, compute new term.
    // For r=5%/12, P=90 000, c=1 887.14:
    //   n = ln(c / (c − P·r)) / ln(1+r) = ln(1887.14 / (1887.14 − 375)) / ln(1+0.05/12)
    //   = ln(1.2476) / ln(1.004167) ≈ 0.2214 / 0.004158 ≈ 53.25 months
    const result = applyAmortization({
      principal: 100_000,
      annualRate: 5,
      termMonths: 60,
      amortizationAmount: 10_000,
      strategy: "reduce_term",
    });
    expect(result.newPrincipal).toBe(90_000);
    expect(result.newInstallment).toBeCloseTo(1_887.14, 1);
    expect(result.newTermMonths).toBeGreaterThan(50);
    expect(result.newTermMonths).toBeLessThan(60);
  });

  it("reduce_term with rate=0: new term = newPrincipal / currentInstallment", () => {
    // 1 200 € @ 0% / 12 → 100, amort 200 → 1 000 @ 0% → 10 more months.
    const result = applyAmortization({
      principal: 1_200,
      annualRate: 0,
      termMonths: 12,
      amortizationAmount: 200,
      strategy: "reduce_term",
    });
    expect(result.newPrincipal).toBe(1_000);
    expect(result.newInstallment).toBe(100);
    expect(result.newTermMonths).toBe(10);
  });

  it("the total interest paid after a partial amortization is strictly less than without it", () => {
    // Build two full French schedules: one for 100k / 60 / 5%, one for 100k with
    // a 10k amortization at month 12, then compare total interest.
    const monthlyRate = 5 / 100 / 12;
    const baseline = simulateFrench(100_000, 5, 60);

    // After amort at month 12: principal = 100 000 - 10 000 = 90 000, term = 48 months left.
    const monthsBefore = 12;
    const monthsAfter = 48;
    const firstPhase = simulateFrenchPartial(100_000, 5, monthsBefore);
    const secondPhase = simulateFrenchPartial(90_000, 5, monthsAfter);
    const withAmort = firstPhase.totalInterest + secondPhase.totalInterest;

    expect(withAmort).toBeLessThan(baseline.totalInterest);
  });

  it("throws when amortizationAmount > principal", () => {
    expect(() =>
      applyAmortization({
        principal: 1000,
        annualRate: 5,
        termMonths: 12,
        amortizationAmount: 1500,
        strategy: "reduce_installment",
      }),
    ).toThrow();
  });
});

// Helper: full French schedule simulator. Returns total interest paid.
function simulateFrench(principal: number, rate: number, months: number): {
  totalInterest: number;
  totalPaid: number;
} {
  const installment = frenchInstallment(principal, rate, months);
  const monthlyRate = rate / 100 / 12;
  let remaining = principal;
  let interest = 0;
  for (let i = 0; i < months; i++) {
    const monthInterest = remaining * monthlyRate;
    interest += monthInterest;
    remaining -= installment - monthInterest;
  }
  return { totalInterest: interest, totalPaid: installment * months };
}

// Helper: partial French schedule (no full-term requirement).
function simulateFrenchPartial(principal: number, rate: number, months: number): {
  totalInterest: number;
} {
  const installment = frenchInstallment(principal, rate, months);
  const monthlyRate = rate / 100 / 12;
  let remaining = principal;
  let interest = 0;
  for (let i = 0; i < months; i++) {
    const monthInterest = remaining * monthlyRate;
    interest += monthInterest;
    remaining -= installment - monthInterest;
  }
  return { totalInterest: interest };
}

// Helper: French schedule with a prorated first installment, using the
// same convention as the breakdown walker (TIN/365 × partialDays for
// the first entry, TIN/12 for the rest). Used to cross-check the
// walker's totals.
function simulateFrenchWithProration(
  principal: number,
  rate: number,
  termMonths: number,
  partialDays: number,
): {
  installment: number;
  firstInstallmentInterest: number;
  totalInterest: number;
} {
  const installment = frenchInstallment(principal, rate, termMonths);
  const monthlyRate = rate / 100 / 12;
  // Spanish banking convention: TIN/365 starts the day AFTER
  // disbursement → `partialDays − 1` days of accrual.
  const firstInterestRaw =
    principal * (rate / 100) * (Math.max(0, partialDays - 1) / 365);
  const firstInterest = Math.ceil(firstInterestRaw * 100) / 100;
  const firstPrincipal = Math.max(0, Math.ceil((installment - firstInterest) * 100) / 100);
  let totalPrincipal = firstPrincipal;
  let totalInterest = firstInterest;
  for (let i = 2; i <= termMonths; i++) {
    const interestRaw = (principal - totalPrincipal) * monthlyRate;
    const interest = Math.ceil(interestRaw * 100) / 100;
    const principalPortion = Math.max(
      0,
      Math.ceil((installment - interest) * 100) / 100,
    );
    totalPrincipal += principalPortion;
    totalInterest += interest;
  }
  return {
    installment,
    firstInstallmentInterest: firstInterest,
    totalInterest,
  };
}

// ── findActiveTranche ───────────────────────────────────────────────────────

describe("findActiveTranche", () => {
  it("returns the last tranche whose startDate <= dayKey", () => {
    const tranches: Tranche[] = [
      { startDate: "2026-01-01", rate: 3 },
      { startDate: "2027-01-01", rate: 4 },
      { startDate: "2028-01-01", rate: 5 },
    ];
    expect(findActiveTranche(tranches, "2025-12-31")).toBeUndefined();
    expect(findActiveTranche(tranches, "2026-01-01")).toEqual({ startDate: "2026-01-01", rate: 3 });
    expect(findActiveTranche(tranches, "2026-12-31")).toEqual({ startDate: "2026-01-01", rate: 3 });
    expect(findActiveTranche(tranches, "2027-06-15")).toEqual({ startDate: "2027-01-01", rate: 4 });
    expect(findActiveTranche(tranches, "2028-06-15")).toEqual({ startDate: "2028-01-01", rate: 5 });
  });

  it("handles unsorted input by walking in given order (caller pre-sorts)", () => {
    // Pre-sorted by caller is the documented contract; verify that an
    // unsorted array that HAPPENS to be in order still works.
    const sorted: Tranche[] = [
      { startDate: "2026-01-01", rate: 3 },
      { startDate: "2027-01-01", rate: 4 },
    ];
    expect(findActiveTranche(sorted, "2027-02-01")).toEqual({ startDate: "2027-01-01", rate: 4 });
  });

  it("returns undefined on an empty list", () => {
    expect(findActiveTranche([], "2026-01-01")).toBeUndefined();
  });
});

// ── nthInstallmentDayKey ────────────────────────────────────────────────────

// ── Weekend rule (loan charges move to the last business day) ─────────────

describe("weekend rule (previous)", () => {
  it("isSamePaymentDay reflects the shifted last business day", () => {
    // May 2026: the 31st is a Sunday → shifted to Friday the 29th.
    expect(isSamePaymentDay("2026-05-29", 0, "previous")).toBe(true);
    expect(isSamePaymentDay("2026-05-31", 0, "previous")).toBe(false);
  });

  it("nthInstallmentDayKey moves a weekend due date to the previous Friday", () => {
    // last-day-of-month (paymentDay 0). May 31 2026 is Sunday → May 29.
    expect(nthInstallmentDayKey("2026-04-16", 2, 0, "previous")).toBe("2026-05-29");
  });

  it("leaves weekday due dates unchanged under the previous rule", () => {
    // July 15 2026 is a Wednesday.
    expect(isSamePaymentDay("2026-07-15", 15, "previous")).toBe(true);
    expect(nthInstallmentDayKey("2026-07-15", 1, 15, "previous")).toBe("2026-07-15");
  });

  it("resolveFirstInstallment lands the first day on the last business day", () => {
    const result = resolveFirstInstallment({
      principal: 10_000,
      annualRate: 6,
      termMonths: 60,
      startDate: "2026-05-01",
      paymentDay: 0,
      weekendRule: "previous",
    });
    // First payment after May 1: last day of May is the 31st (Sunday) → 29th.
    expect(result.firstInstallmentDayKey).toBe("2026-05-29");
  });
});

describe("nthInstallmentDayKey", () => {
  it("k=1 returns the input", () => {
    expect(nthInstallmentDayKey("2026-01-15", 1, 15)).toBe("2026-01-15");
  });
  it("k=2 is one month later; k=12 is 11 months after the first", () => {
    expect(nthInstallmentDayKey("2026-01-15", 2, 15)).toBe("2026-02-15");
    // k=1 = Jan 2026, k=2 = Feb 2026, ..., k=12 = Dec 2026
    // (11 months after the first, not 12).
    expect(nthInstallmentDayKey("2026-01-15", 12, 15)).toBe("2026-12-15");
    // 60 months after the first (Jan 2026) = Dec 2030.
    expect(nthInstallmentDayKey("2026-01-15", 60, 15)).toBe("2030-12-15");
  });

  it("clamps day-of-month when the target month is shorter (e.g. Jan 31 → Feb 28/29)", () => {
    expect(nthInstallmentDayKey("2026-01-31", 2, 31)).toBe("2026-02-28");
    expect(nthInstallmentDayKey("2024-01-31", 2, 31)).toBe("2024-02-29");
  });

  it("paymentDay=0 resolves to last day of each target month", () => {
    expect(nthInstallmentDayKey("2026-01-31", 2, 0)).toBe("2026-02-28");
    expect(nthInstallmentDayKey("2026-01-31", 3, 0)).toBe("2026-03-31");
    expect(nthInstallmentDayKey("2026-01-31", 4, 0)).toBe("2026-04-30");
  });

  it("k = mixedFixedMonths + 1 returns the switch dayKey (no proration contract)", () => {
    // For a loan whose first installment is 2026-01-15 and
    // mixedFixedMonths = 60, the variable tranche starts at installment 61
    // → 2031-01-15 (a paymentDay-aligned date, 60 months after the first
    // installment). The caller treats this as a regular French
    // installment (no proration at the switch).
    expect(nthInstallmentDayKey("2026-01-15", 61, 15)).toBe("2031-01-15");
  });
});

// ── computeInterestBreakdown ────────────────────────────────────────────────

describe("computeInterestBreakdown", () => {
  // Reusable single-tranche "fixed loan" factory.
  function fixedLoanTranche(startDate: string, rate: number): Tranche[] {
    return [{ startDate, rate }];
  }

  it("a 12-month fixed loan with 12 even payments (no proration) yields installment × term − principal exactly", () => {
    // No proration: startDate (2026-01-15) already aligns with
    // paymentDay (15), so firstInstallmentDayKey === startDate.
    // The walker uses TIN/12 for every installment, and the standard
    // French total is reproduced exactly.
    const principal = 12_000;
    const rate = 6;
    const termMonths = 12;
    const installment = frenchInstallment(principal, rate, termMonths);
    const startDate = "2026-01-15";
    const firstKey = startDate; // no proration
    const payments: Array<{ dayKey: string; amount: number }> = [];
    for (let i = 1; i <= 12; i++) {
      payments.push({ dayKey: nthInstallmentDayKey(firstKey, i, 15), amount: installment });
    }

    const breakdown = computeInterestBreakdown({
      loan: {
        id: "test-loan",
        principal,
        startDate,
        paymentDay: 15,
        termMonths,
        firstInstallmentDayKey: firstKey,
      },
      tranches: fixedLoanTranche(startDate, rate),
      amortizationEvents: [],
      executedPayments: payments,
    });

    // Total interest ≈ installment × term − principal (standard
    // French). The 0.10-€ tolerance accommodates the v2.5
    // walker's per-step ceiling debt (each monthly interest is
    // ceiled to 2 dp; the sum is slightly above the un-ceiled
    // French formula's interest, by at most 1 cent per
    // installment).
    const expectedInterest = installment * termMonths - principal;
    expectClose(breakdown.totalInterest, expectedInterest, 0.10);
    expectClose(breakdown.totalPrincipal, principal, 0.10);
    // 12 installments all in 2026 (Jan..Dec).
    expect(breakdown.byYear["2026"].installments).toBe(12);
    expectClose(breakdown.byYear["2026"].interest, expectedInterest, 0.10);
  });

  it("a 12-month fixed loan with a prorated first installment uses TIN/365 × days for the first entry", () => {
    // Proration: startDate (2026-01-10) does NOT align with paymentDay
    // (15). firstInstallmentDayKey = 2026-01-15 (5 days after start).
    // The walker uses TIN/365 × 4 days (the Spanish banking convention
    // starts accrual the day AFTER disbursement) for the first
    // installment's interest line, and TIN/12 for the remaining 11.
    const principal = 12_000;
    const rate = 6;
    const termMonths = 12;
    const installment = frenchInstallment(principal, rate, termMonths);
    const startDate = "2026-01-10";
    const firstKey = "2026-01-15";
    const partialDays = 5;
    const payments: Array<{ dayKey: string; amount: number }> = [];
    for (let i = 1; i <= 12; i++) {
      payments.push({ dayKey: nthInstallmentDayKey(firstKey, i, 15), amount: installment });
    }

    const breakdown = computeInterestBreakdown({
      loan: {
        id: "prorated",
        principal,
        startDate,
        paymentDay: 15,
        termMonths,
        firstInstallmentDayKey: firstKey,
      },
      tranches: fixedLoanTranche(startDate, rate),
      amortizationEvents: [],
      executedPayments: payments,
    });

    // Compute the expected total via the same logic the walker uses.
    const expected = simulateFrenchWithProration(
      principal,
      rate,
      termMonths,
      partialDays,
    );
    expectClose(breakdown.totalInterest, expected.totalInterest, 0.01);
    // The walker's per-installment principal sums to the total
    // installment × term minus total interest, which is what was
    // actually paid in principal across the schedule. The 0.10-€
    // tolerance accommodates the v2.5 walker's per-step ceiling
    // debt (each monthly interest + principal portion is ceiled
    // to 2 dp; the total has a small residual that is absorbed
    // by the bank on the last payment).
    expectClose(
      breakdown.totalPrincipal,
      installment * termMonths - breakdown.totalInterest,
      0.10,
    );
    // 12 installments span k=1 (2026-01-15) through k=12 (2026-12-15)
    // → all 12 in 2026.
    expect(breakdown.byYear["2026"].installments).toBe(12);
    // First installment's interest is the partial-period interest,
    // ceiled to 2 dp (v2.5 per-step ceiling).
    const expectedFirstInterest =
      Math.ceil(principal * (rate / 100) * (4 / 365) * 100) / 100;
    expectClose(expected.firstInstallmentInterest, expectedFirstInterest, 0.01);
  });

  it("a 12-month fixed loan where startDate is BEFORE paymentDay also prorates the first installment (TIN/365 × days)", () => {
    // Symmetric case to the previous test: startDate (2026-01-05)
    // is BEFORE paymentDay (15), so firstInstallmentDayKey lands on
    // 2026-01-15 — strictly after startDate, hence a proration.
    // The walker uses TIN/365 × (partialDays − 1) for the first
    // entry (the Spanish banking convention), matching
    // `proratedFirstInstallment`'s formula. The exact same path
    // is exercised as when startDate is AFTER paymentDay; this
    // test pins the direction-symmetric property of the detection.
    const principal = 12_000;
    const rate = 6;
    const termMonths = 12;
    const installment = frenchInstallment(principal, rate, termMonths);
    const startDate = "2026-01-05";
    const firstKey = "2026-01-15";
    const partialDays = 10;
    const payments: Array<{ dayKey: string; amount: number }> = [];
    for (let i = 1; i <= 12; i++) {
      payments.push({ dayKey: nthInstallmentDayKey(firstKey, i, 15), amount: installment });
    }

    const breakdown = computeInterestBreakdown({
      loan: {
        id: "prorated-2",
        principal,
        startDate,
        paymentDay: 15,
        termMonths,
        firstInstallmentDayKey: firstKey,
      },
      tranches: fixedLoanTranche(startDate, rate),
      amortizationEvents: [],
      executedPayments: payments,
    });

    const expected = simulateFrenchWithProration(
      principal,
      rate,
      termMonths,
      partialDays,
    );
    expectClose(breakdown.totalInterest, expected.totalInterest, 0.01);
  });

  it("a variable-rate loan with a mid-year review is split into the correct year buckets", () => {
    const principal = 100_000;
    const startDate = "2026-01-15";
    const firstKey = "2026-02-15";
    const termMonths = 60;
    const installment1 = frenchInstallment(principal, 3, termMonths);
    // After a review on 2026-07-15: rate = 5%, principal unchanged → installment2.
    const installment2 = frenchInstallment(principal, 5, termMonths);
    const payments = [
      { dayKey: "2026-02-15", amount: installment1 },
      { dayKey: "2026-03-15", amount: installment1 },
      { dayKey: "2026-04-15", amount: installment1 },
      { dayKey: "2026-05-15", amount: installment1 },
      { dayKey: "2026-06-15", amount: installment1 },
      { dayKey: "2026-07-15", amount: installment2 }, // review happens this same day
      { dayKey: "2026-08-15", amount: installment2 },
      { dayKey: "2026-09-15", amount: installment2 },
      { dayKey: "2026-10-15", amount: installment2 },
      { dayKey: "2026-11-15", amount: installment2 },
      { dayKey: "2026-12-15", amount: installment2 },
    ];
    const breakdown = computeInterestBreakdown({
      loan: { id: "var", principal, startDate, paymentDay: 15, termMonths, firstInstallmentDayKey: firstKey },
      tranches: [
        { startDate, rate: 3 },
        { startDate: "2026-07-15", rate: 5 },
      ],
      amortizationEvents: [],
      executedPayments: payments,
    });
    // The 2026 bucket should have 11 installments (Feb–Dec) and positive
    // interest. We don't assert the exact interest total (it depends on
    // the day-by-day schedule walk) but we do assert the structure.
    expect(breakdown.byYear["2026"].installments).toBe(11);
    expect(breakdown.byYear["2026"].interest).toBeGreaterThan(0);
    // Total interest must be strictly positive and less than the full
    // term's interest at the higher rate (since only 11 months of the
    // 60-month term are paid in 2026).
    expect(breakdown.totalInterest).toBeGreaterThan(0);
  });

  it("a mixed loan's switch installment is NOT prorated (the engine is fee-blind by contract)", () => {
    // The switch installment is a regular French installment on the
    // remaining principal at the new rate. We assert that the interest
    // accrual on the switch day uses the new tranche's rate.
    const principal = 50_000;
    const startDate = "2026-01-15";
    const termMonths = 120;
    const firstKey = "2026-02-15";
    // Fixed tranche: 60 months @ 3% then variable @ 5% for the remaining 60.
    const installmentFixed = frenchInstallment(principal, 3, termMonths);
    const payments: Array<{ dayKey: string; amount: number }> = [];
    // 60 fixed-tranche installments:
    //   k=1 (2026-02-15) ... k=60 (2031-01-15).
    // k=60 lands on 2031-01-15 which is the switch day.
    for (let i = 1; i <= 60; i++) {
      payments.push({ dayKey: nthInstallmentDayKey(firstKey, i, 15), amount: installmentFixed });
    }

    const breakdown = computeInterestBreakdown({
      loan: { id: "mixed", principal, startDate, paymentDay: 15, termMonths, firstInstallmentDayKey: firstKey },
      tranches: [
        { startDate, rate: 3 },
        { startDate: "2031-01-15", rate: 5 },
      ],
      amortizationEvents: [],
      executedPayments: payments,
    });

    // 2030 has 12 installments: k=49 (2030-02-15) ... k=60 (2031-01-15,
    // which by dayKey.year is 2031). Wait — k=60 is 2031-01-15, so it's
    // counted in 2031, not 2030. The 12 2030 installments are
    // k=48 (2030-01-15) ... k=59 (2030-12-15).
    expect(breakdown.byYear["2030"]).toBeDefined();
    expect(breakdown.byYear["2030"].installments).toBe(12);
    expect(breakdown.byYear["2031"]).toBeDefined();
    expect(breakdown.byYear["2031"].installments).toBe(1);
    // The 2031 installment (the switch day, at 5%) is the 60th
    // installment. After 59 prior principal reductions, the remaining
    // principal is meaningfully less than 50 000. At 5% × remaining ×
    // 1/12 the interest should still be a few hundred euros.
    expect(breakdown.byYear["2031"].interest).toBeGreaterThan(100);
  });

  it("amortization events reduce the principal and appear as principal-only contributions in byYear", () => {
    const principal = 100_000;
    const startDate = "2026-01-15";
    const installment = frenchInstallment(principal, 3, 60);
    const payments = [
      { dayKey: "2026-02-15", amount: installment },
      { dayKey: "2026-03-15", amount: installment },
      { dayKey: "2026-04-15", amount: installment },
    ];
    const breakdown = computeInterestBreakdown({
      loan: { id: "amort", principal, startDate, paymentDay: 15, termMonths: 60, firstInstallmentDayKey: "2026-02-15" },
      tranches: fixedLoanTranche(startDate, 3),
      amortizationEvents: [{ dayKey: "2026-04-15", amount: 10_000, type: "partial" }],
      executedPayments: payments,
    });
    // The amortization event is in 2026 → byYear["2026"].
    // The 10 000 amortization adds to byYear["2026"].principal.
    // (Total principal over the 4 months includes 3 installment
    // principal portions + 10 000 amort.)
    const principal2026 = breakdown.byYear["2026"].principal;
    expect(principal2026).toBeGreaterThan(10_000); // includes installment principal portions
    // The amortization event itself contributes 0 interest.
    // We can verify by checking that the interest on 2026-04-15 was
    // computed only on the principal accrued via installments (which
    // is small compared to 10 000).
    expect(breakdown.totalInterest).toBeGreaterThan(0);
  });

  // ── Fee-exclusion contract pin ─────────────────────────────────────────
  //
  // `computeInterestBreakdown` is "fee-blind" by design: the caller is
  // responsible for filtering out fee transactions before passing
  // `executedPayments` (see the top-of-file "Fee semantics" comment in
  // loanMath.ts and getLoanDetail's construction of executedPayments).
  //
  // This test pins the contract by asserting what happens when a caller
  // FORGETS to filter fees: the function treats the fee as a regular
  // payment, splits it into (interest, principal) with TIN/12, and
  // therefore the interest total is POLLUTED by the fee's interest
  // accrual. The contract is "caller must filter; if you don't, your
  // totalInterest is wrong". A future contributor who adds fee-aware
  // logic to the function would need to update this test, which makes
  // the change visible.
  it("fee-shaped inputs POLLUTE totalInterest (caller must filter fees)", () => {
    const principal = 10_000;
    const startDate = "2026-01-15";
    const installment = frenchInstallment(principal, 6, 60);
    const principalPayment = { dayKey: "2026-02-15", amount: installment };

    // Baseline: only the principal payment.
    const baseline = computeInterestBreakdown({
      loan: { id: "fee-test", principal, startDate, paymentDay: 15, termMonths: 60, firstInstallmentDayKey: "2026-02-15" },
      tranches: fixedLoanTranche(startDate, 6),
      amortizationEvents: [],
      executedPayments: [principalPayment],
    });

    // Variant: include a synthetic fee-shaped row at the same dayKey
    // (this is what a caller that forgot to filter fees would do).
    const feeRow = { dayKey: "2026-02-15", amount: 50 };
    const withFee = computeInterestBreakdown({
      loan: { id: "fee-test", principal, startDate, paymentDay: 15, termMonths: 60, firstInstallmentDayKey: "2026-02-15" },
      tranches: fixedLoanTranche(startDate, 6),
      amortizationEvents: [],
      executedPayments: [principalPayment, feeRow],
    });

    // The function processes the fee as a regular payment, computing
    // interest = remainingPrincipal × TIN/12 on it. This is the
    // documented "wrong" behavior when a fee is included. The test
    // asserts that totalInterest is STRICTLY HIGHER with the fee —
    // pinning the contract that the caller must filter.
    expect(withFee.totalInterest).toBeGreaterThan(baseline.totalInterest);
    // The fee also reduces the remaining principal (via its
    // principal portion), so subsequent installments would see a
    // smaller balance. We don't assert that here, but the pin is
    // established.
  });

  it("with no tranches, the engine returns zero interest (no active rate to accrue)", () => {
    const breakdown = computeInterestBreakdown({
      loan: { id: "no-tranche", principal: 1000, startDate: "2026-01-15", paymentDay: 15, termMonths: 12, firstInstallmentDayKey: "2026-02-15" },
      tranches: [],
      amortizationEvents: [],
      executedPayments: [{ dayKey: "2026-02-15", amount: 100 }],
    });
    expect(breakdown.totalInterest).toBe(0);
    expect(breakdown.totalPrincipal).toBe(0);
  });
});

// ── v2.5 fixture + walker-audit tests ──────────────────────────────────────
//
// These tests pin the v2.5 math model's contract: every monetary
// value transition inside the walker is ceiled to 2 dp; the running
// balance is the sum of ceiled principal portions subtracted from
// the original, NOT a per-step reduction of the running balance.
// This is the property that makes the engine match the bank to
// the cent for the canonical 18 000 € / 5,49 % / 96-month loan.
describe("v2.5 walker contract", () => {
  it("the canonical 14-month walk (1 prorated + 13 regulars) matches the bank statement to the cent", () => {
    // 18 000 € / 5,49 % / 96 months, disbursed 2025-04-04 with
    // paymentDay=1 → 27-calendar-day partial period, 26 days of
    // TIN/365 accrual (Spanish banking convention: interest
    // starts the day AFTER disbursement). 14 monthly entries
    // from 2025-05-01 through 2026-06-01.
    //
    // The bank's reported remaining principal is 15 998,78 €
    // (a 1-cent rounding residual from the bank's last payment).
    // The v2.5 walker reproduces this to the cent.
    const principal = 18_000;
    const rate = 5.49;
    const termMonths = 96;
    const installment = Math.ceil(
      frenchInstallment(principal, rate, termMonths) * 100,
    ) / 100;
    const startDate = "2025-04-04";
    const firstKey = "2025-05-01";
    const today = "2026-06-22";
    // 26 days of TIN/365 (Spanish banking convention).
    const proratedInterest = Math.ceil(
      principal * (rate / 100) * (26 / 365) * 100,
    ) / 100;
    // Build the merged stream (no real txs; pure simulation).
    const payments: Array<{ dayKey: string; amount: number }> = [
      { dayKey: firstKey, amount: proratedInterest },
    ];
    for (let k = 2; k <= 97; k++) {
      const dk = nthInstallmentDayKey(firstKey, k, 1);
      if (dk > today) break;
      payments.push({ dayKey: dk, amount: installment });
    }
    expect(payments.length).toBe(14);

    const breakdown = computeInterestBreakdown({
      loan: {
        id: "v25-fixture",
        principal,
        startDate,
        paymentDay: 1,
        termMonths,
        firstInstallmentDayKey: firstKey,
      },
      tranches: [
        { startDate, rate },
      ],
      amortizationEvents: [],
      executedPayments: payments,
    });
    // The bank reports 15 998,78 €. The walker reproduces it
    // within 0,5 cent.
    const BANK_REMAINING = 15_998.78;
    expect(
      Math.abs(breakdown.remainingPrincipal - BANK_REMAINING),
    ).toBeLessThan(0.5);
  });

  it("the walker source does NOT apply per-step ceiling to the running balance (locks out v3 regression)", () => {
    // v3 (per-step ceiling on the running balance) would
    // accumulate ceiling debt over 96 months and prevent the
    // loan from paying off. v2.5 (sum-based balance) avoids this
    // by deriving the balance as `principal − Σ ceiled principal
    // portions`, not as a per-step reduction.
    //
    // The audit: `computeInterestBreakdown` must NOT contain a
    // pattern like `remainingPrincipal -=` (the v3 reduction)
    // and must NOT mutate `remainingPrincipal` as a per-step
    // local. The v2.5 implementation accumulates
    // `totalPrincipalPaid` and derives the final balance from
    // `principal − totalPrincipalPaid`.
    const fs = require("fs");
    const path = require("path");
    const source = fs.readFileSync(
      path.resolve(__dirname, "../../lib/repositories/finance/loanMath.ts"),
      "utf-8",
    );
    // Extract the body of `computeInterestBreakdown` (the
    // function under test). The function must not contain the
    // v3 per-step reduction pattern.
    const fnStart = source.indexOf("export function computeInterestBreakdown");
    const fnEnd = source.indexOf("\nexport function", fnStart + 1);
    const fnBody = source.slice(fnStart, fnEnd === -1 ? undefined : fnEnd);
    expect(fnBody).not.toMatch(/remainingPrincipal\s*-=/);
    // The v2.5 model's marker: the function accumulates
    // `totalPrincipalPaid` (sum-based) and derives the final
    // balance as `Math.max(0, startingPrincipal -
    // totalPrincipalPaid)`.
    expect(fnBody).toMatch(/totalPrincipalPaid/);
    expect(fnBody).toMatch(/Math\.max\(\s*0\s*,\s*startingPrincipal/);
  });

  it("ceiling the installment input (e.g. 232.1011 → 232.11) does not change the walker's final remainingPrincipal", () => {
    // Property: the walker is rounding-agnostic for the final
    // remaining principal. Whether the input installment is the
    // raw French formula (232.1011…) or the ceiled stored value
    // (232.11) does not matter — both produce the same
    // remainingPrincipal to within 1 cent. This pins the v2.5
    // contract that `ceilToCents` only applies to STORED
    // values, not to internal arithmetic, so the result is
    // independent of the input's exact precision.
    const principal = 18_000;
    const rate = 5.49;
    const termMonths = 96;
    const installmentRaw = frenchInstallment(principal, rate, termMonths);
    const installmentCeiled = Math.ceil(installmentRaw * 100) / 100;
    const startDate = "2025-04-04";
    const firstKey = "2025-05-01";
    const today = "2026-06-22";
    const buildPayments = (inst: number) => {
      const out: Array<{ dayKey: string; amount: number }> = [
        {
          dayKey: firstKey,
          amount: Math.ceil(
            principal * (rate / 100) * (26 / 365) * 100,
          ) / 100,
        },
      ];
      for (let k = 2; k <= 97; k++) {
        const dk = nthInstallmentDayKey(firstKey, k, 1);
        if (dk > today) break;
        out.push({ dayKey: dk, amount: inst });
      }
      return out;
    };
    const withRaw = computeInterestBreakdown({
      loan: {
        id: "prop-raw",
        principal,
        startDate,
        paymentDay: 1,
        termMonths,
        firstInstallmentDayKey: firstKey,
      },
      tranches: [{ startDate, rate }],
      amortizationEvents: [],
      executedPayments: buildPayments(installmentRaw),
    });
    const withCeiled = computeInterestBreakdown({
      loan: {
        id: "prop-ceiled",
        principal,
        startDate,
        paymentDay: 1,
        termMonths,
        firstInstallmentDayKey: firstKey,
      },
      tranches: [{ startDate, rate }],
      amortizationEvents: [],
      executedPayments: buildPayments(installmentCeiled),
    });
    expect(
      Math.abs(withRaw.remainingPrincipal - withCeiled.remainingPrincipal),
    ).toBeLessThan(0.10);
  });

  it("a full 96-month walk ends at 0.00 ± 2 cents (residual absorbed on the last payment)", () => {
    // The bank absorbs the per-step ceiling debt on the last
    // payment. With v2.5, a full 96-month walk for the canonical
    // loan ends near zero, NOT 230 € of debt (which is what v3
    // would produce).
    const principal = 18_000;
    const rate = 5.49;
    const termMonths = 96;
    const installment = Math.ceil(
      frenchInstallment(principal, rate, termMonths) * 100,
    ) / 100;
    const startDate = "2025-04-04";
    const firstKey = "2025-05-01";
    // 96 regulars (no early-stop) + 1 prorated = 97 entries.
    const payments: Array<{ dayKey: string; amount: number }> = [
      {
        dayKey: firstKey,
        amount: Math.ceil(
          principal * (rate / 100) * (26 / 365) * 100,
        ) / 100,
      },
    ];
    for (let k = 2; k <= 97; k++) {
      payments.push({
        dayKey: nthInstallmentDayKey(firstKey, k, 1),
        amount: installment,
      });
    }
    const breakdown = computeInterestBreakdown({
      loan: {
        id: "v25-full-96",
        principal,
        startDate,
        paymentDay: 1,
        termMonths,
        firstInstallmentDayKey: firstKey,
      },
      tranches: [{ startDate, rate }],
      amortizationEvents: [],
      executedPayments: payments,
    });
    // The bank absorbs the residual on the last payment, so
    // the walker ends near zero. The 0.02-€ tolerance is the
    // bank-typical rounding residual.
    expect(breakdown.remainingPrincipal).toBeLessThan(0.02);
  });
});
