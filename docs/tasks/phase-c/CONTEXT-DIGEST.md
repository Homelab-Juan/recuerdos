# Phase C Context Digest

Jump points for future sessions. Current line ranges are from commit
`e6009f27f0ac78201b82e43c876bd5737fa69e75`.

## Scope A1: annual provisioning

- `lib/finance/goalPace.ts:8-30` — `GoalStatus`, `GoalInputs`, `GoalComputation`, `GoalAllocation`.
- `lib/finance/goalPace.ts:40-55` — `monthsBetween`, `addMonths`.
- `lib/finance/goalPace.ts:96-157` — `planMonthlyContribution(goal, savedSoFar, today): GoalComputation`.
- `lib/finance/goalPace.ts:161-173` — `realizedForRule(ruleId, transactions)`.
- `lib/finance/annualProvisioning.ts:7-33` — `Obligation`, `ObligationState`, `ObligationCycle`, `YearPlan` types.
- `lib/finance/annualProvisioning.ts:47-76` — private due-date derivation and established `quotaForObligation(obligation, state, today): number`.
- `lib/finance/annualProvisioning.ts:79-110` — `sumMonthlyQuotas` and `quotaForTarget`.
- `lib/finance/annualProvisioning.ts:119-129` — `reservePaceForTarget(target, planTotal, heroQuota, obligations, states, today): number`.
- `lib/finance/annualProvisioning.ts:132-144` — established `redistributeAfterWithdrawal(obligations, states, withdrawal, today)` signature and pro-rata behavior.
- `lib/finance/annualProvisioning.ts:146-166` — `obligationCycle(obligation, state, today): ObligationCycle`, including `catch_up`, `shortfall`, `partialDrawdown`, and no-carry semantics.
- `lib/finance/annualProvisioning.ts:168-183` — `irregularYearPlan(recurrings, year, today): YearPlan`.
- `lib/finance/installmentGroups.ts:7-14` — normalized `InstallmentGroup` and `InstallmentStatus`.
- `lib/finance/installmentGroups.ts:16-29` — `validateRecurringSplit(parent, children): void`.
- `lib/finance/installmentGroups.ts:35-43` — `fromRecurringSplit(parent, children, paidDayKeys?, today?)`.
- `lib/finance/installmentGroups.ts:45-77` — `groupTotal`, `groupRemaining`, `nextDueInstallment`, `countdown`, `dueWithinWeek`, `quotaForGroup`.
- `lib/repositories/finance/recurringRepository.ts:805-823` — `ProvisioningObligation` and list method location; use `listProvisioningObligations(userId)`.
- `domains/finance/hooks/useAnnualProvisioning.ts:8-45` — `AnnualProvisioning` result and hook; it derives states from repository groups and calls the pure model.
- `domains/finance/components/AnnualProvisioningCard.tsx:9-55` — read-only plan card and installment presentation.

Settled modeling facts:

- Quota mode is SMOOTHED and must compose the canonical goal-pace function. Do not add a parallel pacing formula.
- A split is one inactive parent container (`amount = sum(children)`) plus active dated children carrying actual amounts and percentages. The parent is never a posting target; children are the grid/posting rows.
- IBI’s real split is `126.82` in July plus `73.97` in October; annual total is `2852.79`, steady-state hero is `237.7325`, and rounded target `3000` is `250.00`/month.
- Dormancy is derived from active future posting children, not the parent’s mechanical `isActive` flag.
- Withdrawal attribution is pro-rata per obligation: `w_o = W * reserved(o) / sum(reserved)`, independently re-paced to each obligation’s next due date; no cross-netting.
- `finance_recurring.cycleStatus`, `cycleStartDayKey`, and `cycleEndDayKey` belong to billing-cycle behavior and must not be reused for provisioning lifecycle state.

## Scope B: multi-reserve generalization

- `lib/types/finance.ts:354-366` — `EmergencyFundKind` and `EmergencyFund`.
- `lib/types/finance.ts:398-410` — `ReserveSummary`.
- `lib/repositories/finance/emergencyFundRepository.ts:141-175` — all-active-reserve capacity netting in `resolveSelectedAccounts`.
- `lib/repositories/finance/emergencyFundRepository.ts:190-209` — `listActive`, `getActiveByKind`, `list`.
- `lib/repositories/finance/emergencyFundRepository.ts:223-271` — `create(params)` and per-kind singleton guard.
- `lib/repositories/finance/emergencyFundRepository.ts:274-386` — existing virtual `topUp` operation; it changes reserve totals/allocation rows, not account balances.
- `lib/repositories/finance/emergencyFundRepository.ts:388-437` — existing `update`, including allocation replacement behavior.
- `lib/repositories/finance/emergencyFundRepository.ts:466-496` — `listAllocations` and public repository surface.
- `domains/finance/hooks/useWealthManagement.ts:40-167` — snapshot shape, all-reserve netting, reserve summaries and totals.
- `domains/finance/hooks/useWealthManagement.ts:169-221` — query-runtime/prewarm and reload behavior.
- `domains/finance/hooks/useWealthManagement.ts:253-271` — reserve mutation callbacks.
- `domains/finance/hooks/useFundsSource.ts:43-82` — only active `emergency` reserves enter the generic withdrawal picker; provisioning is tied and absent.
- `domains/finance/hooks/useFundsSource.ts:108-127` — emitted `emergency_fund` source lines and free line.
- `domains/finance/screens/WealthScreen.tsx:28-31` — savings item variants.
- `domains/finance/screens/WealthScreen.tsx:99-146` — provisioning target/pace and total allocation composition.
- `domains/finance/screens/WealthScreen.tsx:150-369` — reserve card rendering, per-kind presentation, and existing top-up affordance.
- `lib/types/wealth.ts:7-20` — established allocation purposes and optional `reserveId`/`recurringId` fields.
- `lib/finance/wealthAllocationPriority.ts:1-20` — emergency source remains first; provisioning is not a priority source.

Settled modeling facts:

- `finance_emergency_funds` remains the table name; `kind` is `emergency | provisioning`, with at most one active reserve per kind.
- Capacity netting folds every active reserve plus goal reservations once per account. A second reserve must not claim the same balance.
- Provisioning money is tied by default and is not a `useFundsSource` entry. Generic emergency withdrawal remains the emergency reserve path.
- `topUp` is virtual and deterministic: selected savings capacity is netted, account IDs sort ascending, balances are untouched.
- The reserve card’s default-target pace and A1 plan card are unified through `reservePaceForTarget`; a rounded target still uses `quotaForTarget`.

## Phase C Scope 1: ledger plumbing

- Contract only: `docs/tasks/finance-sinking-funds-replacement-phase-c.md:119-171` — required `m0019`, purpose tags, nullable `reserveId`/`recurringId`, mappers, Convex remap, repository read, and sync tests.
- ADR: `docs/decisions/ADR-05-provisioning-reserve-ledger-reconciliation.md:7-41` — normative derived-ledger decisions.
- Existing local types already include the intended fields at `lib/types/wealth.ts:7-20`; this is current-tree context, not proof that Scope 1 is complete.
- Existing Phase B wealth repository entry points are in `lib/repositories/finance/wealthRepository.ts`; the new bounded ledger read is **pending Scope 1 implementation**.
- Existing Convex schema/applyChanges paths are contract-referenced at `convex/schema.ts:810-830` and `convex/sync/applyChanges.ts:1461-1477`; inspect them when Scope 1 is authorized.

Important unresolved/ambiguous contract point:

- **`reserved(o)` population during replay is not unambiguously specified by the current Phase C contract.** ADR-05 and the contract say allocation rows are top-up events, withdrawals are pro-rata, and `provisioning_drawdown` lines target `line.recurringId` (child resolved to parent), but they do not precisely define how each allocation row is initially assigned among obligations versus `buffer` when replay begins, especially with multiple obligations, account-specific rows, legacy rows, and replacement updates. The contract must settle this once before implementation; future sessions must not infer it independently.

## Phase C Scope 2: drawDown op + pure ledger model (done, `08f02384`)

- `lib/finance/reserveLedger.ts:18-247` — pure module: `withdrawnByReserve`, `effectivePool`, `availableForFund` (provably identical), `replayReserved(fund, allocations, lines, obligations, today)`.
- `lib/repositories/finance/emergencyFundRepository.ts` — `drawDown({ userId, emergencyFundId, amount, recurringId, transactionId })`: guards `emergency_fund_not_found` / `emergency_fund_inactive` → `reserve_drawdown_wrong_kind` → `reserve_drawdown_exceeds_available` (clamped to `availableForFund`); reduces `totalAllocated` only, writes the `provisioning_drawdown` line, enqueues both, never touches balances.
- `domains/finance/hooks/useWealthManagement.ts` — `drawDownFromReserve` callback (op + write-count-scope reload).
- Offer surfaces (Scope 2, full posted payment as draw amount): `WealthScreen.tsx` provisioning reserve card next-due list; `RecurrentesScreen.tsx` recurring-row offer.

Settled facts from Scope 2:

- The draw amount passed to `drawDown` was the full posted payment — Scope 3 replaces that for under-covered obligations.
- Both offer surfaces confirm via `Alert.alert` before calling `drawDownFromReserve` (decision #7 — never auto-post).

## Phase C Scope 3: partial-drawdown workflow (done)

- `domains/finance/utils/partialDrawdown.ts:1-33` — new pure helper `drawdownOfferFor(cycle, paymentAmount): { amount, noCoverage, remainder }` + `DrawdownOffer`; exported through `domains/finance/utils/index.ts`.
- `WealthScreen.tsx:396-456` — reserve-card offer clamps through `drawdownOfferFor(obligation.cycle, payment.amount)`; `covered = 0` renders a disabled `reserve_draw_down_no_coverage` button; the confirm body appends the `reserve_draw_down_partial_remainder` line (model `fromAccount` + paying account name from `useAccounts`, `WealthScreen.tsx:79-85`).
- `RecurrentesScreen.tsx:603-660` — `accountMap` (moved above) + `drawOfferFor` resolving the obligation's A1 `cycle` (parent or child id match) and clamping identically; `drawOffer.noCoverage` renders a disabled `recurring_draw_down_no_coverage` button; confirm body appends `recurring_draw_down_partial_remainder` (account name from `accountMap`).
- i18n es+en: `wealth.reserve_draw_down_no_coverage` / `reserve_draw_down_partial_remainder` and `finance.recurring_draw_down_no_coverage` / `recurring_draw_down_partial_remainder`.
- Tests: `domains/finance/utils/partialDrawdown.test.ts` (4) reuses A1's existing fixtures/pins (catch_up reserved 20 → `{ covered: 20, fromAccount: 80 }`; the A1 shortfall pin `{ covered: 0, fromAccount: 2000 }`; fully covered → full payment; underpaid edge clamps to the posted payment). Screen contract tests extended in `WealthScreen.test.ts` and `RecurrentesScreen.test.ts` (Scope 2 tests untouched).

Settled facts from Scope 3:

- `ObligationCycle.partialDrawdown` is `{ covered: number; fromAccount: number }` — `fromAccount` is the remainder AMOUNT (`due.amount − covered`), never an account name; the account name is resolved at the surface from the payment transaction's `accountId` (display-only, no transfer op, no extra write).
- The clamp to `covered` lives at the call site (`drawdownOfferFor`), never inside `drawDown`; `availableForFund` stays the underlying safety net. `covered` is additionally clamped to the posted payment (underpaid edge — never draw more than the user paid).
- `covered = 0` → the offer renders a disabled button with a short label on BOTH surfaces (consistent); the payment stands as paid from the account, nothing to draw.

## Phase C Scope 4: catch-up chips + one-tap top-up (done)

- `domains/finance/utils/partialDrawdown.ts` — added `provisioningFlagFor(cycle): { state, gap, tone } | null` (catch_up→`primary`, shortfall→`danger`, `gap = cycle.shortfall`; covered/dormant→null) and `seedDistributionValues(savingsAccounts, currentAllocations, prefillAmount?)` (deterministic greedy fill of the exact shortfall across accounts, ascending id, capped at each `balance`; no prefill = current allocations). Both pure; exported via `utils/index.ts`.
- `domains/finance/components/AnnualProvisioningCard.tsx` — per-obligation state chip: a `Badge` (`shared/ui`) next to each obligation name, rendered only when `provisioningFlagFor(cycle)` is non-null, showing `formatFinanceAmount(cycle.shortfall)`. Additive (existing status + shortfall captions unchanged).
- `domains/finance/screens/WealthScreen.tsx` — reserve-card next-due list: same gap chip on the row + a one-tap "Top up" `Button` (only for flagged rows) that opens the existing `EmergencyFundTopUpSheet` via `setTopUpPrefill(cycle.shortfall); setTopUpReserve(reserve)`; the sheet is passed `prefillAmount={topUpPrefill}`. New `topUpPrefill` state (header top-up resets it to `undefined`). Actions stacked in a new `drawOfferActions` column. Scope 2/3 draw-down offer + its i18n untouched.
- `domains/finance/components/wealth/EmergencyFundTopUpSheet.tsx` — new optional `prefillAmount?: number` prop; the init `useEffect` now seeds `distributionValues` through `seedDistributionValues(...)` (base = current allocations + greedy prefill). No `topUp` op change; `canSave` (`amount ≥ totalAllocated`) and capacity clamps preserved.
- i18n es+en: `wealth.reserve_top_up` (es "Aportar" / en "Top up"). The chip is a bare gap amount (no new string).
- Statelessness: no new stored field. A top-up before the due date re-derives through the existing pure `obligationCycle` (A1) on the next reload via the existing write-count plumbing — no bespoke refresh path. `useAnnualProvisioning` now supplies each cycle with `reserved(o)` from `replayReserved`, so chip gaps and partial-drawdown coverage reflect the reserve ledger; the reserve card's `totalAllocated`/`remaining` continues to reload via `useWealthManagement`.
- Tests: `partialDrawdown.test.ts` +7 (flag ×4 reusing A1 fixtures, prefill ×3); `WealthScreen.test.ts` +1 (chip+top-up wiring); new `AnnualProvisioningCard.test.ts` (chip contract). Scope 2/3 screen tests untouched.

## Phase C gap fix: replayed reserve coverage (done, 2026-09-03)

- `useAnnualProvisioning` reads the active provisioning reserve, top-up
  allocation rows, and tagged reserve ledger lines, then calls `replayReserved`
  once before building all `obligationCycle` values.
- The hook tracks `finance_emergency_funds`,
  `finance_emergency_fund_allocations`, and `finance_wealth_allocations` for
  local write-count invalidation.
- `listReserveLedgerLines` preserves `createdAt` for deterministic replay
  ordering; the type is optional for compatibility with existing callers.
- Integration tests cover funded partial coverage and chip/offer propagation,
  an unfunded fresh reserve, and the W=400 pro-rata example.
