# Fix 25 — Strategies 15-A + 15-B: Loan/Recurring Creation Auto-Linking Lifecycle

Implements Strategies 15-A and 15-B from
[`../findings/15-local-lifecycle-divergence-investigation.md`](../findings/15-local-lifecycle-divergence-investigation.md):
restore the side-effect graph the legacy `createLoan` (`convex/finance/loans.ts`,
git `9586728~1:416-760`) and `createRecurring` (`convex/finance/recurring.ts`,
git `824182a~1:297-397`) produced at creation time, and which was silently lost
when those mutations were deleted and the write path moved to the local
repositories:

- **15-A** — `loanRepository.create` now builds the full row graph: linked
  monthly recurring, budget rule, seeded rate period, and (for prorated
  non-import loans) the first-installment transaction, plus the
  `startsNextMonth` → `activateFromDayKey` deferral that the form tracked but
  never passed.
- **15-B** — `recurringRepository.create` now auto-links/creates a budget rule
  for the recurring's category when the user has an active budget, instead of
  leaving `budgetRuleId` null.
- **15-C** (updateLoan/applyRateReview lifecycle), **15-D** (deleteLoan
  cascade), and doc 14 (server derived-data parity) are **NOT started** — they
  remain future phases per the task scope.

Depends on [Fix 24 — Strategy 16-A](24-cross-batch-fk-map.md): the persistent
`sync_id_map` + `resolveFkField` at enqueue time is what makes cross-batch FK
resolution possible, and the 16-D `deferPush` batching pattern is what keeps the
new multi-row groups in a single `applyChanges` batch.

## 1. What was built

### 1.1 Shared helper: `lib/repositories/finance/budgetRuleLinking.ts`

`resolveOrCreateBudgetRule(userId, { categoryId, pillar, amount, frequency, monthOfYear? }, { deferPush? })`:

1. Resolves the user's active budget via `budgetRepository.getActive`
   (stored `user_preferences` `activeBudgetId`, falling back to the legacy
   mmkv `activeBudgetId` key for page-refresh recovery).
2. **No active budget → returns `null` silently**, mirroring the legacy "if
   set" guard in both `createLoan` and `createRecurring`.
3. Looks up active rules for `(userId, categoryId)`. Prefers an active
   `(category, pillar)` rule already on the active budget; falls back to any
   active matching-pillar rule and **adopts** it onto the active budget by
   patching `budgetId` — mirroring legacy `createLoan`'s `budgetId` patch.
4. Re-uses the rule (patching `budgetId`/`amount`/`frequency`/`monthOfYear`
   when they differ from what the caller wants), or creates a new fixed rule
   via `budgetRuleRepository.create`, and returns
   `{ ruleId, created } | null`.

`deferPush` is threaded through to `budgetRuleRepository.create/update` so the
rule lands in the caller's deferred push batch (16-D ordering), not a separate
immediate push.

**Why it is a separate module and not a method on `budgetRuleRepository.ts`:**
`budgetRuleRepository` already imports `budgetRepository` (for `getActive`),
and `budgetRepository` imports `budgetRuleRepository` — the two are **already
mutually circular** in the current codebase. Adding the helper as a third
method on either side would deepen that existing cycle and would also force
`recurringRepository`/`loanRepository` to import the helper from a module that
is already entangled with `budgetRepository`'s own import graph. A standalone
module keeps the linking logic independently testable and makes the new
dependency direction explicit: `loanRepository`/`recurringRepository` →
`budgetRuleLinking` → (`budgetRepository`, `budgetRuleRepository`). This is
repo-level helper precedent, matching files like `loanMath.ts` /
`budgetCalculations.ts` rather than bolting orchestration onto an entity
repository.

### 1.2 Schema plumbing: `firstInstallmentConsumedAt`

The local `finance_loans` table had **no** `firstInstallmentConsumedAt` column
(the field exists on the Convex schema and is read by the server cron in
`convex/finance/autoRecurring.ts`). Added:

- `lib/db/schema/finance.ts` — `firstInstallmentConsumedAt: integer`
  ("first_installment_consumed_at").
- `lib/db/migrations/0011_loan-first-installment-consumed-at.sql` (generated
  with `npx drizzle-kit generate --name loan-first-installment-consumed-at`,
  journal re-indexed in `lib/db/migrations/index.ts`).
- Native bootstrap in `lib/db/migrate.ts` — added the column to the
  `CREATE TABLE finance_loans` DDL so bootstrap and migration-derived schema
  stay aligned (pre-existing drift note for this class: doc 13 item 13).

### 1.3 `deferPush` option on entity repositories

`budgetRuleRepository.create`/`update` and `transactionRepository.create` now
accept an optional `{ deferPush?: boolean }` and pass it through to
`enqueueWrite`, so a caller batching a multi-row group can keep every enqueue
in one deferred push (the `accountRepository.create` 16-D canonical pattern).
The transaction write path still fires the local `applyTransactionTriggers`
regardless — only the push timing changes.

## 2. Before / after row graphs

### 2.1 `loanRepository.create`

| Row | Before (local migration) | After (15-A) |
| --- | --- | --- |
| `finance_loans` insert | inserted + enqueued | same, **plus** `categoryId` carried through and, for imports, `firstInstallmentConsumedAt` set at insert |
| `finance_loan_rate_periods` insert | inserted locally, **never enqueued** — Convex never received the initial `origin="agreed"` rate period (doc 15 §1.2 finding) | inserted + **enqueued** in the same deferred batch, `origin="agreed"` |
| `finance_budget_rules` | none | auto-linked/reused or **created** via `resolveOrCreateBudgetRule` (pillar `expense`, amount = `regularInstallment`, frequency `monthly`) when the user has an active budget; enqueued before the recurring |
| `finance_recurring` | none | **created + enqueued**: amount = `regularInstallment`, `dayOfMonth` = `paymentDay`, `frequency` = `monthly`, `kind` = `expense`, `hour` = 0, `isActive` = true, `loanId` = the loan's client UUID, `budgetRuleId` = the linked rule, and `activateFromDayKey` = `firstInstallmentDayKey + 1 month` when `startsNextMonth` |
| `finance_loans` `recurringId` patch | n/a | patched in **phase 2** with the resolved recurring Convex `_id` (see §3) |
| `finance_transactions` (first installment) | none | for prorated **non-import** loans only: created via `transactionRepository.create` with `deferPush`, `source: "auto"`, amount = `firstInstallment`, `dayKey` = `firstInstallmentDayKey`, linked to the resolved recurring + loan; loan's `firstInstallmentConsumedAt` set to `now` (see §5) |

`CreateLoanData` gained `startsNextMonth?: boolean` and the previously-ignored
`categoryId` is now required and threaded through.

### 2.2 `recurringRepository.create`

| Row | Before (local migration) | After (15-B) |
| --- | --- | --- |
| `finance_budget_rules` | never touched — `budgetRuleId` always null | when no `budgetRuleId` is pre-supplied, `resolveOrCreateBudgetRule` links/reuses or **creates** a fixed rule (pillar derived from kind: income → `income`, else `expense`; amount/frequency/monthOfYear from the recurring), enqueued before the recurring (or in the caller's deferred batch via `deferPush`) |
| `finance_recurring` insert | unchanged | `budgetRuleId` now set on the insert to the linked rule's id (local + payload, resolved through `sync_id_map` as in Fix 24) |

`create` now returns `{ data, id, queued }`; the auto-link is transparent to
existing callers (e.g. `useRecurringForm.ts` needs no change).

### 2.3 Legacy parity notes (unification decisions)

- Legacy `createLoan` re-used the **first active rule for the category**
  regardless of pillar; legacy `createRecurring` re-used only on a **pillar
  match** and **never patched** an existing rule (only `createLoan` patched
  `budgetId`/`amount`). The shared helper unifies both paths on
  `(category, pillar)` matching **and** patches `budgetId`/`amount`/
  `frequency`/`monthOfYear` when they differ. This is a deliberate
  tightening (doc 15 Strategy 15-B: "so loan and recurring write paths use the
  same rule-selection logic"): it prevents a loan recurring from silently
  misaligning a rule that was created for a different pillar, and it keeps an
  existing rule's amount in sync with the loan's installment the way legacy
  `createLoan` already did.

## 3. Why loan creation is two-phase

The server's `applyChanges` (`convex/sync/index.ts`) resolves the
`insertIdMap` (client UUID → Convex `_id`) **only for INSERT operations** —
an `update` payload is validated and applied as-is. That means any FK a child
row carries at push time that references a parent *created in the same
`create` call* must already be a **real Convex `_id`** — the server cannot fix
it up afterwards.

`loanRepository.create` produces exactly such FKs, so it is split into two
pushes:

- **Phase 1 (one deferred batch):** insert the loan locally, then enqueue —
  in load-bearing order — the budget rule (when new), the loan INSERT (no
  `recurringId`), the rate period, and the recurring. Ordering matters because
  the server processes the batch in enqueue order and the same-batch
  `insertIdMap` resolves `finance_loan_rate_periods.loanId` and
  `finance_recurring.loanId` against the loan INSERT that precedes them, and
  `finance_recurring.budgetRuleId` against the rule INSERT that precedes it.
  The loan's own `recurringId` is deliberately **absent from the loan INSERT**:
  it points at a recurring created in the same call, and the server's insert
  remap could only resolve it if the recurring were processed first — which the
  loan row (an `update` in phase 2) cannot rely on.
- **`await getSyncEngine()?.push()`** fires the phase-1 batch, which round-trips
  every row and writes back their real `_id`s into the local `convex_id` columns
  and the durable `sync_id_map` (Fix 24).
- **Phase 2:** `resolveFkField` now maps the loan and recurring client UUIDs to
  their real Convex `_id`s. The first-installment transaction is created via
  `transactionRepository.create` with `deferPush: true` (carrying the resolved
  `loanId`/`recurringId`), and a deferred `finance_loans` **update** is
  enqueued carrying `recurringId` = the resolved recurring `_id` (and
  `firstInstallmentConsumedAt` for prorated loans). A second manual `push()`
  lands both. The phase-2 local update targets the loan by its rewritten
  `convex_id` (not the original client UUID), because phase 1 rewrote it.

Without phase 2, the loan's `recurringId` would be pushed as a client UUID in
an `update` the server cannot resolve — the exact silent-divergence failure
doc 15 §1.2 describes.

## 4. `startsNextMonth` wiring fix

Doc 15 §1.3 identified that the form state `startsNextMonth` was tracked in
`useLoanForm.ts` but **never passed** to `loanRepository.create`, so
`activateFromDayKey` was never set and a "starts next month" loan fired its
first payment in the current month. Fixed:

- `useLoanForm.ts` `create()` now passes `categoryId` and
  `...(startsNextMonth ? { startsNextMonth: true } : {})`.
- `loanRepository.create` computes `activateFromDayKey =
  addMonthsToDayKey(firstInstallmentDayKey, 1)` exactly as legacy
  `createLoan` did (verified: start 2026-01-15 aligned with paymentDay 15 →
  `activateFromDayKey = '2026-02-15'`, asserted in the contract test).

## 5. Prorated vs regular first-installment — confirmed against legacy

Verified directly against `git 9586728~1:convex/finance/loans.ts`
(`createLoan` 416-760):

- Legacy writes the first-installment transaction **at creation time**, only
  when `!isImport && hasProrating`, with `source: "auto"`, `dayKey:
  firstInstallmentDayKey`, linked to the recurring + loan, and then patches the
  loan's `firstInstallmentConsumedAt = now`.
- For **non-prorated** loans (and imports), `firstInstallmentConsumedAt` is
  unset at creation (imports set it at insert); the server cron
  (`autoRecurring.ts`) writes the regular first payment on its first tick and
  consumes the flag then.
- The recurring always carries the **regular** installment, never the prorated
  first amount — the cron writes the prorated amount for the first tick via
  the flag, then `currentInstallment` thereafter.

**Judgment call:** this phase sets `firstInstallmentConsumedAt = now` on the
local loan for prorated **non-import** loans, so the local row matches what the
server will hold after the transaction is pushed (the flag is patched
server-side in the same legacy create). This is deliberate: without it, the
local loan diverges from the server copy until the next pull, and the cron
could double-write a first installment if a client were to create a prorated
loan and the flag were never seen. Setting it at creation is exactly the
legacy end-state (the flag is consumed at creation time, not by the cron) and
keeps the local row consistent with the server immediately. Non-prorated loans
leave it unset, so the cron path is preserved. Import mode sets it at insert,
as legacy did.

## 6. Testing (fail-before / pass-after)

### 6.1 New contract suite: `lib/repositories/finance/loanLifecycle.test.ts` (8 tests)

Reuses the Fix 24 mock harness (`lib/sync/syncIdMap.test.ts` style): in-memory
Drizzle-like fake driver with shared stores, mocked `driver`/`queue`/
`idGenerator`/`triggers`/`writeCounter`/`drizzle-orm`/`mmkv`, synthetic table
registration, and a fake `SyncEngine.push()` that groups null-batch entries
into numbered batches and applies the `convex_id` rewrite + `sync_id_map`
write-back so `resolveFkField` behaves like the real write-back across the two
pushes.

**Fail-before:** with the lifecycle changes stashed, every test fails (no
rate-period enqueue, no recurring, no rule, no transaction, no
`activateFromDayKey`, no `firstInstallmentConsumedAt`). **Pass-after:** 8/8.

| Test | Asserts |
| --- | --- |
| full row graph, prorated + active budget | batch 1 = `[finance_budget_rules, finance_loans, finance_loan_rate_periods, finance_recurring]` all `deferPush`; batch 2 = `[finance_transactions, finance_loans]`; loan `convexId`/`recurringId`/`firstInstallmentConsumedAt`; recurring amount = `currentInstallment`, `dayOfMonth`/`frequency`/`kind`/`loanId`/`budgetRuleId`; rule fields; tx amount/source/recurringId/loanId/dayKey; phase-2 update payload carries the resolved `convex-4` recurringId |
| non-prorated | no transaction enqueued, no `firstInstallmentConsumedAt` |
| `startsNextMonth: true` | recurring `activateFromDayKey` = `'2026-02-15'` (2026-01-15 aligned start) |
| no active budget | silent no-op: no rule, no error; id sequence without rule = loan `auto-0`, rate period `auto-1`, recurring `auto-2`; `budgetRuleId` null |
| `recurringRepository.create` without supplied rule | rule insert enqueued before recurring, recurring payload carries the rule's client UUID (same batch) |
| `recurringRepository.create` with pre-supplied rule | rule used as-is, no double-create; pre-existing rule (500) → no insert, recurring `budgetRuleId` resolves to the rule's `convexId`, patch update present |
| rule reuse (shared helper dedup) | existing active `(category, pillar)` rule reused, no new rule inserted, amount patched |
| enqueue ordering | exactly 2 batches; batch 1 all INSERT, batch 2 = tx + loan patch, all deferred |

### 6.2 Rewritten: `lib/repositories/finance/loanRepository.test.ts` (2 tests)

Rewritten onto the same harness — the previous version lacked the `select`/
`update` chains the fake driver needs and drove `create` to error. Assertions
updated for the new id sequence (loan `test-uuid-1`, initial rate period
`test-uuid-2`, recurring `test-uuid-3`, added rate period `test-uuid-4`,
amortization `test-uuid-5`); the round-trip test filters inserts only (the
phase-2 update write-back is covered by the lifecycle suite's fake push).

### 6.3 `syncIdMap.test.ts` test-runner discrepancy (resolved)

`lib/sync/syncIdMap.test.ts` (unmodified since Fix 24) began failing to
**transform** with `Error: Expected 'from', got 'typeOf'` at Rollup's parse
stage, but only with this phase's changes present (a fully-stashed baseline
passed 10/10). Bisection: the new `budgetRuleLinking.ts` pulls
`budgetRepository` into the file's real (unmocked) module graph, and
`budgetRepository` imports `@/lib/mmkv`, which imports
`expo-file-system`/`expo-secure-store` — Expo native modules that Vite's
transform cannot parse in the edge-runtime test environment. The root cause is
therefore **not** a syntax/import-cycle bug in the new code (every changed
file rollup-parses cleanly in isolation); it is the same class of
environment-bound dependency the file already mocks for `driver`,
`idGenerator`, `queue`, and `triggers`. Fixed the codebase-convention way: the
file now mocks `@/lib/mmkv`, exactly as `budgetRepository.test.ts`,
`repositorySharing.test.ts`, `loanLifecycle.test.ts`, and
`loanRepository.test.ts` already do. Pass-after: 10/10.

## 7. Validation

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | **44 errors — identical to the documented pre-existing baseline** (fixes/22 and fixes/24 list 44). The 14 type errors initially added by `loanLifecycle.test.ts` (widened `rateType` in the untyped `loanInput` helper, plain strings vs branded `UserId`/`AccountId`/`CategoryId`/`BudgetRuleId`) were fixed; the only remaining `recurringRepository` errors are the same 2 pre-existing ones, line-shifted by the new imports. |
| `npm run test` | **1130 passed, 6 failed** — the 6 are exactly the documented stable baseline (`finance.loanMath`, `transactionTime`, `useRecurringStatus` ×3, `LoanDetailScreen`), confirmed identical on a stashed baseline. 10 new/rewritten tests added (all pass). One run also surfaced the known flaky `sync.getChangesSince` test (passes on re-run) — pre-existing, unrelated. |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | not required — no `convex/` file changed |

## 8. Closing note

Strategies 15-A and 15-B are **implemented**: `loanRepository.create` rebuilds
the full legacy row graph (linked recurring, budget rule, seeded rate period,
prorated first-installment transaction, `startsNextMonth` deferral,
`firstInstallmentConsumedAt`), `recurringRepository.create` auto-links budget
rules, and the two share one `resolveOrCreateBudgetRule` helper. The two-phase
push design keeps the loan's own `recurringId` resolvable by pushing the
first-installment transaction and the loan update only after the recurring has
round-tripped — closing the doc 15 §1/§2 divergence for creation-time
side effects.

**Not started (explicitly out of scope):** 15-C (updateLoan/applyRateReview
lifecycle sync), 15-D (deleteLoan cascade), and doc 14 (server derived-data
parity). These remain the next deferred threads (see STATUS.md).
