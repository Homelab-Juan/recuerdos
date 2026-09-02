# finance-sinking-funds-replacement-phase-a1 — annual provisioning: goal-pace, split obligations, read-only views

workstream: wealth
complexity: high
design: done
build: done (`8dc87321` + attempt-2 fix `e998d6dd`, 2026-09-02)
review: attempt 1 failed 2026-09-02 (major: 1, minor: 9); attempt-2 fix `e998d6dd` re-reviewed 2026-09-02: **PASS** — `../reviews/finance-sinking-funds-replacement-phase-a1-review.md`
verification: re-measured 2026-09-02 on the current tree (baseline pre-fix: 1587 passed / 17 failed; post-fix: 1594 passed / 17 stable failures, identical set in both trees; the known `sync.getChangesSince` timing flake 5/5 in isolation; 61 tsc errors byte-identical pre/post; `npx convex codegen` clean; lint / check-domains / check-sync pass; `finance.cycleClose` re-run: fails consistently, pre-existing stable failure)
next: A1 complete. Phase B stays not authorized until explicitly started (the Phase B contract is a drafted note only).
auto-continue: no

Status: done (review attempt 2 passed 2026-09-02)
Owner: Project team
Dependencies: investigation findings + locked decisions in
`../designs/finance-sinking-funds-replacement-investigation.md` §5 (locked
2026-09-01, re-confirmed 2026-09-02). No other task is a prerequisite.
Design: `../designs/finance-sinking-funds-replacement-investigation.md`
(normative for this task: §0 golden fixtures, §3 aggregation layer, §5 locked
decisions, §6 revised phases).

## Goal

Ship Phase A1 of the sinking-funds replacement: one canonical goal-pace
implementation; additive `finance_recurring` widening for uneven split
installments; the pure annual-provisioning domain model (smoothed quotas,
pro-rata withdrawal redistribution, catch-up/shortfall states); and read-only
UI surfaces exposing the Excel `Ahorros 💶` provisioning view. No reserve
writes, no emergency-withdrawal UX, no BNPL storage — those are Phase B/C and
explicitly not authorized.

## Locked decisions (binding for this contract)

Captured 2026-09-01, re-confirmed 2026-09-02. The report §5 is the canonical
detail; this table is the binding summary.

| # | Decision |
| --- | --- |
| 1 | **Phase A1 approved** with the additive `finance_recurring` widening (nullable `parentRecurringId` + `installmentPercent`), Convex validators/codegen, and migration/FK-remap/sync test coverage. The model must support the real IBI split fixture while preserving the existing annual total. |
| 2 | **SMOOTHED quota mode.** One canonical `planMonthlyContribution` in `lib/finance/goalPace.ts`; `budgetEngine.ts` re-exports; `convex/finance/goalMath.ts` becomes a compatibility shim patterned on `convex/finance/budgetMath.ts`; zero intentional behavior change; annual provisioning uses this single implementation. |
| 3 | **Pro-rata emergency-withdrawal attribution**: `w_o = W · reserved(o) / Σ reserved`. Redistribution is computed independently from now to each obligation's next due date — never a global spread across the annual cycle. |
| 4 | **"Cover from emergency fund" deferred.** Do not implement the reverse flow in v1.1; it remains documented as future scope only. |
| 5 | **BNPL storage unchanged.** `finance_installment_obligations` stays the parity plan's BNPL contract. No shared storage table for annual splits + BNPL + loans. Shared pure installment math/model code is expected (Scope 3). |

## Explicit non-authorization

- **Phase B (not authorized — documented only, report §6):** multi-reserve
  generalization (drop the emergency-fund partial unique index, `kind`
  column — its migration becomes `m0018`+ now that A1 owns `m0017`),
  tied-reserve policy enforcement, emergency-withdrawal user flow,
  coverage-impact UX, distinct provisioning withdrawal ledger `purpose`
  flow, truthful withdrawal caps/reconciliation (`useFundsSource.ts:65-104`,
  cap at `:66`).
- **Phase C (not authorized — documented only):** due-date drawdown/release
  op, partial-drawdown workflow, catch-up workflow, cycle reset, optional
  reverse emergency-fund coverage (decision #4).
- No `finance_budget_rules` `interval` column (G1 fix — separate task).
- Do **not** overload `finance_recurring.cycleStatus`, `cycleStartDayKey`,
  or `cycleEndDayKey` (`lib/db/schema/finance.ts:160-162`) with
  provisioning-cycle state — those are the billing-cycle (credit-card
  statement) mechanic (`lib/repositories/finance/billingCycleRepository.ts`,
  `lib/repositories/finance/triggers.ts:636+`).
- No split-creation UI, no reserve write operations, no new dependencies.
- Do not touch the orphaned sinking-funds tables (`finance_sinking_funds`,
  `finance_sinking_fund_funding` — report risk #8; `0016_sinking_funds.sql`
  exists on disk but is gitignored and NOT in the tracked journal).
- Preserve unrelated worktree changes (notably the untracked
  `Design-1.2.0-v33.zip` at repo root); stage only this task's files.

## Scope (implement in order; each item independently testable)

### 1. Goal-pace consolidation (zero behavior change)

- New **`lib/finance/goalPace.ts`** (pure — no `convex/`, `lib/repositories/`,
  or UI imports; house rule per `lib/finance/budgetMath.ts` header): the
  canonical pace core, moved **verbatim** from
  `lib/repositories/finance/budgetEngine.ts:123-253`:
  - types `GoalStatus` (:125), `GoalInputs` (:127-132), `GoalComputation`
    (:134-141);
  - `planMonthlyContribution` (:192-253);
  - `monthsBetween` (:148-153, exported — the Convex copy already exports it),
    `addMonths` (from `convex/finance/goalMath.ts:52-57` — exists only in the
    Convex copy today);
  - `realizedForRule` (lib copy `budgetEngine.ts:255-267` ≡ Convex copy
    `goalMath.ts:174-186`; canonical signature uses `string` rule ids —
    Convex `Id` values are strings, so call sites are unchanged);
  - private: `parseDayKey`, `classifyNoDeadlineStatus`,
    `classifyWithPace`, `classifyWithDeadline`.
- **`lib/repositories/finance/budgetEngine.ts`**: delete the moved core;
  re-export from `@/lib/finance/goalPace` so existing imports are unchanged:
  `export { addMonths, monthsBetween, planMonthlyContribution,
  realizedForRule } from '@/lib/finance/goalPace'` + the three types.
  Internal call sites `:355` and `:571` keep working; every other import,
  export, and function in the file is untouched.
- **`convex/finance/goalMath.ts`** becomes a shim patterned exactly on
  `convex/finance/budgetMath.ts` (2-line value + type re-exports from
  `../../lib/finance/goalPace`), **keeping Convex-local**: `GoalAllocation`
  (:168-172), `AllocationValidationError/AllocationValidationResult`,
  `RuleSnapshot`, `GoalSnapshot`, `validateGoalAllocations` (:222-367) —
  these use Convex `Id` typing and stay where
  `convex/finance/splitExpansion.ts:32` and `convex/finance/budgetTree.ts:9,103`
  consume them.
  `convex/finance/index.ts:9-13` re-exports keep the same public names (no
  caller changes).
- **Proof of zero behavior change:** both existing suites pass unchanged
  against the canonical module: `lib/repositories/finance/budgetEngine.test.ts:440-478`
  and `convex/tests/finance.goalMath.test.ts:75-172`. Run `npx convex codegen`
  after the `convex/` change (AGENTS.md rule; `convex/_generated/api.d.ts:30,107`
  maps `finance/goalMath` — the module surface is preserved, codegen keeps
  types fresh).

### 2. `finance_recurring` installment-split widening (migration 0017)

- **Local schema** `lib/db/schema/finance.ts:145-176` `financeRecurring`: add
  `parentRecurringId: text("parent_recurring_id")` (nullable) and
  `installmentPercent: real("installment_percent")` (nullable).
- **Migration** (tracked artifact is `lib/db/migrations/index.ts` only — the
  `.sql` files and `meta/` snapshots are gitignored per `.gitignore:60`; the
  driver `lib/db/drivers/expo-sqlite.ts:11-54` re-runs journal entries above
  `PRAGMA user_version` and tolerates `duplicate column name` as idempotent):
  - journal entry `{ idx: 16, version: "6", when: <now>, tag:
    "0017_recurring_installment_split" }`;
  - `m0017` SQL: two `ALTER TABLE finance_recurring ADD COLUMN`
    (`parent_recurring_id text`, `installment_percent real`)
    `--> statement-breakpoint`-separated.
  - Existing `m0000`–`m0015` entries stay byte-identical; the orphaned
    `0016_sinking_funds.sql` (gitignored, not in the journal) stays untouched.
  - Regenerate local drizzle-kit artifacts (`.sql` + `meta/` snapshot) if the
    local workflow uses them; they are not committed.
- **Convex** `convex/schema.ts:515-595` `finance_recurring`: add
  `parentRecurringId: v.optional(v.id("finance_recurring"))` and
  `installmentPercent: v.optional(v.number())`; add
  `.index("by_parentRecurringId", ["parentRecurringId"])`; run
  `npx convex codegen`.
- **Types** `lib/types/finance.ts:245-273` `Recurring`: add
  `parentRecurringId?: RecurringId;` and `installmentPercent?: number;`.
  `drizzleRowToRecurring` (`lib/repositories/finance/recurringRepository.ts:19-50`)
  maps both (`?? undefined`).
- **Semantics (locked — the "container" convention):** a split obligation is
  one **parent row** (the total: `amount = Σ children`, `parentRecurringId`
  null, **`isActive: false`** — it is an obligation container, never a
  posting target) and N **child rows** (dated installments:
  `parentRecurringId = parent.id`, `installmentPercent`, actual `amount`,
  normal `yearly`/`intervalMonths` recurrence, `isActive: true`).
  Rationale: every existing occurrence/planning path already honors
  `isActive` — `getYearProjection` (`:772`), `budgetRepository.syncWithRecurrings`
  (`:242`), `listRecurringStatus` (`:856`), and the Convex auto-recurring cron
  (`convex/finance/autoRecurring.ts:118-121`) — so a split needs **zero
  occurrence-math changes** and the parent can never be auto-posted. A
  recurring with no children behaves exactly as today. A child can never have
  its own children (single level).
- **Sync:** no `tableMap.ts` change needed (`lib/sync/tableMap.ts:51` maps the
  whole row; `via_grants` strategy unchanged); new columns are additive and
  absent-on-old-device payloads must still apply. **FK remap** in
  `convex/sync/applyChanges.ts` `finance_recurring` case (`:901-990`): add
  `parentRecurringId` remapping through `insertIdMap` on the insert and
  update paths, same pattern as the existing `recurringId` remap
  (`:974-990`). No new server-side rejection logic (validation is local,
  Scope 5).
- **Validation (pure, in `lib/finance/installmentGroups.ts`, Scope 3):**
  `validateRecurringSplit(parent, children)` — enforced by
  `recurringRepository.create/update` whenever the new fields are set
  (reject the write before enqueuing; no partial state):
  - `parentRecurringId` never equals the row's own id; single level only (a
    row with `parentRecurringId` set cannot itself have children); parent
    and children share `userId`;
  - `Σ child.installmentPercent = 100` (±0.01);
  - `child.amount ≈ parent.amount × child.installmentPercent / 100` (±0.01 —
    the IBI fixture holds: 200.79 × 63.16% = 126.82, × 36.84% = 73.97);
  - forming a split requires the parent `isActive: false` (the write that
    creates the first child sets/keeps the parent inactive).

### 3. `lib/finance/installmentGroups.ts` (shared pure model)

- Normalized model (pure, no persistence imports):
  `InstallmentGroup { groupId: string; kind: 'annual_split' | 'bnpl' | 'loan';
  name: string; total: number; installments: Array<{ dueDayKey: string;
  amount: number; number: number; count: number; status: 'unpaid' | 'partial'
  | 'paid'; sourceRef: string }> }`.
- **`fromRecurringSplit(parent, children)`** adapter (A1 implements this one;
  `bnpl`/`loan` adapters are type-level slots only, implemented when their
  storage lands — parity plan §7 `finance_installment_obligations`, loan
  engine): `total = parent.amount`; installments = children sorted by next
  due `dayKey` (existing occurrence math, `nextOccurrenceForRecurring`
  `domains/finance/utils/recurrenceTiming.ts`), `amount = child.amount`,
  `number`/`count` 1..n, `sourceRef = child.id`, `status` from an optional
  `paidDayKeys` input (default all `'unpaid'`).
- **Shared pure math** (all pure, all unit-tested):
  - `groupTotal(g)` — `g.total`, checked against `Σ installments` (±0.01);
  - `groupRemaining(g, today)` — sum of unpaid installments due from `today`;
  - `nextDueInstallment(g, today)` — earliest unpaid due (or null);
  - `countdown(g, today)` — `{ number, count, dueDayKey, monthsLeft }` for
    the "Cuota 2 de 4" style display (i18n at the call site);
  - `dueWithinWeek(g, today)` — installments due in the next 7 days;
  - `quotaForGroup(g, state, today)` — **delegates** to
    `annualProvisioning.quotaForObligation` (Scope 4) for
    `kind: 'annual_split'`; throws a documented `not_applicable` for
    `bnpl`/`loan` in A1 (those groups are not provisioned reserves).
  No pacing formula may be duplicated outside `lib/finance/goalPace.ts`.

### 4. `lib/finance/annualProvisioning.ts` (pure domain model)

All functions pure, deterministic, tested with the golden fixtures (below).

- **Obligation state input** (derived, never stored):
  `ObligationState { obligation: { recurring, children[] }; reserved: number;
  userTargetOverride?: number; today: Date }`. `reserved(o)` is the
  obligation's attributed reserve balance — an **input** in A1 (default `0`;
  real ledger derivation lands in Phase B with the provisioning reserve).
- **`quotaForObligation(o, state, today)`** (the locked SMOOTHED composition,
  report §5.1): `planMonthlyContribution({ targetAmount: A_o,
  startDayKey: cycleStart(o), estimatedGoalDayKey: nextDue(o) },
  state.reserved, today).plannedMonthly` where `A_o` = parent total and
  `nextDue(o)` = the nearest unpaid child due date; `userMonthlyPace` stays
  available as the existing flat-pace override. Steady-state semantics
  (locked, test-asserted): per-obligation pace oscillates around `A_o/12`
  over the cycle — higher in the month(s) before large due dates (the
  designed front-load that makes the lump non-shocking) — and the
  **cycle-average pace equals `A_o/12`**; the hero's 12-month cycle average
  over all obligations equals `237.7325` for the golden fixture.
- **`sumMonthlyQuotas(obligations, states, today)`** — the hero (Σ
  `quotaForObligation`).
- **`quotaForTarget(T, obligations, states, today)`** — the same composition
  with each obligation's target scaled proportionally
  (`T · A_o / Σ A`), so the rounded `3000` yields `250.00`/mo (and the
  unrounded `2852.79` yields `237.7325`).
- **`redistributeAfterWithdrawal(obligations, states, W, today)`** (locked
  decision #3): `w_o = W · reserved(o) / Σ reserved` (deterministic; when
  `Σ reserved = 0` every `w_o = 0` — the withdrawal absorbs surplus buffer
  and quotas are recomputed as a no-op; document this fallback in the
  module); `newQuota(o) = quotaForObligation(o, state − w_o, today)`;
  returns `{ quotas, hero, perObligationStates }`. **No cross-netting** —
  each obligation is paced independently; surplus is surfaced, never moved
  between obligations.
- **`obligationCycle(o, state, today)`** — the tied-reserve lifecycle state:
  `{ state: 'covered' | 'catch_up' | 'shortfall' | 'dormant', plannedMonthly,
  monthsLeft, coverageAtNextDue, shortfall: max(0, a_nextDue −
  coverageAtNextDue), partialDrawdown?: { covered, fromAccount } }`:
  - `dormant` — no unpaid future due (or obligation inactive);
  - `catch_up` — `monthsLeft = 0` (due this month) with remainder > 0: the
    pace function's degenerate case (`goalPace` catch-up, whole remainder
    this month);
  - `shortfall` — the gap cannot be closed by monthly pacing before the due
    date: explicit state with `partialDrawdown` (the reserve is reduced only
    by the amount actually covered; the remainder is paid from the account —
    A1 describes this state; the write op is Phase C);
  - the shortfall is **never carried**: after the due date the obligation
    re-paces flat to the next due date (pure function of state, no stored
    residual).
- **`irregularYearPlan(recurrings, year, today)`** — the `⚖️`-style per-month
  due grid: per-month sums via `expectedOccurrencesInMonth`
  (`lib/finance/budgetMath.ts:50-103`); split-aware for free by the container
  convention (inactive parents contribute nothing; children contribute their
  real amounts, e.g. IBI 126.82 in July + 73.97 in October).

### 5. Repository / hooks / read-only UI

- **`recurringRepository`**: add `listProvisioningObligations(userId)` —
  built from the existing `list(userId)` (`:52-67`, already own + shared
  accounts): group children by `parentRecurringId`, return
  `Array<{ parent: Recurring; children: Recurring[] }>` for obligations whose
  parent or children are irregular (`yearly`, `intervalYears`,
  `intervalMonths` with `interval > 1`) plus flat irregulars; no new query
  surface, no writes. `getYearProjection` (`:757-789`) is **unchanged** —
  add a regression test that the golden fixture grid comes from the children,
  not the parent.
- **`useAnnualProvisioning(year?)`** in `domains/finance/hooks/` following the
  query-runtime pattern of `useRecurringYearGrid.ts:22-39`
  (`useSwipeableTab(['finance_recurring', 'share_grants'])`,
  refreshKey/writeCount reload, `load()` via the repository, pure math with
  `new Date()`, typed result `{ heroQuota, averageQuota, obligations:
  ObligationState[], yearPlan, targetQuota? }`).
- **Read-only UI surfaces** (`useTheme()` tokens, i18n in **both**
  `i18n/es.ts` and `i18n/en.ts`, no writes):
  - new `AnnualProvisioningCard` on `WealthScreen.tsx` (alongside the
    emergency-fund card, `:99-269`): hero smoothed quota + 12-month average
    + target-override line; per-obligation rows (name, annual total, monthly
    quota, next due, pace status chip incl. `catch_up`/`shortfall` states,
    installment split with real dates/amounts); empty state when no
    irregular obligations exist.
  - `RecurrentesScreen`: wire the dormant `useRecurringYearGrid` into a
    read-only annual view (per-category × 12-month grid; the G3 gap) —
    split-aware via unchanged `getYearProjection`.
  - No top-up / withdrawal / drawdown buttons anywhere in A1 (reserve writes
    and the emergency-withdrawal flow are Phase B; drawdown/release is
    Phase C).

### 6. Tests (all new; all deterministic, injected `today`)

- `lib/finance/goalPace.test.ts` optional — the two existing suites
  (`budgetEngine.test.ts:440-478`, `convex/tests/finance.goalMath.test.ts:75-172`)
  are the equivalence proof and must pass **unchanged**; plus a
  Convex↔local equivalence test asserting `planMonthlyContribution` returns
  identical results for the same inputs in both modules.
- `lib/finance/annualProvisioning.test.ts` — golden fixtures (below):
  monthly grid, `2852.79`, `237.7325` cycle-average, `3000 → 250.00`,
  IBI `126.82 + 73.97` preserved (never a scalar `200.79` lump in the
  grid), pro-rata attribution deterministic (same ledger → same `w_o`),
  no cross-netting (surplus obligation untouched by a neighbor's
  withdrawal), `catch_up`/`shortfall`/`partialDrawdown` states,
  no-carry-over reset.
- `lib/finance/installmentGroups.test.ts` — adapter + `groupTotal /
  groupRemaining / nextDueInstallment / countdown / dueWithinWeek /
  quotaForGroup` + `validateRecurringSplit` (sum-100, amount consistency
  ±0.01, single level, ownership, self-reference rejection).
- `lib/repositories/finance/recurringRepository.test.ts` (extend) —
  `drizzleRowToRecurring` maps the new fields; `create`/`update` enforce
  `validateRecurringSplit` and the parent-inactive convention;
  `listProvisioningObligations` groups correctly; `getYearProjection`
  golden grid regression (children, not parent).
- `convex/tests/sync.financeRecurringSplitFkRemap.test.ts` (new, patterned on
  `sync.financeLoansRecurringRulesFkRemap.test.ts`) — parent + children in
  the same batch: `parentRecurringId` remapped to the real parent id;
  payload without the new fields (old device) still applies; watermark
  coverage test (`sync.watermarkCoverage.test.ts:267`) extended with the
  two fields.
- `convex/tests/` (extend `finance.loans.test.ts`-style cron harness or add
  a small sibling) — auto-recurring cron: an inactive split parent is never
  auto-posted; an active child is auto-posted on its due date with its own
  amount.
- `domains/finance/hooks/useAnnualProvisioning.test.ts` — data contract with
  the golden fixture (mock repository; assert hero/obligations/yearPlan).

## Golden fixtures (canonical, verified 2026-09-02 against `finance-excel-parity-plan.md` §2.2)

Twelve `Ahorros 💶` concepts (column letter = month, B=Jan … M=Dec):

| Concept | Months (amounts) | Annual N |
| --- | --- | --- |
| Revisión coche | H (300) | 300.00 |
| Impuesto coche | E (25) | 25.00 |
| Seguro coche | H (550) | 550.00 |
| Agua Belorado | I (122) | 122.00 |
| IBI Cuenca | H (126.82) + K (73.97) — **split** | 200.79 |
| Agua Cuenca | E (80) + K (80) | 160.00 |
| Basura Cuenca | H (75) | 75.00 |
| Seguro Cuenca | L (200) | 200.00 |
| Seguro Juan | C/F/I/L (30 each) | 120.00 |
| Gatos | F (400) | 400.00 |
| Perros | H (300) | 300.00 |
| Comida peques | D (200) + J (200) | 400.00 |

- **N15 = 2852.79** (sum of annuals; the monthly grid sums to the same
  value: Feb 30, Mar 200, Apr 105, May 430, Jun 0, **Jul 1351.82**
  (300 + 550 + 126.82 + 75 + 300), Aug 152, Sep 200, **Oct 153.97**
  (73.97 + 80), Nov 230, Dec 0).
- **O15 = 237.7325** = 2852.79/12 (unrounded monthly quota; IBI
  contributes 16.7325/mo — the split must keep `126.82` and `73.97` as the
  real installment amounts, never simplified to a scalar annual row).
- **N16 = 3000** user-rounded target → `250.00`/mo via the
  target-override composition.
- The IBI split fixture: parent `200.79` (inactive container) + children
  `126.82` (yearly, July) and `73.97` (yearly, October), percents
  63.16 / 36.84 (amounts consistent within 1 cent).

## Acceptance criteria

Every criterion is verifiable by tests, typecheck, or inspection; "existing
behavior unchanged" is proven by the unmodified baseline suites, not by
assertion.

- Existing behavior remains unchanged outside the authorized feature (all
  pre-existing suites green at baseline).
- Existing baseline failures remain baseline failures — never "fixed"
  opportunistically (record if a touched file intersects a baseline failure;
  do not repair it in this task).
- Goal pacing has exactly one canonical implementation (`lib/finance/goalPace.ts`);
  `budgetEngine.ts` and `convex/finance/goalMath.ts` only re-export it
  (+ Convex-local `validateGoalAllocations`/`GoalAllocation`).
- Convex and local calculations remain behaviorally equivalent (equivalence
  test + both unmodified suites pass).
- Existing `finance_recurring` rows remain valid after `m0017` (additive
  nullable columns, idempotent re-run, no backfill required).
- Parent/child recurring relationships are validated (single level, no
  self-reference, same `userId`, parent inactive container).
- Installment percentages are validated (Σ = 100 ± 0.01; child amounts
  consistent with `parent × pct/100` ± 0.01).
- Real IBI installments `126.82` and `73.97` are preserved in the monthly
  grid and the group model.
- Annual total fixture equals `2852.79`.
- Smoothed monthly fixture equals `237.7325` (cycle-average; per-month
  hero oscillation is documented, not a failure).
- Rounded user target `3000` remains supported (`250.00`/mo override).
- Pro-rata withdrawal attribution is deterministic and independently testable
  (`redistributeAfterWithdrawal` pure-function tests, incl. the `Σ = 0`
  fallback).
- No cross-netting of obligation surplus is introduced.
- Insufficient-time obligations expose an explicit `catch_up`/`shortfall`
  state with `partialDrawdown` description (no silent gap, no carry-over).
- Shared installment math remains pure and reusable (no persistence imports
  in `lib/finance/goalPace.ts` / `installmentGroups.ts` /
  `annualProvisioning.ts` — `npm run check-domains` clean).
- BNPL persistence remains unchanged (`finance_installment_obligations`
  untouched; no shared storage table).
- Migration / FK-remap / sync paths are covered (`m0017` in the tracked
  journal + Convex validator + codegen + remap test + watermark test).
- Read-only annual provisioning UI has deterministic data sources
  (repository → pure math; `useSwipeableTab` scopes `finance_recurring` +
  `share_grants`; i18n es+en; `useTheme()` tokens).
- TypeScript/tests satisfy the repository's existing validation expectations
  (`npx tsc --noEmit` at or below the 61-error baseline in
  `lib/repositories/finance/**`; `npm run test` at or below the
  1557-passed / 19-failed baseline; new stable failures outside the
  documented set are regressions).

## Validation

Per `../architecture/validation.md` (authoritative): `npx convex codegen`
(AFTER every `convex/` change), `npx tsc --noEmit`, `npm run test` (re-run
once for the known flaky `finance.cycleClose` scheduling race; re-measure
the baseline before relying on the 2026-08-30 numbers), `npm run lint`,
`npm run check-domains`, `npm run check-sync`.

## Phase boundaries

- **Phase A1** — this contract; implement only when explicitly started.
- **Phase B / Phase C / deferred reverse flow** — documented in report §6 and
  the locked-decision table above; each requires its own authorized contract.
  The Phase B emergency-fund generalization migration is `m0018`+ (A1 owns
  `m0017`), and its report §2 step 1 "`m0017`" reference must be read as such.

## Blockers / decisions requiring human intervention

None for A1 — all four open questions are locked (report §5.4 resolved
2026-09-02: A1 over A2; pro-rata attribution; "cover from emergency fund"
deferred; no shared storage table). Process notes, no action inside the
implementation:

- The design report
  `../designs/finance-sinking-funds-replacement-investigation.md` is
  **untracked in git**; commit it (with this contract and the INDEX updates)
  in the documentation commit, separately from any implementation commit,
  and before the A1 review. Never stage the unrelated
  `Design-1.2.0-v33.zip`.
- The investigation review file
  `../reviews/finance-sinking-funds-replacement-investigation-review.md`
  does not exist yet; it is created by the review step for this contract
  (the investigation task file's ownership list already anticipates it).
- `docs/tasks/INDEX.md` moves this task from `to-do` on each status
  transition; `finance-sinking-funds-replacement-investigation` stays
  `to-do` until its findings are committed + reviewed.
