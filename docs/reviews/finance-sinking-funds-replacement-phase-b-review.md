verdict: PASS_WITH_COMMENTS (attempt 1) — independent review 2026-09-02 of build commit `f0078c85`
major: 0
minor: 4
attempt: 1

## Scope and evidence

Reviewed commit `f0078c85` (`feat(finance): phase B multi-reserve
generalization (kind, netting, tied policy, reserves UI)`, 2026-09-02,
19 files, +758/−169) against
`docs/tasks/finance-sinking-funds-replacement-phase-b.md` — the 7 locked
decisions, scopes 1–5, the non-authorization boundaries, and the acceptance
criteria. Read-only assessment: no code changes made; every number below was
re-measured 2026-09-02 on the post-B tree (HEAD), with the pre-B baseline
re-measured in a temporary worktree at `826bc8ff` (the build commit's
parent; gitignored `node_modules`/`.expo` symlinked, same method as the A1
attempt-2 re-review). To answer the review instructions empirically (not by
reading the code and assuming), temporary scratch behavioral tests were added,
run, and deleted afterward (repo worktree is clean again): a `renderHook`
suite driving the real `useFundsSource` with the established fake-DB pattern,
plus a two-reserve netting upper-bound test over the real repository. The
temporary pre-B worktree was removed.

## Focus areas (empirical, per the review instructions)

### 1. Per-kind singleton (decision #2) — holds locally AND server-side

- **Local (behavioral, not source-sniffing):**
  `emergencyFundRepository.test.ts` (26/26 pass, re-run 2026-09-02) —
  `"rejects a second active reserve of the same kind, allows a different
  kind"`: with an active emergency reserve seeded, a second `create()`
  (default and explicit `kind: 'emergency'`) rejects
  `emergency_fund_active_exists` carrying the colliding `kind`, while
  `create({ kind: 'provisioning' })` resolves and both rows coexist
  (`['emergency', 'provisioning']`). `"deactivation releases only that kind
  slot, not the other kind"` and the multi-reserve `deactivate` test confirm
  the slot is per-kind, not global.
- **Server-side (real `applyChanges` through `convex-test`):**
  `convex/tests/sync.reservesMultiKind.test.ts` (6/6 pass, re-run
  2026-09-02): (a) an emergency + a provisioning reserve are accepted and
  **both stay active** (query via `by_userId_isActive` returns 2 docs); (b) a
  second ACTIVE insert of the **same** kind is genuinely rejected
  (`rejected: ['reserve-emergency-2']`, `accepted: []`, 1 doc remains); (c)
  an old-device payload **without `kind`** counts as `emergency` (rejected
  while an emergency reserve is active; accepted when the slot is free, and
  the stored doc keeps `kind` undefined). The rejection lives in
  `applyChanges.ts` (per-kind `collect()` + `sameKindActive` check), not
  only in the local repository.

### 2. Capacity netting (decision #3, required correctness) — no double-claim

- **Committed two-reserve scenario** (`emergencyFundRepository.test.ts`,
  re-run): emergency reserve 400 on `a-local-1`, provisioning reserve
  300 on `a-local-1` + 100 on `a-local-2`, both accounts balance 600.
  Netted capacity = (600 − 400 − 300) + (600 − 100) = **500**, and a 500
  `topUp` on the emergency reserve resolves (allocating the netted capacity,
  `totalAllocated` 400 → 900). Under the pre-B single-fund netting, 600
  would have been claimable on `a-local-1` alone — the double reservation
  the test exists to kill. A second test nets reserve allocations on top of
  goal reservations (1000 − 300 reserve − 200 goal = 500).
- **Upper-bound proof (scratch test, deleted after):** the same scenario
  additionally showed a **600 `topUp` is rejected**
  (`emergency_fund_amount_exceeds_balance` — the pre-B number), and after
  one reserve draws the full netted 500, a 1 `topUp` on the **other**
  reserve is rejected too. The same balance is netted **once**, consumed
  **once**, by whichever reserve draws it first. Both fold sites
  (`resolveSelectedAccounts` in the repository and the
  `useWealthManagement` snapshot) fold every active reserve into
  `reservedByAccount` once per account, goal reservations netted exactly as
  before. **No gap found — the required-correctness item holds.**

### 3. Tied-reserve policy (decision #4) — provisioning genuinely excluded

- **Behavioral proof (scratch `renderHook` over the real `useFundsSource`,
  deleted after):** with two active reserves (emergency `totalAllocated`
  400 + provisioning 300) and no goals, the hook emits
  `lines = [emergency_fund line, free line]` only: the emergency line is
  byte-exact (`purpose 'emergency_fund'`, `order 0`, `label 'Fondo de
  emergencia'`, `sourceId`, `amount -0` as pre-B also emitted), and the
  provisioning reserve is **absent from every line, from `goalLimits`, and
  from every label** — no picker entry, no auto-priority line.
  `setAmount(0, 1000)` clamps the emergency source to **its own**
  `totalAllocated` (−400; the `free` flyweight absorbs the rest, same as
  pre-B). Investment pillar still emits only the `free` line (unchanged).
- `DEFAULT_WEALTH_ALLOCATION_PRIORITY` is untouched (`emergency_fund`
  first; the priority type carries no `provisioning` entry —
  `wealthAllocationPriority.test.ts` re-asserts both, 4/4 pass), and
  `useWealthAllocationPriority` is unmodified.

### 4. Preservation (single emergency reserve = pre-B, the pre-B state)

- **Behavioral proof (scratch, deleted after):** seeding exactly one active
  emergency reserve (target 1000, `totalAllocated` 400) and no goals, the
  hook's emitted lines `toEqual` the pre-B contract **exactly**:
  `[{ pillar: 'savings', purpose: 'emergency_fund', amount: -0, order: 0,
  label: 'Fondo de emergencia', sourceId: 'fund-convex-1' },
  { purpose: 'free', amount: -1000, order: 1, label: <i18n> }]` — including
  the `-0` the pre-B `-(0)` expression produced, the order-0-first
  `[...reserveLines, ...goalLines]` shape, and the same flyweight `free`
  line.
- **Snapshot numbers:** with one active reserve, `reservesAllocated`
  (Σ `totalAllocated` over `reserves`) equals the old
  `emergencyFundAllocated`; `availableToAllocate` uses the same
  `max(0, target − totalAllocated)` formula per reserve; the netting fold
  with one reserve subtracts exactly the same per-account amounts as the
  pre-B single-fund code; `freeSavings`/`totalAllocatedToGoals` sum all
  reserves (one → the old number). The pre-B state is numerically
  byte-identical.

### 5. Baseline — genuinely just this feature (A1 re-review method)

- **`npx tsc --noEmit`: 61 errors pre-B, 61 post-B.** The logs differ only
  in line numbers of 3 pre-existing `ThemeColors` diagnostics inside
  `WealthScreen.tsx` (503/560/571 → 611/668/679; the touched file grew) —
  normalized (file + code + message), the error **set is identical**; no new
  diagnostic. The 61 are the documented pre-existing set (20
  `billingCycleRepository.ts`, 9 `MonthlyFundingView.tsx`, 3
  `WealthScreen.tsx`, the rest unchanged).
- **`npm run test`: pre-B (worktree `826bc8ff`) 18 failed / 1593 passed
  (1611 total, 10 failing files) → post-B 14 failed / 1613 passed (1627
  total, 9 failing files).** Delta: **+16 new tests, all passing** (matches
  the Scope 5 file delta exactly), and the 4 sanctioned
  `WealthScreen.test.ts` baseline failures are **resolved** (the file is
  green post-B, red with exactly 4 failures pre-B). The remaining 14
  failures are the **identical documented set** (transactionTime/
  `finance.cycleClose` stable, LoanDetailScreen,
  transactionInvalidationScopes ×2, postWriteReloads ×2, useTransactions
  ×2, syncLogs.schema ×2, Skeleton ×2, DayStripDatePicker, plus the
  rotating `sync.getChangesSince` flake — it failed in both my full runs and
  passes 5/5 in isolation; present in the pre-B tree too, so not
  B-specific). The contract header's "1614 passed / 13 failed" is the same
  suite with the flake passing in that run. No failure outside the
  documented set.
- **`npx convex codegen`**: ran; zero `convex/_generated` diff.
- **`npm run lint`** (expo lint, exit 0, + domain boundaries),
  **`npm run check-domains`**, **`npm run check-sync`**: all pass.
- **Migration artifacts (programmatic check):** journal entries
  idx 0–16 byte-identical pre/post; migrations `m0000`–`m0016`
  byte-identical; new `m0017` (idx 17, tag `0018_reserves_multi_kind`) is
  exactly the two contract-specified statements in order (`ALTER TABLE
  finance_emergency_funds ADD kind text NOT NULL DEFAULT 'emergency'` then
  `DROP INDEX finance_emergency_funds_one_active`); the on-disk
  `0018_reserves_multi_kind.sql` matches; the orphaned
  `0016_sinking_funds.sql` stays gitignored and untouched.
- **Boundaries:** `package.json` untouched (no new dependencies);
  `lib/sync/tableMap.ts` / `convex/sync/strategies.ts` untouched (whole-row
  mapping carries `kind` additively); no `finance_recurring.cycleStatus` /
  `cycleStartDayKey` / `cycleEndDayKey` overloading; no Phase C surface
  (no `drawDown`/`release`, no withdrawal UX, no `purpose` tags, caps stay
  `totalAllocated`); BNPL storage unchanged; worktree clean at review time
  (only this review's doc updates).

## Contract scope verification

- **Scope 1 (m0018 + `kind`):** done as specified — `kind` column added to
  the drizzle declaration (default `emergency`), the tracked journal gained
  idx 17 (above: byte-identical otherwise), `EmergencyFund.kind` type added,
  `drizzleRowToFund` defaults `row.kind ?? 'emergency'` (pre-m0018 rows read
  as `emergency` — tested), the two pre-existing drizzle indexes and the
  allocations table unchanged, the multi-device caveat documented (decision
  #6, no code).
- **Scope 2 (invariant + sync widening):** done — `create(params)` gains
  `kind` (default `emergency`), the guard is per-kind
  (`getActiveByKind`), `emergency_fund_active_exists` carries the colliding
  `kind` in both i18n files; `getActive` replaced by `listActive` /
  `getActiveByKind` (+ export list); `resolveSelectedAccounts` uses
  `listActive`; Convex schema `kind` is an **optional** union (old-device
  payloads apply — tested), comment block rewritten, `by_userId_isActive`
  kept; `applyChanges` rejection re-scoped per kind (no-`kind` counts as
  `emergency` — tested, 6/6); the pre-existing `purpose` validator gap is
  widened (`emergency_fund` + `expense_saving`) and both apply through
  `applyChanges` (tested); watermark coverage extended with `kind` + an
  old-device no-`kind` payload (tested).
- **Scope 3 (netting + tied policy):** done — both fold sites net **all**
  active reserves + goal reservations (Focus 2 above); snapshot type is now
  `reserves: ReserveSummary[]` with per-reserve allocations +
  `availableToAllocate`; `reservesAllocated` replaces
  `emergencyFundAllocated`; `createReserve(kind)` callback;
  `useFundsSource` lists only active emergency-kind reserves, each capped at
  its own `totalAllocated` (Focus 3/4 above); `DEFAULT_WEALTH_ALLOCATION_PRIORITY`
  and `useWealthAllocationPriority` untouched.
- **Scope 4 (reserves UI + Gastos anuales):** done — `WealthScreen` renders
  one card per active reserve (per-kind badge `reserve_kind_*`, per-kind
  icon, per-reserve top-up/detail sheets parameterized to the selected
  reserve, `totalAllocatedToGoals` sums all reserves); the "Gastos anuales"
  plan card shows A1's `yearPlan.total` target + `quotaForTarget` pace with
  an explicit `createReserve({ kind: 'provisioning' })` CTA (no
  auto-creation — the CTA is the only write, and the card renders only
  while no provisioning reserve exists, idempotent under the per-kind
  guard); A1's read-only `AnnualProvisioningCard` stays; the goal-sheet
  "Fondo de emergencia" entry is disabled exactly when an
  emergency-kind reserve is active (same behavior as pre-B with one fund).
  i18n es+en for every new string; `useTheme()` tokens throughout.
- **Scope 5 (test rewrite):** 6 of the 8 listed files rewritten
  (`emergencyFundRepository` 22→26, `useWealthManagement` 7→7 rewritten,
  `WealthScreen` 14→16, `useFundsSource` 10→13,
  `wealthAllocationPriority` 4→4 re-asserted, `sync.watermarkCoverage`
  1→2) + the new `sync.reservesMultiKind.test.ts` (6); the two remaining
  listed files are "unchanged" by the contract's own description
  (`wealthAccounting` semantics unchanged — green;
  `EmergencyFundDetailSheet.test.ts` covers the fund-agnostic aggregation
  the sheet uses for any kind — see Minor 3). 83/83 pass across the
  rewritten set; auto-recurring and unrelated suites untouched and green.

## Findings

No majors. Four minors:

1. **Pace-line composition (decision #5 wording).** The contract says the
   reserve card's monthly pace is A1's `sumMonthlyQuotas` hero (golden
   `237.7325`), with the user-rounded target going through
   `quotaForTarget`. The implementation always uses
   `quotaForTarget(fund.targetAmount)` (`WealthScreen.tsx`
   `provisioningPace`), which for any positive target is `target / 12`
   (`annualProvisioning.ts:99`). The golden number still holds
   (2852.79 / 12 = 237.7325, equal to the hero under the locked §5.1
   steady-state identity), so the acceptance number is met — but in
   catch-up states `planTotal / 12` ≠ `heroQuota`, and the hook already
   computes `heroQuota` (`useAnnualProvisioning.ts:37`); the reserve card
   could then show a different pace than A1's planning card. Wording
   deviation with an observable (display-only) difference outside steady
   state; the rounded-target path (3000 → 250.00) is exactly as specified.
2. **`{kind}` i18n placeholder is currently unreachable.**
   `emergency_fund_active_exists` now reads "You already have an active
   reserve: {kind}." / "Ya tienes una reserva activa: {kind}." — but no
   current UI path renders that error (the only `createReserve` caller is
   the provisioning plan CTA, which renders only while no provisioning
   reserve exists; the goal-sheet entry is a goal, not a reserve). The
   message is dead text today; a future consumer must interpolate the
   translated `reserve_kind_*` label, not the raw `emergency`/
   `provisioning` token, or the es UI would show an English word.
3. **Scope 5 table wording (test files).** `EmergencyFundDetailSheet.test.ts`
   was listed as a rewrite target ("per-reserve detail works for both
   kinds") but is unchanged: its 2 tests cover
   `aggregateEmergencyFundAllocations`, which is fund- and kind-agnostic
   (the sheet takes `fund`/`allocations` via props and is used for both
   kinds unchanged), so the intent is covered by the existing tests. Also,
   `useFundsSource.test.ts` / `useWealthManagement.test.ts` remain
   source-sniffing contracts (the files' established pattern; no
   `renderHook` precedent exists in the repo) — this review supplied the
   behavioral proof via the deleted scratch `renderHook` suite instead.
4. **`m0017` `DROP INDEX` is not re-run-idempotent under the driver.**
   `lib/db/drivers/expo-sqlite.ts:36-40` tolerates `already exists` /
   `duplicate column name` / `no such column` on migration re-runs, but
   SQLite reports `no such index` for the second run of `DROP INDEX
   finance_emergency_funds_one_active`, which would throw. This only
   matters if the process dies between `m0017` and the
   `PRAGMA user_version` bump (the normal path runs each entry once); the
   existing journal already carries the same class of non-tolerated
   statement (e.g. `m0001`'s `INSERT ... SELECT`), so it is pre-existing
   driver behavior, not a B regression — `DROP INDEX IF EXISTS` would
   harden it.

## Acceptance criteria

Met (all verified, not asserted): existing behavior unchanged outside the
feature (identical baseline failure set; the 4 sanctioned WealthScreen
failures resolved); one table generalized in place with `kind` default
`emergency` backfill + `one_active` dropped (existing rows read as
`emergency`, zero behavior change); `m0018` additive + one index drop with
byte-identical `m0000`–`m0016` journal entries; per-kind singleton holding
locally **and** server-side; all-reserve + goal-reservation netting with
the no-double-claim property (two-reserve scenario, upper-bound included);
tied policy (provisioning never a source, never in the priority; emergency
first position kept, `totalAllocated` cap byte-identical when it is the
only reserve); "Gastos anuales" wiring (target from `yearPlan.total`,
rounded target through `quotaForTarget`, pace `237.7325` on the golden
data, split installments preserved via A1's children, fundable through the
existing `topUp` mechanic with balances untouched); i18n es+en for every
new string, `useTheme()` tokens only, no new dependencies; Convex codegen
run, old-device payloads apply, purpose union widened and tested; tsc 61
(= baseline, same set) and tests 1613–1614 passed / 13–14 failed ⊆ the
9-file baseline.

Not met in wording (minor, non-blocking): the default-target pace source
is `quotaForTarget` (= `target/12`) rather than `sumMonthlyQuotas`
(hero) — the golden `237.7325` value is produced either way (Minor 1).

## Disposition

**PASS_WITH_COMMENTS, attempt 1.** All five instructed focus areas were
verified empirically (behavioral repository tests, real `applyChanges`
through `convex-test`, `renderHook`-driven `useFundsSource`, and a
two-reserve netting upper-bound test), the baseline delta is genuinely just
this feature (+16 passing tests, −4 sanctioned failures, 61 tsc errors
identical pre/post), and every acceptance criterion holds or is noted
above. No major findings; the four minors (pace composition wording,
unreachable `{kind}` message, one un-touched test file against the
table's wording, `DROP INDEX` re-run tolerance) need no re-plan and can be
addressed in a follow-up or absorbed by Phase C. Phase B is complete;
**Phase C stays not authorized** until its own contract is written, per the
contract.

## Follow-up (2026-09-02) — all 4 minors closed

Closed in one follow-up commit (`fix(finance): phase B review follow-up
(heroQuota pace unification, m0018 idempotency)`, 2026-09-02). Nothing
outside the four minors was touched; no Phase C surface.

1. **Pace source (Minor 1) — implemented, proven.** New pure
   `reservePaceForTarget` (`lib/finance/annualProvisioning.ts`): when the
   reserve target equals the plan total it returns A1's `heroQuota` (the
   same value `useAnnualProvisioning.ts:37` / `AnnualProvisioningCard`
   show); a user-rounded target (3000) keeps the `quotaForTarget` path
   (250.00/mo). `WealthScreen.tsx` now routes **both** cards through one
   shared `provisioningPace` built on that function — the plan placeholder
   card (`provisioningPace(annualPlan.yearPlan.total)`) and the provisioning
   reserve card (`provisioningPace(fund.targetAmount)`) — so they can never
   show two different paces; the screen has no remaining `quotaForTarget(`
   call site. New behavioral test
   (`annualProvisioning.test.ts`) pins the golden 2852.79/237.7325 default
   and the 3000/250.00 rounded case, and a catch-up case where the hero
   (260) diverges from `quotaForTarget` (237.7325): the pace follows the
   hero and is asserted `not.toBeCloseTo` the legacy value. **Proof, not
   assertion:** with the fix sources stashed (tests kept), both new tests
   fail — the behavioral test with `TypeError: reservePaceForTarget is not
   a function`, the new `WealthScreen.test.ts` source-contract test on the
   pre-fix screen; the other 25 tests in those files pass unchanged. After
   restoring the fix both pass (27/27 across the two files).
2. **`m0018` re-run idempotency (Minor 4) — driver-side hardening.** Chose
   the tolerance path (not `DROP INDEX IF EXISTS`): `no such index` added to
   the tolerated-error list in `lib/db/drivers/expo-sqlite.ts` (same pattern
   as the existing `already exists` / `duplicate column name` /
   `no such column` tolerances, consistent with how the journal already
   carries non-idempotent statements like `m0001`'s `INSERT ... SELECT`),
   **and** in `lib/db/drivers/wa-sqlite.ts`, which re-runs the same journal
   with the same tolerance list (the web driver would have thrown the same
   uncaught `no such index`). Migration SQL untouched: `lib/db/migrations/`
   has a zero-line diff, so `m0000`–`m0017` (and `m0018`) stay byte-identical.
3. **Unreachable `{kind}` i18n string (Minor 2) — comment only.** A short
   comment at the `emergency_fund_active_exists` definition in both
   `i18n/en.ts` and `i18n/es.ts` notes that any future caller must
   interpolate the translated `reserve_kind_*` label, not the raw
   `emergency`/`provisioning` token, or the Spanish UI shows an English
   word. No new caller or UI path built (out of scope, speculative).
4. **`EmergencyFundDetailSheet.test.ts` (Minor 3) — no action.** Confirmed
   unchanged: `aggregateEmergencyFundAllocations` is kind-agnostic and the
   existing 2 tests cover both kinds. File untouched.

**Verification (re-measured 2026-09-02, post-fix):** `npx tsc --noEmit` =
61 errors, normalized set (file + code + message) byte-identical to the
pre-follow-up 61 set; `npm run test` = 1616 passed / 13 failed across 8
files — delta vs the post-B baseline (1613–1614 passed / 13–14 failed) is
exactly the +2 new passing tests, and the 13 failures are the documented
set (transactionTime, LoanDetailScreen, transactionInvalidationScopes ×2,
postWriteReloads ×2, useTransactions ×2, syncLogs.schema ×2, Skeleton ×2,
DayStripDatePicker; the rotating `sync.getChangesSince` flake passed in
this run); `npm run lint` / `npm run check-domains` /
`npm run check-sync` all exit 0; `npx convex codegen` ran with zero
`convex/_generated` diff (no schema change).

## Follow-up review (2026-09-02, attempt 1) — all 4 minors independently confirmed closed

verdict: PASS
major: 0
minor: 0

### Scope and evidence

Independently reviewed the follow-up commit `1f697edf` (13 files,
+446/−22) against the "Follow-up (2026-09-02) — all 4 minors closed"
section above, against the locked contract
`docs/tasks/finance-sinking-funds-replacement-phase-b.md`. Read-only
assessment: the only working-tree change at review time is this doc. Every
number below was re-measured 2026-09-02 on the post-commit tree; the
pre-follow-up baseline was re-measured in a temporary worktree at
`f0078c85` (gitignored `node_modules` **and** `.expo` symlinked — the
`.expo` symlink matters: without the generated expo-router route types the
worktree reports 60 instead of 61 tsc errors). Worktree removed after.

### 1. Pace unification (Minor 1) — claim holds

- **One shared pace for both cards.** `WealthScreen.tsx:107-109` defines a
  single `provisioningPace` built on the new pure
  `reservePaceForTarget` (`lib/finance/annualProvisioning.ts:119`); the
  plan placeholder card calls `provisioningPace(annualPlan.yearPlan.total)`
  (`WealthScreen.tsx:115`) and the provisioning reserve card calls
  `provisioningPace(fund.targetAmount)` (`WealthScreen.tsx:254`). Both
  cards therefore can never show two different paces.
- **Default-target branch returns the hook's heroQuota.**
  `reservePaceForTarget` returns `heroQuota` when `target === planTotal`;
  the screen passes `annualPlan.heroQuota`, which
  `useAnnualProvisioning.ts:37` computes as `sumMonthlyQuotas(...)` and
  `AnnualProvisioningCard.tsx:17` renders — the same number A1's planning
  card shows. A user-rounded target keeps `quotaForTarget` inside the
  shared function (3000 → 250.00/mo, pinned by the new test at precision
  2).
- **No remaining `quotaForTarget(` call site** in `WealthScreen.tsx` (only
  a comment mentions the name; the new source-contract test asserts
  `not.toContain('quotaForTarget(')`).
- **Golden still renders.** New test pins
  `reservePaceForTarget(2852.79, 2852.79, 237.7325, …)` ≈ 237.7325
  (steady state renders the golden number from the hero source); the
  pre-existing test still pins `quotaForTarget(2852.79, …)` ≈ 237.7325.
  Both green.
- **Catch-up test is a real divergence proof**
  (`annualProvisioning.test.ts:140-159`): hero 260 vs
  `legacyPath = quotaForTarget(planTotal, …)` ≈ 237.7325; asserts
  `toBe(260)` and `not.toBeCloseTo(legacyPath, 4)` — gap 22.27 ≫ 5e-5, so
  the assertion genuinely fails if the function ever falls back to
  `target/12`.
- **Fail-before/pass-after reproduced, not taken on faith.** The two fix
  sources checked out from `f0078c85` (tests kept at HEAD) → 25/27 with
  exactly the claimed failures: the behavioral test errors with
  `TypeError: reservePaceForTarget is not a function`, and the new
  `WealthScreen.test.ts` source-contract test fails on the pre-fix screen
  (no `reservePaceForTarget`, no `provisioningPace(fund.targetAmount)`);
  the other 25 pass unchanged. Restoring the fix → 27/27 (WealthScreen 17
  + annualProvisioning 10).

### 2. m0018 re-run idempotency (Minor 4) — claim holds

- `no such index` added to the tolerated list in **both**
  `lib/db/drivers/expo-sqlite.ts` and `lib/db/drivers/wa-sqlite.ts`,
  same `msg.includes(...)` chain as the existing `already exists` /
  `duplicate column name` / `no such column` tolerances.
- `git diff f0078c85..1f697edf -- lib/db/migrations/` is **empty**
  (zero-line diff; `m0000`–`m0017` and `m0018` byte-identical).
- **Cannot mask a genuinely new failure:** the substring only matches
  SQLite's `no such index` error (a DROP of an index that does not exist —
  exactly the re-run case); genuinely new failures (no such table,
  constraint violations, syntax, I/O) report different messages, and the
  byte-identical journal means no new statement can surface that message.
  Same tolerance class the journal already relies on (`m0001`'s
  `INSERT ... SELECT`).

### 3. Unreachable `{kind}` i18n string (Minor 2) — claim holds

- 3-line comment at the `emergency_fund_active_exists` definition in
  **both** `i18n/en.ts` and `i18n/es.ts` (any future caller must
  interpolate the translated `reserve_kind_*` label, not the raw
  `emergency`/`provisioning` token). The i18n diff is comment lines only —
  zero code change around it, no new caller or UI path.

### 4. EmergencyFundDetailSheet.test.ts (Minor 3) — claim holds

- `git diff f0078c85..1f697edf` for the file is **empty** (byte-identical,
  as claimed: the existing 2 tests cover the kind-agnostic
  `aggregateEmergencyFundAllocations` the sheet uses for both kinds).

### Re-measured baseline (post-`1f697edf`)

- **`npx tsc --noEmit`: 61 errors**; normalized set (file + code +
  message, line numbers stripped) **byte-identical** to the
  pre-follow-up 61 set re-measured in the `f0078c85` worktree (two
  consecutive runs on each side; stable 61/61).
- **`npm run test`: 1616 passed / 13 failed** (recorded run) — the 13 are
  exactly the documented stable set (transactionTime, LoanDetailScreen,
  transactionInvalidationScopes ×2, postWriteReloads ×2, useTransactions
  ×2, syncLogs.schema ×2, Skeleton ×2, DayStripDatePicker;
  `finance.cycleClose` green). The rotating `sync.getChangesSince` flake
  passed in the recorded run and failed in one intermediate run (14
  failed there) — both runs are subsets of the documented 13-14 set, as
  anticipated. Delta vs the post-B baseline (1613–1614 / 13–14) is
  exactly the +2 new passing tests.
- **`npm run lint` / `npm run check-domains` / `npm run check-sync`**:
  all exit 0. **`npx convex codegen`** ran with zero `convex/_generated`
  diff (`git status convex/` clean).

### Boundaries

- 13 files: the four-minor scope (WealthScreen.tsx + test,
  annualProvisioning.ts + test, both drivers, both i18n files) plus 5
  docs state updates (this review's follow-up section, the task contract,
  `docs/tasks/INDEX.md`, `project-status.md`,
  `archive/refactor-state.md` ledger). `convex/` code untouched,
  `package.json` untouched, no new reserve kinds, no drawdown / withdrawal
  UX, no purpose tags, no schema change, no new dependencies. No Phase C
  surface started.

### Follow-up disposition

**PASS, attempt 1.** All four claims independently confirmed closed with
the claimed proof (fail-before/pass-after reproduced exactly at 25/27
with the two claimed errors; byte-identical migration dir and
sheet test; comment-only i18n in both files; both drivers hardened with
the same tolerance pattern), the re-measured baseline is unchanged (tsc
61 same set; tests 1616/13 ⊆ the documented set with the flake rotating;
lint / check-domains / check-sync green; codegen clean), and nothing
outside the four minors was touched. No new major or minor findings.
Phase B is complete with all review comments closed; **Phase C stays not
authorized** until its own contract is written.
