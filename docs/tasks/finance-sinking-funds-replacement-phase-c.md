# finance-sinking-funds-replacement-phase-c — due-date drawdown, partial drawdown, catch-up, cycle reset, emergency-withdrawal UX, purpose tags, truthful caps

workstream: wealth
complexity: high
design: done
build: not started (contract drafted 2026-09-02; **NOT authorized** — authorization is a separate explicit user decision)
review: — (independent review after build, same rhythm as B; file will be `../reviews/finance-sinking-funds-replacement-phase-c-review.md`)
verification: re-measured 2026-09-02 at contract time on the post-B tree (tsc 61 errors, the documented set — byte-identical to the set recorded post-`1f697edf`; `npm run test` 1616 passed / 13 failed across 8 files, all within the documented set — the rotating `sync.getChangesSince` flake passed in the recorded run and fails in some runs (13/14); `finance.cycleClose` green; `npm run lint` / `check-domains` / `check-sync` all exit 0); re-measure at implementation start and hold through the build
next: draft only. After an explicit user authorization (resolving the Open questions below as locked in the contract), build + independent review — same rhythm as Phase B.
auto-continue: no

Status: drafted — NOT authorized (contract-writing session 2026-09-02: planning only, no app code, schema, migration, or Convex change made in this session)
Owner: Project team
Dependencies: Phase A1 — done (`8dc87321` + attempt-2 fix `e998d6dd`, 2026-09-02; review attempt 2 **PASS** —
`../reviews/finance-sinking-funds-replacement-phase-a1-review.md`): the pure
`goalPace`/`installmentGroups`/`annualProvisioning` model (`lib/finance/annualProvisioning.ts`,
`lib/finance/goalPace.ts`) is in-tree and is the read-only math this phase consumes
(`redistributeAfterWithdrawal`, `obligationCycle`, `reservePaceForTarget`). Phase B —
done (`f0078c85` + follow-up `1f697edf`, 2026-09-02; review attempt 1
**PASS_WITH_COMMENTS** + follow-up review **PASS 0/0** —
`../reviews/finance-sinking-funds-replacement-phase-b-review.md`): per-kind
singleton (`kind` column `m0018`), all-reserves netting, tied-reserve policy in
`useFundsSource` (provisioning never a withdrawal source), reserves-list UI with the
"Gastos anuales" fundable target. No other task is a prerequisite.
Design: `../designs/finance-sinking-funds-replacement-investigation.md`
(normative for this task: §5.1 steady-state identity + SMOOTHED quota, §5.2 tied
funds / emergency withdrawal / pro-rata redistribution / purpose tags, §4 risk #3
no-drawdown-reconciliation, §6 Phase C bullet). All path/line references below were
re-verified against the post-B tree on 2026-09-02 (HEAD `1f697edf`) — they are not
copied from the investigation report.

## Goal

Ship Phase C of the sinking-funds replacement: turn the provisioning reserve
("Gastos anuales") from a funded plan into a controlled cash pool. When a linked
irregular recurring is paid, a one-tap drawdown releases the covered amount from
the reserve (the payment stays an ordinary transaction); under-covered obligations
draw partially (the reserve is reduced only by the amount actually covered);
under-covered due dates get an explicit catch-up state with a one-tap top-up
offer; each cycle resets to flat pace after its due date. The dedicated
emergency-withdrawal entry point from the provisioning reserve shows a
coverage-impact panel computed by A1's `redistributeAfterWithdrawal` before
confirming; the ledger keeps the two doors distinct (`reserve_withdrawal` vs
`provisioning_drawdown` purpose tags); withdrawal caps stay truthful across draws
(`available = totalAllocated − withdrawn`). The reverse "cover from emergency
fund" flow stays deferred (A1 locked decision #4), and the G1 interval fix and BNPL
storage stay out (see non-authorization).

## Locked decisions (binding for this contract)

Captured from report §5 (locked 2026-09-01) + this contract's session
(2026-09-02). The report is the canonical detail; this table is the binding
summary. Decisions marked "new" are implementation decisions locked in this
session and recorded as ADR-05 (`../decisions/ADR-05-provisioning-reserve-ledger-reconciliation.md`).

| # | Decision |
| --- | --- |
| 1 | **No new table for the reserve ledger (new — ADR-05).** The reserve's history and derived state are a pure function of the three existing tables: `finance_emergency_funds` (the plan book: `totalAllocated`), `finance_emergency_fund_allocations` (virtual reservations; each row is a top-up line — the `topUp` op appends rows, `:345-375`), and `finance_wealth_allocations` lines carrying the new `purpose` tags + additive nullable reference columns (`m0019`). Derived values — effective pool, per-obligation `reserved(o)`, `withdrawn(fund)`, `available(fund)` — are never stored as the sole authority (parity-plan rule). The only schema work is the additive `m0019` widening of `finance_wealth_allocations`. |
| 2 | **`drawDown` reduces the plan book only (new — ADR-05).** The drawdown op (`emergencyFundRepository.drawDown`) reduces `fund.totalAllocated` by the covered amount and writes the tagged ledger line; the virtual allocation rows are **not** touched. Capacity netting stays honest without touching them: the payment already moved the paying account's real balance, so the netted per-account available (`resolveSelectedAccounts:141-175`, `useWealthManagement:94-106`) drops by the right amount even though the rows still claim the reservation. Releasing the rows would overstate claimable capacity (the money is gone). Invariant maintained: after every op, `Σ allocation rows = fund.totalAllocated` *except* that drawdowns reduce `totalAllocated` below `Σ rows` — the gap is exactly the drawn (spent) amount, which the ledger lines account for. |
| 3 | **Emergency withdrawal writes no reserve rows (new — ADR-05).** The dedicated flow (Scope 6) records the withdrawal as an ordinary outflow transaction + a `finance_wealth_allocations` line with `purpose: 'reserve_withdrawal'` + `reserveId` (reason via the transaction name). The reserve's `totalAllocated` and allocation rows are untouched; the effective pool `= totalAllocated − withdrawn(fund)` is derived, and A1's `redistributeAfterWithdrawal` (`lib/finance/annualProvisioning.ts:132-144`) recomputes the per-obligation quotas from it. |
| 4 | **Pro-rata withdrawal attribution, no cross-netting (report §5.2, locked 2026-09-01).** `w_o = W · reserved(o) / Σ reserved` (A1's `redistributeAfterWithdrawal` implements it, `:132-144`, incl. the documented `Σ = 0` fallback); each obligation paces independently to its own next due date; surplus is surfaced, never moved between obligations. Per-obligation drawdowns are specific to that obligation (never pro-rata). |
| 5 | **Tied-by-default (report §5.2 / risk #10; B decision #4, unchanged).** `kind='provisioning'` money is never a source in the generic `useFundsSource` picker (B, `useFundsSource.ts:76-79`); its only sanctioned doors are the dedicated emergency-withdrawal entry point (Scope 6) and due-date drawdowns (Scope 2). `kind='emergency'` keeps its first position in `DEFAULT_WEALTH_ALLOCATION_PRIORITY` (`lib/finance/wealthAllocationPriority.ts:6`). |
| 6 | **Distinct ledger `purpose` tags (report §5.2).** `provisioning_drawdown` + obligation reference (neutral/green history, "Released for IBI" style) vs `reserve_withdrawal` + reason (amber, "Emergency withdrawal — quota adjusted" style). History renders the two doors differently. The existing `emergency_fund` tag (B) is unchanged and stays the only tag the generic picker emits. |
| 7 | **Never auto-post (report §6).** Drawdowns and withdrawals happen only on explicit user confirmation — no cron, no trigger, no suggestion that writes. The Convex auto-recurring cron (`convex/finance/autoRecurring.ts`) keeps writing plain payment transactions; it never draws from a reserve. |
| 8 | **Baseline re-measured at contract time 2026-09-02** (supersedes all earlier numbers): `npx tsc --noEmit` = 61 errors (byte-identical documented set to the post-`1f697edf` measurement); `npm run test` = 1616 passed / 13 failed across 8 files — `transactionTime`, `LoanDetailScreen`, `transactionInvalidationScopes` ×2, `postWriteReloads` ×2, `useTransactions` ×2, `syncLogs.schema` ×2, `Skeleton` ×2, `DayStripDatePicker` (all documented; the rotating `sync.getChangesSince` flake is the 13/14 rotator, passed in the recorded run); `npm run lint` / `check-domains` / `check-sync` exit 0. Re-measure at implementation start before relying on it. |

## Explicit non-authorization

- **Implementation is NOT authorized.** This is a contract-writing session:
  planning only, no app code, schema, migration, or Convex change in this session.
  Authorization is a separate explicit user decision (same as B before
  `9b6a765d`).
- **Phase C build** may only start after authorization resolves the Open
  questions below as locked in this contract (the B rhythm).
- **"Cover from emergency fund" reverse flow — remains deferred (A1 locked
  decision #4, report §5.2 v1.1 option).** Do not implement it in C; it is
  documented future scope only.
- No `finance_budget_rules` `interval` column (G1 fix — separate task).
- No BNPL storage change: `finance_installment_obligations` stays the parity
  plan's BNPL contract; no shared storage table (A1 locked decision #5).
- Do **not** overload `finance_recurring.cycleStatus`, `cycleStartDayKey`, or
  `cycleEndDayKey` (`lib/db/schema/finance.ts:160-162`) with reserve-cycle state
  — they are the billing-cycle (credit-card statement) mechanic
  (`lib/repositories/finance/billingCycleRepository.ts`,
  `lib/repositories/finance/triggers.ts:636+`). Cycle state in C is derived
  (pure math over the ledger), never stored on the recurring row.
- Do not touch the orphaned sinking-funds tables
  (`finance_sinking_funds`, `finance_sinking_fund_funding` — report risk #8;
  `0016_sinking_funds.sql` exists on disk but is gitignored (`.gitignore:60`)
  and NOT in the tracked journal).
- Do not change Phase B's invariants: per-kind singleton (local `create`
  guard + `applyChanges` rejection), all-reserves netting, the tied-reserve
  policy in `useFundsSource` (provisioning never listed). `m0000`–`m0018`
  journal entries stay byte-identical; C's only migration is the additive
  `m0019` (journal idx 18, tag `0019_wealth_allocation_reserve_refs`).
- No new dependencies; preserve unrelated worktree changes (at contract time
  the only dirty file is `docs/reviews/finance-sinking-funds-replacement-phase-b-review.md`
  — the uncommitted follow-up-review section; stage only this task's files).
- Convex work in the build (purpose-union widening, `reserveId`/`recurringId`
  optional columns, FK remap) must run `npx convex codegen` after every
  `convex/` change, dev only, never target production.

## Scope (implement in order; each item independently testable)

The seven authorized task items map onto the scopes below (item 6's tags land
first as the plumbing every other scope reads and writes):

| Scope | Task item |
| --- | --- |
| 1. Ledger plumbing: `m0019` + purpose tags | 6 |
| 2. `drawDown` op + pure ledger model | 1 |
| 3. Partial-drawdown workflow | 2 |
| 4. Catch-up workflow + one-tap top-up offer | 3 |
| 5. Cycle reset to flat pace | 4 |
| 6. Emergency-withdrawal UX | 5 |
| 7. Truthful withdrawal caps | 7 |
| 8. Test rewrite | — |

### 1. Ledger plumbing: `m0019` + distinct `purpose` tags

- **Local schema** `lib/db/schema/finance.ts:269-284` `financeWealthAllocations`:
  add `reserveId: text("reserve_id")` (nullable, FK →
  `finance_emergency_funds`) and `recurringId: text("recurring_id")`
  (nullable, FK → `finance_recurring`) — the line-to-reserve link (required:
  today a persisted line carries no reserve reference, so per-reserve
  "withdrawn" cannot be derived) and the line-to-obligation link (a drawdown
  line's `recurringId` points at the paid child installment; the obligation is
  its `parentRecurringId` container, A1 split convention).
- **Migration** (tracked artifact is `lib/db/migrations/index.ts` only — the
  `.sql` files and `meta/` snapshots are gitignored per `.gitignore:60`; the
  drivers re-run journal entries above `PRAGMA user_version` and tolerate
  `duplicate column name` as idempotent):
  - journal entry `{ idx: 18, version: "6", when: <now>, tag:
    "0019_wealth_allocation_reserve_refs" }` appended after B's idx 17
    (`0018_reserves_multi_kind`);
  - `m0019` SQL: two `ALTER TABLE finance_wealth_allocations ADD COLUMN`
    (`reserve_id text`, `recurring_id text`) `--> statement-breakpoint`-
    separated. Both nullable — every existing row is valid unchanged.
  - Existing `m0000`–`m0018` journal entries stay byte-identical.
- **Types** `lib/types/wealth.ts`: `SavingsAllocationPurpose` (`:8`) gains
  `'reserve_withdrawal' | 'provisioning_drawdown'`; `WealthAllocationLine`
  (`:10-18`) gains `reserveId?: string` and `recurringId?: string`. Mappers:
  `wealthRepository.replaceAllocations` (`:123`), `listAllocations`
  (`:141-144`), `listAllocationsForTransactions` (`:146-153`) map both fields
  (`?? undefined` — rows pre-`m0019` lack them). `lib/finance/wealthAccounting.ts`
  (`withdrawalTotal:75-77`, `hasValidWithdrawalAllocation:79-81`) is
  unchanged — the new tags reuse the same negative-amount withdrawal-line
  semantics.
- **Convex** `convex/schema.ts:810-830` `finance_wealth_allocations`: widen the
  `purpose` union (`:819`, currently `fixed | goal | asset | free |
  emergency_fund | expense_saving` after B) with the two new literals; add
  `reserveId: v.optional(v.id("finance_emergency_funds"))` and
  `recurringId: v.optional(v.id("finance_recurring"))` (optional —
  old-device payloads without the fields still apply). `npx convex codegen`
  (dev only).
- **`applyChanges`** `convex/sync/applyChanges.ts:1461-1477`
  `finance_wealth_allocations` case: extend the FK-remap field list
  (`:1464-1466`, currently `["transactionId", "goalId", "assetId"]`) with
  `"reserveId", "recurringId"` (same-batch `insertIdMap` pattern). Ownership
  check unchanged.
- **Repository read:** `wealthRepository` gains a bounded derived read
  `listReserveLedgerLines(userId, reserveIds)` — all lines with
  `reserveId ∈ reserveIds` and `purpose ∈ {emergency_fund, reserve_withdrawal,
  provisioning_drawdown}` (local query over the `by_userId`-indexed table;
  the read feeds Scopes 2/7 and the detail-sheet history).
- **Watermark coverage** `convex/tests/sync.watermarkCoverage.test.ts`: extend
  the `finance_wealth_allocations` payloads with the two fields + a new
  purpose literal, and keep an old-device payload *without* the fields that
  must still apply. **FK-remap test** (new sibling of
  `convex/tests/sync.financeRecurringSplitFkRemap.test.ts`): a line in the
  same batch as its reserve + recurring rows remaps both references.

### 2. `drawDown` op + pure ledger model (due-date drawdown)

- **New pure module `lib/finance/reserveLedger.ts`** (pure — no UI/SQLite/Convex
  imports; `check-domains` clean) — the derived-state core, all deterministic,
  all injectable `today`:
  - `withdrawnByReserve(fund, lines)` = Σ `|amount|` of lines with
    `reserveId = fund.id` and `purpose = 'reserve_withdrawal'` (provisioning)
    / `purpose = 'emergency_fund'` (emergency kind; legacy pre-C lines without
    `reserveId` attribute to the single active emergency-kind reserve — B's
    per-kind singleton guarantees at most one, decision #2 of the B contract);
  - `effectivePool(fund, lines)` = `max(0, fund.totalAllocated −
    withdrawnByReserve(fund, lines))` (decision #3);
  - `availableForFund(fund, lines)` = `max(0, fund.totalAllocated −
    withdrawnByReserve(fund, lines))` (decision #8 / report risk #3 — feeds
    Scope 7);
  - `replayReserved(fund, allocations, lines, obligations, today)` — the
    per-obligation `reserved(o)` + unattributed `buffer`, a deterministic
    replay over the existing tables (decision #1): events in `createdAt`
    order = allocation rows (`+row.amount`; each row is a top-up line — the
    `topUp` op appends, `:345-375`; each top-up is immediately distributed
    across obligations in proportion to annual-target share, using
    `targets[i] / totalTarget`, and lands in each obligation's `reserved(o)`;
    only genuinely unattributable funding, such as a top-up when there are no
    obligations with a positive total target, remains in `buffer`; the
    `update`-with-allocations
    replacement `:425-436` is a coarse reset the replay tolerates by
    clamping at the end), `reserve_withdrawal` lines (`−W` attributed
    pro-rata `w_o = W·r_o/Σr`, decision #4; `Σr = 0` → the documented A1
    buffer fallback), `provisioning_drawdown` lines (`−D` **specific** to the
    obligation referenced by `line.recurringId` → parent; a drawdown line
    without a resolvable obligation reference reduces the buffer only). Final
    clamp: `Σ r_o + buffer ≤ effectivePool` (guards the replacement edge).
    `quotaForObligation`/`sumMonthlyQuotas`/`redistributeAfterWithdrawal`
    (A1) consume the replayed `reserved(o)` — no second pacing formula.
- **`emergencyFundRepository.drawDown(params: { userId, emergencyFundId, amount, recurringId, transactionId })`**
  (new op next to `topUp:274-386`):
  - guards: reserve exists + `isActive` (fail `emergency_fund_not_found` /
    `emergency_fund_inactive`); `kind === 'provisioning'` only (fail
    `reserve_drawdown_wrong_kind` — drawdown is the provisioning door);
    `amount > 0` and `amount ≤ availableForFund(...)` (fail
    `reserve_drawdown_exceeds_available`);
  - writes: `fund.totalAllocated −= amount` (plan book, decision #2 — the
    allocation rows stay byte-identical); inserts the `finance_wealth_
    allocations` line `{ purpose: 'provisioning_drawdown', amount: −amount,
    reserveId: fund.id, recurringId: params.recurringId, transactionId, pillar:
    'savings', order: 0 }` (the line rides on the *payment* transaction — the
    obligation reference is explicit even if the transaction row changes);
  - enqueues the fund update + line insert for sync; returns the updated fund.
  - Balances are never touched by the op itself (the payment is the ordinary
    outflow transaction; no trigger, no `finance_account_balances` write).
  - `release` is the semantic name for the same op (documented in the module
    comment; one op, no second entry point).
- **`useWealthManagement`** (`domains/finance/hooks/`): add the
  `drawDownFromReserve` callback (repository op + snapshot reload; the
  prewarm job scopes `:169-176` and the hook fallback scopes `:197-207`
  already cover `finance_emergency_funds`,
  `finance_emergency_fund_allocations`, and `finance_wealth_allocations`).
- **Offer surfaces (read-only until confirmed, decision #7):**
  - provisioning reserve card (`WealthScreen.tsx:251-360`): a next-due list
    per obligation (from `useAnnualProvisioning`'s `obligations[].cycle`,
    A1) with a one-tap "Draw" button when a payment transaction for that
    due exists (a `finance_transactions` row with `recurringId` = the child
    installment and a `dayKey` in the due month) — the drawdown is confirmed
    with the covered amount pre-filled (Scope 3);
  - `RecurrentesScreen` recurring item (`:407-507`): the same one-tap offer on
    the recurring row when its payment exists and the reserve covers it.
  - No offer is a write; confirmation calls `drawDownFromReserve` and then
    reloads. (Final placement of the two surfaces is Open question 1.)

### 3. Partial-drawdown workflow

- For an under-covered obligation at its due date, A1's `obligationCycle`
  (`lib/finance/annualProvisioning.ts:146-166`) already exposes
  `partialDrawdown: { covered, fromAccount }` in the `catch_up`/`shortfall`
  states (report §5.2: "the payment stays an ordinary transaction; the
  reserve is reduced only by the amount actually covered; the remainder is
  paid from the account directly"):
  - the drawdown offer for an under-covered due carries `D = covered`;
    `drawDown` is clamped to it (Scope 2 guard);
  - when `covered = 0` the offer is disabled (nothing to draw; the payment
    is paid from the account with no reserve involvement);
  - `fromAccount` is display-only (the payment transaction's own account);
    no transfer op, no extra write.
- Proof: repository tests (covered/fromAccount split) + the A1 pure-model
  tests already pin the `partialDrawdown` numbers.

### 4. Catch-up workflow + one-tap top-up offer

- The per-obligation state chips land on the reserve/plan surfaces:
  `catch_up` (due this month, remainder falls due now — the `goalPace`
  degenerate case) and `shortfall` (gap not closable by pacing before the
  due) are rendered on the `AnnualProvisioningCard` (A1, `:160` in
  `WealthScreen`) per-obligation rows and on the provisioning reserve card,
  with the gap amount (`obligationCycle.shortfall`);
- a one-tap "Top up" on an under-covered row opens the existing
  `EmergencyFundTopUpSheet` (`domains/finance/components/wealth/`, props
  `:15-23`) instantiated for the provisioning reserve, pre-filled with the
  shortfall amount (Open question 3) — the funding goes through the
  unchanged `topUp` op (virtual allocations, deterministic greedy
  distribution `:306-335`, balances untouched — B's balance-untouched
  `topUp` invariant in `emergencyFundRepository.test.ts` preserved);
- any top-up before the due date simply re-runs the pure functions over the
  new ledger state (stateless — no drift, report §5.2).

### 5. Cycle reset to flat pace after each due date

- No write op — a pure-model consequence (report §5.2: "after the due date
  passes, that obligation's cycle resets to flat pace for the *next* due
  date; the unrecovered shortfall is a closed, user-acknowledged gap"):
  - after a due date, `nextDue(o)` (`annualProvisioning.ts:47-55`) re-anchors
    to the next cycle; post-drawdown `reserved(o)` ≈ 0, so
    `quotaForObligation` re-paces flat `A/12` (the A1 steady-state identity,
    report §5.1 — `(A − A/12·m)/(12 − m) = A/12`);
  - the unrecovered shortfall is never carried into the next cycle's pace
    input (no stored residual — decision #1).
- Proof (golden, deterministic `today`): after the due date + a full
  drawdown, the per-obligation pace returns to flat `A/12` and the hero
  returns to `237.7325` steady state; a shortfall that was not recovered
  does not inflate the next cycle's pace.

### 6. Emergency-withdrawal UX from the provisioning reserve

- **Dedicated entry point** (decision #5 — never the generic picker): on the
  provisioning reserve card (a distinct, amber-styled "Emergency withdrawal"
  action, visually separate from the top-up affordance) and from the reserve
  detail sheet (`EmergencyFundDetailSheet.tsx`, props `:17-25`).
- **New `EmergencyWithdrawalSheet`** (`domains/finance/components/wealth/`):
  amount input + reason; before confirm, the **coverage-impact panel**
  consumes A1's `redistributeAfterWithdrawal`
  (`lib/finance/annualProvisioning.ts:132-144`) over the ledger-derived
  states (Scope 2 `replayReserved`): which obligations' coverage drops
  (per-obligation rows: name, next due date, `covered` before/after) and the
  hero quota before/after (`237.7325 → X`) — semantic warning styling,
  distinct from the plain emergency-fund sheets (report §5.2).
- **On confirm:** the outflow is recorded per the Open question 2 answer
  (recommended: the flow creates a minimal outflow transaction — account
  picker defaulting to the accounts holding the reserve's allocations —
  carrying the `finance_wealth_allocations` line
  `{ purpose: 'reserve_withdrawal', amount: −W, reserveId, }`); **no reserve
  write** (decision #3): `totalAllocated` and the allocation rows are
  untouched; the effective pool and the per-obligation quotas drop
  derivatively (the card's pace re-renders through Scope 2's replay — Open
  question 4).
- **Distinct history rendering** (decision #6): the detail sheet gains a
  reserve-ledger section listing the tagged lines — `provisioning_drawdown`
  lines neutral/green ("Released for <obligation>" — obligation name
  resolved from `line.recurringId` → parent/child) vs `reserve_withdrawal`
  lines amber ("Emergency withdrawal — quota adjusted" + reason from the
  transaction name) — separate from the existing account-allocation
  breakdown (`:91-108`).

### 7. Truthful withdrawal caps (report risk #3)

- **`useFundsSource.ts`**: the emergency-kind reserve source cap
  `available: fund.totalAllocated` (`:79` — today untouched by prior draws)
  becomes `availableForFund(fund, lines)` (Scope 2 pure function):
  `totalAllocated − withdrawn(fund)`, where `withdrawn(fund)` = Σ
  `|amount|` of `emergency_fund` lines with `reserveId = fund.id` (legacy
  lines without `reserveId` attribute to the single active emergency-kind
  reserve). The hook already invalidates on `finance_wealth_allocations`
  (writeCount scope `:45`); it reads the user's withdrawal lines alongside
  the existing funds read (`:59-80`).
- The hook's emitted `emergency_fund` lines persist `reserveId` (the
  UI-only `sourceId` at `:114` becomes the new column on write) so future
  withdrawn accounting is per-reserve.
- **Preservation rule:** with no withdrawal history, every source line, cap,
  and priority is byte-identical to the B contract's output (proven by the
  rewritten `useFundsSource.test.ts`); with history, the cap is truthful.
  Provisioning reserves stay absent from this hook entirely (decision #5
  unchanged) — their availability surface is the dedicated-flow guard (Scope
  6 clamps to `effectivePool`) and the card.

### 8. Test rewrite (rewrite, not delete)

| File | Tests (verified 2026-09-02) | What changes |
| --- | --- | --- |
| `lib/finance/reserveLedger.test.ts` (new) | — | replay determinism (same tables → same `reserved`/`buffer`); pro-rata withdrawal (report §5.2 worked example: W=400, two obligations, `w_o` by share); no cross-netting (a drawdown on one obligation leaves the other's `reserved` untouched); `Σ=0` buffer fallback; `effectivePool`/`withdrawnByReserve`/`availableForFund`; the replacement-edit clamp; legacy line attribution to the single emergency reserve. |
| `lib/finance/annualProvisioning.test.ts` | 11 | cycle reset (Scope 5): post-due + drawdown → flat `A/12`, hero `237.7325` steady state, no shortfall carry; `partialDrawdown` covered/fromAccount pins (existing) exercised through the replayed `reserved`. |
| `lib/repositories/finance/emergencyFundRepository.test.ts` | 26 | `drawDown`: plan book reduced (`totalAllocated −= D`), allocation rows byte-identical, `provisioning_drawdown` line written with `reserveId` + `recurringId` on the payment transaction, sync enqueued (fund update + line insert), guards (wrong kind, inactive, `> available`), balances untouched. Keep untouched: per-kind singleton, netting, `topUp` invariants (B's rewrite). |
| `domains/finance/hooks/useFundsSource.test.ts` | 13 | truthful cap with/without withdrawal history; `reserveId` persisted on emitted lines; legacy-line attribution; provisioning reserves absent; single-emergency-reserve output byte-identical with no history (preservation rule). |
| `domains/finance/hooks/useWealthManagement.test.ts` | 7 | snapshot reload after `drawDownFromReserve`; prewarm scopes unchanged (already cover all three tables). |
| `domains/finance/screens/WealthScreen.test.ts` | 17 | drawdown offer surfaces (per Open question 1), catch-up/shortfall chips + one-tap top-up prefill, withdrawal entry point present on the provisioning card only, ledger section in the detail sheet (source-contract style). |
| `domains/finance/components/wealth/EmergencyWithdrawalSheet.test.tsx` (new) | — | coverage-impact panel golden (per-obligation impact + hero before/after from `redistributeAfterWithdrawal`); confirm writes the outflow + `reserve_withdrawal` line and **no** reserve write; zero-amount/over-cap clamps. |
| `domains/finance/components/wealth/EmergencyFundDetailSheet.test.ts` | 2 | distinct ledger rendering (green drawdown vs amber withdrawal lines). |
| `convex/tests/` | — | `applyChanges`: the widened purpose union accepts both new tags; `reserveId`/`recurringId` remapped in the same batch (new FK-remap sibling test); old-device payload without the new fields applies; watermark coverage extended (Scope 1). |

**Golden fixtures:** the A1 canonical set (report §0; `2852.79` annual,
`237.7325` unrounded hero, `3000 → 250.00`, IBI `126.82 + 73.97` split
preserved) plus the report §5.2 worked example (W=400, per-obligation
redistribution, per-due-date coverage) — all with injected `today`.

## Acceptance criteria

Every criterion is verifiable by tests, typecheck, or inspection; "existing
behavior unchanged" is proven by the unmodified baseline suites plus the
preservation tests, not by assertion.

- Existing behavior remains unchanged outside the authorized feature (all
  untouched suites green at the re-measured baseline; new stable failures
  outside the documented set are regressions; no baseline failure is "fixed"
  opportunistically).
- No new table: the only migration is additive `m0019` (two nullable columns;
  idempotent re-run; `m0000`–`m0018` byte-identical; orphaned `0016`
  untouched); derived state (`effectivePool`, `reserved(o)`, `withdrawn`,
  `available`) is a pure function of the three existing tables (ADR-05).
- `drawDown` (due-date drawdown): reduces `totalAllocated` by the covered
  amount only; allocation rows byte-identical; account balances untouched;
  the `provisioning_drawdown` line rides on the payment transaction with
  `reserveId` + `recurringId`; provisioning kind only; clamped to
  `availableForFund`; never auto-posted (no cron/trigger write — decision #7).
- Partial drawdown: `D = covered` from `obligationCycle.partialDrawdown`;
  the remainder paid from the account in the same ordinary transaction;
  offer disabled at `covered = 0`.
- Catch-up: under-covered due dates flag `catch_up`/`shortfall` with the gap;
  the one-tap top-up prefills the shortfall and funds through the unchanged
  virtual `topUp` op.
- Cycle reset: after the due date the pace is flat `A/12` (hero `237.7325`
  steady state) and the unrecovered shortfall is not carried (golden tests).
- Emergency withdrawal: entered only through the dedicated entry point
  (never `useFundsSource`); the coverage-impact panel shows per-obligation
  impact + hero before/after from `redistributeAfterWithdrawal` before
  confirm; the confirm writes the outflow + `reserve_withdrawal` line and no
  reserve rows (decision #3).
- Truthful caps: `available = totalAllocated − withdrawn` in
  `useFundsSource` (report risk #3); byte-identical to B's output with no
  withdrawal history; `reserveId` persisted on emitted lines.
- Purpose tags: both new literals in the local `SavingsAllocationPurpose`
  union and the Convex validator (+ `npx convex codegen`, zero
  `convex/_generated` diff); the history renders the two doors distinctly;
  old-device payloads (no new fields / old purpose literals) still apply.
- i18n es+en for every new user-facing string; `useTheme()` tokens only;
  `shared/ui/components` primitives; no new dependencies.
- Pure modules (`lib/finance/reserveLedger.ts`, `annualProvisioning.ts`)
  keep zero persistence/UI/Convex imports (`npm run check-domains` clean).
- `npx tsc --noEmit` at or below the 61-error documented set; `npm run test`
  failures ⊆ the documented set with every new/rewritten test passing;
  `npm run lint` / `check-domains` / `check-sync` exit 0 (baseline
  re-measured at implementation start — decision #8).

## Validation

Per `../architecture/validation.md` (authoritative): `npx convex codegen`
(AFTER every `convex/` change, dev only — never target production),
`npx tsc --noEmit`, `npm run test` (re-run once for the known flaky
`finance.cycleClose` scheduling race; baseline re-measured 2026-09-02 at
contract time: 61 tsc errors documented set; 1616 passed / 13 failed across
8 files — `transactionTime`, `LoanDetailScreen`,
`transactionInvalidationScopes` ×2, `postWriteReloads` ×2,
`useTransactions` ×2, `syncLogs.schema` ×2, `Skeleton` ×2,
`DayStripDatePicker` — the rotating `sync.getChangesSince` flake is the 13/14
rotator; re-measure at implementation start), `npm run lint`,
`npm run check-domains`, `npm run check-sync`.

## Phase boundaries

- **Phase A1** — done in `8dc87321` + attempt-2 fix `e998d6dd` (2026-09-02;
  review attempt 2 **PASS** — `../reviews/finance-sinking-funds-replacement-phase-a1-review.md`):
  the `goalPace`/`installmentGroups`/`annualProvisioning` model consumed by
  this contract.
- **Phase B** — done in `f0078c85` + follow-up `1f697edf` (2026-09-02; review
  attempt 1 **PASS_WITH_COMMENTS** 0 major / 4 minor, follow-up review
  **PASS 0/0** — `../reviews/finance-sinking-funds-replacement-phase-b-review.md`):
  `kind`, per-kind singleton, all-reserves netting, tied policy, reserves UI.
- **Phase C** — this contract; drafted 2026-09-02, **not authorized**;
  authorization is a separate explicit user decision that resolves the Open
  questions below as locked in the contract; then build + independent review
  (same rhythm as B; review file
  `../reviews/finance-sinking-funds-replacement-phase-c-review.md`).
- **Deferred / separate:** the reverse "cover from emergency fund" flow (A1
  locked decision #4 — report §5.2 v1.1 option); the G1
  `finance_budget_rules` `interval` fix (separate task); BNPL storage
  (`finance_installment_obligations` contract, A1 locked decision #5).

## Open questions (flagged for the user — never decided unilaterally)

All four below were flagged for user decision in this contract-writing
session; they bind the Phase C implementation only once the authorization
session resolves them as locked in this contract (the B rhythm).

1. **Drawdown offer surfaces.** (a) **both** — the per-obligation next-due
   list on the provisioning reserve card *and* the one-tap offer on the
   recurring item in `RecurrentesScreen` when its payment exists
   (**recommended** — the card is the money view, the recurring row is where
   the user sees the payment); (b) recurring item only; (c) reserve card
   only. All options keep decision #7 (never auto-post; confirmation writes).
2. **Emergency-withdrawal outflow recording.** (a) **the dedicated flow
   creates a minimal outflow transaction** — account picker defaulting to the
   accounts holding the reserve's allocations, description as the reason, the
   `reserve_withdrawal` line rides on it (**recommended** — honest ledger, the
   money actually leaves a tracked account, and `finance_wealth_allocations.
   transactionId` is `notNull` so the line needs a transaction anyway); (b)
   the flow guides the user to the transaction editor, then returns to a
   confirm step that attaches the line (no auto-creation, more friction,
   same ledger end state).
3. **One-tap top-up prefill.** (a) **prefill the exact shortfall**
   (`obligationCycle.shortfall`) — the user confirms or edits
   (**recommended** — closes the flagged gap in one tap, report §5.2); (b)
   free-form amount only.
4. **Card pace after a withdrawal.** (a) **the plan/reserve cards show the
   post-withdrawal redistributed pace** — the hero recomputed by
   `redistributeAfterWithdrawal` over the ledger-derived states while
   `withdrawn > 0` (i.e. `237.7325 → X` until the shortfall is re-funded)
   (**recommended** — the whole point of the tied model is the visible cost,
   report §5.2); (b) the cards keep the steady-state hero and only the
   withdrawal panel shows the delta.

## Blockers / decisions requiring human intervention

- The four Open questions above must be resolved at authorization (as with
  B: resolved as locked in the contract at the authorization session). No
  other blocker.
- Process notes: the only dirty worktree file at contract time is
  `docs/reviews/finance-sinking-funds-replacement-phase-b-review.md`
  (uncommitted follow-up-review section) — stage only this task's files.
  This documentation commit carries the Phase C contract + the `tasks/INDEX.md`
  entry + the `project-status.md` update + the `archive/refactor-state.md`
  ledger line + ADR-05 (`docs/decisions/` + its index), separately from any
  implementation commit. ADR-05 records the contract's locked decisions #1–#3
  (derived ledger, plan-book-only drawdown, no-reserve-write withdrawal).
  Never stage unrelated worktree changes.
