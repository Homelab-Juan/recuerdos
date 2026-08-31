# Fix 28 — Doc 14: Server Trigger Parity for Sync-Applied Transaction Writes

The **final phase** of the 16 → 15 → 14 sequence. Closes doc 13 items 7
(update/delete cycle-accumulation parity) and 8 (server balance + monthly-summary
maintenance for sync-applied writes) from
[`../findings/13-consolidated-debt-status.md`](../findings/13-consolidated-debt-status.md).

Phase C ([`10-phase-C-fixes.md`](10-phase-C-fixes.md)) closed the **insert** side
of the credit-cycle gap and deliberately left update/delete + balance/summary
raw. This fix makes `applyChanges`'s `finance_transactions` branches maintain the
three server-side derived stores exactly like the direct Convex mutations do:

1. **Credit-cycle accumulation** — `finance_credit_cycles.amount`
   (`applyTransactionToCreditCardCycle` / `applyTransactionDiffToCycles`).
2. **Account balances** — `finance_account_balances` (`movementForAccount` diffs).
3. **Monthly summaries** — `finance_monthly_summaries` (+ `loan.totalPaid` /
   `saving.totalSaved`) via `applyTransactionToSummaries`.

The reference implementation (correct, existing behavior — **not modified**) is
`createTransaction` / `updateTransaction` / `deleteTransaction`
(`convex/finance/createTransaction.ts`, `convex/finance/updateTransaction.ts`),
whose writes flow through the custom Convex trigger in
`convex/finance/functions.ts`. `applyChanges` writes with raw `ctx.db`, so that
trigger never fires for sync-applied writes — this fix reproduces its effect
inline.

## 1. What was ported

New module `convex/sync/transactionMaintenance.ts` exports
`maintainTransactionWrite(ctx, operation, oldDoc, newDoc)`, which for each
operation calls:

- **cycle**: `applyTransactionToCreditCardCycle(ctx, tx, ±1)` (insert `+1`,
  delete `-1`) or `applyTransactionDiffToCycles(ctx, oldTx, newTx)` (update) —
  the exact helpers the direct mutations call.
- **balance + summary**: `maintainTransactionDerivedData(ctx, oldDoc, newDoc)`,
  a faithful port of the trigger's body in `convex/finance/functions.ts`
  (same `movementForAccount` per-affected-account diff, same
  `applyTransactionToSummaries` call with the same `accountTypeMap`).

`convex/sync/index.ts` now calls `maintainTransactionWrite` in the three
`finance_transactions` branches.

### 1.1 Before / after matrix (branch × store)

| Branch | Store | Before (pre-28) | After (28) |
| --- | --- | --- | --- |
| **insert** | cycle | ✅ Phase C (`+1`) | ✅ unchanged (now via `maintainTransactionWrite`) |
| **insert** | `finance_account_balances` | ❌ never | ✅ `maintainTransactionDerivedData(undefined, newDoc)` |
| **insert** | `finance_monthly_summaries` | ❌ never | ✅ `maintainTransactionDerivedData(undefined, newDoc)` |
| **update** | cycle | ❌ raw | ✅ `applyTransactionDiffToCycles(oldTx, newTx)` (reverse-old / apply-new) |
| **update** | `finance_account_balances` | ❌ never | ✅ movement diff across every affected account |
| **update** | `finance_monthly_summaries` | ❌ never | ✅ `applyTransactionToSummaries(oldDoc, newDoc)` |
| **delete** | cycle | ❌ raw | ✅ `applyTransactionToCreditCardCycle(oldTx, -1)` |
| **delete** | `finance_account_balances` | ❌ never | ✅ movement reversed |
| **delete** | `finance_monthly_summaries` | ❌ never | ✅ `applyTransactionToSummaries(oldDoc, undefined)` |

## 2. Old-doc capture mechanism (the diff inputs)

The direct-mutation trigger receives `oldDoc` and `newDoc` from the Convex
change stream. `applyChanges` captures them itself:

| Branch | oldDoc | newDoc |
| --- | --- | --- |
| **insert** | `undefined` | re-read of the row just inserted (`insertIdMap[recordId]`) — the canonical stored doc (resolved `accountId`, cleaned payload) |
| **update** | the pre-patch doc (already fetched for the ownership check) | `{ ...doc, ...cleanPayload(payload, Date.now()) }` — the exact post-patch state (nulls already stripped by `cleanPayload`) |
| **delete** | the pre-delete doc (already fetched for the ownership check) | `undefined` |

The cycle side uses `toCycleAttributionTx(doc)` (same `_id` both sides, per the
`applyTransactionDiffToCycles` contract). The update branch patches **before**
running the maintenance, exactly like `updateTransaction` (patch, then
reverse-old/apply-new; a failure rolls back everything — Convex mutations are
atomic).

## 3. How each enumerated update case is handled

All cases fall out of the same reverse-old (`-1`) / apply-new (`+1`) machinery —
no special-casing:

| Case | Cycle | Balance | Summary |
| --- | --- | --- | --- |
| **amount change** (50 → 80) | old side reverses 50, new side applies 80 | `movementForAccount` after − before (−80 vs −50 → −30 delta) | net diff applied (expense 50 → 80) |
| **account change**, same kind/amount (A → B) | old side reverses A's contribution, new side applies B's | A corrected to 0, B receives the movement | monthKey/creditExpense re-attributed if the accounts differ |
| **non-credit → credit** | old side early-returns (A not credit), new side accumulates | A → 0, credit → movement | `creditExpense` starts |
| **credit → non-credit** | old side reverses, new side early-returns (B not credit) | credit → 0, B → movement | `creditExpense` stops |
| **dayKey move across cycles** | each side hits its own cycle branch (a/b/b′/c) | unaffected (dayKey not a balance input) | both months updated (subtract old / add new) |

This mirrors the `applyTransactionDiffToCycles` doc comment: the helper is a
no-op for non-credit accounts, so credit↔non-credit transitions start/stop
accumulation for free.

## 4. Fix 27 `loanId: null` regression guard

The Fix 27 delete-cascade nullifies `loanId` on related transactions via
`transactionRepository.update(txId, { loanId: null })` — a genuine **update**
whose amount/kind/account/dayKey are unchanged. Fix 27 §3.1 documented that
`cleanPayload` strips `null`, so the server-side effective patch is only
`updatedAt`. Because the update-branch `newDoc` is built from the
null-stripped payload, `newDoc` equals `oldDoc` on every trigger-relevant field
(`loanId` stays set server-side), so:

- cycle diff = zero (reverse old, re-apply identical new),
- balance diff = zero,
- summary diff = zero (including `loanPayments` / `loan.totalPaid`).

Test 8 is the regression guard: a sync update of `{ loanId: null }` on a
credit transaction with a live cycle contribution, balance, summary entry, and
`loan.totalPaid` leaves **all** of them unchanged. It is a **guard** — it passes
both before and after this fix (pre-28 the update branch touched none of the
stores, which also happens to be the correct outcome for a no-op-effective
patch).

### 4.1 Documented residual: `cleanPayload` null-stripping

Clearing an optional field through `applyChanges` is still not expressible:
`enqueueWrite` `JSON.stringify`s the payload and `cleanPayload` drops `null`
values, so a `loanId: null` (or any `field: null`) in a pushed update cannot
reach the server doc. This is the same already-documented class of limitation
as Fix 26 §3 (`nextReviewDate`) and Fix 27 §3.1. **Fixing it requires a
payload-shape / wire-protocol change beyond this task's scope** (it is a
general "clear an optional field via sync" expressibility problem, not specific
to the cascade), so it remains a documented residual rather than being worked
around here. The local device is correct until a pull restores the old value.

## 5. Additional noted edge (parity, not a regression)

Deleting a **credit** transaction whose `dayKey` is outside every known cycle
(an "unattributed" tx) hits the cycle helper's Branch (c) on the `-1` side,
which tries to patch `cycleAttributionStatus` on the just-deleted doc. Convex
throws on `ctx.db.patch` after a same-transaction `ctx.db.delete` (verified
empirically), so the delete fails loudly and the sync change is rejected. This
is **byte-identical to the reference `deleteTransaction`** (it calls the helper
after the delete, with the same branch-(c) consequence) — i.e. faithful parity
with the direct mutation, not a new divergence. The local trigger port
(`lib/repositories/finance/triggers.ts`) deliberately drops flag ops on delete;
the Convex reference does not. Fixing the reference helper is out of scope for
a parity phase; historical cycle repair (doc 13 item 9) remains deliberately
deferred.

## 6. Testing (fail-before / pass-after)

### 6.1 New suite: `convex/tests/sync.transactionTriggerParity.test.ts` (8 tests)

Uses the standard `convexTest` / `import.meta.glob` pattern and the Phase C
setup shape (credit account + `finance_recurring` billing cycle), driving every
write through `api.sync.index.applyChanges`.

**Fail-before:** run against the pre-fix implementation, **8/8 fail** for the
intended reasons — the insert branch produced no `finance_account_balances` row
and no `finance_monthly_summaries` row (`expected -50 to be 0` / summary
`undefined`), the update branch left cycle `amount` unchanged, and the delete
branch left cycle/balance/summary stale.

| Test | Asserts (post-fix) |
| --- | --- |
| 1. Insert on credit account | cycle 100 → 150; balance −50; summary expense/creditExpense 50, netBalance −50 |
| 2. Update amount 50 → 80 | cycle 150 → 180; balance −50 → −80; summary expense/creditExpense 80 |
| 3. Update account non-credit → credit | cycle stays 100 then → 140; checking balance −40 → 0; credit → −40; creditExpense 0 → 40 |
| 4. Update account credit → non-credit | cycle 130 → 100; credit balance −30 → 0; checking → −30; creditExpense 30 → 0 |
| 5. Update account to a different non-credit account | checking A −30 → 0; checking B 0 → −30; cycle untouched |
| 6. Delete a credit tx | cycle 150 → 100; balance −50 → 0; summary expense/creditExpense 50 → 0 |
| 7. Delete a non-credit tx | balance −30 → 0; summary expense → 0; cycle untouched (no cycle call) |
| 8. **Fix 27 guard**: sync update `{ loanId: null }` | cycle/balance/summary/loanPayments/`loan.totalPaid` all unchanged |

**Pass-after:** 8/8 pass.

### 6.2 Existing suites

- `convex/tests/sync.transactionCycleAccumulation.test.ts` (Phase C, 3/3) —
  unchanged and green; the insert cycle behavior is preserved (the insert
  branch still calls `applyTransactionToCreditCardCycle(ctx, tx, +1)`, now via
  `maintainTransactionWrite`).
- `convex/tests/cycleAccumulation.test.ts` (16) and `cycleClose.test.ts` (17) —
  green, the reference helpers are untouched.
- `convex/tests/sync.watermarkCoverage.test.ts` — **updated**: its
  server-write-only assertion checked `finance_monthly_summaries` was globally
  empty, but the loop's earlier `finance_transactions` iteration now
  legitimately writes a summary row (the intended behavior change). The
  assertion is now a **delta** (this specific rejected push must not add rows).
  Intent unchanged — Finding #3 / Phase 2d rejection still fully covered.

## 7. Validation

| Check | Result |
| --- | --- |
| `npx convex codegen` | pass — regenerated `convex/_generated/api.d.ts` to include the new `sync/transactionMaintenance` module (expected; this is the first phase in the sequence requiring it). No drift. |
| `npm run test` (full suite) | **1153 passed, 6 failed** — the 6 are exactly the Fix 27 documented stable baseline (`finance.loanMath` walker, `transactionTime`, `useRecurringStatus` ×3, `LoanDetailScreen`); 1153 = 1145 baseline + 8 new tests. One run showed the documented `transactionTime` scheduling-race flake (7 failures); re-run returns to 6. |
| `npx tsc --noEmit` | **44 errors — identical to the documented pre-existing baseline**, none in touched files (`sync/index.ts`, `transactionMaintenance.ts`, the test files). |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass (no `_creationTime` timeField tables) |

## 8. Closing note

Doc 14 is **implemented**: `applyChanges`'s `finance_transactions` insert,
update, and delete branches now maintain the server's credit-cycle accumulation,
`finance_account_balances`, and `finance_monthly_summaries` identically to the
direct Convex mutations — including the reverse-old/apply-new diff on updates
and the pure reversal on deletes. This closes doc 13 items 7 and 8, making
**Thread 1 (server derived-data parity) fully closed** and completing the
16 → 15 → 14 sequence.

**Out of scope, documented residuals:** the `cleanPayload` null-stripping gap
(§4.1, a general wire-protocol question), the delete-of-unattributed-credit-tx
Branch-(c) edge (§5, parity with the reference), and doc 13 item 9 (historical
cycle repair — explicitly deferred).
