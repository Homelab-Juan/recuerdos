# Phase 2a Fixes — Sync Engine

Phase 2a implemented exactly three of the confirmed bugs from
`../findings/01-sync-engine-findings.md`: **Finding #5** (missing local `convexId` on loan
children), **Finding #11** (tombstone collision on grant revocation), and a
**loans-only slice of Finding #4** (foreign-key remapping for loan children).
No other code was touched. Each fix is a small, independently revertable
change with a regression test that fails on the pre-fix code and passes after.

## Test Baseline (before any change)

- `npm run test`: **1382 passed, 11 failed** (the 11 are the pre-existing
  failures documented in `AGENTS.md`: `finance.dashboardQueries`,
  `finance.loans`, `LoanDetailScreen`, `useRecurringStatus`, `dashboardExclusion`,
  `transactionTime`, `finance.loanMath`).
- `npx tsc --noEmit`: **44 errors**, all in files unrelated to this task.
- `npm run lint`, `npm run check-sync`: pass.

---

## Fix 1 of 3 — Missing local `convexId` on loan children (Finding #5)

### What changed

`lib/repositories/finance/loanRepository.ts` — added `convexId: <client UUID>`
to the three loan-child insert sites, matching the pattern already used by
`accountRepository.create` (which sets `convexId: recordId` so
`SyncEngine.doPush` can find the row after a push):

| Site | Lines |
| --- | --- |
| `create()` — initial rate period | `211-221` (`ratePeriodId` extracted at `211`, `convexId: ratePeriodId` at `214`) |
| `addRatePeriod()` — manual/review rate period | `348-357` (`convexId: recordId` at `350`) |
| `createAmortizationEvent()` — amortization event | `398-411` (`convexId: recordId` at `400`) |

### Why

`SyncEngine.doPush` (`lib/sync/SyncEngine.ts:358-388`) rewrites the local
`convex_id` after a successful push with:

```sql
UPDATE <table> SET convex_id = ? WHERE convex_id = ?
-- params: [realConvexId, clientUuid]
```

Before the fix the child rows were inserted with `convexId = NULL`, so the
`WHERE convex_id = <clientUuid>` predicate matched nothing and the row kept
`convexId = NULL`. A later pull lookup by `convexId` (`SyncEngine.ts:524-529`)
also found nothing and could insert a duplicate local row. Storing the client
UUID in `convexId` at insert time (the accountRepository convention) makes the
round-trip match.

`SyncEngine.ts` was **not** changed (per task instructions); the `WHERE
convex_id = clientUuid` matching already works once the local row carries the
UUID.

### Test

New file `lib/repositories/finance/loanRepository.test.ts` (2 tests):

1. **`sets convexId = client UUID on all three child insert sites`** — runs
   `loanRepository.create`, `addRatePeriod`, `createAmortizationEvent` against a
   fake in-memory DB that captures insert rows, and asserts every child row's
   `convexId` equals its client UUID (was `undefined`/NULL before the fix).
2. **`simulated push round-trip rewrites child convexId to the server ID`** —
   after the inserts, simulates the exact `SyncEngine.doPush` SQL
   (`UPDATE <table> SET convex_id = ? WHERE convex_id = ?`) with fake server
   IDs via the fake DB's `$client.runAsync`, and asserts the queued child rows
   now carry the server ID.

Verified the tests **fail on pre-fix code** (`expected undefined to be
'test-uuid-2'`) and **pass on post-fix code**.

### Full-suite result after Fix 1

`npm run test`: **1384 passed, 11 failed** (same 11 pre-existing failures; no
regression).

### Edge cases (unsure)

- The **initial rate period created inside `create()` is not enqueued** — it is
  a purely local row and therefore never receives a real Convex `_id`; its
  `convexId` stays at the client UUID. It is still non-null, so a future pull
  upsert can match on it. Whether this row should be pushed at all is part of
  the divergent loan-lifecycle issue (original audit #35), not this fix.
- The test simulates the push SQL rather than running the real `SyncEngine`
  (no real SQLite in the `edge-runtime` test environment). The simulation is a
  literal copy of the `doPush` update statement.

---

## Fix 2 of 3 — Tombstone collision on grant revocation (Finding #11)

### What changed

1. `convex/sync/index.ts` — `recordDeletion` (`47-72`): the dedup lookup now
   includes `userId` using the new `by_record_user` index (was
   `withIndex("by_record", tableName + recordId)` only). The insert already
   stored `userId`; only the lookup/dedup was missing it.
2. `convex/schema.ts` — `sync_deletions` (`910-918`): added
   `.index("by_record_user", ["tableName", "recordId", "userId"])`. The existing
   `by_record` index is kept (still used by tests and as the older lookup path).

### Why

`revokeShareGrant` (`convex/finance/grants.ts:162-183`) calls `recordDeletion`
twice — once for the owner, once for the grantee — so both sides' local DBs
delete their copy of the revoked `share_grants` row. The tombstone pull is
user-scoped (`TABLE_SYNC_STRATEGY.sync_deletions` reads `by_user_deletedAt`).
The old dedup key `(tableName, recordId)` meant the second call found the first
call's tombstone and silently skipped its insert, so the grantee never got a
tombstone and kept a stale local row. Keying dedup by
`(tableName, recordId, userId)` gives both users their own tombstone.

### Callers audit

All four `recordDeletion` callers were reviewed and none relied on the old
global dedup:

- `convex/finance/grants.ts:177-178` — owner + grantee tombstones; the fix is
  precisely what this call site wants.
- `convex/sync/index.ts:1255` — grantee tombstone on `applyChanges`
  `share_grants` delete (distinct user from the caller).
- `convex/sync/index.ts:1265` — generic caller tombstone; per-user dedup keeps
  repeated deletes of the same record by the same user deduped.

### Test

New file `convex/tests/sync.recordDeletion.test.ts` (2 tests, `convex-test`
sandbox):

1. **`records a tombstone for BOTH the owner and the grantee on revoke`** —
   creates a grant A→B via `api.finance.grants.createShareGrant`, revokes it
   via `revokeShareGrant`, and asserts `sync_deletions` has one tombstone for A
   and one for B on that grant id (2 total). Before the fix it had only 1.
2. **`still dedupes repeated tombstones for the same user + record`** — a second
   revoke is a no-op and must not duplicate rows (still exactly 2, one per user).

Verified **fail on pre-fix code** (`expected [] to have a length of 1`, i.e. the
grantee tombstone was missing) and **pass after**.

Also re-ran the existing sync tests: `sync.applyChangesShareGrants.test.ts` (4),
`sync.watermarkCoverage.test.ts` (1) — all pass.

### Full-suite result after Fix 2

`npm run test`: **1386 passed, 11 failed** (same 11 pre-existing; no regression).

### Edge cases (unsure)

- Adding a Convex index requires the schema to be pushed to the dev/prod
  deployments (`npx convex dev` does this automatically for dev; a deploy is
  needed for prod before the `by_record_user` lookup works there). The
  in-memory `convex-test` sandbox picks the index up from `convex/schema.ts`
  directly.
- `recordDeletion` still uses `ctx: { db: any }`; no type-level enforcement of
  the index name. A typo would surface as a runtime "missing index" error,
  caught by the test suite.

---

## Fix 3 of 3 — Foreign-key remapping for loans (Finding #4, loans only)

### What changed

`convex/sync/index.ts`, `applyChanges` — the two loan-child insert cases now
resolve foreign keys through `insertIdMap` before `ctx.db.insert`, mirroring the
transaction `accountId`/`categoryId` pattern at `172-180, 229-243`:

- `finance_loan_rate_periods` insert (`852-880`): `loanId` is remapped.
- `finance_loan_amortization_events` insert (`889-940`): `loanId`,
  `principalTransactionId`, and `feeTransactionId` are remapped.

Remapping only fires when the referenced ID is a key in `insertIdMap`, i.e. the
parent was inserted **earlier in the same batch**. Unmapped IDs pass through
unchanged.

### Why

When a loan and its rate period / amortization event are pushed in the same
batch, the loan is inserted first and its client UUID enters `insertIdMap`. The
child rows still carried the old client UUID in `loanId`. Because the Convex
schema declares `loanId: v.id("finance_loans")` (`convex/schema.ts:655,668`), a
client UUID is not a valid Convex ID, so the child insert was **rejected** by
schema validation. Remapping before insert makes the child accepted and pointing
at the real parent.

### Same-batch vs cross-batch

`SyncEngine.doPush` (`lib/sync/SyncEngine.ts:267-297`) selects up to 50 pending
`sync_queue` rows per call, so a loan and its children *can* share a batch when
enqueued together. The fix handles that case. The **cross-batch case** (loan
pushed in an earlier `push()`, child pushed later) is **not** solved here: the
client UUID is gone from `insertIdMap` by then, and no persistent
client-UUID→server-ID map exists. It is left to the "Noticed but not fixed"
section. Today it is mostly latent because `useRateReviewForm` /
`useAmortizationForm` only create a child against an already-synced loan (whose
`loanId` is already the real Convex `_id`).

### `principalTransactionId` / `feeTransactionId`

Investigated per the task. `useAmortizationForm` (`domains/finance/hooks/
useAmortizationForm.ts:94-102`) never sets `principalTransactionId` or
`feeTransactionId` — the amortization events it creates carry only
`userId/loanId/dayKey/amount/type/strategy/fee`. So principal/fee transactions
are **not** commonly created in the same batch as the amortization event today.
The remap is therefore defensive: it is safe (falls back to the original value
when the ID is not in `insertIdMap`) and correct if a future flow pushes the
event and its transactions together.

### Test

New file `convex/tests/sync.loanFkRemap.test.ts` (2 tests, `convex-test`
sandbox):

1. **`remaps loanId on rate periods and amortization events inserted in the same
   batch`** — pushes, in one `applyChanges` call, a loan, two transactions, a
   rate period (`loanId = loanUuid`) and an amortization event (`loanId =
   loanUuid`, `principalTransactionId`/`feeTransactionId` = the two tx UUIDs).
   Asserts all 5 are accepted, and that the server rate period's `loanId`, the
   amortization event's `loanId`/`principalTransactionId`/`feeTransactionId` all
   equal the real Convex `_id`s from `insertIdMap`, not the client UUIDs.
2. **`rejects a rate period whose loanId is not in the batch`** — locks in the
   current (expected) boundary: a client UUID that cannot be resolved in-batch
   is rejected by Convex's ID validation rather than stored with a bogus FK,
   while a rate period referencing a real existing loan `_id` still succeeds.

Verified **fail on pre-fix code** (`expected [...] to deeply equal []`, i.e. the
children were rejected) and **pass after**.

### Full-suite result after Fix 3

`npm run test`: **1388 passed, 11 failed** (same 11 pre-existing; no regression).

### Edge cases (unsure)

- Ordering within a batch matters: the parent must be inserted before the child
  in the `changes` array for `insertIdMap` to be populated in time. The queue
  currently enqueues parents first in the loan flows, but nothing enforces this
  ordering across the whole batch. If a child ever precedes its parent in the
  array, the child is rejected (loudly) rather than silently corrupted.
- The remap does not verify that the resolved `insertIdMap` value belongs to the
  same user; the existing `payload.userId !== userId` check still applies.

---

## Final Validation

| Check | Result |
| --- | --- |
| `npm run test` (final) | **1388 passed, 11 failed** (1399 total, flake-free run) |
| `npx tsc --noEmit` | 44 errors — identical to baseline, none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | pass |

The 11 failures are the exact pre-existing set from `AGENTS.md`
(`finance.dashboardQueries`, `finance.loans`, `LoanDetailScreen`,
`useRecurringStatus`, `dashboardExclusion`, `transactionTime`,
`finance.loanMath`). A **pre-existing rotating flake** in
`convex/tests/sync.getChangesSince.test.ts` also fires under full-suite parallel
load on the **unmodified baseline** (it passes in isolation 5/5). Its assertion
is `expect(row.serverTimestamp).toBe(updatedAt)` at
`convex/tests/sync.getChangesSince.test.ts:304` — the derived `serverTimestamp`
comes from `Date.now()` in `toSyncRow`, so the test fails whenever the query
runs 1ms after the seeded `updatedAt`. This is the timestamp-derivation hazard
documented as findings #1/#7; it is **not** caused by these fixes. When the
flake fires, the count is 1387 passed / 12 failed with
`sync.getChangesSince` as the 12th.

## Summary

| Fix # | Status | Test result |
| --- | --- | --- |
| 1 — Missing local `convexId` on loan children (Finding #5) | **done** | 2 new regression tests pass (fail on pre-fix code); suite stable |
| 2 — Tombstone collision on grant revocation (Finding #11) | **done** | 2 new regression tests pass (fail on pre-fix code); suite stable |
| 3 — FK remapping for loan children (Finding #4, loans only) | **done** | 2 new regression tests pass (fail on pre-fix code); suite stable |

## Noticed but not fixed

Items found during this task that are **out of scope** and left for future work:

1. **Cross-batch client-UUID→server-ID FK mapping (Finding #4).** The remap in
   Fix 3 only resolves parents inserted earlier in the *same* `applyChanges`
   batch. If a loan (or any parent) is pushed in an earlier `push()` and a child
   referencing its client UUID is pushed later, the child is rejected. Fixing
   this needs a persistent UUID→Convex `_id` mapping (e.g. a local table updated
   by `insertIdMap`), which is a larger change. Currently latent for loans
   because `useRateReviewForm` / `useAmortizationForm` only add children to
   already-synced loans.

2. **The full Finding #4 remapping table.** The same gap applies to many other
   relationships (copied verbatim from `../findings/01-sync-engine-findings.md` so nothing
   is lost):

   | Synced table | Foreign-key or ID-bearing fields |
   |---|---|
   | `finance_accounts` | `parentAccountId` |
   | `finance_transactions` | `toAccountId`, `loanId`, `loanAmortizationEventId`, `savingId`, `recurringId`, `storeId`, `creditCardPaymentCreditAccountId`; nested `goalAllocations.ruleId` |
   | `finance_categories` | `parentIds`, `parentId` |
   | `finance_loans` | `accountId`, `recurringId`, `counterpartyId` (local schema also has `categoryId`, not in Convex loan schema) |
   | `finance_recurring` | `accountId`, `categoryId`, `loanId`, `budgetRuleId`, `creditAccountId` |
   | `finance_monthly_summaries` | aggregate arrays of account/category/loan/saving/goal/recurring IDs |
   | `finance_budget_rules` | `categoryId`, `budgetId` (authorization lookup at `:992-1004` uses the resolved ID but the insert at `:1009` writes the original), `goalId` |
   | `finance_goals` | `categoryId` |
   | `finance_loan_rate_periods` | `loanId` ✅ *fixed in this task* |
   | `finance_loan_amortization_events` | `loanId`, `principalTransactionId`, `feeTransactionId` ✅ *fixed in this task* |
   | `finance_split_items` | `transactionId`, `categoryId`, `savingId` |
   | `finance_notifications` | `loanId` |
   | `user_preferences` | `activeBudgetId` when `key` is `activeBudgetId` (only in-batch) |
   | `share_grants` | `resourceId` (user IDs are auth IDs) |
   | `fitness_exercises` | `routineId` |
   | `fitness_calendar_assignments` | `routineId` |
   | `fitness_workout_logs` | `exerciseId` |
   | `fitness_exercise_notes` | `exerciseId` |
   | `health_events` | `trackerId`, `parentEventId` |
   | `health_tracker_items` | `trackerId`, `parentId` |

3. **Initial rate period created in `loanRepository.create()` is never
   enqueued** (`loanRepository.ts:211-221`). It is inserted locally but no
   `sync_queue` row is produced for it, so other devices never receive it and
   its `convexId` never becomes a real Convex `_id`. Part of the divergent loan
   lifecycle (original audit #35). Needs a decision on whether to enqueue it.

4. **`recordDeletion` still targets a single user per call.** Other delete
   fan-out paths (e.g. the generic `applyChanges` delete at `:1264-1266`) only
   tombstone the authenticated caller, not affected grantees. The grant-revoke
   path is explicit about both sides; other shared-resource deletes may still
   leave grantees stale. Related to watermark fan-out (Finding #10), not fixed
   here.

5. **SyncEngine post-push `convex_id` update only runs when
   `$client.runAsync` is available** (`lib/sync/SyncEngine.ts:380-387`); on
   drivers without it the local `convexId` stays a UUID. Pre-existing; observed
   while tracing the Fix 1 round-trip.
