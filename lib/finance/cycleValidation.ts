// ── Cycle day-of-month validation (shared between frontend and server) ──
//
// The credit-card cycle's two event instants (resetAtMs and
// paymentAtMs) are computed from the user's resetDay and
// paymentDay against the cycle's end month. For the cycle math
// to produce a sensible payment (i.e. one that fires AFTER the
// cycle's range ends), we need:
//
//   resolvedPaymentDay(M) >= resolvedResetDay(M)  for every month M
//
// where resolvedDay(M) = day of M if day != 0, or the last day of
// M if day == 0 (the "0 = last day of month" semantics the cycle
// math uses).
//
// The tightest constraint is in the SHORTEST month (February non-
// leap, 28 days). resolveDayOfMonth(d, M) clamps to the month
// length, so the resolved values are minimized in Feb non-leap.
//
// `paymentDay` and `resetDay` are user-facing integers in [0, 31].
// `paymentDay = 0` and `resetDay = 0` both mean "last day of
// month". The validity test must consider all 12 months because
// the cycle's end month varies as the user creates accounts at
// different times of year.
//
// This helper is the single source of truth — both the form's
// `useAccountForm` derived error and the server's `createAccount`/
// `updateAccount` validation call this function. Adding new
// clients in the future should also call it (no client-side
// duplication of the month-list).
//
// Pure; no I/O. Safe to import from React components and from
// Convex mutations.

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/**
 * Returns true if the given (paymentDay, resetDay) pair would
 * produce a paymentAtMs BEFORE the cycle's range ends in at
 * least one month. False otherwise.
 *
 * Examples:
 *   (0, 0)   → false (both clamp to last day of month; always equal)
 *   (0, 10)  → false (paymentDay=0 resolves to >= 10 in every month)
 *   (0, 30)  → false (Feb clamps to 28; paymentDay=0 also clamps
 *                    to 28; equal. So valid in all months.)
 *   (10, 0)  → true (Feb: resetDay=0 → 28, paymentDay=10 < 28)
 *   (10, 10) → false (equal; valid in all months)
 *   (10, 20) → true (Feb: 10 < 20, AND all months)
 *   (20, 15) → false (Feb: 20 > 15; valid in all months)
 *   (30, 31) → true (Feb non-leap: both clamp to 28; equal there;
 *                    but in 31-day months 30 < 31)
 *   (31, 30) → false (Feb non-leap: both clamp to 28; equal. In
 *                    all other months: 31 >= 30. Valid in all months.)
 */
export function isPaymentDayBeforeResetDay(
  paymentDay: number,
  resetDay: number,
): boolean {
  for (const monthLength of MONTH_DAYS) {
    const resolvedPayment = paymentDay === 0 ? monthLength : Math.min(paymentDay, monthLength);
    const resolvedReset = resetDay === 0 ? monthLength : Math.min(resetDay, monthLength);
    if (resolvedPayment < resolvedReset) {
      return true;
    }
  }
  return false;
}

/**
 * The i18n key for the validation error. The form and the
 * server both throw this key as the Error.message; the frontend's
 * `getErrorMessage` helper (in lib/) looks it up in the i18n
 * bundles. Keeping the key as a constant here avoids drift
 * between form + server.
 */
export const PAYMENT_DAY_BEFORE_RESET_DAY_KEY = "payment_day_before_reset_day";
