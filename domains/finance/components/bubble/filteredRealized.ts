// ── Sum of pillar-filtered realized (bubble redesign) ─────────────────────
//
// The popup header's "Realizado" must equal the sum of the rows actually
// shown in the list. The engine's per-node `realized` is the SIGNED sum
// across ALL pillars for that node — fine for the bubble's wave fill
// (where the magnitude is what matters), but wrong for the popup header
// when the list is pillar-scoped (e.g. the Alquiler leaf has a +50
// income and a -5 expense in the engine, but the popup filters to
// expenses only and shows -10).
//
// We re-derive R from the already-filtered rows here, using the same
// `Math.abs(amount)` + sign-from-`kind` convention as the engine so the
// mixed-signed-corpus case (some txs stored with the amount already
// negated) is handled consistently.

export type FilteredPending = {
  amount: number;
  kind: "income" | "expense" | "savings" | "investment" | string;
};

export type FilteredTx = {
  amount: number;
  kind: "income" | "expense" | "savings" | "investment" | string;
};

export type FilteredDayGroup<T extends { tx: FilteredTx }> = {
  items: T[];
};

/**
 * Sum the realized amounts from the popup's already-filtered list.
 *
 * Sign convention: `Math.abs(amount)` is the magnitude, then the
 * `kind` decides the sign (`+` for income, `-` for expense). This
 * matches the engine's `realizedByCategory` math and is robust to a
 * data-convention mismatch in the existing corpus where some
 * transactions are stored with the amount already negated and others
 * with the amount unsigned.
 */
export function sumFilteredRealized<T extends { tx: FilteredTx }>(
  pending: readonly FilteredPending[],
  groups: readonly FilteredDayGroup<T>[],
): number {
  let sum = 0;
  for (const p of pending) {
    const magnitude = Math.abs(p.amount);
    sum += p.kind === "income" ? magnitude : -magnitude;
  }
  for (const group of groups) {
    for (const item of group.items) {
      const tx = item.tx;
      if (tx.kind === "initial_balance") continue;
      const magnitude = Math.abs(tx.amount);
      sum += tx.kind === "income" ? magnitude : -magnitude;
    }
  }
  return sum;
}

// ── Compute R for a single category + pillar (bubble redesign) ─────────────
//
// Used by the canvas to render the OUTSIDE leaf bubble's R (the same
// number the popup header shows for that leaf). Derives R from the
// same data sources the popup uses (`listRecurring` + month
// transactions), filtered to a single categoryId and pillar.
//
// The engine's per-node `realized` is the SIGNED sum across ALL
// pillars for that category — fine for container bubbles (the popup
// shows all descendants) and for the wave fill (magnitude matters),
// but wrong for a mixed-pillar leaf bubble: e.g. the `alquiler`
// category has +50 income and -5 expense in the engine → R = 40, but
// the leaf popup filters to the leaf's pillar and shows only the
// matching side. This helper produces the SAME number the popup
// produces for that leaf.

export type PillarKind = "income" | "expense" | "savings" | "investment";

export type RawRecurring = {
  recurringId: string;
  amount: number;
  kind: string;
  loanId?: string | null | undefined;
  categoryId?: string | null | undefined;
  actualAmount?: number | null | undefined;
};

export type RawTransaction = {
  amount: number;
  kind: string;
  dayKey: string;
  categoryId?: string | null | undefined;
};

/**
 * Compute the SIGNED realized total for a single category + pillar,
 * using the same data sources and filters the popup uses:
 *   - Recurrings: matches categoryId + pillar, r.amount > actualAmount
 *     (loan-linked recurrings ARE included — the auto-recurring
 *     cron materializes the loan's installments as real
 *     transactions, and the `actualAmount` filter already excludes
 *     the already-paid portion, so there's no double-counting.
 *     This matches the design rule "shared-account everything is
 *     shared and write-enabled" — the loan's cuota should be
 *     visible in the budget view like any other recurring.)
 *   - Transactions: matches categoryId + pillar (any day)
 *
 * Sign convention: `Math.abs(amount)` for magnitude, sign from `kind`
 * (`+` for income, `-` for expense). Matches `sumFilteredRealized`.
 */
export function computeRealizedForCategoryPillar(
  categoryId: string,
  pillar: PillarKind,
  transactions: readonly RawTransaction[],
  recurringStatus: { recurring?: readonly RawRecurring[] } | null | undefined,
): number {
  const pending: FilteredPending[] = (
    (recurringStatus?.recurring ?? []) as readonly RawRecurring[]
  )
    .filter(
      (r) =>
        r.categoryId === categoryId &&
        r.kind === pillar &&
        // Match the engine's `materializedByRecurring` semantics: if
        // actualAmount is set (any value > 0), the recurring already
        // has a materialized transaction this month and its amount is
        // already in the `transactions` sum below. Only include
        // recurrings that have NOT been materialized at all.
        (r.actualAmount ?? 0) <= 0,
    )
    .map((r) => ({ amount: r.amount, kind: r.kind }));
  const groups: FilteredDayGroup<{ tx: FilteredTx }>[] = [];
  const byDay = new Map<string, FilteredDayGroup<{ tx: FilteredTx }>>();
  for (const tx of transactions ?? []) {
    if (tx.categoryId !== categoryId) continue;
    if (tx.kind !== pillar) continue;
    const existing = byDay.get(tx.dayKey) ?? { items: [] };
    existing.items.push({ tx: { amount: tx.amount, kind: tx.kind } });
    byDay.set(tx.dayKey, existing);
  }
  for (const v of byDay.values()) groups.push(v);
  return sumFilteredRealized(pending, groups);
}

/**
 * Same as `computeRealizedForCategoryPillar` but across ALL
 * categories — used for the Ingresos center bubble (income pillar
 * only, across every category with an income item). Loan-linked
 * recurrings are included (the `actualAmount` filter handles the
 * "already paid" case without double-counting).
 */
export function computeRealizedForPillar(
  pillar: PillarKind,
  transactions: readonly RawTransaction[],
  recurringStatus: { recurring?: readonly RawRecurring[] } | null | undefined,
): number {
  const pending: FilteredPending[] = (
    (recurringStatus?.recurring ?? []) as readonly RawRecurring[]
  )
    .filter(
      (r) =>
        r.kind === pillar &&
        (r.actualAmount ?? 0) <= 0,
    )
    .map((r) => ({ amount: r.amount, kind: r.kind }));
  const groups: FilteredDayGroup<{ tx: FilteredTx }>[] = [];
  const byDay = new Map<string, FilteredDayGroup<{ tx: FilteredTx }>>();
  for (const tx of transactions ?? []) {
    if (tx.kind !== pillar) continue;
    if (!tx.categoryId) continue;
    const existing = byDay.get(tx.dayKey) ?? { items: [] };
    existing.items.push({ tx: { amount: tx.amount, kind: tx.kind } });
    byDay.set(tx.dayKey, existing);
  }
  for (const v of byDay.values()) groups.push(v);
  return sumFilteredRealized(pending, groups);
}
