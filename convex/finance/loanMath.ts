// ── Loan amortization math (pure) ────────────────────────────────────────────
//
// This module is the single source of truth for the loan's amortization
// arithmetic. It is intentionally free of Convex imports so it can be
// unit-tested directly with vitest. All Convex mutations/queries that
// touch loan state MUST funnel through these helpers — no copy-paste of
// the French formula anywhere else in the codebase.
//
// ── Mixed-loan tranche switch rule (see plan §3) ────────────────────────────
//
// `mixedFixedMonths` is always counted as a whole number of months from
// `firstInstallmentDayKey`. The switch from the fixed tranche to the
// variable tranche always lands exactly on a paymentDay. The proration
// logic in `proratedFirstInstallment` applies ONLY at the very first
// installment of the loan, never at a tranche transition. There is no
// `trancheSwitch` helper; the breakdown walker simply steps through
// `tranches` ordered by startDate and uses the active tranche's rate at
// each installment date.
//
// ── Fee semantics ──────────────────────────────────────────────────────────
//
// Amortization fees (the "comisión de amortización" charged by the bank
// on the amortized amount) are recorded as separate finance_transactions
// (kind = "expense", loanAmortizationEventId set, NOT the principal leg).
// `computeInterestBreakdown` deliberately does NOT receive fee
// transactions as input. Fees are a separate cost, not loan interest,
// and must not contaminate the tax-filing year breakdown.
//
// `getLoanDetail` builds the `executedPayments` argument of
// `computeInterestBreakdown` from:
//   1. Every finance_transactions row linked to the loan's recurring
//      (the regular installment transactions, queried by
//      `by_recurringId` on finance_transactions), PLUS
//   2. The `principalTransactionId` of every
//      `finance_loan_amortization_events` row (queried by id — each is
//      a single read).
//
// Fee transactions are NEVER passed to `computeInterestBreakdown`. They
// are surfaced separately by the detail screen.

import { dayDiff, parseDayKey, toDayKey } from "../shared/dateUtils";

export type AmortizationStrategy = "reduce_installment" | "reduce_term";
export type RateType = "fixed" | "variable" | "mixed";

export type Tranche = { startDate: string; rate: number };

export type InterestBreakdown = {
  byYear: Record<string, { interest: number; principal: number; installments: number }>;
  totalInterest: number;
  totalPrincipal: number;
  /**
   * Outstanding principal at the end of the walk. Under the v2.5
   * math model, equals `loan.principal − Σ ceiled principal
   * portions` (the sum of ceiled per-month principal paydowns
   * subtracted from the original disbursement). The running
   * balance is NOT a per-step reduction of the previous balance
   * (that would accumulate ceiling debt and prevent the loan
   * from paying off); the sum-based formula lets the cents
   * rounded UP on each individual payment cancel out in the
   * running total, leaving only the natural bank-residual cent.
   *
   * The caller should use this directly as the loan's effective
   * remaining balance — it is the source of truth, NOT
   * `principal − totalPaid` (which mixes interest in). For the
   * canonical 18 000 € / 5,49 % / 96-month loan walked 14
   * months, this gives 15 998,78 € — matching the bank to the
   * cent.
   */
  remainingPrincipal: number;
};

export type ExecutedPayment = { dayKey: string; amount: number };

/**
 * Tolerance for the hybrid reconciliation in `mergeRealAndExpectedPayments`.
 * Banks apply the French formula with slightly different rounding
 * conventions (round-to-nearest, round-half-up, or round-up per
 * cuota). The discrepancy on a single installment is almost
 * always ≤ 1 cent. We pick 2 cents as a conservative band so the
 * UI only surfaces real-world deltas (value-date lag, manual
 * edits, late payments) — not the noise from per-bank rounding.
 */
export const RECONCILIATION_TOLERANCE_CENTS = 0.02;

export type ReconciliationWarning = {
  dayKey: string;
  /** What the formula would have predicted for that month. */
  expected: number;
  /** What the real transaction was. */
  actual: number;
};

export type MergedPayment = {
  dayKey: string;
  amount: number;
  /** True when this entry came from a real finance_transaction. */
  isReal: boolean;
  /**
   * The formula's expected amount for the same month, if any.
   * Populated only for real entries so the warning layer can
   * report the predicted-vs-actual diff.
   */
  expected?: number;
};

export type AmortizationEventInput = {
  dayKey: string;
  amount: number;
  type: "partial" | "full";
};

// ── Date helpers (loan-local) ──────────────────────────────────────────────

function lastDayOfMonth(year: number, month1Indexed: number): number {
  // month1Indexed is 1..12. Using UTC(0) of next month yields the
  // last day of the requested month.
  return new Date(Date.UTC(year, month1Indexed, 0)).getUTCDate();
}

/**
 * Resolves `paymentDay` for a given year/month. `paymentDay = 0` means
 * "last day of the month". Values 1..31 are clamped to the last day of
 * the month (so 31 in February becomes 28/29).
 */
export function resolvePaymentDay(
  year: number,
  month1Indexed: number,
  paymentDay: number,
): number {
  if (paymentDay === 0) return lastDayOfMonth(year, month1Indexed);
  if (paymentDay < 1 || paymentDay > 31) {
    throw new Error(`paymentDay inválido: ${paymentDay}`);
  }
  return Math.min(paymentDay, lastDayOfMonth(year, month1Indexed));
}

/**
 * Returns the first date STRICTLY AFTER `startDayKey` whose
 * day-of-month matches the resolved `paymentDay`. Returns YYYY-MM-DD.
 */
export function nextPaymentDayKeyAfter(
  startDayKey: string,
  paymentDay: number,
): string {
  const start = parseDayKey(startDayKey);
  // Try same month first.
  const sameMonthDay = resolvePaymentDay(
    start.getUTCFullYear(),
    start.getUTCMonth() + 1,
    paymentDay,
  );
  if (sameMonthDay > start.getUTCDate()) {
    return toDayKey(
      new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), sameMonthDay)),
    );
  }
  // Roll to next month.
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const nextMonthDay = resolvePaymentDay(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    paymentDay,
  );
  return toDayKey(
    new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth(), nextMonthDay)),
  );
}

/**
 * Returns true when `dayKey`'s day-of-month equals the resolved
 * `paymentDay` for its month. So 2026-01-15 with paymentDay=15 returns
 * true; with paymentDay=31 in February returns true on the 28th/29th.
 */
export function isSamePaymentDay(dayKey: string, paymentDay: number): boolean {
  const d = parseDayKey(dayKey);
  const resolved = resolvePaymentDay(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    paymentDay,
  );
  return d.getUTCDate() === resolved;
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * French installment (cuota francesa):
 *
 *     payment = P · r · (1+r)^n / ((1+r)^n − 1)
 *
 * where r is the monthly rate (annualRate / 100 / 12) and n is the
 * term in months. If annualRate is 0, returns P / n.
 */
export function frenchInstallment(
  principal: number,
  annualRate: number,
  termMonths: number,
): number {
  if (!Number.isFinite(principal) || !(principal > 0)) {
    throw new Error("Principal debe ser mayor que cero");
  }
  if (!Number.isFinite(termMonths) || !(termMonths > 0)) {
    throw new Error("Plazo debe ser mayor que cero");
  }
  if (!Number.isFinite(annualRate) || annualRate < 0) {
    throw new Error("Tipo de interés inválido");
  }
  if (annualRate === 0) {
    return principal / termMonths;
  }
  const monthlyRate = annualRate / 100 / 12;
  const factor = Math.pow(1 + monthlyRate, termMonths);
  if (!Number.isFinite(factor) || factor <= 1) {
    throw new Error("Plazo o tipo producen un factor no finito");
  }
  return (principal * monthlyRate * factor) / (factor - 1);
}

/**
 * First installment when `startDate` does not align with `paymentDay`.
 *
 * The Spanish banking convention (and the plan's §1) treats the
 * partial period as an "interest-only technical grace period": the
 * first bill covers ONLY the simple-interest accrual on the broken
 * period (TIN/365 × days) and amortizes zero principal. The standard
 * French schedule then begins in full from the first regular
 * installment, with `remainingPrincipal` still at 100% of the
 * original disbursement.
 *
 *     installment_1 = interest_for_partial_period
 *                   = P · r · (days − 1) / 365   (TIN/365, civil days)
 *     principalPortion_1 = 0
 *     remainingPrincipal_after_1 = P            (unchanged)
 *
 * IMPORTANT — TIN/365 day-count convention: Spanish banks count
 * interest starting the DAY AFTER the disbursement. So for a loan
 * disbursed on 2025-04-04 with the first payment on 2025-05-01
 * (a 27-calendar-day gap), the TIN/365 accrual period is 26 days,
 * not 27. The formula above uses `days − 1` to apply this
 * convention. The walker applies the SAME subtraction inside the
 * per-step interest calculation, so the engine and the bank agree
 * to the cent.
 *
 * The remaining `termMonths` installments are the regular French
 * installment each (paid via the `finance_recurring` row), so the
 * total number of transactions on the loan is `termMonths + 1`. This
 * matches the contract a real borrower signs at a Spanish bank:
 * a "préstamo a N meses" carries N regular French cuotas plus one
 * extra prorated cuota at the start.
 *
 * When `startDate` already aligns with `paymentDay` (e.g. 2026-01-15
 * with paymentDay=15), there is no partial period and the first
 * installment equals the regular installment. The returned
 * `firstInstallmentDayKey` is then the same `startDate`.
 *
 * NOTE: Proration is applied ONLY at this very first installment. For
 * mixed loans, the tranche switch on
 * `firstInstallmentDayKey + mixedFixedMonths months` is always
 * paymentDay-aligned (see plan §3) and uses the full French formula
 * — no proration at the switch.
 */
export function proratedFirstInstallment(args: {
  principal: number;
  annualRate: number;
  termMonths: number;
  startDate: string;
  paymentDay: number;
  /**
   * When true, forces a full month of interest-only first payment
   * even when startDate already aligns with paymentDay. This is
   * used for banks that add an extra interest-only first payment
   * regardless of date alignment (e.g. 96-month loan → 97
   * payments, first is interest-only for a full month).
   *
   * When `forceProrating` is true, the first installment is
   * ALWAYS `principal × (annualRate / 100) / 12` (one month of
   * interest at the monthly rate) regardless of the gap between
   * startDate and the first payment day. The principal is never
   * amortised in this first payment — `remainingPrincipal` stays
   * at 100 % for the regular French schedule.
   *
   * When `forceProrating` is false (default), the existing
   * TIN/365 × (days − 1) partial-period formula is used when
   * startDate ≠ paymentDay, and no prorating at all when the
   * dates align.
   */
  forceProrating?: boolean;
}): { amount: number; firstInstallmentDayKey: string; regularInstallment: number } {
  const regularInstallment = frenchInstallment(
    args.principal,
    args.annualRate,
    args.termMonths,
  );

  if (args.forceProrating) {
    // Extra interest-only first payment regardless of date
    // alignment: one full month of interest on the principal.
    // The first payment fires on the next paymentDay after
    // startDate; `firstInstallmentDayKey` is that date.
    const firstInstallmentDayKey = nextPaymentDayKeyAfter(args.startDate, args.paymentDay);
    const monthlyInterest = args.principal * (args.annualRate / 100 / 12);
    return {
      amount: monthlyInterest,
      firstInstallmentDayKey,
      regularInstallment,
    };
  }

  if (isSamePaymentDay(args.startDate, args.paymentDay)) {
    return {
      amount: regularInstallment,
      firstInstallmentDayKey: args.startDate,
      regularInstallment,
    };
  }

  const firstInstallmentDayKey = nextPaymentDayKeyAfter(args.startDate, args.paymentDay);
  const days = dayDiff(args.startDate, firstInstallmentDayKey);
  if (days <= 0) {
    // Defensive: should not happen because we just confirmed startDate
    // does not align with paymentDay, but guard anyway.
    return {
      amount: regularInstallment,
      firstInstallmentDayKey: args.startDate,
      regularInstallment,
    };
  }
  // Interest-only grace period: just the simple-interest accrual.
  // The principal portion is 0; `remainingPrincipal` is preserved
  // for the first regular French installment to amortize.
  //
  // The TIN/365 convention starts the accrual the day AFTER
  // disbursement (see the file-top comment), so the days used in
  // the interest calculation is `dayDiff − 1`, not `dayDiff`.
  // `Math.max(0, ...)` guards the degenerate case where
  // startDate and firstInstallmentDayKey are one day apart (the
  // first regular is one day after disbursement → 0 days of
  // interest accrual).
  const interestDays = Math.max(0, days - 1);
  const firstInstallment =
    args.principal * (args.annualRate / 100) * (interestDays / 365);

  return {
    amount: firstInstallment,
    firstInstallmentDayKey,
    regularInstallment,
  };
}

/**
 * Resolve the first installment amount, applying the optional manual
 * override. When `override` is present (and valid: a positive,
 * finite number), the returned amount equals the override — useful
 * for cases where the bank applies a value-date lag or other
 * nuances that don't match the simple-interest formula. Otherwise
 * the function is equivalent to `proratedFirstInstallment`.
 *
 * The override is intentionally only allowed on the prorated branch
 * (i.e. when `startDate` does not align with `paymentDay`): the
 * no-proration case already returns the regular French installment,
 * which the caller can override through `currentInstallment` updates
 * via `applyRateReview` rather than a one-shot edit.
 */
export function resolveFirstInstallment(args: {
  principal: number;
  annualRate: number;
  termMonths: number;
  startDate: string;
  paymentDay: number;
  override?: number;
  forceProrating?: boolean;
}): { amount: number; firstInstallmentDayKey: string; regularInstallment: number; isOverridden: boolean } {
  const base = proratedFirstInstallment({
    principal: args.principal,
    annualRate: args.annualRate,
    termMonths: args.termMonths,
    startDate: args.startDate,
    paymentDay: args.paymentDay,
    forceProrating: args.forceProrating,
  });

  if (args.override === undefined) {
    return { ...base, isOverridden: false };
  }
  if (!Number.isFinite(args.override) || args.override <= 0) {
    throw new Error("El importe de la 1ª cuota prorrateada debe ser positivo");
  }
  return {
    amount: args.override,
    firstInstallmentDayKey: base.firstInstallmentDayKey,
    regularInstallment: base.regularInstallment,
    isOverridden: true,
  };
}

/**
 * Apply a partial amortization to a French schedule.
 *
 *   strategy = "reduce_installment"
 *     → keep term, recompute installment on (principal − amount) over
 *       the same term. Returns the new installment.
 *
 *   strategy = "reduce_term"
 *     → keep installment (= current installment on the original
 *       principal), compute the new term needed to pay off
 *       (principal − amount) at the same rate. Returns the new term.
 *
 * In both cases `newPrincipal = principal − amount`. The caller is
 * responsible for the corresponding denormalized counter update on
 * `finance_loans.remainingPrincipal`.
 */
export function applyAmortization(args: {
  principal: number;
  annualRate: number;
  termMonths: number;
  amortizationAmount: number;
  strategy: AmortizationStrategy;
}): { newInstallment: number; newTermMonths: number; newPrincipal: number } {
  if (!Number.isFinite(args.principal) || !(args.principal > 0)) {
    throw new Error("Principal debe ser mayor que cero");
  }
  if (!Number.isFinite(args.termMonths) || !(args.termMonths > 0)) {
    throw new Error("Plazo debe ser mayor que cero");
  }
  if (!Number.isFinite(args.amortizationAmount) || !(args.amortizationAmount > 0)) {
    throw new Error("La amortización debe ser mayor que cero");
  }
  if (args.amortizationAmount > args.principal) {
    throw new Error("La amortización no puede superar el capital pendiente");
  }
  if (!Number.isFinite(args.annualRate) || args.annualRate < 0) {
    throw new Error("Tipo de interés inválido");
  }

  const newPrincipal = args.principal - args.amortizationAmount;
  const currentInstallment = frenchInstallment(
    args.principal,
    args.annualRate,
    args.termMonths,
  );

  // Full payoff: loan is paid off. The installment amount is moot
  // (no more payments) and the remaining term is 0. Skip the
  // per-strategy math so reduce_term doesn't trip the "amortization
  // too large" check below (the ratio would degenerate to 1/1).
  if (newPrincipal === 0) {
    return {
      newInstallment: 0,
      newTermMonths: 0,
      newPrincipal: 0,
    };
  }

  if (args.strategy === "reduce_installment") {
    const newInstallment = frenchInstallment(
      newPrincipal,
      args.annualRate,
      args.termMonths,
    );
    return {
      newInstallment,
      newTermMonths: args.termMonths,
      newPrincipal,
    };
  }

  // reduce_term
  let newTermMonths: number;
  if (args.annualRate === 0) {
    newTermMonths = newPrincipal / currentInstallment;
  } else {
    const monthlyRate = args.annualRate / 100 / 12;
    const ratio = currentInstallment / (currentInstallment - newPrincipal * monthlyRate);
    if (ratio <= 1) {
      throw new Error("La amortización es demasiado grande para el plazo restante");
    }
    newTermMonths = Math.log(ratio) / Math.log(1 + monthlyRate);
  }
  return {
    newInstallment: currentInstallment,
    newTermMonths,
    newPrincipal,
  };
}

/**
 * Find the rate tranche active at `dayKey`. Tranches are
 * non-overlapping and ordered by `startDate`; the active tranche is
 * the last one whose startDate <= dayKey.
 *
 * Returns undefined if no tranche is active (e.g. before the agreed
 * rate period or after the last review).
 */
export function findActiveTranche<T extends { startDate: string }>(
  tranches: readonly T[],
  dayKey: string,
): T | undefined {
  let active: T | undefined;
  for (const tranche of tranches) {
    if (tranche.startDate <= dayKey) {
      active = tranche;
    } else {
      break;
    }
  }
  return active;
}

/**
 * Return the dayKey for the k-th installment (1-indexed) of a loan
 * whose first installment fires on `firstInstallmentDayKey`. For k=1
 * returns the input. For k>=2 adds (k−1) months, with last-day-of-month
 * resolution via `paymentDay` (0 = last day).
 *
 * For mixed loans, k = mixedFixedMonths + 1 is the FIRST installment of
 * the variable tranche. The returned dayKey is paymentDay-aligned and
 * the caller MUST treat it as a regular French installment (no
 * proration — see plan §3).
 */
export function nthInstallmentDayKey(
  firstInstallmentDayKey: string,
  k: number,
  paymentDay: number,
): string {
  if (!Number.isInteger(k) || k < 1) {
    throw new Error("k debe ser un entero ≥ 1");
  }
  if (k === 1) return firstInstallmentDayKey;
  const start = parseDayKey(firstInstallmentDayKey);
  const target = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + (k - 1), 1),
  );
  const day = resolvePaymentDay(
    target.getUTCFullYear(),
    target.getUTCMonth() + 1,
    paymentDay,
  );
  return toDayKey(
    new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day)),
  );
}

/**
 * Round a monetary amount up to 2 decimal digits using the standard
 * "ceiling to cents" rule. Banks in Spain (and most of the EU) round
 * the monthly installment UP to the nearest cent so the loan pays
 * off in exactly N months — the last cent is absorbed by the bank's
 * rounding. This helper centralises that rule so the create/update
 * mutations and the yearly-projection query all agree.
 *
 *   ceilToCents(232.1032) === 232.11
 *   ceilToCents(232.1000) === 232.10
 *   ceilToCents(232.1001) === 232.11
 */
export function ceilToCents(amount: number): number {
  if (!Number.isFinite(amount)) return amount;
  return Math.ceil(amount * 100) / 100;
}

/**
 * Generate the EXPECTED payment schedule for a loan up to (and
 * including) `today`. Used by the on-the-fly "total paid" and
 * "interest paid" calculations in `getLoanDetail` / `getLoanStatus`,
 * so the UI reflects the schedule rather than depending on whether
 * the auto-recurring cron has actually written transactions yet.
 *
 * The first entry is the prorated first installment (on
 * `firstInstallmentDayKey`, amount = `firstInstallment`). When
 * `firstInstallmentDayKey === startDate` the schedule has no
 * partial period and every entry is the regular installment.
 *
 * Entries stop at `today` (inclusive) and are bounded by
 * `termMonths + 1` to defend against runaway loops on bad data.
 */
export function expectedPaymentsUpToNow(args: {
  firstInstallmentDayKey: string;
  startDate: string;
  paymentDay: number;
  termMonths: number;
  firstInstallment: number;
  currentInstallment: number;
  today: string;
}): { dayKey: string; amount: number }[] {
  const out: { dayKey: string; amount: number }[] = [];
  const hasProrated = args.firstInstallmentDayKey !== args.startDate;
  if (hasProrated) {
    // Prorated grace-period entry. The breakdown walker detects
    // this via the dayKey/prevDate guard and uses TIN/365 for the
    // interest split, with 0 principal — so the user's bank-stated
    // amount flows through unchanged.
    if (args.firstInstallmentDayKey > args.today) return out;
    out.push({
      dayKey: args.firstInstallmentDayKey,
      amount: args.firstInstallment,
    });
  }
  // Regular monthly installments. `k` indexes the schedule:
  //   k=1   → the first installment date = firstInstallmentDayKey.
  //          When there's no partial period, this is the same as
  //          startDate, so k=1 is the first regular.
  //   k=2+  → one month later, two months later, etc.
  // When there IS a partial period, the prorated entry above is on
  // firstInstallmentDayKey (the same as k=1's dayKey), so we start
  // the regular loop at k=2 to avoid emitting the prorated day
  // twice. The total entries are then `1 prorated + N regulars`.
  const cap = Math.max(args.termMonths, 0);
  const startK = hasProrated ? 2 : 1;
  for (let k = startK; k <= cap; k++) {
    const dayKey = nthInstallmentDayKey(
      args.firstInstallmentDayKey,
      k,
      args.paymentDay,
    );
    if (dayKey > args.today) break;
    out.push({ dayKey, amount: args.currentInstallment });
  }
  return out;
}

/**
 * Walk through the loan's amortization schedule, splitting each
 * executed installment into interest + principal using the active
 * tranche's rate at each date. Amortization events reduce the
 * remaining principal at their dayKey (and contribute to the
 * by-year principal tally but not the interest tally).
 *
 * ── v2.5 math model ────────────────────────────────────────────
 *
 * The walker applies `ceilToCents` to two values at every step:
 *
 *   1. The per-month `interest` (TIN/12 × remainingPrincipal for
 *      regular payments; TIN/365 × (days − 1) × remainingPrincipal
 *      for the prorated first payment, matching the Spanish
 *      banking convention that interest accrual starts the day
 *      AFTER disbursement).
 *
 *   2. The `principalPortion` of each payment
 *      (`ceilToCents(entry.amount − interest)`).
 *
 * The running balance is the **sum of ceiled principal portions**
 * subtracted from `loan.principal`, NOT a per-step reduction of
 * the running balance. Per-step ceiling on the balance itself
 * would accumulate ceiling debt over the life of the loan and
 * prevent it from ever paying off (we saw 230 € of accumulated
 * debt in a 96-month walk under that model). Sum-based balance
 * lets the cents that get rounded UP on each individual payment
 * cancel out in the running total.
 *
 * The final `remainingPrincipal` is clamped to 0 — the bank's
 * last payment absorbs any residual cent.
 *
 * ── Tranche switches ───────────────────────────────────────────
 *
 * Tranche switches are always paymentDay-aligned (see plan §3), so
 * the engine never prorates at a switch — it only prorates the
 * very first installment (via the caller's choice of
 * `executedPayments`). The same isProratedFirst detection runs as
 * before, with the TIN/365 day-count correction applied.
 *
 * ── Fee semantics ──────────────────────────────────────────────
 *
 * Contract: every entry in `executedPayments` is a principal-only
 * payment. Fee transactions must NOT be present here — see the
 * top-of-file "Fee semantics" comment. The test
 * `finance.loanMath.test.ts > computeInterestBreakdown > fee-shaped
 * inputs` pins this property.
 */
export function computeInterestBreakdown(args: {
  loan: {
    id: string;
    principal: number;
    startDate: string;
    paymentDay: number;
    termMonths: number;
    /**
     * DayKey on which the first installment fires. Used by the
     * walker to detect the prorated first installment and apply
     * TIN/365 × (days − 1) for that one entry (matching
     * `proratedFirstInstallment`'s formula). All other
     * installments use the French formula's TIN/12.
     *
     * When startDate already aligns with paymentDay (no
     * proration), `proratedFirstInstallment` returns this field
     * equal to startDate; the walker then treats the first
     * installment as a regular TIN/12 entry.
     */
    firstInstallmentDayKey: string;
  };
  tranches: readonly Tranche[];
  amortizationEvents: readonly AmortizationEventInput[];
  executedPayments: readonly ExecutedPayment[];
}): InterestBreakdown {
  if (!Number.isFinite(args.loan.principal) || args.loan.principal < 0) {
    throw new Error("Principal inválido");
  }

  const sortedTranches = [...args.tranches].sort((a, b) =>
    a.startDate.localeCompare(b.startDate),
  );
  const sortedAmort = [...args.amortizationEvents].sort((a, b) =>
    a.dayKey.localeCompare(b.dayKey),
  );
  const sortedPayments = [...args.executedPayments].sort((a, b) =>
    a.dayKey.localeCompare(b.dayKey),
  );

  const startingPrincipal = args.loan.principal;
  let totalPrincipalPaid = 0;
  let prevDate = args.loan.startDate;
  const byYear: Record<
    string,
    { interest: number; principal: number; installments: number }
  > = {};
  let totalInterest = 0;
  let totalPrincipal = 0;

  const recordForYear = (
    dayKey: string,
    interest: number,
    principal: number,
    isInstallment: boolean,
  ): void => {
    const year = dayKey.slice(0, 4);
    let cell = byYear[year];
    if (!cell) {
      cell = { interest: 0, principal: 0, installments: 0 };
      byYear[year] = cell;
    }
    cell.interest += interest;
    cell.principal += principal;
    if (isInstallment) cell.installments += 1;
    totalInterest += interest;
    totalPrincipal += principal;
  };

  // Merge payments and amortization events into a single ordered stream.
  type StreamEntry =
    | { kind: "payment"; dayKey: string; amount: number }
    | { kind: "amort"; dayKey: string; amount: number; type: "partial" | "full" };
  const stream: StreamEntry[] = [];
  for (const p of sortedPayments) {
    stream.push({ kind: "payment", dayKey: p.dayKey, amount: p.amount });
  }
  for (const a of sortedAmort) {
    stream.push({ kind: "amort", dayKey: a.dayKey, amount: a.amount, type: a.type });
  }
  stream.sort((a, b) => a.dayKey.localeCompare(b.dayKey));

  for (const entry of stream) {
    const tranche = findActiveTranche(sortedTranches, entry.dayKey);
    if (!tranche) continue; // No active tranche — skip (shouldn't happen for valid loans).
    const days = dayDiff(prevDate, entry.dayKey);
    if (days < 0) continue; // Defensive: out-of-order events are ignored.

    if (entry.kind === "payment") {
      // The prorated first installment accrues interest on the
      // partial period (TIN/365 × (days − 1), matching the
      // formula in `proratedFirstInstallment` and the Spanish
      // banking convention that interest accrual starts the day
      // after disbursement). Every other installment — and the
      // first installment when there's no proration (i.e. when
      // startDate already aligns with paymentDay, so
      // firstInstallmentDayKey === startDate) — uses the French
      // formula's monthly rate (TIN/12).
      //
      // Detection: the prorated first installment is the entry on
      // `firstInstallmentDayKey` whose previous date is
      // `loan.startDate` AND whose dayKey is STRICTLY AFTER
      // startDate (the not-strictly-after case is the
      // no-proration branch, where `proratedFirstInstallment`
      // returned the regular installment amount and
      // firstInstallmentDayKey === startDate).
      const isProratedFirst =
        entry.dayKey === args.loan.firstInstallmentDayKey &&
        prevDate === args.loan.startDate &&
        args.loan.firstInstallmentDayKey !== args.loan.startDate;
      const interestDays = isProratedFirst
        ? Math.max(0, days - 1)
        : 0;
      const interestRaw = isProratedFirst
        ? startingPrincipal * (tranche.rate / 100) * (interestDays / 365)
        : (startingPrincipal - totalPrincipalPaid) * (tranche.rate / 100 / 12);
      // v2.5: ceil the per-step interest to 2 dp. This is the
      // engine's "math ceiling to two decimals" rule applied at
      // every monetary value transition inside the walker.
      const interest = ceilToCents(interestRaw);
      // v2.5: ceil the principal portion. The Math.max(0, …)
      // guards the (impossible-with-positive-rates) edge case
      // where the prorated entry's amount is less than its
      // interest — the principal portion is then 0, not
      // negative.
      const principalPortion = Math.max(
        0,
        ceilToCents(entry.amount - interest),
      );
      totalPrincipalPaid += principalPortion;
      recordForYear(entry.dayKey, interest, principalPortion, true);
    } else {
      // Amortization event: principal-only payment. The interest
      // accrued up to this dayKey is already counted in the prior
      // installment's entry; we just reduce principal here.
      // v2.5: ceil the amortization amount to 2 dp defensively
      // (the input should already be ceiled, but a malformed
      // event must not poison the running balance).
      const amount = ceilToCents(entry.amount);
      totalPrincipalPaid += amount;
      recordForYear(entry.dayKey, 0, amount, false);
    }

    prevDate = entry.dayKey;
  }

  // v2.5: the running balance is `loan.principal − Σ ceiled
  // principal portions`. This is the sum of ceiled principal
  // paydowns subtracted from the original disbursement, NOT a
  // per-step reduction of the running balance (which would
  // accumulate ceiling debt and prevent the loan from paying
  // off). For the canonical 18 000 € / 5,49 % / 96-month loan
  // walked 14 months, this gives 15 998,78 € — matching the
  // bank statement to the cent.
  const remainingPrincipal = Math.max(
    0,
    startingPrincipal - totalPrincipalPaid,
  );

  return { byYear, totalInterest, totalPrincipal, remainingPrincipal };
}

/**
 * Hybrid reconciliation: real `finance_transactions` (linked to the
 * loan's recurringId) are the source of truth; the formula's
 * `expectedPaymentsUpToNow` schedule is the FALLBACK for months
 * where no real transaction has been written yet (e.g. the auto-
 * recurring cron hasn't fired for a given month, or the test
 * fixture has no transaction history).
 *
 * For each real transaction, the formula's prediction for the
 * same `YYYY-MM` is computed. If the actual amount diverges by
 * more than `RECONCILIATION_TOLERANCE_CENTS`, a warning is
 * emitted (bank-side rounding convention, value-date lag,
 * manual edit, etc.). The merge function does NOT silently
 * override reality — the real dayKey + amount always win.
 *
 * Match by month (not exact dayKey) because banks sometimes
 * post the cuota one or two days after the formal payment day
 * (e.g. weekends, holidays). The walker's day-by-day interest
 * calculation uses the real dayKey, so the per-month interest
 * reflects the actual days elapsed.
 */
export function mergeRealAndExpectedPayments(args: {
  realPayments: { dayKey: string; amount: number }[];
  expectedPayments: { dayKey: string; amount: number }[];
  tolerance: number;
}): {
  payments: MergedPayment[];
  warnings: ReconciliationWarning[];
} {
  // Index the simulated schedule by YYYY-MM. Multiple simulated
  // entries could in theory fall in the same month (e.g. an
  // end-of-month and a mid-month catch-up) but the helper
  // `expectedPaymentsUpToNow` emits at most one regular per
  // month plus the prorated first, so a Map is sufficient.
  const simByMonth = new Map<
    string,
    { dayKey: string; amount: number }
  >();
  for (const p of args.expectedPayments) {
    simByMonth.set(p.dayKey.slice(0, 7), p);
  }

  const usedSimMonths = new Set<string>();
  const payments: MergedPayment[] = [];
  const warnings: ReconciliationWarning[] = [];

  // Real transactions win for their month.
  for (const real of args.realPayments) {
    const month = real.dayKey.slice(0, 7);
    const sim = simByMonth.get(month);
    if (sim !== undefined) usedSimMonths.add(month);
    if (sim !== undefined) {
      const diff = Math.abs(real.amount - sim.amount);
      if (diff > args.tolerance) {
        warnings.push({
          dayKey: real.dayKey,
          expected: sim.amount,
          actual: real.amount,
        });
      }
    }
    payments.push({
      dayKey: real.dayKey,
      amount: real.amount,
      isReal: true,
      ...(sim !== undefined ? { expected: sim.amount } : {}),
    });
  }

  // Simulated entries fill the months with no real transaction.
  for (const sim of args.expectedPayments) {
    const month = sim.dayKey.slice(0, 7);
    if (usedSimMonths.has(month)) continue;
    payments.push({
      dayKey: sim.dayKey,
      amount: sim.amount,
      isReal: false,
    });
  }

  // Sort by dayKey so the breakdown walker walks the merged
  // stream in chronological order.
  payments.sort((a, b) => a.dayKey.localeCompare(b.dayKey));

  return { payments, warnings };
}
