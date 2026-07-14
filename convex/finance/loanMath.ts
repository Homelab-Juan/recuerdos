// ── Loan amortization math (pure) ────────────────────────────────────────────
//
// This module is the single source of truth for the loan's amortization
// arithmetic. It is intentionally free of Convex imports so it can be
// unit-tested directly with vitest. All Convex mutations/queries that
// touch loan state MUST funnel through these helpers — no copy-paste of
// the French formula anywhere else in the codebase.
//
// Implementation lives in `lib/repositories/finance/loanMath.ts`; this
// file re-exports everything to avoid code duplication between Convex
// and the local-first repository layer.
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

export {
  frenchInstallment,
  proratedFirstInstallment,
  resolveFirstInstallment,
  applyAmortization,
  findActiveTranche,
  nthInstallmentDayKey,
  ceilToCents,
  expectedPaymentsUpToNow,
  computeInterestBreakdown,
  mergeRealAndExpectedPayments,
  RECONCILIATION_TOLERANCE_CENTS,
  resolvePaymentDay,
  isSamePaymentDay,
  nextPaymentDayKeyAfter,
  parseDayKey,
  toDayKey,
  dayDiff,
} from "../../lib/repositories/finance/loanMath";

export type {
  AmortizationStrategy,
  RateType,
  Tranche,
  InterestBreakdown,
  ExecutedPayment,
  ReconciliationWarning,
  MergedPayment,
  AmortizationEventInput,
} from "../../lib/repositories/finance/loanMath";
