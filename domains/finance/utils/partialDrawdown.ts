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

export type ProvisioningFlag = {
  state: 'catch_up' | 'shortfall';
  /** The gap amount (`obligationCycle.shortfall`) — 0 only if the state never flags. */
  gap: number;
  tone: 'danger' | 'primary';
};

/**
 * Scope 4 chip derivation. A non-null value marks an obligation whose A1 cycle
 * is under-covered (`catch_up` or `shortfall`); `gap` is the cycle's shortfall
 * and `tone` maps shortfall -> danger, catch_up -> primary. `covered` and
 * `dormant` cycles return null (no chip).
 */
export function provisioningFlagFor(cycle: ObligationCycle): ProvisioningFlag | null {
  if (cycle.state === 'catch_up' || cycle.state === 'shortfall') {
    return {
      state: cycle.state,
      gap: Math.max(0, cycle.shortfall),
      tone: cycle.state === 'shortfall' ? 'danger' : 'primary',
    };
  }
  return null;
}

/**
 * Scope 4 top-up prefill. Seeds the sheet's per-account distribution with the
 * reserve's current allocations plus a deterministic greedy fill of
 * `prefillAmount` (the exact shortfall) across the savings accounts in stable
 * account-id order, never exceeding an account's available balance. With no
 * prefill the result is the current allocations unchanged.
 */
export function seedDistributionValues(
  savingsAccounts: ReadonlyArray<{ readonly accountId: string; readonly balance: number }>,
  currentAllocations: ReadonlyArray<{ readonly accountId: string; readonly amount: number }>,
  prefillAmount?: number,
): Record<string, string> {
  const base = new Map<string, number>();
  for (const allocation of currentAllocations) {
    const key = String(allocation.accountId);
    base.set(key, (base.get(key) ?? 0) + allocation.amount);
  }
  const ordered = [...savingsAccounts].sort((a, b) =>
    String(a.accountId) < String(b.accountId) ? -1 : String(a.accountId) > String(b.accountId) ? 1 : 0,
  );
  const extra = new Map<string, number>();
  let remaining = Math.max(0, prefillAmount ?? 0);
  for (const account of ordered) {
    if (remaining <= 0) break;
    const take = Math.min(Math.max(0, account.balance), remaining);
    if (take > 0) {
      const key = String(account.accountId);
      extra.set(key, (extra.get(key) ?? 0) + take);
      remaining -= take;
    }
  }
  const result: Record<string, string> = {};
  for (const account of savingsAccounts) {
    const key = String(account.accountId);
    result[key] = String((base.get(key) ?? 0) + (extra.get(key) ?? 0));
  }
  return result;
}
