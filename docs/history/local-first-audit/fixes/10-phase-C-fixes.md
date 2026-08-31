# Phase C Fixes — Sync Insert Cycle Accumulation

Phase C implements **Finding #12, case 2** (sync-applied transaction inserts
bypass the Convex credit-card billing-cycle accumulation). A transaction
arriving at Convex through `applyChanges` is inserted directly and previously
did not update the server's `finance_recurring` billing-cycle amount, so the
ledger row was accepted while the cycle's denormalized running total remained
stale. This phase reuses the existing helper
`applyTransactionToCreditCardCycle` with sign `+1` immediately after an
accepted `finance_transactions` insert, per strategy 12-A (insert-only) in
`../plans/phase-C-cycle-accumulation-plan.md`.

**Phase B status note (per the task):** Phase B is marked **implemented**
in `../plans/README.md` (status cell: "implemented — see 09-phase-B-fixes.md"),
so no silent assumption was made. Phase C is independent at the code level as
the plan states, so it proceeded normally.

The production change is entirely in `convex/sync/index.ts` (`applyChanges`,
the `finance_transactions` insert branch) plus the new test file. No schema,
index, migration, helper math, repository, provider, domain hook, or UI file
changed.

## The bug being fixed

When a client pushes a `finance_transactions` insert through `applyChanges`
(either an owned write or a grantee write on a shared credit account), the
insert branch resolved FKs, authorized the write, and inserted the row via
`ctx.db.insert` — but never called
`applyTransactionToCreditCardCycle`. The local SQLite path (Phase 2b,
`lib/repositories/finance/triggers.ts`) accumulates the open credit cycle on
device, but the Convex replica's `finance_recurring` cycle amount stayed behind
the real ledger. A later pull of the cycle row would show a stale total, and
any server-side close/reopen math (or a second device pulling the cycle) would
operate on the wrong number.

## What changed

`convex/sync/index.ts` only. Two edits inside `applyChanges` plus one module
import:

| Change | Location | Detail |
| --- | --- | --- |
| Helper import | import block (`../finance/cycleAccumulation`) | Named import of `applyTransactionToCreditCardCycle`, added next to the existing `bumpWatermarksForResource` import. No Drizzle function from `lib/repositories/finance/triggers.ts` was imported (repositories and Convex runtime code stay separate; the local function accepts a different DB type). |
| Helper call | `finance_transactions` insert branch, immediately after `ctx.db.insert` | `await applyTransactionToCreditCardCycle(ctx, { _id: insertIdMap[recordId] as Id<"finance_transactions">, accountId: realAccountId as Id<"finance_accounts">, amount: payload.amount, kind: payload.kind, dayKey: payload.dayKey, occurredAt: payload.occurredAt, userId: payload.userId, cycleAttributionStatus: payload.cycleAttributionStatus }, +1)`. Uses the **actual Convex transaction ID** returned by `ctx.db.insert` (stored in `insertIdMap[recordId]`) and the **resolved account ID** `realAccountId` (which already reflects same-batch `insertIdMap` remapping), never the client UUID. |

The helper itself reads the inserted transaction back by `_id`, verifies the
account is `type: "credit"`, finds the applicable cycle, and applies branch
(a) open-cycle patch, (b) closed-cycle reopen, (b') pending-payment patch, or
(c) `cycleAttributionStatus="unattributed"` flag — all unchanged
(`convex/finance/cycleAccumulation.ts:190-370`). The call runs inside the same
`applyChanges` mutation transaction, so Convex atomicity rolls back the insert
if the helper throws.

### Deliberately unchanged (Step 3 review)

1. `insertIdMap[recordId]` is still assigned on the insert and returned to the
   client in the final `{ accepted, rejected, insertIdMap }` response.
2. The transaction is still added to `accepted` after the switch
   (`accepted.push(recordId)`).
3. The final authenticated-caller watermark bump and the `share_grants`
   `granteeWatermarkIds` loop are untouched.
4. No call to `applyTransactionToSummaries`, `finance_account_balances`, or
   the custom trigger wrapper (`convex/finance/functions.ts`) was added. The
   raw sync path remains raw except for this explicit insert cycle-helper call.
5. The `finance_transactions` update and delete branches are byte-identical
   to before (no old-document capture, no `applyTransactionDiffToCycles`).

## Test evidence

New file `convex/tests/sync.transactionCycleAccumulation.test.ts` (3 tests).
It uses the standard `convexTest` / `import.meta.glob` pattern and reuses the
setup shape from `convex/tests/cycleAccumulation.test.ts` (credit account with
`type: "credit"` plus `parentAccountId`, `paymentDay`, `resetDay`,
`closingTime`, `timezone`; billing-cycle `finance_recurring` row with
`kind: "billing_cycle"`, `frequency`, `dayOfMonth`, `hour`, `isActive`,
`cycleLocale`), but drives the transaction through
`api.sync.index.applyChanges` — never the legacy `createTransaction` mutation.

| Test | Assertion |
| --- | --- |
| 1. **Open-cycle sync insert accumulates (+50 on a 100 cycle)** | `userA` owns a checking account, a `type: "credit"` account, a category, and an open billing cycle `[2026-08-01, 2026-08-31)` with `amount = 100`. `applyChanges` as A accepts one `finance_transactions` insert on the credit account (`amount = 50`, `kind = "expense"`, `dayKey = "2026-08-10"`). `accepted = ["sync-credit-tx-1"]`, `rejected = []`. Exactly one transaction is stored with the correct account/amount/kind/dayKey/user. The cycle `_id` is unchanged, `amount = 150`, `cycleStatus = "open"`. |
| 2. **Non-credit sync insert is a no-op for cycles** | The same setup seeds a billing cycle (amount `100`) on a separate credit account; a `finance_transactions` expense is pushed on the **checking** account. The transaction is stored and accepted; the credit cycle remains `amount = 100` and `cycleStatus = "open"`. Guards that non-credit transactions are intentionally unaffected (the helper early-returns on `account.type !== "credit"`). |
| 3. **Transaction outside the cycle is accepted and flagged unattributed** | A credit account with the open cycle `[2026-08-01, 2026-08-31)`, `amount = 100`. A sync insert with `dayKey = "2026-09-15"` (outside the range), `amount = 25`, `kind = "expense"`. The transaction is accepted, the cycle remains `100`, and the stored transaction has `cycleAttributionStatus = "unattributed"`. Exercises the helper's branch (c) through the sync path. |

Test 2 is a **regression guard** that passes both before and after the fix
(the chosen strategy deliberately leaves non-credit transactions untouched, so
"no-op" is the correct invariant). Tests 1 and 3 are **positive tests** that
exercise the new behavior.

### Fail-before / pass-after evidence

Each new positive regression test was run against the **pre-fix**
implementation (before the helper import/call) and recorded failing for the
intended reason, then run against the fixed implementation and recorded
passing:

| Test | Pre-fix result | Pre-fix failure reason | Post-fix |
| --- | --- | --- | --- |
| 1. Open-cycle sync insert accumulates | **FAIL** | `expected 100 to be 150` — the stored cycle stayed at its seeded `100` because `applyChanges` inserted the row without calling the cycle helper | **PASS** (accepted, cycle `amount = 150`, `cycleStatus = "open"`, single transaction, cycle `_id` unchanged) |
| 2. Non-credit sync insert is a no-op | **PASS** | (guard — passes both ways; the invariant is "cycles untouched for non-credit accounts", which pre-fix code trivially satisfied) | **PASS** (unchanged; guards future regressions) |
| 3. Outside-cycle insert flagged unattributed | **FAIL** | `expected undefined to be 'unattributed'` — pre-fix code never set `cycleAttributionStatus`, so the stored transaction had no flag | **PASS** (accepted, cycle remains `100`, stored tx has `cycleAttributionStatus = "unattributed"`) |

### Targeted existing tests (re-run after each implementation step)

`convex/tests/sync.applyChanges.test.ts`,
`convex/tests/sync.financeLoansRecurringRulesFkRemap.test.ts`,
`convex/tests/sync.getChangesSince.test.ts`, `convex/tests/cycleAccumulation.test.ts`,
and `convex/tests/cycleClose.test.ts`:

- **Baseline (clean HEAD, before any change):** 66/66 pass across the five
  files.
- **After the new test file (pre-fix):** 66/66 still pass; the new file failed
  2/3 for the intended reasons above (fail-before evidence captured).
- **After Step 1 (import):** no behavior change by construction; codegen green.
- **After Step 2 (helper call):** new file 3/3 pass; the five related files
  all green on re-run (69/69). One run showed the documented
  `sync.getChangesSince` off-by-one-ms flake on a single test
  (`derives serverTimestamp from the row's own updatedAt`); the file passed
  5/5 on immediate re-run and matches the flake documented in every prior
  phase doc — unrelated to this change.
- **Existing legacy cycle behavior:** `convex/tests/cycleAccumulation.test.ts`
  (open, closed, pending-payment, self-heal, non-credit cases) and
  `convex/tests/cycleClose.test.ts` remain green (16/16 and 17/17). No
  fixtures were duplicated or altered to test the sync path.

## Final Validation

| Check | Result |
| --- | --- |
| `git diff --check` | clean; only the two intended Phase C files changed (`convex/sync/index.ts`, `convex/tests/sync.transactionCycleAccumulation.test.ts`) |
| New focused test file | **3/3 pass** after fix; positive tests (1, 3) **fail on pre-fix** for the intended reasons; guard (2) passes both ways |
| Existing related sync + cycle tests | 66/66 baseline; 69/69 after fix (all green, known `getChangesSince` flake passes on re-run) |
| `npx convex codegen` | pass after the Convex source edit (required by repo rules; types regenerated) |
| `npm run test` (full suite) | **1461 passed, 11 failed** (1472 total, +3 new tests) |
| `npx tsc --noEmit` | 44 errors — identical to the documented baseline, none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass |

The 11 failures are the exact pre-existing set from `AGENTS.md` and every
prior phase doc: `dashboardExclusion` (1), `finance.dashboardQueries` (2),
`finance.loanMath` (1), `finance.loans` (2), `transactionTime` (1),
`LoanDetailScreen` (1), `useRecurringStatus` (3). No new or rotating flake
fired in the final full-suite run.

## Noticed but not fixed

From the plan's **Explicit Boundaries** (out of scope for Phase C):

1. **Update/delete parity is deferred.** `finance_transactions` update and
   delete branches in `applyChanges` still do not call the cycle helper. That
   requires old-document capture plus `applyTransactionDiffToCycles`
   (`convex/finance/cycleAccumulation.ts:382-389`); it is a later phase. A
   synced insert on a credit account now accumulates correctly, but a synced
   update (amount/dayKey move) or delete on a credit account still leaves the
   server cycle stale until the next push/pull corrects it elsewhere.
2. **Server balance and monthly-summary triggers remain a raw-sync gap.** The
   sync path is still raw except for this explicit insert cycle-helper call:
   no `applyTransactionToSummaries` (`finance_monthly_summaries`) and no
   `finance_account_balances` maintenance for sync-applied writes. The custom
   trigger wrapper in `convex/finance/functions.ts` is not applied to raw sync
   writes. The original finding identified account balances and monthly
   summaries as gaps alongside the cycle field; only the cycle field is fixed
   in Strategy 12-A insert-only.
3. **Historical cycle repair is not performed.** This fixes future accepted
   sync inserts only. Pre-existing stale `finance_recurring` amounts (already
   out of sync with the ledger) are not rebuilt or repaired; a separate
   migration/repair strategy would be needed.
4. **Non-credit transactions are intentionally unaffected.** The helper
   early-returns for `account.type !== "credit"`, so synced inserts on
   checking/savings/investment accounts never touch cycles (guarded by test 2).
   Note the helper also returns for non-expense/non-initial-balance kinds and
   for `amount <= 0`.
5. **Same-batch fresh-account remapping is not exercised by the new tests.**
   The positive tests use real seeded account IDs. A cycle needs a real credit
   account ID, and forcing a cycle and a fresh credit account into one
   `applyChanges` batch is not required by the insert-only fix. Existing
   Phase 2e FK tests remain the coverage for same-batch account remapping.
6. **No change to #7 cursor safety, #10 fan-out for other tables, FK
   remapping for other tables, shared child loading, or any non-transaction
   table.** The helper's `bumpWatermark(tx.userId)` may also fire an extra
   watermark bump for the authenticated caller beyond the existing final caller
   bump; `bumpWatermark` is idempotent/monotonic, so this is harmless.
7. **No schema/index/migration change and no client wire-protocol change.**
   Existing clients remain compatible; the `applyChanges` response shape
   (`{ accepted, rejected, insertIdMap }`) is unchanged.

## Rollout

- Server-only production change in `convex/sync/index.ts` plus Convex tests.
  No schema change, new table, migration, or new index is required; the helper
  uses existing indexes (`by_creditAccountId_cycleStatus`,
  `by_creditAccountId_cycleStartDayKey`, `by_recurringId_dayKey`) unchanged.
- Run `npx convex codegen` after the Convex source edit (done); a normal
  Convex deployment is sufficient. `npx convex dev` auto-deploys the change.
- Existing clients pushing through the server receive the improved cycle
  accumulation once the server is deployed; old clients need no update.
- Cost: for each accepted credit-account transaction insert, the helper adds a
  read of the account, the inserted transaction, and the applicable cycle
  (`findOpenCycle`, plus up to two extra cycle lookups only when the open
  cycle does not contain the dayKey), plus one cycle patch (and possibly one
  payment-tx patch for late/reopen branches) and one watermark write, inside
  the existing `applyChanges` transaction. Expected per the plan; no unbounded
  global scan was introduced. Non-credit inserts pay the single early-return
  account read.
