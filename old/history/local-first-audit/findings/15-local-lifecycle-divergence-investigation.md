# Finding #15 — Local Lifecycle Divergence: Auto-Linking Side Effects Lost in Migration

This document investigates the lifecycle divergence deferred in
`13-consolidated-debt-status.md` items 20/21: the local-first repository
methods do not reproduce the auto-linking side effects the deleted legacy
Convex mutations had. It is based on the current source and on the deleted
legacy sources recovered via git history (`9586728~1:convex/finance/loans.ts`,
`824182a~1:convex/finance/recurring.ts`). No application code was changed.

**Headline:** `loanRepository.create`, `loanRepository.update`,
`loanRepository.deleteLoan`, `loanRepository.addRatePeriod`, and
`recurringRepository.create` are structurally simpler than the legacy mutations
they replaced. Because the legacy mutations are now **deleted** (docs 21/22),
their side effects can no longer be reached by any client — the local methods
are the only entry points, and they omit: (a) the linked recurring created by
`createLoan`, (b) the linked budget rule created by `createLoan` and
`createRecurring`, (c) the prorated first-installment transaction + credit-cycle
accumulation created by `createLoan`, (d) the recurring-amount/dayOfMonth sync
and first-installment reconciliation in `updateLoan`, (e) the loan cascade
delete in `deleteLoan`, and (f) the installment/recurring/notification updates
in `applyRateReview`. The `startsNextMonth` option is captured by the form but
is not part of `CreateLoanData` and is silently dropped.

## 1. Legacy vs local — createLoan

### 1.1 What the deleted `createLoan` did (9586728~1:416-760)

In order:

1. Validations, access checks (`requireAccessibleAccount`/`requireAccessibleCategory`,
   shared-account pairing rule).
2. Computed `firstInstallment` / `firstInstallmentDayKey` / `regularInstallment`
   via `resolveFirstInstallment`; ceils amounts.
3. Inserted the loan doc (`9586728~1:593-642`) with `recurringId: undefined`.
4. Inserted the initial **rate period** (`origin: "agreed"`,
   `9586728~1:645-653`).
5. Computed `activateFromDayKey` when `startsNextMonth` is true
   (`9586728~1:658-660`).
6. **Inserted the linked recurring** (`finance_recurring`, monthly, on
   `paymentDay`, amount = `regularInstallment`, `loanId`, `kind: expense`,
   `activateFromDayKey` when starts-next-month) and **patched
   `loan.recurringId`** (`9586728~1:666-682`).
7. **Linked a budget rule**: read `user.activeBudgetId`; if set, either
   re-used the existing active rule for the category (patching its
   `budgetId`/`amount` when they differ) or **inserted a fixed monthly expense
   rule** with amount = `regularInstallment`; then patched the recurring's
   `budgetRuleId` (`9586728~1:686-723`).
8. For **prorated** loans, inserted the **first-installment transaction**
   (amount = `firstInstallment`, `source: "auto"`, linked to the recurring and
   loan), called `applyTransactionToCreditCardCycle(+1)`, and set
   `firstInstallmentConsumedAt` (`9586728~1:725-754`). Note: legacy ran the
   prorated first payment in `createLoan` only when `hasProrating` was true; the
   regular first payment was left to the cron via `firstInstallmentConsumedAt`.
9. Watermark bumps.

### 1.2 What the local `loanRepository.create` does (loanRepository.ts:144-259)

1. Same `resolveFirstInstallment` math (ceils).
2. Inserts the loan doc locally (175-209).
3. **Inserts the initial rate period locally but does NOT enqueue it for sync**
   (211-221) — the rate period has a fresh client `recordId` but the only
   `enqueueWrite` in this function is for `finance_loans` (252-257). The seed
   rate period therefore **never reaches Convex**.
4. Enqueues only the loan insert.
5. Returns `{ data: loan, queued: true }`.

Missing vs legacy: the linked recurring, `loan.recurringId` patch, the budget
rule link (and `recurring.budgetRuleId`), the `activateFromDayKey` handling,
the prorated first-installment transaction + cycle accumulation,
`firstInstallmentConsumedAt`, and the rate-period enqueue. The local path also
**never creates any first-installment transaction** (not even the prorated one)
— it relies on the server cron, but the server cron iterates `finance_recurring`
rows; a loan with no linked recurring produces **no auto payments at all**.

### 1.3 `startsNextMonth` is dropped

`useLoanForm.ts` keeps a `startsNextMonth` state (dependency list at
`useLoanForm.ts:378`) but never passes it to `loanRepository.create`, and
`CreateLoanData` (loanRepository.ts:97-114) has no field for it. The option is
silently ignored.

## 2. Legacy vs local — createRecurring

### 2.1 What the deleted `createRecurring` did (824182a~1:297-397)

1. Validation + `requireAccessibleAccount`.
2. Resolved `user.activeBudgetId` (`824182a~1:335-337`).
3. Derived `pillar` from kind (`income`/`expense`, 340).
4. If an existing active rule for the category with the same pillar exists,
   linked it; otherwise, if a budget is active, **inserted a fixed budget rule**
   (amount = recurring amount, frequency, monthOfYear) and linked it
   (`824182a~1:342-370`).
5. Inserted the recurring with `budgetRuleId` set (372-391).

### 2.2 What the local `recurringRepository.create` does (recurringRepository.ts:73-122)

Inserts the recurring (accepting an optional pre-supplied `budgetRuleId`,
line 102) and enqueues it. **It never resolves the active budget or creates a
budget rule.** The form (`useRecurringForm.ts:257-272`) never passes a
`budgetRuleId`, so every locally-created recurring has no budget rule until the
user manually runs the BudgetSwitcher sync.

### 2.3 `syncBudgetWithRecurrings` is now local-only

`syncBudgetWithRecurrings` **no longer exists as a Convex mutation** — the
doc-21/22 cleanup deleted it; the surviving server surface is only
`archiveBudgetRuleFromMonth` (budgetRules.ts:43). The behavior was ported to
`budgetRepository.syncWithRecurrings` (budgetRepository.ts:237-285) and
`useSyncBudgetWithRecurrings.ts`, invoked from the BudgetSwitcher (fixes/20).
So the auto-link-on-create behavior is gone and only a manual, screen-specific
sync remains. Nothing runs it automatically after `recurringRepository.create`
or `loanRepository.create`.

## 3. Legacy vs local — updateLoan

### 3.1 Legacy (9586728~1:764-1082)

- Recomputes `currentInstallment`/`firstInstallment`/`firstInstallmentDayKey`
  when an engine-affecting field changed (870-902), guarded so name/account/
  category-only edits do not silently recompute.
- Recomputes `nextReviewDate` for mixed loans (904-911).
- **Reconciles the prorated first-installment transaction**: finds the
  `by_recurringId_dayKey` transaction and patches its amount, moves its dayKey,
  or inserts a replacement transaction + credit-cycle accumulation (953-1024).
- Propagates `accountId`/`categoryId` to the linked recurring (1026-1060).
- **Patches the recurring's `amount` + `dayOfMonth`** when the engine recomputed
  (1066-1073).

### 3.2 Local `loanRepository.update` (262-296)

Plain `db.update` of the passed fields + enqueue. No engine recompute, no
recurring amount/dayOfMonth sync, no first-installment reconciliation, no
account/category propagation to a linked recurring. Editing a loan's principal/
term/rate through the form (`useLoanForm.ts:309-322`) changes the stored loan
but leaves the recurring (which drives future cron payments) and any existing
first-installment transaction stale.

## 4. Legacy vs local — deleteLoan

### 4.1 Legacy (9586728~1:1086-1140)

Cascade hard delete: deleted rate periods, amortization events, and
notifications; **nullified `loanId` on related transactions**; **deleted the
linked recurring**; then deleted the loan; watermark bumps.

### 4.2 Local `loanRepository.deleteLoan` (298-325)

Deletes only the `finance_loans` row and enqueues the delete. The linked
recurring, rate periods, amortization events, notifications, and
`finance_transactions.loanId` references are left dangling locally.

> **Resolved (Strategy 15-D, [Fix 27](../fixes/27-lifecycle-loan-delete-cascade.md)).**
> `loanRepository.deleteLoan` now reproduces the full legacy cascade: rate
> periods, amortization events, and notifications are hard-deleted; related
> `finance_transactions.loanId` is nullified via the transaction write path
> (an update — triggers fire, the transactions are never deleted); the linked
> recurring is deleted when `loan.recurringId` is set; then the loan — all in
> one deferred push batch, children before parent, with graceful no-ops for
> every optional piece.

## 5. Legacy vs local — applyRateReview / addRatePeriod

### 5.1 Legacy `applyRateReview` (9586728~1:1473-1556)

- Computed the new installment via `frenchInstallment(remainingPrincipal, newRate, termMonths)`.
- Inserted a rate period (`origin: "review"`).
- **Patched the loan's `currentInstallment`, `lastReviewedAt`, `nextReviewDate`**.
- **Patched the linked recurring's `amount`** (so future cron payments use the
  new installment).
- Dismissed open `loan_rate_review` notifications.
- Watermark bumps.

### 5.2 Local path

`useRateReviewForm.handleSubmit` (useRateReviewForm.ts:44-68) calls only
`loanRepository.addRatePeriod` (loanRepository.ts:340-376), which inserts and
enqueues the rate period row. **Nothing updates `currentInstallment`,
`lastReviewedAt`, `nextReviewDate`, the recurring amount, or notifications.**
`RateReviewSheet.tsx` exposes a `nextReviewDate` form field, but the hook's
submit never uses it (the state is dead). `useSetNextReviewDate`
(useLoanDetail.ts:269-278) patches only `nextReviewDate` via
`loanRepository.update`. The rate review therefore leaves the loan's payments
at the old installment.

## 6. Severity assessment

Worse than "two create methods need a helper":

- The gap is not cosmetic metadata. It changes money behavior:
  - A locally-created loan has **no linked recurring**, so the server cron
    (`processRecurringDueDates`, autoRecurring.ts:84) never generates its
    payments. The loan silently never auto-pays.
  - The **prorated first-installment transaction is never created locally**,
    so even the first interest-only payment is absent for loans that should
    have one.
  - A **rate review updates nothing but the rate period row**; installments and
    auto-payments keep the old amount while the UI may show a new rate.
  - Locally-created recurrings and loans produce **no budget rule**, so the
    budget planner under-reports planned amounts until a manual BudgetSwitcher
    sync.
  - **Loan delete leaves orphaned recurrings, rate periods, amortization
    events, notifications, and dangling `finance_transactions.loanId`**
    locally; those rows then sync to Convex as-is.
- The seed **rate period for a locally-created loan never syncs** (missing
  enqueue), so Convex has the loan but not its initial rate period — a silent
  per-row divergence that Thread 16's FK machinery cannot fix because the row
  is never pushed.

Self-healing / masked cases:

- If the user later runs `syncBudgetWithRecurrings` (BudgetSwitcher), budget
  rules are backfilled for existing recurrings — but the legacy `createLoan`
  auto-created the budget rule at the moment of loan creation, and the manual
  sync only covers recurrings, not the prorated-first-installment/rate-review
  gaps.
- The legacy `updateLoan`/`applyRateReview` engine math is still reachable as
  pure functions (`resolveFirstInstallment`, `frenchInstallment`,
  `computeInterestBreakdown` in loanMath.ts), so the port is feasible.

## 7. Candidate fix strategies

> **Implementation status (updated after Fix 27):** Strategies **15-A, 15-B,
> 15-C, and 15-D are all IMPLEMENTED** — 15-A/15-B in
> [`../fixes/25-lifecycle-loan-recurring-autolink.md`](../fixes/25-lifecycle-loan-recurring-autolink.md),
> 15-C in
> [`../fixes/26-lifecycle-loan-update-ratereview.md`](../fixes/26-lifecycle-loan-update-ratereview.md),
> and 15-D in
> [`../fixes/27-lifecycle-loan-delete-cascade.md`](../fixes/27-lifecycle-loan-delete-cascade.md).
> **Thread 15 is fully closed.** 15-E's contract guard landed for the creation
> path as the `lib/repositories/finance/loanLifecycle.test.ts` suite (8 tests),
> the update/review path as `loanLifecycleUpdate.test.ts` (11 tests, Fix 26),
> and the delete path as `loanLifecycleDelete.test.ts` (4 tests, Fix 27).

### Strategy 15-A — Rebuild createLoan's full lifecycle in `loanRepository.create`

Port steps 5-8 of the legacy `createLoan` into the local repository:
(a) insert the linked recurring and patch `loan.recurringId` (enqueue both,
recurring before loan or with parent-first ordering — see Thread 16);
(b) resolve `activeBudgetId` from `userPreferences` (local port of
`user.activeBudgetId`) and create/link a fixed monthly expense budget rule,
enqueueing it and setting `recurring.budgetRuleId`; (c) create the prorated
first-installment transaction locally (via the transaction write path so local
triggers fire) with `source: "auto"`; (d) honor `startsNextMonth` via
`activateFromDayKey` on the recurring; (e) enqueue the seed rate period that is
currently not pushed.

- Restores the legacy behavior on the local device and — because every row is
  enqueued — on every device via sync.
- Must respect Thread 16 ordering (loan → recurring → rule → tx) and not
  double-enqueue the rate period already inserted at 211-221.
- Medium complexity, high value, no server change. Strongly testable as a
  repository-contract test asserting the created rows, their FK linkage, and
  the enqueue order.
- ✅ **Implemented** (Fix 25): linked recurring + `recurringId` patch (two-phase
  push), budget rule link, prorated first-installment tx via the transaction
  write path, `startsNextMonth` → `activateFromDayKey`, and the seed rate
  period now enqueued.

### Strategy 15-B — Restore auto-budget-rule linking in `recurringRepository.create`

Port the legacy `createRecurring` budget-rule block: resolve the active budget,
reuse or create the fixed rule (pillar from kind), set `budgetRuleId`, enqueue
the rule before the recurring. Share a small `linkBudgetRuleForCategory`
helper with 15-A so loan and recurring paths use the same rule-selection logic.

- Fixes the recurring auto-link that is currently only manual
  (`syncWithRecurrings`).
- Low-medium complexity; interacts with the same `activeBudgetId` lookup 15-A
  needs.
- ✅ **Implemented** (Fix 25) via the shared `resolveOrCreateBudgetRule` helper
  in `lib/repositories/finance/budgetRuleLinking.ts`.

### Strategy 15-C — Port updateLoan/applyRateReview lifecycle to the local repos

Extend `loanRepository.update` to recompute engine fields when
engine-affecting inputs change, patch the linked recurring's amount/dayOfMonth,
and reconcile the prorated first-installment transaction (patch amount, move
dayKey, or insert a replacement + cycle accumulation) — all through local write
paths so triggers fire. Extend `addRatePeriod` (or the `useRateReviewForm`
submit) to patch `currentInstallment`, `lastReviewedAt`, `nextReviewDate`, the
linked recurring's amount, and to dismiss `loan_rate_review` notifications
locally.

- Restores payment-correctness for edits and reviews.
- Larger; depends on 15-A being in place (the recurring must exist to patch).
- Testable against the legacy math vectors (`loanMath` tests already exist).
- ✅ **Implemented** (Fix 26): `loanRepository.update` recomputes engine fields
  with the exact legacy guard, recomputes `nextReviewDate` for mixed loans,
  reconciles the prorated first-installment transaction (patch amount, move
  dayKey, or insert a replacement via the transaction write path), propagates
  `accountId`/`categoryId` to the linked recurring, and patches the recurring's
  `amount` + `dayOfMonth`. New `loanRepository.applyRateReview` inserts the
  `origin: "review"` rate period, recomputes the installment via
  `frenchInstallment`, patches `currentInstallment`/`lastReviewedAt`/
  `nextReviewDate`, patches the linked recurring's `amount`, and dismisses open
  `loan_rate_review` notifications. `useRateReviewForm` now wires the
  previously-dead `nextReviewDate` field through as `newNextReviewDate`.
  Contract suite: `lib/repositories/finance/loanLifecycleUpdate.test.ts` (11
  tests, 11/11 fail before / pass after). Pre-existing loans without a linked
  recurring skip the recurring-sync steps gracefully (documented residual).

### Strategy 15-D — Port deleteLoan cascade

`loanRepository.deleteLoan` should nullify `finance_transactions.loanId`, delete
the linked recurring (and its own links), rate periods, amortization events, and
notifications locally, enqueueing each delete — before the loan delete, so
Thread 16 ordering holds (deletes of children first, parent last).

- ✅ **Implemented** (Fix 27): `loanRepository.deleteLoan` now reproduces the
  full legacy cascade (rate periods, amortization events, and notifications
  hard-deleted; `finance_transactions.loanId` nullified via the transaction
  write path so triggers fire for an update, never a delete; the linked
  recurring deleted when `recurringId` is set; the loan deleted last). All
  writes land in **one deferred push batch** (Fix 24/25/26 pattern), children
  before parent so a truncated push never leaves orphaned children server-side.
  Every optional piece (no recurring / no rate periods / no amortization events
  / no notifications / no linked transactions) no-ops gracefully. Contract
  suite: `lib/repositories/finance/loanLifecycleDelete.test.ts` (4 tests, 4/4
  fail before / pass after). The child lookup also matches the seed rate
  period's original client UUID via `sync_id_map` (see Fix 27 §2.1).

### Strategy 15-E — Guard with a contract test

A repository contract test asserting the post-create row graph (loan → recurring
→ rule → rate period → first-installment tx when prorated) and the post-delete
orphan-free graph would lock the lifecycle in place and make the four previous
strategies independently verifiable.

**Recommendation:** do 15-A and 15-B together first (they share the
budget-rule-link helper and both fix "entity created but nothing else
happens"), then 15-C (payments), then 15-D (cleanup). 15-E as the guard.

**Current status:** 15-A + 15-B **done** (Fix 25); 15-C **done** (Fix 26);
15-D **done** (Fix 27); 15-E's contract guard done for all three paths
(`loanLifecycle.test.ts` = creation, `loanLifecycleUpdate.test.ts` =
update/review, `loanLifecycleDelete.test.ts` = delete). **Thread 15 is fully
closed** — only doc 14 (server derived-data parity) remains as the final,
separate phase.

## 8. Risk if left unfixed

- Loans created locally **never auto-pay** (no recurring → server cron is
  blind to them). This is the highest-impact user-visible defect in the whole
  local-first migration.
- Rate reviews and loan edits silently stop affecting future payments.
- Budget planning stays wrong until a manual BudgetSwitcher sync.
- Deleting a loan leaves orphaned finance rows and dangling
  `finance_transactions.loanId` that sync as-is, corrupting cross-device state
  and feeding Thread 16's FK issues (an amortization event referencing a deleted
  loan, etc.). *(Resolved by Fix 27 — the delete cascade now cleans all of these
  locally and pushes them in one batch.)*

## 9. Interactions

- **Thread 16 (cross-batch FK):** every row 15-A/15-B/15-D creates (recurring,
  budget rule, transaction, rate period) is a child of the loan/recurring it
  links to. The parent-first enqueue ordering inside a single repository call
  must hold, and if the parent is itself newly created in the same call the
  whole group must land in one push batch — otherwise applyChanges cannot remap
  the child FKs (see doc 16). The accountRepository create already models this
  with `deferPush: true` + a single manual `push()` (accountRepository.ts:151,
  203, 210); the loan/recurring paths should copy that pattern.
- **Thread 14 (server derived parity):** a locally-created loan with a linked
  recurring now produces server recurring rows the cron can process; that is
  independent of Thread 14 but means fixing 15 without 14 can still produce
  stale server-side cycle/summary data when the cron writes transactions.
- **fixes/20 (BudgetSwitcher):** the manual `syncWithRecurrings` becomes
  redundant for newly created entities once 15-A/15-B land, but must remain for
  existing data until a backfill runs.
