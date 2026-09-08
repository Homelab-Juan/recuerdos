# ADR-05: Provisioning-reserve ledger reconciliation is derived, not stored

- Status: Accepted — locked in the Phase C contract (`../tasks/finance-sinking-funds-replacement-phase-c.md`, decisions #1–#3, drafted 2026-09-02; ratified with Phase C authorization)
- Date: 2026-09-02
- Supersedes: nothing (extends `ADR-sinking-funds-virtual-reservations.md`, which governs the virtual top-up allocations this ADR builds on)

## Decision

The provisioning reserve ("Gastos anuales") keeps exactly one stored plan
book number — `finance_emergency_funds.totalAllocated` — plus the existing
virtual allocation rows (`finance_emergency_fund_allocations`). Everything
else the feature needs is **derived** as a deterministic pure function of the
three existing tables; **no new table** is introduced:

- **Effective pool** = `totalAllocated − withdrawn(fund)`, where
  `withdrawn(fund)` is the sum of the line amounts tagged
  `reserve_withdrawal` (emergency withdrawals) for that reserve.
- **Per-obligation `reserved(o)`** — the planning fiction that feeds A1's
  pace math — is a deterministic replay over the existing tables: each
  allocation-row top-up event is immediately distributed across obligations
  in proportion to annual-target share (`targets[i] / totalTarget`), landing
  directly in each obligation's `reserved(o)`; only genuinely unattributable
  funding, such as a top-up when there are no obligations with a positive
  total target, remains in `buffer`. `reserve_withdrawal` lines are attributed
  pro-rata (`w_o = W · reserved(o) / Σ reserved`, the locked report §5.2
  rule), and `provisioning_drawdown` lines are attributed specifically to the
  obligation their `recurringId` references. No cross-netting between
  obligations.
- **Drawdowns (due-date releases) reduce the plan book only.** A
  `drawDown` op reduces `totalAllocated` by the covered amount and records a
  `provisioning_drawdown` line on the payment transaction; the virtual
  allocation rows are **not** touched. Capacity netting stays honest
  without touching them: the payment already moved the paying account's
  real balance, so the netted per-account available drops by exactly the
  spent amount. Releasing the rows would overstate claimable capacity.
- **Emergency withdrawals write no reserve rows.** They are recorded as an
  ordinary outflow transaction + a `reserve_withdrawal` line; the pace
  recomputation (A1 `redistributeAfterWithdrawal`) is derived from the
  effective pool.
- **Truthful caps** are derived the same way: `available(fund) =
  totalAllocated − withdrawn(fund)` — never a stored counter.

The line-to-reserve and line-to-obligation links are carried by two
additive nullable columns on `finance_wealth_allocations`
(`reserveId`, `recurringId` — migration `m0019`), so old-device payloads
without them still apply and pre-existing rows are valid unchanged.

## Consequences

- The reserve becomes a controlled cash pool without a history table: the
  audit trail (which money left through which door, with which obligation)
  is the tagged `finance_wealth_allocations` lines, and every derived
  number is a pure, injectable-`today` function of existing tables —
  unit-testable against the golden fixtures, drift-free across devices and
  sync rounds.
- The one edge the derivation accepts: the `update`-with-allocations op
  replaces allocation rows (a coarse reset), so the replay clamps
  `Σ reserved + buffer` to the effective pool at the end. Documented, not
  hidden.
- `finance_wealth_allocations` payloads gain two optional fields and two
  purpose literals (Convex validator widening + codegen, dev only); the
  server applies old payloads as-is.
- If a future requirement demands event history beyond what the current
  tables retain (e.g. auditable allocation-row edits), a dedicated reserve
  ledger table may supersede this ADR; until then it is normative: do not
  store derived reserve totals or per-obligation reservations as the sole
  authority.
