verdict: PASS (attempt 2) — independent re-review 2026-09-02 of fix commit `e998d6dd`
major: 1 (attempt 1; fixed in `e998d6dd`, empirically verified in the re-review)
minor: 9 (attempt 1; dispositions in the attempt-2 section below, verified in the re-review)
attempt: 2

## Scope and evidence

Reviewed commit `8dc87321` (`feat(finance): add annual provisioning phase A1`,
2026-09-02, 26 files, +1012/−331) against
`docs/tasks/finance-sinking-funds-replacement-phase-a1.md` — locked decisions
§1-5, scope 1-6, golden fixtures, acceptance criteria — and the non-authorization
boundaries. Read-only assessment: no code changes made; verification re-run
2026-09-02 on the post-A1 tree, with the pre-A1 baseline re-measured in a
temporary worktree at `400e017f` (the commit's parent). Later commits
(`88582f36`..`3c8dcc24`) are AGENTS/doc-only and out of scope. Unrelated
worktree changes (`docs/project-status.md`, `docs/tasks/INDEX.md`, the A1
contract header, untracked Phase B contract) were preserved and not charged.

## Major finding

1. Major: split obligations are excluded from the smoothed quota and lifecycle
   state — the locked container convention defeats the locked SMOOTHED
   composition. `quotaForObligation` returns 0 whenever
   `obligation.recurring.isActive` is false
   (`lib/finance/annualProvisioning.ts:63`), and `obligationCycle` reports
   `dormant` on the same check (`:129`). The hook builds
   `obligation.recurring` from the parent container row
   (`domains/finance/hooks/useAnnualProvisioning.ts:27`), and locked decision
   #1 / scope 2 make every split parent `isActive: false` (container, never a
   posting target). Verified empirically (scratch test, deleted after):
   `quotaForObligation` for the IBI fixture (inactive parent 200.79 + active
   children 126.82/73.97) returns `0`, `obligationCycle` returns `dormant`,
   and `sumMonthlyQuotas` over a fixture that includes the split is
   byte-identical to the flat-only hero — the IBI contribution (16.7325/mo)
   silently drops out of the hero, and the UI renders the obligation as
   "Inactivo/Dormant" with a 0.00 monthly quota. This fails the locked
   SMOOTHED quota mode (decision #2) and two acceptance criteria: the
   `237.7325` cycle-average hero is not produced for real split data, and
   split obligations do not expose `covered`/`catch_up`/`shortfall` states.
   The committed tests do not catch this because the golden fixture bypasses
   the container convention (flat active rows, `annualProvisioning.test.ts:11`)
   and the `237.7325` assertion is `planTotal(rows) / 12` — a tautology over
   the fixture's own sum (`:55`); `sumMonthlyQuotas` is imported but never
   asserted. `installmentGroups.test.ts:59` forces `isActive: true` on the
   parent to obtain a non-zero `quotaForGroup` — a test-side workaround for
   the same defect, not a fix. Fix (localized, no re-plan): drive dormancy
   from obligation semantics (child activity), not the container's mechanical
   `isActive` flag, then add the contract's golden split fixture (inactive
   parent + 63.16/36.84 children) asserting a non-zero `quotaForObligation`,
   a non-dormant `obligationCycle` state, and the real
   `sumMonthlyQuotas` cycle-average hero of `237.7325`.

## Minor findings

1. Golden hero test is a tautology: `annualProvisioning.test.ts:55` asserts
   `planTotal(rows) / 12 ≈ 237.7325` (the fixture's own sum divided by 12);
   `sumMonthlyQuotas` — the hero — is imported but never exercised. The
   contract's "hero 12-month cycle average equals 237.7325" acceptance
   criterion is unverified.
2. The contract's new file `convex/tests/sync.financeRecurringSplitFkRemap.test.ts`
   was not created; the required coverage (same-batch parent+child
   `parentRecurringId` remap through `insertIdMap`; old-device payload without
   the new fields still applies; `rejected` empty) instead lives in
   `convex/tests/sync.financeLoansRecurringRulesFkRemap.test.ts:115`. Coverage
   exists and passes; the file location deviates from the contract.
3. `lib/repositories/finance/recurringRepository.test.ts` adds only
   source-sniffing (`expect(source).toContain(...)`); the contract's
   behavioral tests are absent: `create`/`update` enforcing
   `validateRecurringSplit` + the parent-inactive convention,
   `listProvisioningObligations` grouping, and the `getYearProjection` golden
   grid regression (grid comes from the children, not the parent).
4. `AnnualProvisioning.targetQuota` is declared but never set
   (`useAnnualProvisioning.ts:35-40`), and `AnnualProvisioningCard` omits the
   contract's target-override line (3000 → 250.00/mo).
5. The new Convex↔local equivalence test (`lib/finance/goalPace.test.ts`)
   compares a module to itself: `goalMath` re-exports from `goalPace`, so
   `convexPlan` and `localPlan` are the same function. The genuine
   equivalence proof remains the two unmodified suites (both pass).
6. `quotaForTarget` returns `target / 12` directly for positive targets
   (documented in-code; matches the 3000 → 250.00 fixture) instead of the
   contract's "same composition with each obligation's target scaled
   proportionally"; the proportional path is only reachable for
   `target <= 0`.
7. `irregularYearPlan` builds the per-month grid with per-month
   `nextOccurrenceForRecurring` cursors rather than the contract-named
   `expectedOccurrencesInMonth` (`lib/finance/budgetMath.ts:50-103`); the
   golden grid output is identical (2852.79 / 1351.82 / 153.97 all hold).
   Also `nextDue` carries a dead `paid` set that is never populated
   (`annualProvisioning.ts:43-51`).
8. `applyChanges` update path now remaps all six FK fields (not only
   `parentRecurringId` — the contract scoped the addition to the new field)
   and contains a redundant duplicated `realParentRecurringId` block on top
   of the generic loop; `drizzleRowToRecurring` maps `parentRecurringId`
   without `?? undefined` while `installmentPercent` uses it (`null` vs
   `undefined` for absent values).
9. Naming note, no action: the tracked journal entry is
   `m0016` (drizzle key for `idx: 16`, tag `0017_recurring_installment_split`)
   while the contract text says "m0017 SQL" — an internal inconsistency in the
   contract (its own journal spec is `idx: 16`). The gitignored `.sql` on disk
   is `0017_recurring_installment_split.sql` per the tag, and `m0000`–`m0015`
   are byte-identical (verified programmatically). `AnnualProvisioningCard`
   is also rendered on `RecurrentesScreen` (a small additive surface beyond
   the named WealthScreen placement; read-only).

## Contract scope verification

- Scope 1 (goal-pace consolidation): done. `lib/finance/goalPace.ts` is a
  pure canonical core (no `convex/`, `lib/repositories/`, or UI imports;
  `check-domains` clean); `budgetEngine.ts` re-exports with internal call
  sites intact (tsc clean, suite green); `convex/finance/goalMath.ts` is a
  shim that keeps Convex-local `GoalAllocation` (Id-typed) +
  `validateGoalAllocations`; `convex/finance/index.ts` public names
  unchanged. Both unmodified suites pass. Note: `goalPace` also exports a
  string-typed `GoalAllocation` (required by the canonical
  `realizedForRule` string-rule-id signature); the Id-typed Convex copy stays
  Convex-local as specified.
- Scope 2 (installment-split widening): done. Journal `idx: 16,
  version: "6", tag: "0017_recurring_installment_split"`; `m0016` = two
  `ALTER TABLE finance_recurring ADD COLUMN` (`parent_recurring_id text`,
  `installment_percent real`) separated by `--> statement-breakpoint`;
  `m0000`–`m0015` byte-identical; orphan `0016_sinking_funds.sql` untouched
  (gitignored, not in the journal). Local schema, Convex schema +
  `by_parentRecurringId` index, `Recurring` types,
  `drizzleRowToRecurring` mapping, `tableMap` (unchanged, whole-row
  `via_grants`), and `applyChanges` insert+update `parentRecurringId` remap
  all present. `create`/`update` enforce `validateRecurringSplit` before
  enqueue (parent lookup + existing siblings included).
- Scope 3 (`installmentGroups`): done. Normalized model,
  `fromRecurringSplit` adapter (children sorted by next due; 126.82/73.97
  preserved, never a scalar 200.79 row), `groupTotal` /
  `groupRemaining` / `nextDueInstallment` / `countdown` / `dueWithinWeek`,
  `quotaForGroup` delegation with documented `not_applicable` for
  bnpl/loan, and `validateRecurringSplit` (parent inactive, single level,
  self-reference, ownership, Σ=100 ±0.01, amounts ±0.01) — all pure, all
  tested.
- Scope 4 (`annualProvisioning`): module present and pure;
  `sumMonthlyQuotas`, `quotaForTarget` (3000 → 250.00 ✓),
  `redistributeAfterWithdrawal` (pro-rata `w_o = W·r/Σr`, `Σ=0` fallback,
  deterministic ✓ tested), `obligationCycle` (covered/catch_up/shortfall/
  dormant + `partialDrawdown`, tested for flat obligations),
  `irregularYearPlan` (golden grid 2852.79 / 1351.82 / 153.97 ✓).
  Defect: Major 1.
- Scope 5 (repository/hook/UI): `listProvisioningObligations` present
  (children grouped by `parentRecurringId` + flat irregulars, no writes;
  `getYearProjection` unchanged); `useAnnualProvisioning` follows the
  query-runtime pattern (`useSwipeableTab(['finance_recurring',
  'share_grants'])`, refreshKey/writeCount reload, repository → pure math
  with `new Date()`, typed result); `AnnualProvisioningCard` on
  `WealthScreen` (hero + 12-month average + monthly grid + per-obligation
  rows with pace-status chips + dated installments + empty state,
  `useTheme()` tokens); `RecurrentesScreen` wires the previously dormant
  `useRecurringYearGrid` into a read-only category × 12-month grid (the G3
  gap). i18n: 12 new keys in both `i18n/es.ts` and `i18n/en.ts`. No
  top-up/withdraw/drawdown buttons anywhere in the diff.
- Scope 6 (tests): all new tests pass (`goalPace`, `annualProvisioning`,
  `installmentGroups`, `useAnnualProvisioning`, `recurringRepository`,
  `finance.loans` cron, split FK remap, watermark +2 fields). Present as
  required: auto-recurring cron (inactive split parent never posted; active
  child posted on its due date with its own amount 126.82), split FK remap +
  old-device payload (in the loans file — Minor 2), watermark coverage
  extended with the two fields. Missing: Minors 1-3.
- Non-authorization: honored. No Phase B/C surfaces (`finance_emergency_funds`,
  `useFundsSource`, `m0018`+), no `finance_budget_rules.interval` column, no
  `cycleStatus`/`cycleStartDayKey`/`cycleEndDayKey` overloading, no
  split-creation UI, no reserve writes, no new dependencies (package.json
  untouched), `0016_sinking_funds.sql` / orphaned sinking-funds tables
  untouched, `Design-1.2.0-v33.zip` not staged, BNPL
  `finance_installment_obligations` unchanged.

## Baseline and validation

- `npx tsc --noEmit`: 61 errors pre-A1, 61 post-A1 — same set (verified in a
  `400e017f` worktree; the initial 60-vs-61 discrepancy was the gitignored
  `.expo/types` router-type cache missing from the bare worktree). No
  A1-specific diagnostic.
- `npm run test`: 17 failed / 1568 passed pre-A1 → 17 failed / 1587 passed
  post-A1 (+19 new tests, all passing). The 17 failures are the identical
  set in both trees (WealthScreen contract ×4, LoanDetailScreen,
  transactionTime/cycleClose, postWriteReloads ×2,
  transactionInvalidationScopes ×2, useTransactions ×2, sync_logs migration
  ×2, ScreenSkeleton ×2, DayStripDatePicker). Recorded per contract: A1
  touched `WealthScreen.tsx`, and its 4 contract-test failures pre-date the
  commit — preserved as baseline, not repaired in this task.
  `sync.getChangesSince > derives serverTimestamp` fails intermittently
  under full-suite parallelism (passes 3/3 in isolation) — known timing
  flake, not A1-specific. `transactionTime` (`finance.cycleClose`) fails
  consistently in both trees; the contract's "re-run once" expectation is
  recorded — it is a pre-existing stable failure, not a flake.
- `npx convex codegen`: ran; no `_generated` diff (the data model is derived
  from `convex/schema.ts` via `DataModelFromSchemaDefinition`, so the new
  fields are reflected in types without file churn).
- `npm run lint` (expo lint + domain boundaries): pass. `npm run check-domains`:
  pass. `npm run check-sync`: pass.
- Process note from the contract: the design report
  `docs/designs/finance-sinking-funds-replacement-investigation.md` was
  committed before the A1 implementation commit (`cfe75cf3`), as required.

## Acceptance criteria

Met: existing behavior unchanged; existing baseline failures remain baseline
failures (recorded, touched-file intersection documented); exactly one
canonical goal-pace implementation with re-exports; Convex↔local
behavioral equivalence (unmodified suites green); existing
`finance_recurring` rows remain valid after `m0017` (additive nullable
columns); parent/child validation (single level, no self-reference, same
userId, parent inactive container); installment percent validation (Σ=100
±0.01, amount consistency ±0.01); real IBI 126.82/73.97 preserved in the
monthly grid and the group model; annual total 2852.79; rounded target
3000 → 250.00/mo; pro-rata attribution deterministic incl. `Σ=0` fallback;
no cross-netting; `catch_up`/`shortfall`/`partialDrawdown` states for flat
obligations (no carry-over); pure reusable math (`check-domains` clean);
BNPL storage unchanged; migration/FK-remap/sync coverage (`m0017` journal +
Convex validator + codegen + remap test + watermark test); read-only UI with
deterministic data (repository → pure math, `useSwipeableTab` scopes, i18n
es+en, `useTheme()`); tsc/tests at or below baseline (61 / 17).

Not met: "smoothed monthly fixture equals `237.7325` (cycle-average)" — the
hero excludes split obligations in real data (Major 1); "insufficient-time
obligations expose an explicit `catch_up`/`shortfall` state" — split
obligations are instead reported `dormant` (Major 1).

## Disposition

FAIL, attempt 1. The major finding is localized — no architectural re-plan
required: fix the container `isActive` handling in `quotaForObligation` /
`obligationCycle` (dormancy from obligation semantics, not the container
flag), and add the contract's golden split fixture (inactive parent +
63.16/36.84 children) with a real `sumMonthlyQuotas` cycle-average hero
assertion (`237.7325`) and non-dormant state checks. Minors 1-3 (hero
tautology, remap-test file location, repository behavioral tests) should be
addressed in the same follow-up commit; Minors 4-9 are polish. Re-review
after the fix commit; Phase B stays not authorized until the A1 re-review
passes.

## Attempt 2 (fix commit, 2026-09-02)

Fix for the Major + Minors 1-3 (plus the low-cost Minors 4, 5, 7, 8) in one
commit; Minors 6 and 9 noted, not changed. Baseline re-measured against the
current tree (the `400e017f` worktree numbers are the historical pre-A1
reference, not the attempt-2 baseline).

- **Major 1 (fixed).** `quotaForObligation` / `obligationCycle`
  (`lib/finance/annualProvisioning.ts:57-73,123-143`) no longer gate on the
  container's mechanical `isActive` flag. Dormancy is now derived from
  obligation semantics: `nextDue` iterates the obligation's posting rows and
  skips inactive rows, so a split with an inactive parent + active children
  keeps a real due date (nearest active child) while an all-inactive (or
  childless) container has no due at all and reports `dormant` / quota 0.
  The dead `paid` set (Minor 7, second item) was removed in the same hunk.
- **Minor 1 (fixed).** `lib/finance/annualProvisioning.test.ts` now carries
  the contract's golden split fixture (inactive IBI parent 200.79 + active
  children 126.82 at 63.16% / 73.97 at 36.84%) and asserts:
  `quotaForObligation` non-zero (200.79/6 at 2026-01-01, reserved 0),
  `obligationCycle` non-dormant (`covered`), an all-inactive split is
  dormant, and — replacing the old `planTotal(rows)/12` tautology — a real
  `sumMonthlyQuotas` cycle-average hero: over 12 first-of-month samples with
  on-pace steady-state reserves (the locked §5.1 identity
  `(A − A·m/12)/(12−m) = A/12`), every monthly hero equals `237.7325` and so
  does the 12-sample average, split included (IBI contributes 16.7325/mo at
  every sample).
- **Minor 2 (fixed).** The split FK-remap coverage now lives in the
  contract-named `convex/tests/sync.financeRecurringSplitFkRemap.test.ts`
  (same-batch parent+child `parentRecurringId` remap through `insertIdMap`;
  old-device payload without the new fields still applies, `rejected` empty;
  plus a cross-batch child insert with real Convex FKs). The test was removed
  from `sync.financeLoansRecurringRulesFkRemap.test.ts` (its 3 pre-existing
  tests remain).
- **Minor 3 (fixed).** `lib/repositories/finance/recurringRepository.test.ts`
  adds behavioral tests over the established fake-DB pattern: `create`
  rejects a child of an active parent (`parent_inactive_required`), rejects
  `amount_mismatch` against `parent × percent/100` with existing siblings,
  accepts a valid child (persists + enqueues `parentRecurringId` /
  `installmentPercent`); `update` keeps the parent an inactive container and
  rejects child amount drift (no DB change, nothing enqueued);
  `listProvisioningObligations` groups split children under the parent and
  keeps flat irregulars separate (monthly rows excluded);
  `getYearProjection` golden grid regression — the category grid comes from
  the children (126.82/73.97), the inactive parent's scalar 200.79 never
  contributes. The `installmentGroups.test.ts:59` workaround that forced
  `isActive: true` on the parent is removed — the real fix makes it
  unnecessary (the test now passes with the convention-shaped inactive
  parent). The pure split-aware grid test also now seeds the inactive parent
  row and proves the grid (126.82 Jul / 73.97 Oct / 200.79 total) comes from
  the children.
- **Minor 4 (fixed).** `useAnnualProvisioning` now sets
  `targetQuota: quotaForTarget(yearPlan.total, ...)` (the locked
  target-override composition; 3000 → 250.00/mo and 2852.79 → 237.7325/mo in
  the unit tests), and `AnnualProvisioningCard` renders the target-override
  line (`Target: <annual total> → <quota>`, i18n `annual_target` in es+en).
- **Minor 5 (resolved by removal).** `lib/finance/goalPace.test.ts` compared
  a module to itself (`convex/finance/goalMath.ts` re-exports
  `lib/finance/goalPace.ts`, so `convexPlan` and `localPlan` are the same
  function); no independent Convex copy exists any more, so a non-vacuous
  equivalence test cannot be written cheaply. The file is deleted; the
  genuine equivalence proof remains the two unmodified suites
  (`budgetEngine.test.ts:440-478`, `convex/tests/finance.goalMath.test.ts:75-172`),
  both green against the canonical module.
- **Minor 7 (partial / noted).** Dead `paid` set removed (above).
  `irregularYearPlan` still builds its grid with per-month
  `nextOccurrenceForRecurring` cursors rather than the contract-named
  `expectedOccurrencesInMonth`; the golden grid output is identical (2852.79 /
  1351.82 / 153.97 all hold) — noted, not changed (rewiring would touch the
  `⚖️`-grid path for zero observable gain).
- **Minor 8 (partially fixed / noted).** `drizzleRowToRecurring` now maps
  `parentRecurringId` with `?? undefined` (consistent with
  `installmentPercent`); the redundant duplicated `realParentRecurringId`
  block in the `applyChanges` update path is removed (the generic 6-field
  remap loop already covers it; both remap test files stay green). The
  update-path 6-field generic loop itself predates A1's single new field and
  is the file's existing pattern — kept.
- **Minors 6 / 9 (noted, no action).** `quotaForTarget` positive-target
  `target/12` stays (documented in-code; matches the 3000 → 250.00 fixture);
  the `m0016`/`m0017` journal-vs-contract naming inconsistency and the
  `AnnualProvisioningCard` surface on `RecurrentesScreen` remain contract /
  surface notes only.

### Validation (re-measured 2026-09-02, current tree)

- Baseline pre-fix (current tree): `npm run test` 17 failed / 1587 passed
  (1604 total); `npx tsc --noEmit` 61 errors. Post-fix: 17 stable failures
  (identical set: WealthScreen contract ×4, LoanDetailScreen,
  transactionTime/cycleClose, postWriteReloads ×2,
  transactionInvalidationScopes ×2, useTransactions ×2, sync_logs migration
  ×2, ScreenSkeleton ×2, DayStripDatePicker) / 1593 passed (1611 total:
  +7 net — annualProvisioning +3, recurringRepository +6, split-FK-remap file
  +2, loans remap −1, goalPace.test.ts −3). One run showed 18 failed: the
  known `sync.getChangesSince > derives serverTimestamp` timing flake
  (passes 5/5 in isolation, 3/3 pattern from attempt 1). `finance.cycleClose`
  re-run once: fails consistently — pre-existing stable failure, not a
  regression. `npx tsc --noEmit`: 61 errors, same set (the two
  `recurringRepository.ts` errors are pre-existing, in untouched code).
  `npx convex codegen`: ran; no `_generated` diff. `npm run lint`,
  `npm run check-domains`, `npm run check-sync`: pass.

### Disposition

All Major-1 required behavior and Minors 1-3 are addressed in the fix
commit; Minors 4-5-7-8 are fixed or resolved as above; Minors 6 and 9 are
noted. Awaiting independent re-review; Phase B stays not authorized until it
passes.

## Attempt-2 verdict (independent re-review, 2026-09-02)

**Verdict: PASS.** Fix commit `e998d6dd` verified read-only against the
contract (`docs/tasks/finance-sinking-funds-replacement-phase-a1.md`) and the
attempt-1 findings; every check below re-run on 2026-09-02, none taken on
assertion.

### Major 1 — fixed, empirically proven (not a reworded tautology)

- `nextDue` now iterates the obligation's posting rows and skips inactive
  rows (`lib/finance/annualProvisioning.ts:47-55`); `quotaForObligation` /
  `obligationCycle` gate only on the presence of a due date (`:67`, `:133`),
  never on the container's mechanical `isActive` flag. The dead `paid` set
  (Minor 7) is gone.
- The golden split fixture (inactive IBI parent 200.79 + active children
  126.82 @ 63.16% / 73.97 @ 36.84%, `annualProvisioning.test.ts:60-78`)
  asserts `quotaForObligation` non-zero (200.79/6 at 2026-01-01, reserved 0),
  `obligationCycle` non-dormant (`covered`), and an all-inactive split
  reporting `dormant` with quota 0 — all as the contract's fix plan required.
- **The `237.7325` hero is real.** The new test
  (`annualProvisioning.test.ts:116-130`) computes the hero with
  `sumMonthlyQuotas` over 12 first-of-month samples at on-pace steady-state
  reserves (the locked §5.1 identity `reserved = A·m/12`) and asserts every
  monthly hero and the 12-sample average equal `237.7325`. It is **not** a
  reworded tautology — proven by running the exact test file against the
  pre-fix tree (`3c8dcc24` worktree): `quotaForObligation(split)` returns
  `0` and `sumMonthlyQuotas` produces **`221.00000000000003`** (= (2852.79 −
  200.79)/12; the IBI 16.7325/mo contribution missing) — the assertion fails
  on the pre-fix code by exactly the dropped split contribution, and passes
  9/9 post-fix. The old `planTotal(rows)/12` tautology (`:55` pre-fix) is
  deleted from the file. The steady-state reserve seeding mirrors the locked
  §5.1 design invariant (cycle-average pace = `A/12`); it is not a
  fixture-echo, since the asserted value depends on the split passing
  through `nextDue` + `planMonthlyContribution`.
- The `installmentGroups.test.ts:59` workaround is genuinely removed: the
  `recurring()` helper defaults `isActive: false`, so the delegated
  `quotaForGroup` test now runs against a convention-shaped inactive parent
  and passes (it was green only via the forced `isActive: true` pre-fix).

### Minor 2 — relocated remap test verified

- `convex/tests/sync.financeRecurringSplitFkRemap.test.ts` (contract-named)
  carries the removed loans-file test byte-identical; the
  `sync.financeLoansRecurringRulesFkRemap.test.ts` file keeps its 3
  pre-existing tests (3/3 pass).
- Test 1 covers both contract cases in one batch: same-batch parent+child
  insert remaps `parentRecurringId` through `insertIdMap` (child FK equals
  the parent's server id), and the old-device legacy row (no new fields)
  applies with `rejected` empty and `parentRecurringId` undefined. Test 2
  covers a cross-batch child insert with real Convex FKs (2/2 pass).

### Minor 3 — repository behavioral tests verified (not source-sniffing)

- The new `describe('... installment split (behavioral)')` block
  (`recurringRepository.test.ts:244-338`) goes through the real repository
  code over the established fake-DB (`getDb`, `enqueueWrite` mock) pattern:
  - `create` with an active parent → rejects `parent_inactive_required`
    (no row persisted, nothing enqueued);
  - `create` with amount drift (120 vs 200.79 × 36.84% = 73.97, existing
    siblings included) → rejects `amount_mismatch`;
  - valid `create` persists the row and enqueues the insert with
    `parentRecurringId`/`installmentPercent`;
  - `update` activating a parent that has children → `parent_inactive_required`;
    `update` child amount drift → `amount_mismatch` (no DB change, nothing
    enqueued);
  - `listProvisioningObligations` groups split children under the parent
    (126.82/73.97 order) and keeps flat irregulars separate (monthly rows
    excluded);
  - `getYearProjection` grid comes from the children, not the inactive
    parent's 200.79.
  Enforcement lives in the implementation (`create:91-101`, `update:233-252`
  call `validateRecurringSplit` from `lib/finance/installmentGroups.ts:16-29`
  before insert/enqueue). The pre-existing source-sniffing blocks remain
  (they predate this fix and still pass) but no longer carry the new
  coverage.

### Baseline — genuinely unchanged, re-measured

- Pre-fix tree (`3c8dcc24` worktree, gitignored `node_modules`/`.expo`
  symlinked): `npm run test` **17 failed / 1587 passed** (1604 total).
  Post-fix (`e998d6dd`): **17 failed / 1594 passed** (1611 total; +7 net new
  tests). The 17 failing tests are the **identical set** in both trees
  (diffed failure lists: no delta) — the documented stable set
  (WealthScreen contract ×4, LoanDetailScreen, transactionTime/cycleClose,
  postWriteReloads ×2, transactionInvalidationScopes ×2, useTransactions ×2,
  sync_logs migration ×2, ScreenSkeleton ×2, DayStripDatePicker). Note: the
  fix commit's "1593 passed" number came from the one run where the known
  `sync.getChangesSince` flake failed (18 failed); my post-fix run had it
  pass (17 failed / 1594 passed). Both consistent.
- `npx tsc --noEmit`: 61 errors pre-fix, 61 post-fix — **log
  byte-identical** (diff clean), so the set is unchanged, not just the count.
- Flake re-checks: `sync.getChangesSince` 5/5 in isolation (and passing in
  both full runs); `transactionTime` (the `finance.cycleClose`
  `closePendingCycle` test) re-run once: still fails — pre-existing stable
  failure, present in the pre-fix tree as well.
- `npx convex codegen`: ran; no `convex/_generated` diff. `npm run lint`
  (expo lint + domain boundaries), `npm run check-domains`,
  `npm run check-sync`: pass.
- Non-authorization re-checked in `e998d6dd`: no Phase B/C surface, no
  migration/schema change (only the `applyChanges` redundant-block removal +
  tests + docs), no new dependencies, `0016_sinking_funds.sql` and the
  unrelated worktree changes untouched.

### Disposition (attempt 2)

**PASS.** All attempt-1 majors and the required minors (1-3) are fixed and
verified; minors 4-5-7-8 fixed or resolved as claimed; minors 6 and 9 remain
noted contract/surface observations with no action required. A1 is complete;
**Phase B was not started and remains not authorized** — the Phase B contract
stays a drafted, unauthorized note until explicitly started.
