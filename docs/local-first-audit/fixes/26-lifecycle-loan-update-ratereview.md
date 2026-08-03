# Fix 26 — Strategy 15-C: `updateLoan` / `applyRateReview` Lifecycle Ported to the Local Repositories

Implements Strategy 15-C from
[`../findings/15-local-lifecycle-divergence-investigation.md`](../findings/15-local-lifecycle-divergence-investigation.md):
restore the engine-recompute and side-effect graph the deleted legacy
`updateLoan` (`convex/finance/loans.ts`, git `9586728~1:764-1082`) and
`applyRateReview` (`9586728~1:1473-1556`) produced, and which was silently lost
when those mutations were deleted and the write path moved to the local
repositories:

- `loanRepository.update` now recomputes `currentInstallment` /
  `firstInstallment` / `firstInstallmentDayKey` when an engine-affecting field
  changes, recomputes `nextReviewDate` for mixed loans, reconciles the prorated
  first-installment transaction, propagates `accountId`/`categoryId` to the
  linked recurring, and patches the recurring's `amount` + `dayOfMonth`.
- A new `loanRepository.applyRateReview` method ports the legacy rate-review
  lifecycle: validations, new-installment computation, `origin: "review"`
  rate-period insert, loan patch (`currentInstallment` / `lastReviewedAt` /
  `nextReviewDate`), linked-recurring `amount` patch, and dismissal of open
  `loan_rate_review` notifications.
- `useRateReviewForm.handleSubmit` now calls `applyRateReview` and wires the
  previously-dead `nextReviewDate` form field through as `newNextReviewDate`
  (legacy client behavior).

**Not started (explicitly out of scope):** 15-D (deleteLoan cascade) and doc 14
(server derived-data parity) remain future phases per the task scope.

Depends on [Fix 25](25-lifecycle-loan-recurring-autolink.md) (15-A/15-B): the
linked recurring now reliably exists for loans created after Fix 25, so the
"patch the linked recurring" steps of 15-C have something to patch. For
pre-existing loans without a linked recurring, the recurring-sync steps are
skipped gracefully (see §4).

## 1. What was built

### 1.1 `loanRepository.update` — full legacy `updateLoan` port

Before (this phase):

| Step | Before (local migration) | After (15-C) |
| --- | --- | --- |
| engine-affecting guard | none — every payload field plain-patched | exact legacy 7-field guard (see §2); metadata-only edits never recompute |
| engine recompute | never | `resolveFirstInstallment` + `ceilToCents` when the guard fires; `remainingPrincipal` taken from the refinance field when present |
| `nextReviewDate` recompute | never | mixed loans → `addMonthsToDayKey(firstInstallmentDayKey, mixedFixedMonths)`; non-mixed → cleared |
| first-installment tx reconciliation | never | patch amount (same dayKey), move dayKey + amount (changed dayKey, old tx still future), or insert a replacement via `transactionRepository.create` (so local triggers + credit-cycle accumulation fire) when an edit introduces prorating |
| `accountId`/`categoryId` → recurring | never | patched on the linked recurring when the loan has one |
| recurring `amount` + `dayOfMonth` | never | patched when the engine recomputed |
| enqueue | single immediate push | all writes in one deferred batch + a single manual `push()` (Fix 24/25 pattern) |

### 1.2 `loanRepository.applyRateReview` — full legacy `applyRateReview` port

`useRateReviewForm.handleSubmit` previously called `addRatePeriod` only, so a
rate review changed nothing about future payments. Now it calls the new
`applyRateReview`:

| Step | Before (local migration) | After (15-C) |
| --- | --- | --- |
| validations | none | review day ≥ start date, rate ≥ 0, mixed-loan review after the fixed/variable switch |
| new installment | never computed | `ceilToCents(frenchInstallment(remainingPrincipal, newRate, termMonths))` |
| rate period | inserted + enqueued (`origin: "review"`) | same |
| loan patch | never | `currentInstallment`, `lastReviewedAt = reviewDayKey`, and `nextReviewDate` when `newNextReviewDate` provided |
| recurring `amount` | never | patched to the new installment (graceful skip without a recurring) |
| notifications | never | open `loan_rate_review` notifications dismissed via `loanNotificationRepository.dismiss(..., { deferPush: true })` |
| enqueue | single rate-period push | all writes in one deferred batch + a single manual `push()` |

`addRatePeriod` itself is unchanged (still the plain rate-period insert) — the
review lifecycle is a separate method so the generic insert path (used by
`syncIdMap.test.ts` / `loanRepository.test.ts`) keeps its simple contract.

### 1.3 `deferPush` threaded into three more update paths

The Fix 24/25 batching pattern requires every multi-row group written in one
call to land in a single push batch. `recurringRepository.update`,
`transactionRepository.update`, and `loanNotificationRepository.dismiss` now
accept `{ deferPush?: boolean }` (backwards-compatible optional argument) and
pass it through to `enqueueWrite`. The transaction update still fires the local
`applyTransactionTriggers` regardless — only the push timing changes.

## 2. The engine-affecting-field guard (verified against legacy)

The legacy condition (`git 9586728~1:812-819`) is replicated **exactly** — no
guessing:

```ts
const engineAffectingChanged =
  data.originalPrincipal !== undefined ||   // legacy `principal`
  data.startDate !== undefined ||
  data.termMonths !== undefined ||
  data.initialRate !== undefined ||
  data.paymentDay !== undefined ||
  data.firstInstallmentOverride !== undefined ||
  data.hasProrating !== undefined;
```

Two notes on the mapping:

- **`principal` → `originalPrincipal`.** The legacy mutation's engine-affecting
  field was named `principal` (the "Cantidad prestada" refinance field). The
  local `Loan` type has no `principal` field — the form sends `originalPrincipal`
  for that same field (`useLoanForm.ts:311`). So `originalPrincipal` is treated
  as the legacy `principal`: when present it is engine-affecting **and** sets
  `remainingPrincipal` (the legacy refinance path).
- **`rateType` / `mixedFixedMonths` are deliberately NOT in the guard.** The
  legacy condition does not include them, and neither does this port. A
  metadata-only edit (name / account / category only) therefore never silently
  recomputes the stored installment — the Bug 4 contract, asserted in the
  contract test.

## 3. The `nextReviewDate` dead-field resolution (wired through, kept in the sheet)

Doc 15 §5.2 flagged `RateReviewSheet.tsx`'s `nextReviewDate` input as dead state
— `useRateReviewForm` tracked it but never sent it. The legacy code resolves the
ambiguity:

- The legacy client (`git 06fe64b:domains/finance/hooks/useRateReviewForm.ts`)
  called `applyRateReview` with
  `...(nextReviewDate.trim() !== '' ? { newNextReviewDate: nextReviewDate } : {})`.
- The legacy mutation (`9586728~1:1524-1526`) patched `nextReviewDate` only when
  `newNextReviewDate !== undefined`.

So the field is an **explicit override**: filled → sets the loan's
`nextReviewDate`; empty (the sheet's "(sin próxima revisión)" hint) → leaves the
stored value alone. Correct resolution: **wire it through**, keep the field.
`useRateReviewForm.handleSubmit` now passes `newNextReviewDate` exactly when the
field is non-empty, matching the legacy client verbatim. (The `useSetNextReviewDate`
hook still patches `nextReviewDate` directly via `loanRepository.update` — that
path is unaffected: `nextReviewDate` is not an engine-affecting field.)

**Known limitation (pre-existing class, not introduced here):** clearing an
optional field via sync is not expressible — `JSON.stringify` drops `undefined`
and the server's `cleanPayload` strips `null`, so an `update` payload that omits
`nextReviewDate` leaves the server's prior value in place. When the engine
recompute clears `nextReviewDate` (mixed → non-mixed), the **local** row clears
it while the pushed payload omits the key; the server keeps its old value until
the next explicit edit (or a pull that carries a value). This is the same
documented limitation that already applies to `firstInstallmentOverride`
clearing; the local device is always correct, which is what the sync architecture
guarantees.

## 4. Graceful skip for loans without a linked recurring

The recurring-sync steps (first-installment reconciliation, account/category
propagation, recurring `amount`/`dayOfMonth` patch, and the rate-review
recurring `amount` patch) all require `loan.recurringId`. For loans created
**before** Fix 25 — which have no linked recurring row at all — those steps are
skipped silently and the loan's own engine recompute still happens. This is a
deliberate, documented residual gap, not a bug to paper over:

- Post-Fix-25 loans always have a linked recurring (Fix 25's creation lifecycle
  guarantees it), so new data is fully covered.
- Backfilling a recurring for every pre-existing orphan loan is a data-migration
  decision that belongs to a separate phase (it was explicitly out of scope for
  15-C, and silently inventing recurrings for old loans could double-write
  payments the cron already produced).
- Both contract tests exercise the skip path and assert the loan update still
  succeeds with no error.

## 5. Testing (fail-before / pass-after)

### 5.1 New contract suite: `lib/repositories/finance/loanLifecycleUpdate.test.ts` (11 tests)

Reuses the Fix 24/25 mock harness (in-memory Drizzle-like fake driver with
shared stores, mocked `driver`/`queue`/`idGenerator`/`triggers`/
`writeCounter`/`drizzle-orm`/`mmkv`, synthetic table registration, and a fake
`SyncEngine.push()` that groups null-batch entries into numbered batches and
applies the `convex_id` rewrite + `sync_id_map` write-back). `vi.setSystemTime`
pins "now" to 2026-01-20 so the reconciliation branch treats the 2026
first-installment dayKeys as future, exactly like the legacy tests.

**Fail-before:** with the phase's source changes stashed (the five modified
files), **11/11 tests fail** — the update tests on behavioral assertions (no
recompute, no recurring patch, no transaction reconciliation) and the
rate-review tests because `applyRateReview` does not exist yet. **Pass-after:
11/11.**

| Test | Asserts |
| --- | --- |
| rate change → recompute + reconcile (same dayKey) | loan `currentInstallment`/`firstInstallment` recomputed; first-installment tx `amount` patched; recurring `amount` + `dayOfMonth` patched; loan+tx+recurring updates land in **one** deferred batch |
| name-only edit → plain patch (guard) | loan name updated; engine fields + recurring `amount` + tx untouched; only the loan enqueued |
| `categoryId` change → propagated | recurring `categoryId` patched; no engine recompute; recurring `amount` untouched |
| loan with no linked recurring | engine recompute still happens; recurring/tx steps skipped gracefully; no error |
| mixed-loan `nextReviewDate` recompute | `paymentDay` 15→1 moves `firstInstallmentDayKey` → `nextReviewDate` recomputed from the new dayKey |
| dayKey change → tx moved | old future tx moved to the new dayKey + new amount; none left at the old dayKey |
| non-prorated → prorated → tx inserted | replacement first-installment tx created via the transaction write path (insert enqueued, `source: "auto"`, linked to recurring + loan) |
| `applyRateReview` happy path | `origin: "review"` rate period inserted; loan `currentInstallment`/`lastReviewedAt`/`nextReviewDate` patched; recurring `amount` patched; open review notification dismissed |
| `applyRateReview` no recurring | rate period + loan patches still happen; recurring step skipped; no error |
| `applyRateReview` mixed-switch validation | review before the fixed/variable switch dayKey rejected |
| `loanNotificationRepository.dismiss` `deferPush` | dismissal enqueued with `deferPush: true` |

### 5.2 Existing suites pass unchanged

`loanLifecycle.test.ts` (fixes/25, 8 tests), `loanRepository.test.ts` (2),
`syncIdMap.test.ts` (10), and `useLoanForm.test.ts` (15) all pass unchanged —
this phase extends, not replaces, those paths. `addRatePeriod` kept its plain
contract so the existing callers in `syncIdMap.test.ts`/`loanRepository.test.ts`
are untouched.

## 6. Validation

| Check | Result |
| --- | --- |
| `npm run test` | **1141 passed, 6 failed** — the 6 are exactly the documented stable baseline (`finance.loanMath` walker, `transactionTime`, `useRecurringStatus` ×3, `LoanDetailScreen`), confirmed identical on the stashed baseline. 11 new contract tests added (all pass). |
| `npx tsc --noEmit` | **44 errors — identical to the documented pre-existing baseline** (fixes/22/24/25 list 44). No new errors in any touched file (the 2 `recurringRepository` errors are the same pre-existing ones). |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | not required — no `convex/` file changed |

## 7. Closing note

Strategy 15-C is **implemented**: `loanRepository.update` now reproduces the
legacy `updateLoan` engine recompute, `nextReviewDate` recompute,
first-installment transaction reconciliation, linked-recurring propagation and
amount/dayOfMonth sync; `loanRepository.applyRateReview` reproduces the legacy
rate-review lifecycle including notification dismissal; and
`useRateReviewForm.handleSubmit` wires the previously-dead `nextReviewDate`
field through exactly as the legacy client did. The engine-affecting guard is
replicated verbatim from the legacy condition, so metadata-only edits still
never silently recompute.

**Not started (explicitly out of scope):** 15-D (deleteLoan cascade) and doc 14
(server derived-data parity). These remain the next deferred threads (see
STATUS.md).
