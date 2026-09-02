# finance-sinking-funds-replacement-phase-b — multi-reserve generalization: kind, netting, tied policy, reserves UI

workstream: wealth
complexity: high
design: done
build: done 2026-09-02 (`f0078c85` — m0018 + `kind`, per-kind singleton locally + in `applyChanges`, all-reserves netting, tied policy, reserves UI + Gastos anuales fundable target, test rewrite — scopes 1–5 in order)
review: done 2026-09-02 (attempt 1, **PASS_WITH_COMMENTS** — 0 major / 4 minor; `../reviews/finance-sinking-funds-replacement-phase-b-review.md`)
verification: re-measured 2026-09-02 at start (tsc 61 errors byte-identical; 1593 passed / 18 failed across 10 files = 9 documented + 4 sanctioned WealthScreen) and post-build (tsc 61 byte-identical; 1614 passed / 13 failed across 8 files ⊆ the documented set — the 4 WealthScreen failures resolved, `sync.getChangesSince` known flake rotating, `finance.cycleClose` green; `npx convex codegen` / `npm run lint` / `check-domains` / `check-sync` all clean); re-confirmed 2026-09-02 in the review against a fresh pre-B worktree (`826bc8ff`): tsc 61/61 same set, 1593/18 pre-B → 1613/14 post-B (the flake failing in that run; +16 new tests all passing, delta is just this feature)
next: Phase B complete (review attempt 1 passed; follow-up 2026-09-02 closed all 4 minors — `fix(finance): phase B review follow-up (heroQuota pace unification, m0018 idempotency)`). Phase C stays not authorized until its own contract is written.
auto-continue: no

Status: done (authorized 2026-09-02; Open questions 1–3 resolved as locked in the contract; build done `f0078c85` 2026-09-02; review 2026-09-02: PASS_WITH_COMMENTS; review follow-up 2026-09-02 closed all 4 minors)
Owner: Project team
Dependencies: Phase A1 — implemented in `8dc87321` (2026-09-02; its `annualProvisioning` /
`installmentGroups` / `goalPace` model is in-tree and is the read-only source of the
"Gastos anuales" target in Scope 4). A1's review is done (attempt 1 failed 2026-09-02,
attempt-2 re-review 2026-09-02: **PASS** —
`../reviews/finance-sinking-funds-replacement-phase-a1-review.md`); the passing review
is the confirmation to start B (Open question 3, resolved 2026-09-02). No other task
is a prerequisite.
Design: `../designs/finance-sinking-funds-replacement-investigation.md`
(normative for this task: §0 golden fixtures, §2 Q2 emergency-fund architecture +
"Is singleton a hard constraint?", §4 risks #1/#2/#10, §5.2 tied funds +
withdrawal semantics, §6 Phase B). All path/line references below were
re-verified against the post-A1 tree on 2026-09-02 (HEAD `3c8dcc24`; A1 commit
`8dc87321`) — they are not copied from the investigation report.

## Goal

Ship Phase B of the sinking-funds replacement: generalize the emergency-fund
reserve mechanism from a singleton to multiple concurrent named reserves
("Fondo de emergencia" existing + "Gastos anuales" new, backed by A1's
annual-provisioning obligations); move capacity netting from "the active fund
only" to "all active reserves + goal reservations" (required correctness —
double-reservation risk #1); enforce the locked tied-reserve policy (provisioning
money is not a free withdrawal source) in the funds-source flow; replace the
single emergency card in `WealthScreen` with a per-reserve list whose
"Gastos anuales" target is wired to A1's smoothed quota model. No
due-date drawdown, no emergency-withdrawal UX, no BNPL storage — those stay
excluded below.

## Locked decisions (binding for this contract)

Captured from report §5 (locked 2026-09-01) + this contract's session
(2026-09-02). The report is the canonical detail; this table is the binding
summary.

| # | Decision |
| --- | --- |
| 1 | **No table rename.** `finance_emergency_funds` is generalized in place: drop the SQLite partial unique index `finance_emergency_funds_one_active`, add a `kind` column (`emergency \| provisioning`, default `emergency`). Allocations keep their `emergencyFundId` FK; no re-keying, no new table (report §2: "moderate work, not a rewrite"). |
| 2 | **Per-kind singleton, not global.** At most one *active* reserve per `(userId, kind)`; the two kinds coexist concurrently. `create()` scopes the existing guard per `kind` (reusing the `emergency_fund_active_exists` code, now kind-aware); the Convex `applyChanges` rejection is re-scoped the same way. This keeps the emergency-fund UX concept intact ("one Fondo de emergencia"), gives the "Gastos anuales" target a single well-defined anchor, and still delivers the required multi-reserve contract (emergency + provisioning active at once). N-of-the-same-kind is not a requirement of report §6 and is not supported. |
| 3 | **Capacity netting generalization is required, not optional** (report risk #1): available savings = balance − (allocations of **all** active reserves) − goal reservations. Two reserves must never claim the same balance. Affects `resolveSelectedAccounts` and `useWealthManagement` (report §2 step 4). |
| 4 | **Tied-by-default policy** (report §5.2 / risk #10, locked): `kind='provisioning'` money is **not** presented as a withdrawal source in the funds-source flow (no auto-priority, no manual picker entry); `kind='emergency'` keeps its current first position in `DEFAULT_WEALTH_ALLOCATION_PRIORITY`. No hard block on any money leaving a reserve in B — the dedicated emergency-withdrawal entry point (the only sanctioned door for tied money) is Phase C per A1's exclusions (see Open question 1). |
| 5 | **"Gastos anuales" is fundable from A1's model.** Target amount = Σ annual obligation totals from `useAnnualProvisioning` (`yearPlan.total` — golden `2852.79`, split-aware: IBI `126.82 + 73.97`, never a scalar row); a user-rounded target (golden `3000`) is supported via `quotaForTarget` (`annualProvisioning.ts:84-107`: `3000 → 250.00`/mo). The monthly pace shown on the reserve card is A1's `sumMonthlyQuotas` hero (golden `237.7325` cycle-average). The read-only `AnnualProvisioningCard` (A1) stays; the reserve card is the new *fundable* surface. |
| 6 | **Multi-device divergence caveat: accepted + documented, no mitigation code** (report §2 step 3, risk #2). Devices that have not run `m0018` keep the local partial unique index and will locally reject a second active reserve row pulled from the server until they update. Device footprint today is 1–2 devices (`../projects/sync-logging/00-plan.md:147` "across two devices"; `../project-status.md:38` "both devices"), so the blast radius is minimal. Server-side there is no such constraint after Scope 2, so divergence is bounded (old device sees one active reserve; new devices see all). |
| 7 | **Baseline re-measured post-A1 on 2026-09-02** (supersedes the 2026-08-30 numbers in `../architecture/validation.md`): `npx tsc --noEmit` = 61 errors (same count as 2026-08-30; 20 in `billingCycleRepository.ts`, 9 in `MonthlyFundingView.tsx`, 3 in `WealthScreen.tsx` — all pre-existing); `npm run test` = 1587 passed / 17 failed across 9 files (A1 added 30 tests; the 19→17 delta is flaky variance within the documented set — see the failure list in Scope 5). Re-measure at implementation start before relying on it. |

## Explicit non-authorization

- **Implementation authorized 2026-09-02** (explicit start; Open questions
  1–3 resolved as locked in the contract — see below). Before authorization
  this had the same contract-writing-session status as A1's: planning only,
  no app code, schema, migration, or Convex change.
- **Phase C (not authorized — documented only, report §6):** the due-date
  drawdown/release op (`drawDown`/`release` reducing a reserve when a linked
  recurring is paid); partial-drawdown workflow; catch-up workflow + one-tap
  top-up offer; cycle reset to flat pace after each due date; the
  **emergency-withdrawal user-facing flow** from the provisioning reserve
  (dedicated entry point, coverage-impact panel computing
  `redistributeAfterWithdrawal`, `annualProvisioning.ts:109-121`, A1) and its
  pro-rata redistribution UX; the distinct ledger `purpose` tags
  (`reserve_withdrawal` vs `provisioning_drawdown`, report §5.2) and truthful
  withdrawal caps/reconciliation (`available = totalAllocated − withdrawn` —
  report risk #3; today's cap is `totalAllocated` untouched by draws,
  `useFundsSource.ts:66`). These land with the withdrawal flow, whatever phase
  Open question 1 assigns it to.
- **"Cover from emergency fund" reverse flow** — remains deferred (A1 locked
  decision #4, report §5.2 v1.1 option).
- No `finance_budget_rules` `interval` column (G1 fix — separate task).
- No BNPL storage change: `finance_installment_obligations` stays the parity
  plan's BNPL contract; no shared storage table (A1 locked decision #5).
- Do **not** overload `finance_recurring.cycleStatus`, `cycleStartDayKey`, or
  `cycleEndDayKey` (`lib/db/schema/finance.ts:160-162`) with reserve-cycle
  state — they are the billing-cycle (credit-card statement) mechanic
  (`lib/repositories/finance/billingCycleRepository.ts`,
  `lib/repositories/finance/triggers.ts:636+`).
- Do not touch the orphaned sinking-funds tables
  (`finance_sinking_funds`, `finance_sinking_fund_funding` — report risk #8;
  `0016_sinking_funds.sql` exists on disk but is gitignored (`.gitignore:60`)
  and NOT in the tracked journal; the journal's idx 15 is `0015` and idx 16 is
  A1's `0017` — the `0016` tag is deliberately absent).
- No new dependencies; no table renames; no `EmergencyFundAllocation`
  re-keying; no changes to `lib/sync/tableMap.ts:91-92` or
  `convex/sync/strategies.ts:33,71,143` (whole-row `via_grants`-free mapping
  already covers both tables; `kind` is additive).
- Preserve unrelated worktree changes; stage only this task's files (worktree
  is clean at contract time — verify at implementation time).

## Scope (implement in order; each item independently testable)

### 1. Multi-reserve migration `m0018` + `kind` column

- **Local schema** `lib/db/schema/finance.ts:228-246` `financeEmergencyFunds`:
  add `kind: text("kind").notNull().default("emergency")`. The drizzle
  declaration does not express the partial unique index (it exists only in the
  raw `0015` SQL — `lib/db/migrations/0015_emergency_fund.sql:14`:
  `CREATE UNIQUE INDEX finance_emergency_funds_one_active ON
  finance_emergency_funds (user_id) WHERE is_active = 1`); the two drizzle
  indexes (`by_user_active` `:243`, `by_user_updatedAt` `:244`) stay as-is and
  remain useful for `listActive`. Allocations table
  (`finance.ts:248-266`) is unchanged.
- **Migration** (tracked artifact is `lib/db/migrations/index.ts` only — the
  `.sql` files and `meta/` snapshots are gitignored per `.gitignore:60`; the
  driver `lib/db/drivers/expo-sqlite.ts:11-54` re-runs journal entries above
  `PRAGMA user_version` and tolerates `duplicate column name` as idempotent):
  - journal entry `{ idx: 17, version: "6", when: <now>, tag:
    "0018_reserves_multi_kind" }` appended after A1's idx 16
    (`0017_recurring_installment_split`, `index.ts:1`);
  - `m0018` SQL, two `--> statement-breakpoint`-separated statements in this
    order: (1) `ALTER TABLE finance_emergency_funds ADD kind text NOT NULL
    DEFAULT 'emergency';` (backfills every existing row to `emergency` —
    preserves today's semantics); (2) `DROP INDEX
    finance_emergency_funds_one_active;` (safe: the index still exists at
    migration time and guarantees ≤ 1 active row per user, so no row is
    stranded in violation).
  - Existing `m0000`–`m0017` journal entries stay byte-identical; the orphaned
    `0016_sinking_funds.sql` stays untouched. Regenerate local drizzle-kit
    artifacts (`.sql` + `meta/`) if the local workflow uses them; they are not
    committed.
- **Types** `lib/types/finance.ts:354-363` `EmergencyFund`: add
  `kind: 'emergency' | 'provisioning'`; `drizzleRowToFund`
  (`emergencyFundRepository.ts:39-50`) maps `row.kind ?? 'emergency'` (rows on
  not-yet-migrated devices or pre-`m0018` Convex docs lack the field).
  `EmergencyFundSummary` (`:389-393`) is reshaped in Scope 3.
- **Multi-device caveat (decision #6, documented here, no code):** a device
  below `m0018` keeps the partial index locally; a second active reserve
  created on an updated device is pulled to the old device and rejected by the
  local insert constraint, so that row stays in the old device's sync queue
  until it updates. Accepted at the current 1–2-device footprint; re-assess
  when the footprint grows.

### 2. Invariant relaxation + Convex sync widening

- **Repository** `lib/repositories/finance/emergencyFundRepository.ts`:
  - `create` (`:216-260`): the singleton guard (`:229-232`, currently
    "rejects any second active fund") becomes a **per-kind** guard: reject only
    when an active reserve of the *same* `kind` exists (decision #2);
    `create(params)` gains `kind: 'emergency' | 'provisioning' = 'emergency'`
    and stores it. The i18n error `emergency_fund_active_exists`
    (`i18n/es.ts:49` / `i18n/en.ts:49`) gains a `{kind}` parameter so the
    message names the colliding reserve type.
  - `getActive` (`:178-191`, single-row `.get()` at `:189`) is wrong under
    multi-reserve: replace with `listActive(userId)` (all active,
    `createdAt` desc — `:193-202` `list` already returns all funds, so this is
    a filter) and `getActiveByKind(userId, kind)` (the scoped
    `list().find(r => r.kind === kind)`). Update the two internal call sites
    (`resolveSelectedAccounts:140` → `listActive`, `create:231` →
    `getActiveByKind`) and the export list (`:473-483`).
  - `topUp` (`:262-374`), `update` (`:376-426`, total replacement at `:399`),
    `deactivate` (`:428-452`), `listAllocations` (`:454-471`),
    `getSelectedAccountCapacity` (`:208-214`) are per-fund and unchanged in
    shape — they operate on one explicit fund id.
- **Convex schema** `convex/schema.ts:841-851`: add
  `kind: v.optional(v.union(v.literal("emergency"), v.literal("provisioning")))`
  — optional so old-device payloads without `kind` still apply (decision #6);
  reads default to `emergency` semantics. Update the comment block `:837-840`
  (it currently documents the removed singleton invariant). `:850-851`
  indexes stay (`by_userId_isActive` still serves the server-side per-kind
  check).
- **Convex applyChanges** `convex/sync/applyChanges.ts:1483-1529`: the
  insert-time rejection (`:1489-1504` — "second active insert is rejected") is
  **re-scoped per kind**: query `by_userId_isActive` for the user's active
  funds and reject only if any existing active row has the same `kind`
  (`kind` absent on an old row counts as `emergency`); different-kind inserts
  are accepted. The ownership check (`:1485-1488`) and the allocations case
  (`:1530-1548`, FK remap `:1538-1544`) are unchanged.
- **Pre-existing validator gap (verified 2026-09-02, fixed here):**
  `finance_wealth_allocations.purpose` (`convex/schema.ts:816`) accepts only
  `fixed | goal | asset | free`, but the local
  `SavingsAllocationPurpose` (`lib/types/wealth.ts:8`) includes
  `emergency_fund` and `expense_saving` — today, withdrawal lines carrying
  those purposes (emitted by `useFundsSource.ts:97`) fail the server validator
  on sync. Widen the union with the two savings literals (additive) and add a
  convex test that a `purpose: 'emergency_fund'` allocation line applies
  through `applyChanges`.
- **`npx convex codegen`** after every `convex/` change (AGENTS.md rule;
  `convex/_generated/` stays fresh).
- **Watermark coverage** `convex/tests/sync.watermarkCoverage.test.ts`: extend
  the `finance_emergency_funds` payloads (`:153` seed insert, `:377-385`
  minimal-payload map) with `kind`, and add an old-device payload *without*
  `kind` that must still apply (the A1 commit extended this file the same way
  for the two `finance_recurring` fields).

### 3. Multi-reserve capacity netting + tied-reserve policy (required correctness)

- **`emergencyFundRepository.resolveSelectedAccounts`**
  (`:134-163`): the netting block `:140-149` currently nets *only the single
  active fund's* allocations on top of
  `wealthRepository.getGoalReservedByAccount` (`wealthRepository.ts:32`);
  change it to net **every active reserve**: for each fund in
  `listActive(userId)` fold its `listAllocations` into `reservedByAccount`,
  then subtract once per account (`:148`). Goal reservations are netted
  exactly as today. This is decision #3 / report risk #1: with two active
  reserves, netting only one lets the other claim the same balance.
- **`useWealthManagement.ts`** (`domains/finance/hooks/`):
  - `loadWealthManagementSnapshot` (`:66-161`): `activeFund`
    (`:77`, `funds.find(f => f.isActive) ?? null`) → `reserves` = all active
    funds; per-reserve allocations (replace `:78-84` single-fund fetch with a
    per-fund `listAllocations` fan-out, same `Promise.all` shape);
  - netting `:89-93` → folds allocations of **all** reserves into
    `reservedByAccount` (same per-account subtraction `:94-97`);
  - snapshot type `:40-49`: `emergencyFund: EmergencyFundSummary` →
    `reserves: ReserveSummary[]` (`ReserveSummary = { fund: EmergencyFund;
    allocations: EmergencyFundAllocation[]; availableToAllocate: number }`,
    new type in `lib/types/finance.ts` next to `EmergencyFundSummary`, which
    is kept for the single-fund read sites); `EMPTY_WEALTH_SNAPSHOT` `:51-64`
    updated (`:56`, `:62`);
  - `wealthTotals` `:153-159`: `emergencyFundAllocated` → `reservesAllocated`
    = Σ `totalAllocated` over all active reserves (feeds
    `WealthScreen.totalAllocatedToGoals` `:115-121` and `freeSavings` `:123`
    — with multi-reserve, *all* reserve allocations must leave "free"
    savings);
  - callbacks `:247-265` (`createEmergencyFund` → `createReserve` with
    `kind`, `topUpEmergencyFund`, `updateEmergencyFund`, `deactivateEmergencyFund`)
    — the latter three already take a fund id and work per reserve; the
    prewarm scopes `:169` and writeCount scopes `:176-185` already cover both
    tables.
  - **Preservation rule:** when exactly one active reserve exists
    (`kind: 'emergency'`), every snapshot number equals today's single-fund
    number (netting, totals, available) — proven by the rewritten
    `useWealthManagement.test.ts`, not by assertion.
- **`useFundsSource.ts`** (the tied-policy check, decision #4):
  - `:50-69`: `funds.find((fund) => fund.isActive)` (`:65`) → all active
    reserves **with `kind === 'emergency'`**; each becomes its own source
    entry (state `:41` becomes a list; `:66` cap stays per-fund
    `available: fund.totalAllocated` — the truthfulness of that cap across
    draws is Phase C, see the non-authorization list);
  - `kind === 'provisioning'` reserves are **never** presented as withdrawal
    sources — no auto-priority line, no picker entry (report §5.2: the
    provisioning reserve is entered only through the dedicated
    emergency-withdrawal flow, Phase C);
  - `:76-79` `goalLimits`, `:95-104` `emergencyLine` (purpose
    `emergency_fund`, order 0), and `:108-114` `free` line generalize to the
    reserve list; `DEFAULT_WEALTH_ALLOCATION_PRIORITY`
    (`lib/finance/wealthAllocationPriority.ts:6`, emergency first) and
    `useWealthAllocationPriority` are unchanged — `emergency_fund` stays the
    first suggested source.
  - **Preservation rule:** with only the emergency reserve active, the
    emitted source lines, caps, and priority order are byte-identical to
    today's contract — proven by the rewritten `useFundsSource.test.ts`.

### 4. Reserves UI (WealthScreen) + "Gastos anuales" fundable target

- **`WealthScreen.tsx`** (969 lines at contract time; A1 added the
  `AnnualProvisioningCard` at `:135` and `useAnnualProvisioning` at `:67`):
  - replace the single emergency-fund card with a **reserves list** — one card
    per active reserve: `SavingsCardItem` `:27-29` (the
    `{ kind: 'emergency', fund }` variant becomes a per-reserve variant),
    `orderedSavingsGoals` `:98-105` (the `'emergency-fund'` key `:104`/`:217`
    becomes per-reserve keys), card render `:221-336` (kind badge replaces the
    hard-coded `:262-265` "Fondo de emergencia" badge; per-kind icon),
    top-up `:670-682` and detail `:683-691` sheets parameterized to the
    selected reserve — `EmergencyFundTopUpSheet` (props `:18-26`) and
    `EmergencyFundDetailSheet` (props `:16-25`) are already fund-agnostic via
    props; no sheet rewrite, just per-reserve instantiation;
  - `totalAllocatedToGoals` `:115-121` sums all reserves'
    `totalAllocated` (not one fund).
  - **No new reserve-creation surface for the emergency kind** in this scope:
    `createEmergencyFund`/`createReserve('emergency')` stays reachable
    exactly as today (the goal-type sheet's "Fondo de emergencia" button
    `:696` is a *goal*-purpose flow, unchanged); the only B-created reserve in
    the UI is the provisioning one below.
- **"Gastos anuales" reserve (decision #5):**
  - target amount = `useAnnualProvisioning().data.yearPlan.total`
    (`useAnnualProvisioning.ts:35-40`; golden `2852.79`, split-aware via
    A1's children); user-rounded target (golden `3000`) flows through
    `quotaForTarget` (`lib/finance/annualProvisioning.ts:84-107` → `250.00`/mo)
    and fills the currently-unset `targetQuota?` slot in the hook result type
    (`useAnnualProvisioning.ts:13`);
  - the monthly pace line on the reserve card is the A1 hero
    `heroQuota` = `sumMonthlyQuotas` (`annualProvisioning.ts:75-82`; golden
    `237.7325` cycle-average) — read-only quota wired into an actual
    fundable target, per the scope;
  - the reserve is created by an explicit user action from its card (one-tap
    "Fund / create reserve" → `createReserve({ kind: 'provisioning', name:
    t(...), targetAmount })`, idempotent under the per-kind guard of Scope 2);
    **no background auto-creation** (local-first: no writes without user
    intent);
  - funding goes through the existing `topUp` mechanic per reserve
    (`emergencyFundRepository.ts:262-374` — virtual allocations, greedy
    deterministic distribution `:294-323`, balances untouched); A1's
    read-only `AnnualProvisioningCard` (`:135`) stays as the planning view,
    the reserve card is the money view.
- **i18n, both `i18n/es.ts` and `i18n/en.ts`:** reserves section label,
  per-kind reserve badges ("Fondo de emergencia" / "Gastos anuales"),
  provisioning target/quota lines (reusing A1's `annual_provisioning.*` keys
  where they fit), the create-reserve CTA, and the kind-aware
  `emergency_fund_active_exists` message (Scope 2). Existing keys
  (`es.ts:1092-1101+` / `en.ts:1090-1099+`) are reused, not duplicated;
  `es.ts:49`/`en.ts:49` gain the `{kind}` parameter. `useTheme()` tokens
  throughout; `shared/ui/components` primitives only.

### 5. Test rewrite (multi-reserve contract; rewrite, not delete)

Eight files, 67 tests (counts verified 2026-09-02; the investigation's
"~60 across 9 files" flag resolves to these 8 files — the report §4 table's
remaining rows are conditional on G1 or marked "should be untouched" and stay
out of scope here).

| File | Tests | What changes |
| --- | --- | --- |
| `lib/repositories/finance/emergencyFundRepository.test.ts` | 22 | `"rejects creating a second active fund"` (`:218`) → "rejects a second active reserve of the **same kind**, allows a different kind" (decision #2); `"allows creating a new fund after the previous one was deactivated"` (`:224`) → per-kind deactivation releases only that kind's slot; `"releases the active slot and preserves history"` (`:386`) → multi-reserve version. Keep untouched: balance-untouched invariant (`:337`), shared-grant accounts (`:279`), deterministic split (`:235`), capacity clamps (`:307-327`). Add: netting across two active reserves on the same account (no double reservation — risk #1) + netting with goal reservations; `create` with `kind`. |
| `domains/finance/hooks/useWealthManagement.test.ts` | 7 | snapshot carries `reserves[]` (per-reserve allocations + `availableToAllocate`); `reservesAllocated` total; single-emergency-reserve case equals today's numbers (preservation rule). |
| `domains/finance/screens/WealthScreen.test.ts` | 14 (**4 of the 17 baseline failures live in this file** — resolved by this in-scope rewrite, the only sanctioned exception to the baseline-failure rule) | source-contract rewrite: one card per active reserve; per-reserve top-up/detail affordances; provisioning card shows quota target + pace; emergency card behavior when it is the only reserve. |
| `domains/finance/components/wealth/EmergencyFundDetailSheet.test.ts` | 2 | per-reserve detail works for both `kind`s. |
| `domains/finance/hooks/useFundsSource.test.ts` | 10 | sources = all active **emergency-kind** reserves, each capped at its own `totalAllocated`; provisioning reserves absent from the source list and from the priority; single-emergency-reserve output byte-identical to the current contract (preservation rule). |
| `lib/finance/wealthAllocationPriority.test.ts` | 4 | `DEFAULT_WEALTH_ALLOCATION_PRIORITY` order unchanged (emergency first, `:18` test); no `provisioning` entry in the priority type (decision #4). |
| `lib/finance/wealthAccounting.test.ts` | 7 | `emergency_fund` purpose lines + `withdrawalTotal`/`hasValidWithdrawalAllocation` semantics (`:75-81`) unchanged. |
| `convex/tests/sync.watermarkCoverage.test.ts` | 1 | `finance_emergency_funds` payloads gain `kind` (`:153`, `:377-385`); an old-device payload without `kind` still applies. |

**New Convex integration tests** (`convex/tests/`, `convex-test` pattern per
`../architecture/validation.md:57-89`):

- `applyChanges` accepts a second active `finance_emergency_funds` insert of a
  *different* `kind`; rejects the same `kind` (decision #2, server-side);
  old-device payload without `kind` applies (decision #6).
- a `finance_wealth_allocations` line with `purpose: 'emergency_fund'` applies
  (the Scope 2 validator widening — today it fails the schema validator).
- auto-recurring / unrelated suites untouched.

## Acceptance criteria

Every criterion is verifiable by tests, typecheck, or inspection; "existing
behavior unchanged" is proven by the unmodified baseline suites plus the
single-reserve preservation tests, not by assertion.

- Existing behavior remains unchanged outside the authorized feature (all
  untouched suites green at the 2026-09-02 baseline; existing baseline
  failures remain baseline failures — the 17 failures across 9 files listed
  in Scope 5; the 4 `WealthScreen.test.ts` failures are the sanctioned
  exception, resolved by the in-scope rewrite; new stable failures outside the
  set are regressions).
- One table, no rename: `finance_emergency_funds` generalized in place with
  `kind` (default `emergency` backfill) and the `one_active` index dropped;
  existing rows read as `kind: 'emergency'` with zero behavior change.
- `m0018` is additive + one index drop (idempotent re-run; `m0000`–`m0017`
  journal entries byte-identical; orphaned `0016` untouched).
- No global uniqueness invariant: emergency + provisioning reserves coexist
  active; the per-kind singleton (decision #2) holds locally **and** server-side
  (repository test + `applyChanges` test).
- Capacity netting covers **all** active reserves + goal reservations: two
  reserves cannot claim the same savings balance (risk #1 test); with one
  emergency reserve the netted numbers equal today's.
- Tied policy (decision #4): provisioning reserves never appear as
  withdrawal sources or in the default priority; the emergency reserve keeps
  its first-position, `totalAllocated`-capped source behavior byte-identically
  when it is the only reserve.
- "Gastos anuales" wiring (decision #5): target `2852.79` from
  `yearPlan.total`; rounded target `3000 → 250.00`/mo via `quotaForTarget`;
  card pace `237.7325` from `sumMonthlyQuotas`; split installments preserved
  (`126.82` + `73.97`, never a scalar annual row); the reserve is fundable via
  the existing `topUp` mechanic (virtual allocations, balances untouched).
- i18n es+en for every new user-facing string; `useTheme()` tokens only; no new
  dependencies.
- Convex: `npx convex codegen` run after every `convex/` change; old-device
  payloads (no `kind`) apply; `finance_wealth_allocations` purpose union
  widened and tested.
- `npx tsc --noEmit` at or below the 61-error baseline and `npm run test` at
  or above 1587 passed with failures ⊆ the 9-file baseline (rewritten files
  fully green; re-measure the baseline at implementation start — A1's commit
  already moved the 2026-08-30 numbers).

## Validation

Per `../architecture/validation.md` (authoritative): `npx convex codegen`
(AFTER every `convex/` change), `npx tsc --noEmit`, `npm run test` (re-run
once for the known flaky `finance.cycleClose` scheduling race; baseline
re-measured 2026-09-02: 1587 passed / 17 failed across 9 files —
`transactionTime`, `sync.getChangesSince`, `LoanDetailScreen`,
`transactionInvalidationScopes`, `postWriteReloads`, `useTransactions`,
`syncLogs.schema`, `Skeleton`, `DayStripDatePicker` — and 61 tsc errors;
re-measure at start), `npm run lint`, `npm run check-domains`,
`npm run check-sync`.

## Phase boundaries

- **Phase A1** — implemented in `8dc87321` (2026-09-02); review attempt 2
  **PASS** (2026-09-02, `../reviews/finance-sinking-funds-replacement-phase-a1-review.md`);
  header + INDEX reconciliation landed in `826bc8ff`.
- **Phase B** — this contract; authorized 2026-09-02, build done `f0078c85`
  (2026-09-02, scopes 1–5 in order); review attempt 1 2026-09-02:
  **PASS_WITH_COMMENTS** (`../reviews/finance-sinking-funds-replacement-phase-b-review.md`);
  review follow-up 2026-09-02 closed all 4 minors (heroQuota pace
  unification with proven catch-up divergence, `m0018` re-run tolerance in
  both drivers, `{kind}` i18n comment) — tsc 61 same set, 1616 passed /
  13 failed ⊆ the documented set, codegen clean.
- **Phase C** — due-date drawdown/release op, partial-drawdown + catch-up
  workflows, cycle reset, the emergency-withdrawal UX with coverage-impact
  panel (consumes A1's `redistributeAfterWithdrawal`), the distinct ledger
  `purpose` tags, and truthful withdrawal caps (report §6; A1's
  non-authorization list); the optional reverse "cover from emergency fund"
  flow stays deferred (A1 decision #4). Each requires its own authorized
  contract after the Open questions below are resolved.

## Open questions (resolved 2026-09-02 — locked in the contract)

All three were flagged for user decision and were **not decided
unilaterally**; the 2026-09-02 authorization resolved them as locked in
this contract (answers below bind the Phase B implementation):

1. **Emergency-withdrawal flow: Phase C** (confirmed). B only needs the
   reserve to exist and be fundable, not the withdrawal-and-recompute
   interaction; the boundary keeps B minimal and the withdrawal UX a
   separate surface needing only B's `kind` column + A1's pure math.
2. **Truthful caps + `purpose` tags: Phase C** accordingly (they ride with
   question 1). B's `useFundsSource` cap stays `totalAllocated` as-is; the
   Scope 2 validator widening is a pre-existing-gap fix and stays in B.
3. **A1 review ordering: satisfied.** A1's review attempt 2 is PASS
   (`../reviews/finance-sinking-funds-replacement-phase-a1-review.md`,
   reconciled in `826bc8ff`); that passing review is the confirmation to
   start B.

Original text of the questions (for the record):

1. **Emergency-withdrawal flow: Phase B or Phase C?** Report §6 originally
   placed the dedicated emergency-withdrawal entry point (coverage-impact
   panel, computed `redistributeAfterWithdrawal`, distinct ledger `purpose`
   tags) inside Phase B; A1's contract excluded it as Phase C; this session's
   instruction keeps it in Phase C ("B only needs the reserve to exist and be
   fundable, not the withdrawal-and-recompute interaction"). **Cost of the
   boundary as drawn:** keeping it in C leaves B's change set minimal and
   lower-risk (reserve generalization + netting + UI land first), and the
   withdrawal UX is a separate surface that only needs B's `kind` column + A1's
   pure math — no B-internal coupling. Folding it into B would also pull in the
   ledger `purpose` tags and the truthful-cap reconciliation (report risk #3),
   roughly doubling the surface. **Recommendation: confirm C** (the boundary
   still makes sense). If the user answers "B instead," Scope 2's validator
   widening stays as-is (it is a pre-existing gap fix) and the withdrawal UX +
   tags + caps move into B's scope with matching acceptance criteria.
2. **Truthful caps / `purpose` tags ride with question 1.** With the flow in C,
   `useFundsSource.ts:66`'s `totalAllocated` cap stays as-is in B (no
   withdrawal exists yet that could stale it); with the flow in B,
   `available = totalAllocated − withdrawn` (derived from allocation lines,
   report §2 "Is singleton a hard constraint?" gap) + the two `purpose` tags
   become B scope.
3. **A1 review ordering.** A1 is committed but unreviewed; B depends on A1's
   code being in the tree (true), not on the review verdict. Recommendation:
   complete A1's review before *starting* B so a failed review cannot force a
   B re-plan; drafting B now costs nothing either way.

## Blockers / decisions requiring human intervention

- None outstanding: the three Open questions above are resolved 2026-09-02
  (locked in the contract), A1's review is PASS, and implementation is
  authorized.
- Process notes: the A1 status reconciliation (A1 contract header, `INDEX.md`
  entries, `../project-status.md`) already landed in `826bc8ff`; this
  documentation commit carries the Phase B contract + the `INDEX.md` /
  `project-status.md` authorization update. The design report
  `../designs/finance-sinking-funds-replacement-investigation.md` is tracked
  in git. Never stage unrelated worktree changes.
