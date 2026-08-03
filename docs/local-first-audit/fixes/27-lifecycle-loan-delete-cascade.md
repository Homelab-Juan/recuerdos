# Fix 27 — Strategy 15-D: `deleteLoan` Cascade Ported to the Local Repositories

Implements Strategy 15-D from
[`../findings/15-local-lifecycle-divergence-investigation.md`](../findings/15-local-lifecycle-divergence-investigation.md):
restore the cascade hard delete the deleted legacy `deleteLoan`
(`convex/finance/loans.ts`, git `9586728~1:1086-1140`) performed, and which was
silently lost when the mutation was deleted and the write path moved to the
local repository. This is the **final phase** of the 16 → 15 → 14 sequence:

- **`loanRepository.deleteLoan`** now reproduces the full legacy cascade locally:
  rate periods, amortization events, and notifications are hard-deleted;
  `finance_transactions.loanId` is **nullified** (the transactions survive as
  ordinary transactions, exactly as legacy did — never deleted); the linked
  recurring is deleted when `loan.recurringId` is set; then the loan itself.
  Every write goes through the local write paths (so triggers fire), and every
  enqueue is deferred so the **whole cascade lands in one push batch**
  (Fix 24/25/26 `deferPush` + single manual `push()` pattern).
- **`recurringRepository.deleteRecurring`** gained an optional
  `{ deferPush?: boolean }` so the loan cascade can batch the recurring delete.
- **`loanNotificationRepository.delete`** is new: the notification repository
  previously only supported `dismiss`; the cascade needs a hard delete.

**Not started (explicitly out of scope):** doc 14 (server derived-data parity)
remains a separate, final phase after this one. No `convex/` file changed.

Depends on [Fix 25](25-lifecycle-loan-recurring-autolink.md) (15-A/15-B): a loan
created after Fix 25 reliably has a linked recurring, a seeded rate period, and
(prorated) a first-installment transaction — real children for the cascade to
delete. Depends on [Fix 26](26-lifecycle-loan-update-ratereview.md) (15-C):
rate reviews now insert real `origin: "review"` rate periods and open
`loan_rate_review` notifications. Depends on [Fix 24](24-cross-batch-fk-map.md)
(16-A): `sync_id_map` is what lets the cascade recover a child row's original
client-UUID FK (see §2).

## 1. What was built

### 1.1 Before / after — `loanRepository.deleteLoan`

| Step | Before (local migration) | After (15-D) |
| --- | --- | --- |
| rate periods (`finance_loan_rate_periods`) | **left dangling** locally + synced as-is | queried by `loanId` and **hard-deleted** (local + enqueued delete) |
| amortization events (`finance_loan_amortization_events`) | **left dangling** locally + synced as-is | queried by `loanId` and **hard-deleted** (local + enqueued delete) |
| notifications (`finance_notifications`) | **left dangling** locally + synced as-is | queried by `(userId, loanId)` and **hard-deleted** via the new `loanNotificationRepository.delete` (local + enqueued delete) |
| `finance_transactions.loanId` | **left dangling** locally + synced as-is | **nullified** via `transactionRepository.update` (`loanId: null`), so local triggers still fire for an **update** — the transactions themselves are **not** deleted |
| linked recurring (`finance_recurring`) | **left alive** — kept generating cron payments for a deleted loan | deleted via `recurringRepository.deleteRecurring(..., { deferPush: true })` when `loan.recurringId` is set (graceful no-op if the row is missing) |
| the loan (`finance_loans`) | deleted (existing behavior) | deleted last, deferred into the same batch |
| enqueue | single immediate push | **one deferred batch + one manual `push()`** (Fix 24/25/26 pattern) |

### 1.2 New/changed repository surface

- `recurringRepository.deleteRecurring(id, opts?: { deferPush?: boolean })` —
  the only change is the optional argument threaded to `enqueueWrite`
  (backwards-compatible; existing callers unchanged).
- `loanNotificationRepository.delete(notificationId, opts?: { deferPush?: boolean })`
  — new hard-delete (the repository previously only read/dismissed). The
  cascade's notification step uses it with `deferPush: true`.

## 2. The cascade order, and why (Thread 16)

Legacy order verified directly against `git 9586728~1:1086-1140`
(`deleteLoan`): rate periods → amortization events → notifications →
transaction `loanId` nullification → recurring (if `recurringId`) → loan.
The port preserves that order, plus the Fix 24/25/26 batching discipline:

```
enqueue (all deferPush: true):
  1. finance_loan_rate_periods      DELETE × N
  2. finance_loan_amortization_events DELETE × N
  3. finance_notifications           DELETE × N        (loanNotificationRepository.delete)
  4. finance_transactions            UPDATE (loanId → null)   (transactionRepository.update)
  5. finance_recurring               DELETE (when loan.recurringId set)
  6. finance_loans                   DELETE
push()  ← single manual push lands the whole cascade in one applyChanges batch
```

Why children before parent:

- `applyChanges` processes a batch in array order, and the only thing it
  remaps is `insertIdMap` for **inserts** — none of these are inserts, so the
  ordering is not about FK remapping. It is about **interruption safety**:
  deletes are ownership-gated individually server-side, so if a batch is cut
  short (network drop, OCC conflict on a later row) the already-processed rows
  still landed. Enqueuing children first means a truncated push deletes
  children before the parent, never leaving a deleted loan with live
  rate periods / amortization events / notifications / a still-active
  recurring on the server.
- The transaction nullification (an UPDATE) is enqueued between the
  notifications and the recurring delete, matching legacy order; nulling
  `loanId` while the loan still exists server-side is the least surprising
  interleaving and keeps the update from racing the parent delete.
- The single deferred batch guarantees the whole cascade is atomic from the
  client's perspective: either every enqueue is pushed together, or (if the
  push fails) every row stays `pending` in `sync_queue` and the entire cascade
  retries together — no partial-cascade divergence.

### 2.1 Child lookup: matching the seed rate period's client UUID

A child's `loanId` column does not always hold the loan's current
`convex_id`:

- The **seed** `origin: "agreed"` rate period created inside `loanRepository.create`
  (Fix 25) carries the loan's **original client UUID** in its local `loanId`
  column. The SyncEngine push write-back rewrites only the row's *own*
  `convex_id`, not child FKs, so until the first pull corrects it, that one row
  references the client UUID while the loan row's `convex_id` holds the real
  Convex `_id`.
- Every other child (added rate periods, amortization events, recurring,
  transactions, pulled notifications) carries the real `_id` (resolved through
  `sync_id_map` at enqueue time, or pulled from the server).

`deleteLoan` therefore resolves the loan's **candidate ids** before querying
children: `[current convexId, original client UUID recovered from sync_id_map
(Strategy 16-A)]`, and matches each child table with `inArray(loanId,
candidates)`. The cascade catches every child regardless of which value its FK
currently holds. Graceful fallback: if the `sync_id_map` reverse lookup fails,
only the current id is used (the legacy `by_loanId` equivalent).

## 3. Transaction `loanId` nullification — a genuine update, never a delete

The legacy `deleteLoan` nullified `loanId` on related transactions via
`ctx.db.patch(tx._id, { loanId: undefined, updatedAt: Date.now() })` — the
transactions survived as ordinary transactions. The port reproduces this by
calling `transactionRepository.update(txId, { loanId: null }, { deferPush: true })`:

- **Local row:** the transaction's `loanId` column is set to `NULL` and the row
  is untouched in every other respect (amount/kind/account/dayKey unchanged).
- **Triggers fire for an UPDATE, not a delete** (`applyTransactionTriggers` is
  called with `operation: 'update'`). Because amount/kind/account are
  unchanged, the balance delta and credit-cycle accumulation deltas are zero —
  the nullification moves no money. The one observable local effect is that the
  transaction's amount leaves the deleted loan's `loanPayments` bucket in
  `finance_monthly_summaries` (the reverse-old/apply-new diff), which cleans up
  the now-deleted loan's summary entry — consistent with the local write path's
  contract.
- The transaction **row is never deleted**; it remains a normal transaction.

### 3.1 Documented limitation: clearing `loanId` through the sync payload

Clearing an optional field through `applyChanges` is not expressible today:
`enqueueWrite` `JSON.stringify`s the payload, and the server's `cleanPayload`
strips `null` values, so a `loanId: null` in the pushed update is dropped and
the server transaction keeps its prior `loanId` until a pull delivers a
different value. This is the same, already-documented class of limitation Fix 26
§3 described for `nextReviewDate`. Consequence here: the server replica's
transaction can retain a `loanId` pointing at the (now deleted) loan, and a
later pull can restore that value locally. The local device is correct until
that pull. This is a residual of the general "clear an optional field via
sync" gap, not specific to the cascade, and resolving it belongs with the
server-side expressibility work (doc 14 territory), which is explicitly out of
scope for this phase.

## 4. Graceful skip for each optional piece

Every cascade step no-ops silently when there is nothing to act on — no throw,
no error, empty results are not treated as failures:

| Missing piece | Behavior |
| --- | --- |
| no linked recurring (`loan.recurringId` unset) | recurring step skipped; every other step still runs (pre-Fix-25 loans) |
| `recurringId` set but no local recurring row | existence-checked first; skipped without throwing |
| no rate periods | `inArray` returns `[]`; loop no-ops |
| no amortization events | `inArray` returns `[]`; loop no-ops |
| no notifications | query returns `[]`; loop no-ops |
| no linked transactions | query returns `[]`; nullification loop no-ops |

The loan delete itself still throws `Loan not found` when the id is unknown
(existing contract, unchanged).

## 5. UI confirmation flow — no assumption of the old semantics

The only delete entry point is `LoanFormModal`'s destructive action
(`domains/finance/components/forms/LoanFormModal.tsx:341-360`): a `showConfirm`
sheet calls `useLoanForm.handleDelete` → `loanRepository.deleteLoan`, awaits the
result, then `resetForm()` + `onClose()`. It performs **no optimistic UI** and
references no recurring/rate-period/notification rows, so it does not assume the
old loan-only delete semantics anywhere. No UI change was needed; the cascade is
fully transparent to the callers (including the LoanDetailScreen, which reads
via `loanRepository.getDetail` and simply renders the empty state once the loan
is gone).

## 6. Testing (fail-before / pass-after)

### 6.1 New contract suite: `lib/repositories/finance/loanLifecycleDelete.test.ts` (4 tests)

Reuses the Fix 24/25/26 mock harness (in-memory Drizzle-like fake driver with
shared stores, mocked `driver`/`queue`/`idGenerator`/`triggers`/
`writeCounter`/`drizzle-orm`/`mmkv`, synthetic table registration, and a fake
`SyncEngine.push()` that groups null-batch entries into numbered batches and
applies the `convex_id` rewrite + `sync_id_map` write-back).

**Fail-before:** with the phase's three source changes stashed, **4/4 tests
fail** — only the loan row is deleted; rate periods, amortization events,
notifications, the recurring, and the transaction `loanId` all remain.
**Pass-after: 4/4.**

| Test | Asserts |
| --- | --- |
| full cascade in one push batch | a post-Fix-25 prorated loan (recurring + seed rate period + first-installment tx) plus a review rate period, an amortization event, and an open notification: loan, both rate periods, amortization event, notification, and recurring all deleted; the transaction survives with `loanId` null and unchanged amount; the whole cascade lands in exactly **one** deferred push batch (`[rp, rp, amort, notif, tx-update, recurring, loan]`, all `deferPush`, children before parent); also proves the seed rate period is matched by its original **client UUID** (`auto-0`) while the review rate period is matched by the real id |
| no linked recurring | pre-Fix-25 orphan loan with no `recurringId` plus rate period/amortization/notification/transaction: delete succeeds, children cascade + tx `loanId` nulled, **no recurring delete enqueued** (graceful skip), no error |
| empty optional steps | loan + recurring with no rate periods / amortization events / notifications / transactions: delete succeeds, only `[recurring, loan]` deletes enqueued, each empty step no-ops |
| nullification is a genuine update | `applyTransactionTriggers` fired exactly once with `operation: 'update'` and **zero** `delete` calls; the transaction still exists with `loanId` null and the unchanged amount |

### 6.2 Existing suites pass unchanged

`loanLifecycle.test.ts` (8), `loanLifecycleUpdate.test.ts` (11),
`loanRepository.test.ts` (2), and `syncIdMap.test.ts` (10) all pass unchanged —
this phase extends, not replaces, those paths. `addRatePeriod`/`createAmortizationEvent`
are untouched, so their existing callers are unaffected.

## 7. Validation

| Check | Result |
| --- | --- |
| `npm run test` | **1145 passed, 6 failed** — the 6 are exactly the documented stable baseline (`finance.loanMath` walker, `transactionTime`, `useRecurringStatus` ×3, `LoanDetailScreen`), identical to Fix 26's baseline. 4 new contract tests added (all pass). |
| `npx tsc --noEmit` | **44 errors — identical to the documented pre-existing baseline** (fixes/22/24/25/26 list 44). No new errors in any touched file (the 2 `recurringRepository` errors are the same pre-existing ones). |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | not required — no `convex/` file changed |

## 8. Closing note

Strategy 15-D is **implemented**: `loanRepository.deleteLoan` reproduces the
legacy cascade — rate periods, amortization events, and notifications are
hard-deleted; related `finance_transactions.loanId` is nullified via the
transaction write path (triggers fire for an update, never a delete); the linked
recurring is deleted; and the loan goes last — all in one deferred push batch
with children before parent, with graceful no-ops for every optional piece.
Together with Fix 25 (15-A/15-B) and Fix 26 (15-C), **Thread 15 (local
lifecycle divergence) is now fully closed**. Doc 14 (server derived-data
parity) remains the final, separate phase.

**Out of scope, documented residuals:** the server-side "clear an optional
field via sync" expressibility gap (§3.1) and, more broadly, server derived-data
parity (doc 14).
