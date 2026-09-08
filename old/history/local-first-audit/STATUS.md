# Sync Engine Audit Status

The authoritative status for the local-first sync-engine audit. Per-fix detail,
tests, and "noticed but not fixed" notes live in the documents under `fixes/`;
the index of every doc lives in [`README.md`](README.md).

## Audit findings

- [x] 1. Missing local `updatedAt` and legacy timestamp/watermark writes — **partial**
- [x] 2. `finance_monthly_summaries` metadata/delete mismatch — **partial** (delete branch fixed in Phase 2c; tombstone no-op gap remains)
- [x] 3. `finance_monthly_summaries` / `sync_deletions` no-op acceptance — **confirmed** (fixed in Phase 2d)
- [x] 4. Foreign-key remapping coverage — **confirmed**
- [x] 5. Missing local `convexId` on loan children — **confirmed**
- [x] 6. `deletedAt` field mismatch — **partial** (pull-side handling confirmed harmless in Phase 2c; server soft-delete → local delete still open)
- [x] 7. Pull cursor advancement race — **confirmed**
- [x] 8. Shared loan/split child omission — **confirmed** (fixed in Phase 2c)
- [x] 9. Shared-data `.take(300)` truncation — **resolved** (observability added in Phase 2d; real cursor-based pagination landed in Fix 23)
- [x] 10. Watermark fan-out — **partial**
- [x] 11. Tombstone collision — **confirmed**
- [x] 12. Duplicate trigger paths and stale derived data — **confirmed**

The 12 findings are all closed (the "partial" marks mean a residual sub-item is
tracked separately — see the bottom line below). No Convex file changes since
the cleanup pass; only documentation here.

## Fixes landed

| Fix | Doc | Summary |
| --- | --- | --- |
| Phase 2a (3 fixes) | [`fixes/02-phase2a-fixes.md`](fixes/02-phase2a-fixes.md) | Loan-child `convexId` (#5), tombstone dedup by user (#11), loans FK remap (#4). |
| Phase 2b (2 fixes) | [`fixes/03-phase2b-fixes.md`](fixes/03-phase2b-fixes.md) | Legacy `updatedAt` stamps (#1), local credit-cycle accumulation (#12 case 1). |
| Phase 2c (3 fixes) | [`fixes/04-phase2c-fixes.md`](fixes/04-phase2c-fixes.md) | Monthly-summary delete (#2), shared loan children + split items (#8), `deletedAt` audit — confirmed harmless (#6). |
| Phase 2d (2 fixes) | [`fixes/05-phase2d-fixes.md`](fixes/05-phase2d-fixes.md) | Server-write-only push rejection (#3), shared-truncation observability (#9, superseded by Fix 23). |
| Phase 2e | [`fixes/06-phase2e-fixes.md`](fixes/06-phase2e-fixes.md) | FK remapping for every remaining Finding #4 table. |
| Phase A | [`fixes/08-phase-A-fixes.md`](fixes/08-phase-A-fixes.md) | Cursor overlap + empty-pull retry (#7). |
| Phase B | [`fixes/09-phase-B-fixes.md`](fixes/09-phase-B-fixes.md) | `finance_transactions` watermark fan-out (#10). |
| Phase C | [`fixes/10-phase-C-fixes.md`](fixes/10-phase-C-fixes.md) | Sync-insert cycle accumulation (#12 case 2, insert-only). |
| Finding #17 | [`fixes/14-finding-17-exercise-sync-fix.md`](fixes/14-finding-17-exercise-sync-fix.md) | `routineRepository.create()` enqueues its exercises. |
| trackerGoals | [`fixes/15-trackerGoals-deletion.md`](fixes/15-trackerGoals-deletion.md) | Legacy `trackerGoals` table + code removed; backfill skipped by user decision. |
| Plan 16 (WorkoutDetailModal) | [`fixes/16-workoutdetailmodal-reconnect.md`](fixes/16-workoutdetailmodal-reconnect.md) | Priority 1 component #6 reconnected on local reads. |
| UI components 1+2 | [`fixes/17-ui-migration-components-1-2.md`](fixes/17-ui-migration-components-1-2.md) | `FiltersSheet`, `CategoryTransactionsModal` off Convex reads. |
| UI component 3 | [`fixes/18-ui-migration-component-3-cycle-boundaries.md`](fixes/18-ui-migration-component-3-cycle-boundaries.md) | `useCycleBoundaries` shift write ported. |
| UI component 4 | [`fixes/19-ui-migration-component-4-budget-cell.md`](fixes/19-ui-migration-component-4-budget-cell.md) | `EditableBudgetCell` budget-rule write ported. |
| UI component 5 | [`fixes/20-ui-migration-component-5-budget-switcher.md`](fixes/20-ui-migration-component-5-budget-switcher.md) | `BudgetSwitcher` sync with recurrings — closes the last Priority-1 component. |
| Dead-functions cleanup | [`fixes/21-dead-functions-cleanup.md`](fixes/21-dead-functions-cleanup.md) | Doc 12's safe-to-remove category executed (Priority 4). |
| Needs-decision cleanup | [`fixes/22-needs-decision-cleanup.md`](fixes/22-needs-decision-cleanup.md) | Doc 12's needs-decision category executed (Priority 4, second pass): finance dashboard/transactions/loans/budget/stores reads, health + workout read surfaces, `getExternalIngestionSecret`. |
| Shared-snapshot pagination | [`fixes/23-shared-snapshot-pagination.md`](fixes/23-shared-snapshot-pagination.md) | Real cursor-based pagination for every Finding #9 capped read (`sharedAccess`, sync owner cascade, `grants`); truncation impossible, not just logged. |
| Cross-batch FK map (16-A) | [`fixes/24-cross-batch-fk-map.md`](fixes/24-cross-batch-fk-map.md) | Persistent local `sync_id_map` written for every accepted insert + enqueue-time FK resolution in every child repository (fitness/health text-PK and finance). Closes the loud-rejection, silent-corruption, and never-resolvable-UUID cross-batch failure modes from Finding #16. |
| Loan/recurring auto-link (15-A/15-B) | [`fixes/25-lifecycle-loan-recurring-autolink.md`](fixes/25-lifecycle-loan-recurring-autolink.md) | `loanRepository.create` rebuilds the full legacy creation side-effect graph (linked recurring, budget rule, seeded rate period, prorated first-installment tx, `startsNextMonth` deferral) via a two-phase push; `recurringRepository.create` auto-links budget rules; shared `resolveOrCreateBudgetRule` helper. Closes doc 15 creation-time divergence. |
| Loan update/rate-review lifecycle (15-C) | [`fixes/26-lifecycle-loan-update-ratereview.md`](fixes/26-lifecycle-loan-update-ratereview.md) | `loanRepository.update` ports the legacy `updateLoan` engine recompute + `nextReviewDate` recompute + first-installment tx reconciliation + linked-recurring sync; new `loanRepository.applyRateReview` ports the legacy rate-review lifecycle (installment recompute, loan patch, recurring `amount`, notification dismissal); `useRateReviewForm` wires the dead `nextReviewDate` field. Closes doc 15's update/review divergence. 15-D (deleteLoan cascade) remains open. |
| Loan delete cascade (15-D) | [`fixes/27-lifecycle-loan-delete-cascade.md`](fixes/27-lifecycle-loan-delete-cascade.md) | `loanRepository.deleteLoan` reproduces the full legacy cascade: rate periods, amortization events, and notifications hard-deleted; `finance_transactions.loanId` nullified via the transaction write path (update triggers, never a delete); linked recurring deleted; loan last — all in one deferred push batch, children before parent, with graceful no-ops for every optional piece. New `loanNotificationRepository.delete` + `deferPush` on `recurringRepository.deleteRecurring`. **Closes Thread 15 in full (15-A/15-B/15-C/15-D).** |
| Server trigger parity (doc 14) | [`fixes/28-server-trigger-parity.md`](fixes/28-server-trigger-parity.md) | `applyChanges`'s `finance_transactions` insert/update/delete branches now maintain the three server-side derived stores exactly like the direct Convex mutations: credit-cycle accumulation (`applyTransactionDiffToCycles` reverse-old/apply-new on update, `-1` on delete), `finance_account_balances` (`movementForAccount` diffs), and `finance_monthly_summaries` (`applyTransactionToSummaries`), via the new `convex/sync/transactionMaintenance.ts`. Insert gains balance/summary (Phase C was cycle-only); update/delete gain all three. Fix 27 `loanId: null` regression guard added. **Closes doc 13 items 7 and 8 — Thread 1 (server derived-data parity) is fully closed, completing the 16 → 15 → 14 sequence.** |
| Encryption + pruning verification | [`fixes/29-encryption-pruning-verification.md`](fixes/29-encryption-pruning-verification.md) | **Verification-only closing entry** (not a fix in the 16 → 15 → 14 sequence): confirms the Phase 3 encryption-at-rest + 30-day `sync_queue` pruning layer holds under the post-Fix-24–28 write patterns — deferred multi-row batches (every row encrypted at insert; one `push()` decrypts/sends the whole Fix 27 cascade shape), `{ field: null }` clearing updates (null round-trips the client layer; the loss is precisely server-side `cleanPayload`, as documented), interrupted-batch retry (rows stay encrypted at rest while `pending`, retry reuses identical envelopes), and pruning never touching `sync_id_map`. All checks CONFIRMED-FINE; no bug found. Logs one new low-priority residual: `sync_id_map` is append-only and unbounded (no pruning story) — deferred, out of scope. |

## Bottom line on remaining work

- **Priority 1 (6 UI components): 100% complete.** The two read-only swaps
  (`FiltersSheet`, `CategoryTransactionsModal`), the three write ports
  (`useCycleBoundaries` → `shiftCycleEndDay`, `EditableBudgetCell` →
  `setBudgetForMonth`, `BudgetSwitcher` → `syncWithRecurrings`), and
  `WorkoutDetailModal` (reconnected via `onWorkoutPress`, moved into
  `domains/workouts/`, ported to local reads; see
  [`fixes/16-workoutdetailmodal-reconnect.md`](fixes/16-workoutdetailmodal-reconnect.md))
  are all migrated. Every Convex function they used has **zero `api.*`
  callers** and is reclassified **safe-to-remove** in
  [`findings/12-dead-functions-inventory.md`](findings/12-dead-functions-inventory.md).
- **Priority 4 (dead functions): complete.** The safe-to-remove bulk
  (~120+ functions) was deleted in
  [`fixes/21-dead-functions-cleanup.md`](fixes/21-dead-functions-cleanup.md),
  and the needs-decision category (finance dashboard/transactions/loans/budget/
  stores reads, health reads, workout reads, `getExternalIngestionSecret`) was
  deleted in
  [`fixes/22-needs-decision-cleanup.md`](fixes/22-needs-decision-cleanup.md),
  gated on the confirmed 2-user / current-app-version household. Doc 12's
  needs-decision category is now empty.
- **Deferred debt** (see
  [`findings/13-consolidated-debt-status.md`](findings/13-consolidated-debt-status.md)):
  1. **Server derived-data parity** — sync update/delete cycle accumulation,
     server balance/summary triggers, historical cycle repair. **Fully
     closed** for go-forward correctness by
     [`fixes/28-server-trigger-parity.md`](fixes/28-server-trigger-parity.md)
     (items 7 and 8); historical cycle repair (item 9) remains deliberately
     deferred as a separate migration/repair task.
  2. **Local lifecycle divergence** — **fully closed.** The **creation-time
     auto-linking** closed in
     [`fixes/25-lifecycle-loan-recurring-autolink.md`](fixes/25-lifecycle-loan-recurring-autolink.md)
     (loan → recurring → budget-rule → rate-period → first-installment-tx
     graph, `startsNextMonth`, `firstInstallmentConsumedAt`), the
     **update/rate-review lifecycle** closed in
     [`fixes/26-lifecycle-loan-update-ratereview.md`](fixes/26-lifecycle-loan-update-ratereview.md)
     (engine recompute + linked-recurring sync + first-installment
     reconciliation + rate-review propagation), and the **delete lifecycle**
     closed in
     [`fixes/27-lifecycle-loan-delete-cascade.md`](fixes/27-lifecycle-loan-delete-cascade.md)
     (rate periods/amortization events/notifications deleted, transaction
     `loanId` nullified, linked recurring deleted, loan last — one push batch).
     Thread 15 (15-A through 15-D) is fully implemented.
  3. **Cross-batch FK map + server upper-bound cursor** — **item 1 partially
     closed**: the persistent client-UUID→`_id` map (Strategy 16-A) landed in
     [`fixes/24-cross-batch-fk-map.md`](fixes/24-cross-batch-fk-map.md), which is
     prerequisite work for threads 1 and 2; the deliberately-deferred server
     upper-bound cursor remains open. Thread 2's creation-time side effects
     now land on that map (Fix 25).
- **Two items need a human decision** before they can close: old-app-version
  support (now moot — the 2-user household confirmed both are on the current
  version, and the needs-decision cleanup executed accordingly in
  [`fixes/22-needs-decision-cleanup.md`](fixes/22-needs-decision-cleanup.md)),
  and the deferred cursor strategy (server upper-bound cursor). A
  third — shared-snapshot truncation limits (300/500) — is **closed**: the
  limits no longer exist, replaced by real pagination in
  [`fixes/23-shared-snapshot-pagination.md`](fixes/23-shared-snapshot-pagination.md).
  trackerGoals is closed (see
  [`fixes/15-trackerGoals-deletion.md`](fixes/15-trackerGoals-deletion.md)).

The sync engine's 12 audit findings remain fully closed; the migration is now
explicitly and narrowly incomplete in exactly the areas above. With Fix 28,
**Thread 1 (server derived-data parity) is fully closed** — the 16 → 15 → 14
sequence is complete. What remains is Thread 3's residuals (batch ordering and
the deliberately-deferred server upper-bound cursor), the single human decision
(old-app-version support), and the deliberately-deferred historical cycle
repair (doc 13 item 9).

## Closing verification (Fix 29)

[`fixes/29-encryption-pruning-verification.md`](fixes/29-encryption-pruning-verification.md)
is the **final, verification-only entry** — deliberately not an opener for more
work. It re-verified the Phase 3 encryption-at-rest + queue-pruning layer
against the deferred-batch and null-clearing write patterns introduced by
Fixes 24–28 and found every check CONFIRMED-FINE: encryption is
payload-shape-agnostic, `deferPush` defers only the flush (never the
encryption), a single `push()` handles the 7-row cascade batch, `{ field: null }`
survives the client round-trip (the loss is precisely the server-side
`cleanPayload`), interrupted batches stay encrypted at rest and retry the same
envelopes, and pruning never touches `sync_id_map`. No bug was found. The only
new item surfaced is a low-priority residual — `sync_id_map` grows
append-only and unbounded with no pruning story — which is out of scope here and
needs no follow-up phase. The 16 → 15 → 14 sequence's interaction with the
encryption/pruning layer is closed.
