import type { ObligationCycle } from '@/lib/finance/annualProvisioning';

export type DrawdownOffer = {
  /** The amount passed to drawDown: `covered` for under-covered obligations, the full posted payment otherwise. */
  amount: number;
  /** True when nothing can be drawn (`covered = 0`) — the offer must not be actionable. */
  noCoverage: boolean;
  /** The uncovered remainder (`partialDrawdown.fromAccount`) — display-only, 0 when none. */
  remainder: number;
};

/**
 * Scope 3 call-site clamp. For an under-covered obligation (catch_up /
 * shortfall) the drawdown releases only the covered amount; the uncovered
 * remainder is paid from the account inside the same ordinary payment
 * (display-only — no transfer op, no extra write). A fully covered obligation
 * keeps drawing the full posted payment (Scope 2 behavior).
 *
 * The clamp lives here, at the offer call site — never inside the repository
 * op: drawDown's `availableForFund` guard stays as the underlying safety net.
 */
export function drawdownOfferFor(cycle: ObligationCycle, paymentAmount: number): DrawdownOffer {
  const payment = Math.abs(paymentAmount);
  if (cycle.state !== 'catch_up' && cycle.state !== 'shortfall') {
    return { amount: payment, noCoverage: false, remainder: 0 };
  }
  const covered = Math.max(0, Math.min(cycle.partialDrawdown?.covered ?? 0, payment));
  return {
    amount: covered,
    noCoverage: covered <= 0,
    remainder: Math.max(0, cycle.partialDrawdown?.fromAccount ?? 0),
  };
}
