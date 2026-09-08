# Phase 2b Fixes — Sync Engine

Phase 2b implemented exactly two of the confirmed bugs from
`../findings/01-sync-engine-findings.md`: **Finding #1** (legacy Convex writes missing the
server-side `updatedAt` timestamp, plus the loan-notification watermark gap) and
**Finding #12 case 1** (local SQLite transaction writes not updating the
credit-card billing-cycle accumulation). No other code was touched. Each fix is
a small, independently revertable change with regression tests that fail on the
pre-fix code and pass after.

## Test Baseline (before any change)

- `npm run test`: **1388 passed, 11 failed** (the 11 are the pre-existing
  failures documented in `AGENTS.md`: `finance.dashboardQueries`,
  `finance.loans`, `LoanDetailScreen`, `useRecurringStatus`, `dashboardExclusion`,
  `transactionTime`, `finance.loanMath`; the intermittent
  `sync.getChangesSince` timestamp flake fires under full-suite load on the
  unmodified baseline).
- `npx tsc --noEmit`: **44 errors**, all in files unrelated to this task.
- `npm run lint`, `npm run check-sync`: pass.

---

## Fix 1 of 2 — Legacy Convex writes missing server-side `updatedAt` (Finding #1)

### What changed

The sync pull (`convex/sync/index.ts` `loadUserTableChanges`, ~1404-1491) uses
`.gte("updatedAt", since)` on an indexed field to find rows changed since the
last pull. Several old, pre-migration Convex mutation paths inserted or patched
synced tables **without** setting `updatedAt`, so those rows were invisible to
later pulls (a device that created data through one of these legacy paths would
never see that data appear on another device). This fix makes every new write
on the affected legacy paths stamp `updatedAt` with a fresh server timestamp.
The schema field stays **optional** (`v.optional(v.number())` on all affected
tables) — older production rows that still lack the field are not affected, and
the existing `migrations.ts` backfill remains the tool for those.

Added `updatedAt: Date.now()` (or reused an already-computed `now` where the
function had one, matching the `convex/finance/functions.ts` /
`cleanPayload(...Date.now())` pattern) to every `ctx.db.insert` / `ctx.db.patch`
on a synced table in the following files:

| File | Sites fixed |
| --- | --- |
| `convex/workout/routines.ts` | `createRoutine` (insert), `renameRoutine` (patch), `deleteRoutine` exercise cascade (patch), `addExercise` (insert), `updateExercise` (patch), `deleteExercise` (patch), `reorderExercises` (patch) |
| `convex/workout/calendar.ts` | `assignRoutine` (insert + reassign patch) |
| `convex/workout/workoutLogs.ts` | `logSet` (insert + patch), `upsertExerciseNote` (insert + patch) |
| `convex/shared/trackerUtils.ts` | `ensureTracker` (patch + insert), `ensureTrackerByType` (insert + init patch) |
| `convex/finance/splits.ts` | `applySplit` split-item insert, `createTransactionAndSplit` split-item insert |
| `convex/finance/loans.ts` | `createLoan` initial rate period (insert), `applyRateReview` review rate period (insert) + notification dismiss (patch), `recordAmortization` amortization event (insert) + event patch, `dismissLoanNotification` (patch), `seedRateReviewNotifications` notification inserts + overdue-flip patch |

An automated block-level check was run over the six files: **zero**
`ctx.db.insert(...)` / `ctx.db.patch(...)` calls on a synced table remain
without `updatedAt`.

### ALSO FIXED — `seedRateReviewNotifications` watermark bump for new rows

`seedRateReviewNotifications` (`convex/finance/loans.ts:1852-1990`) only added
the notification owner to `ownersToBump` when an **existing** notification
changed kind (`flipped++`). Newly inserted rows (an upcoming-review seed, or an
overdue seed with no prior row) got no watermark bump, so the reactive watch
(`sync/watermark.ts`) never fired and the client waited for the five-minute
backstop before pulling. Both new-insert branches now do
`ownersToBump.add(loan.userId)`.

### Why

Rows written without `updatedAt` are absent from the `by_*_updatedAt` range
index the pull reads. The Convex `cleanPayload` push path
(`convex/sync/index.ts:18-21`) already injects the timestamp for client-originated
writes; the legacy server paths were the remaining writers that didn't. The
notification watermark gap compounded it: even when a row did have a timestamp,
no watermark callback told a connected client to pull.

### Test

New file `convex/tests/sync.legacyUpdatedAt.test.ts` (10 tests, `convex-test`
sandbox): calls each legacy mutation and asserts the resulting document's
`updatedAt` is a fresh number (within 5 minutes of `Date.now()`), covering
routines (insert + rename + add/update/delete/reorder exercise), calendar
(insert + reassign), workout logs (logSet insert + patch, exercise-note insert +
patch), health (`saveSetup` → `ensureTracker`), splits (`createTransactionAndSplit`),
and loans (`createLoan` initial rate period, `applyRateReview` review rate
period, `recordAmortization` amortization event).

Extended `convex/tests/finance.loans.test.ts` (1 test): **`bumps the owner's
watermark when seeding a brand-new notification`** — creates a loan with an
upcoming review date, captures the user's `sync_watermarks.ts` baseline, runs
`seedRateReviewNotifications`, and asserts the watermark `ts` increased
(pre-fix: it stayed identical).

Verified all 11 tests **fail on pre-fix code** (10× `expected 'undefined' to be
'number'`; 1× watermark `ts` not greater) and **pass after**.

### Full-suite result after Fix 1

`npm run test`: **1399 passed, 11 failed** (same 11 pre-existing; no regression).

### Edge cases (unsure)

- The schema field remains optional; rows written by *old code before this
  deploy* still lack `updatedAt`. Backfilling those is the existing
  `migrations:runBackfillUpdatedAtAll` migration, out of scope here.
- `seedRateReviewNotifications` flip patch and `dismissLoanNotification` were
  found while auditing the file beyond the exact line ranges in the finding
  (`../findings/01-sync-engine-findings.md:39` listed `1942-1968`; the flip patch sits just
  after that). Both target the synced `finance_notifications` table, so both
  were fixed — a stale `dismissedAt` flip without `updatedAt` would have been
  invisible to pulls exactly like the seeded rows.
- Legacy **hard deletes** (`deleteRoutine`'s assignments/routine `ctx.db.delete`,
  `unassignDay`, empty-note delete) still do not record `sync_deletions`
  tombstones. That is Finding #6/#11 territory, not this fix (see "Noticed but
  not fixed").

---

## Fix 2 of 2 — Local credit-card cycle accumulation (Finding #12, case 1)

### What changed

`lib/repositories/finance/triggers.ts` — added a local port of the Convex-side
`applyTransactionToCreditCardCycle` (`convex/finance/cycleAccumulation.ts:190-389`):

1. **`computeCycleAccumulationOps(tx, accountType, cycles, paymentTxs, sign, txConvexId)`**
   (pure) — mirrors all four Convex branches with the same math:
   - **(a)** tx dayKey inside the genuinely current open cycle → `patch-cycle`
     `amount ± sign * amount` (only for `expense` / `initial_balance` kinds).
   - **(b)** tx dayKey inside a closed/reopened cycle (late tx) → `patch-cycle`
     (final status `"closed"`, skipping the unobservable `reopened` transient),
     `patch-tx-amount` on the auto-generated payment tx (matched by
     `recurringId = cycle.convexId` and `dayKey = cycleEndDayKey`), and
     `adjust-credit-balance` when the payment tx carries
     `creditCardPaymentCreditAccountId`.
   - **(b')** tx dayKey inside a `pending_payment` cycle (Phase D) → `patch-cycle`
     in place, defensive payment-tx patch.
   - **(c)** no known cycle contains the dayKey → `patch-tx-flag`
     `cycleAttributionStatus = "unattributed"`.
   - Self-heal: a previously-`"unattributed"` tx that moves into a known cycle
     range clears the flag (branches a/b/b').
2. **`applyTransactionToCreditCardCycles(db, operation, transaction, previousTransaction, txConvexId)`**
   — resolves the account type (credit?), loads the account's `finance_recurring`
   cycles, loads payment-tx candidates, and applies the ops. Handles insert
   (+1), delete (−1), and update (old −1 then new +1, the local equivalent of
   `applyTransactionDiffToCycles`).
3. `applyTransactionTriggers` now calls it (in addition to the existing
   `updateAccountBalance` / `updateMonthlySummary`), and gained an optional
   `txConvexId` parameter so branch (c)'s flag ops can target the just-written
   row. The 5 call sites pass it:
   `transactionRepository.create` (`recordId`), `update`/`delete`
   (`existing.convexId`), `accountRepository` initial-balance insert (`txId`)
   and delete (`tx.convexId`).

Non-credit transactions and credit accounts with **no** credit-card recurring
rows produce **no ops** at all (the guard in `computeCycleAccumulationOps` and
the `account.type !== 'credit'` / `cycles.length === 0` early-returns).

### Why

There are three independent derived-data implementations (local Drizzle
triggers, Convex trigger wrappers, and explicit Convex cycle helpers). The local
write path only maintained `finance_account_balances` and
`finance_monthly_summaries`, so a transaction created on a credit account left
the local open-cycle amount (`finance_recurring.amount` on the
`cycleStatus="open"` row) stale. This fix ports the Convex cycle math into the
local trigger so the phone's own UI reads a correct local cycle amount.

### Test

New file `lib/repositories/finance/cycleTrigger.test.ts` (16 tests):

- **9 pure `computeCycleAccumulationOps` tests** mirroring
  `convex/tests/cycleAccumulation.test.ts` scenarios — Branch (a) increment
  (amount `0 → 50` for a 50 expense in the open cycle), Branch (a) decrement
  (delete path, sign −1), non-cycle kind in an open cycle → no ops, Branch (b)
  late tx (closed cycle `200 → 250` + payment tx `200 → 250`), Branch (b)
  credit-balance adjustment, Branch (b') pending-payment (`100 → 150`), Branch
  (c) unattributed flag, self-heal flag clear, **non-credit account → no ops
  (regression guard)**, amount ≤ 0 → no ops.
- **4 wiring tests** through `applyTransactionTriggers` / a focused in-memory
  fake DB (pattern from `repositorySharing.test.ts`, extended with
  `update().set().where()` and `insert().values().onConflictDoUpdate()`): a
  credit account + open cycle, insert an expense → cycle amount `0 → 50`; delete
  reverses; **a non-credit account does not touch billing-cycle fields**
  (seeded cycle row's amount and `updatedAt` stay unchanged); and a direct call
  asserting the same `amount === 50` the Convex helper produces for identical
  inputs.
- **2 source-contract tests**: `applyTransactionTriggers` delegates to
  `applyTransactionToCreditCardCycles`; the trigger early-returns for non-credit.

Verified **15 of 16 fail on pre-fix code** (the missing exports fail at import /
call time; the single pre-fix "pass" is the non-credit regression guard, which
trivially passes when no cycle logic exists at all — the guard protects against
future regressions) and **16/16 pass after**.

### Full-suite result after Fix 2

`npm run test`: **1415 passed, 11 failed** (same 11 pre-existing; no regression).

### Edge cases (unsure)

- The local `cycleAttributionStatus` flag is derived from
  `previousTransaction.cycleAttributionStatus` (the pre-write state) rather than
  a re-read of the current doc like the Convex helper — a faithful approximation
  for the local path, since the repository already holds the pre-write row.
- Flag ops are skipped on delete (the row is already gone); only the cycle
  amount math reverses.
- The local cycle patch is **not enqueued to `sync_queue`**: like the existing
  account-balance/monthly-summary triggers, it is purely derived local state.
  Because the Convex-side cycle accumulation is not updated by `applyChanges`
  either (Finding #12 case 2), a later pull of a stale server cycle row can
  overwrite the local amount until case 2 is fixed. This fix makes the
  **originating device** correct immediately; cross-device/server correctness
  is exactly the deferred case 2.

---

## Final Validation

| Check | Result |
| --- | --- |
| `npm run test` (final) | **1415 passed, 11 failed** (1426 total; the 11 are the pre-existing set from `AGENTS.md`) |
| `npx tsc --noEmit` | 44 errors — identical to baseline, none new in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | pass |

The 11 failures are the exact pre-existing set from `AGENTS.md`
(`finance.dashboardQueries`, `finance.loans`, `LoanDetailScreen`,
`useRecurringStatus`, `dashboardExclusion`, `transactionTime`,
`finance.loanMath`). The **pre-existing rotating flake** in
`convex/tests/sync.getChangesSince.test.ts` (documented in
`02-phase2a-fixes.md`) fired once during the final runs (1414 passed / 12 failed)
and not on the adjacent runs (1415 passed / 11 failed); the flake count is the
same ±1 `getChangesSince` test regardless of these fixes.

## Summary

| Fix # | Status | Test result |
| --- | --- | --- |
| 1 — Legacy Convex writes missing `updatedAt` + notification watermark (Finding #1) | **done** | 11 new regression tests pass (fail on pre-fix code); suite stable |
| 2 — Local credit-card cycle accumulation (Finding #12, case 1) | **done** | 16 new regression tests pass (15 fail on pre-fix code); suite stable |

## Noticed but not fixed

Items found during this task that are **out of scope** and left for future work:

1. **Finding #12 case 2 — sync-applied writes don't update Convex-side cycle
   accumulation.** `convex/sync/index.ts:141-145` imports the raw generated
   `mutation`, not the custom trigger wrapper, and the transaction case at
   `:243-271` writes the row directly without calling
   `applyTransactionToCreditCardCycle`. So a transaction arriving via
   `applyChanges` does not update Convex `finance_account_balances`,
   `finance_monthly_summaries`, or the credit-cycle fields on `finance_recurring`.
   The pulling device rebuilds balances/summaries locally
   (`lib/sync/SyncEngine.ts:454-458`) but not cycle accumulation. Fixing it
   needs a change inside `convex/sync/index.ts`'s `applyChanges` transaction
   case calling the Convex cycle helper — a bigger, different kind of change
   (client SQLite code cannot update Convex docs), deliberately deferred. Until
   then, the local Fix 2 amount can be overwritten by a later pull of a stale
   server cycle row (see the Fix 2 edge cases above).

2. **Legacy hard deletes leave no tombstones.** `deleteRoutine`'s
   `ctx.db.delete` on `fitness_calendar_assignments` and the routine
   (`convex/workout/routines.ts:68-70`), `unassignDay`'s delete, and the
   empty-note delete in `upsertExerciseNote` hard-delete synced rows without
   `recordDeletion`. Other devices keep stale local rows. Related to Finding #6
   / #11, not this task.

3. **`convex/health/weight.ts:294` `ctx.db.patch(weightTrackerId, { lastEventAt: now })`**
   patches a synced `health_trackers` row without `updatedAt` (same class as
   Finding #1). `weight.ts` was not in the finding's file list, so it was left
   untouched; the tracker row still carries `updatedAt` from its `ensureTracker`
   insert. Needs a follow-up.

4. **Finding #7 (cursor race) and Finding #10 (watermark fan-out for
   grantee-originated writes)** were explicitly reserved for a future phase and
   were not touched. They surfaced only indirectly (the `sync.getChangesSince`
   flake is the #1/#7 timestamp-derivation hazard, unchanged).

5. **`trackerGoals` writes in `weight.ts` (`:255-269`)** — `trackerGoals` is a
   Convex-only legacy table with no Drizzle table, pull strategy, or upsert path
   (original audit #43); it is not synced, so no `updatedAt` concern applies,
   but it remains a dead/legacy table.
