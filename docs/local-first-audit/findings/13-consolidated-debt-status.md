# Consolidated Deferred-Debt Status (Re-audit of every "Noticed but not fixed")

This consolidates every deferred item from the "Noticed but not fixed" sections
of `../fixes/02-phase2a-fixes.md` through `../fixes/10-phase-C-fixes.md`, plus the cross-finding
interactions in `07-timing-multiuser-investigation.md`, into one de-duplicated
list. Each item was re-verified against current code. No changes were made.

Classification legend:
- **Moot** — now closeable: no longer applicable, fixed incidentally, or
  superseded.
- **Still deferred, low-risk** — still open, no new producer, low urgency.
- **Still deferred, higher-priority** — still open and now more relevant given
  later-phase changes.
- **Needs product decision** — cannot be closed without a human decision
  (truncation limits, old-app-version field presence).

| # | Deferred item (source) | Re-verified current status | Classification |
| --- | --- | --- | --- |
| 1 | Cross-batch client-UUID→server-ID FK mapping (Finding #4; Phase 2a item 1, Phase 2e item 1, echoed in A/B/C). Every remap is same-batch only; a parent pushed in an earlier `push()` with a child referencing its client UUID later is rejected (or, for `share_grants.resourceId`, silently stored with the UUID). | **Partially closed — Strategy 16-A implemented.** No persistent UUID→Convex `_id` map existed anywhere; `SyncEngine` (`lib/sync/SyncEngine.ts:367-388`) applied `insertIdMap` only to the row represented by the accepted insert in the current batch. Fix 24 (`../fixes/24-cross-batch-fk-map.md`) added the persistent local `sync_id_map`, wrote it for every accepted insert (text-PK and convexId-keyed alike), and made every child-FK repository method resolve through it at enqueue time — closing the loud-rejection (fitness exercises, finance transactions), silent-corruption (share_grants, splits, rate periods, amortization events, recurring, loans), and never-resolvable-UUID (fitness/health text-PK) failure modes for the enumerated methods. **16-B/C/D remain future options, not required** (16-D's `deferPush` ordering is noted as cheap complementary hardening). | Partially closed (16-A done; 16-B/C/D remain future options) |
| 2 | Batch ordering within `applyChanges` still matters (Phase 2a edge case, Phase 2e item 6). Parent must precede child in the `changes` array for `insertIdMap` to populate in time. | **Still open.** The queue enqueues parents first in every flow examined, but nothing enforces it; a child-first batch fails loudly (rejected) rather than silently corrupting. Same-batch FK remaps (2a/2e) all depend on this ordering. | Still deferred, low-risk (fail-loud behavior, no corruption) |
| 3 | Initial rate period created in `loanRepository.create()` is never enqueued (Phase 2a item 3; part of divergent loan lifecycle #35). | **Closed (Fix 25).** `loanRepository.create` now enqueues the seed `origin="agreed"` rate period in the same deferred push batch as the loan (two-phase design, `../fixes/25-lifecycle-loan-recurring-autolink.md`). | Moot (creation path now pushes the rate period) |
| 4 | `recordDeletion` still targets a single user per call; other delete fan-out paths only tombstone the authenticated caller (Phase 2a item 4, Phase B item 3). | **Still open.** Phase 2a fixed the grant-revoke two-sided tombstone (by `(table, record, user)`); Phase B added watermark fan-out for `finance_transactions`, but generic `applyChanges` deletes still `recordDeletion(ctx, userId, …)` for the caller only. Tombstone **delivery** for shared rows remains separate from watermark **notification**. | Still deferred, low-risk (sharing deletions of shared resources are uncommon; watermark now notifies grantees to pull) |
| 5 | SyncEngine post-push `convex_id` update only runs when `$client.runAsync` is available (Phase 2a item 5). | **Still open.** `SyncEngine.ts:380-387` guards on driver capability; on drivers without it the local `convexId` stays a UUID. No phase changed the driver contract. | Moot in practice — every production driver used (expo-sqlite, wa-sqlite) provides `runAsync`; the guard is defensive. Noted as drift risk if a future driver lacks it. |
| 6 | Finding #12 case 2 — sync-applied writes don't update Convex cycle accumulation (Phase 2b item 1). | **Closed for inserts; update/delete parity still open.** Phase C added the `applyTransactionToCreditCardCycle(ctx, tx, +1)` call on the `finance_transactions` **insert** branch only. Update/delete branches remain raw (see item 7). | Moot for inserts; residual is item 7 |
| 7 | **Update/delete parity** for Finding #12 cycle accumulation (Phase C item 1, Phase 2b item 1, 07 interactions). Sync `update`/`delete` on a credit account still leaves the server cycle stale; a later legacy diff assumes the original contribution was applied. | **Closed (Fix 28).** The `applyChanges` update branch now calls `applyTransactionDiffToCycles(oldTx, newTx)` (reverse-old / apply-new) and the delete branch calls `applyTransactionToCreditCardCycle(oldTx, -1)`, exactly like `updateTransaction`/`deleteTransaction`. Old-doc capture is the pre-patch/pre-delete doc already fetched for ownership; the update's post-patch state is `{...doc, ...cleanPayload(payload)}`. `../fixes/28-server-trigger-parity.md`. | Moot (closed by Fix 28) |
| 8 | Server balance and monthly-summary triggers for sync-applied writes (Phase C item 2; Finding #12). Raw sync path does not call `applyTransactionToSummaries` / maintain `finance_account_balances`. | **Closed (Fix 28).** `maintainTransactionDerivedData` (a faithful port of the direct-mutation trigger in `convex/finance/functions.ts`) now runs on the sync insert **and** update **and** delete branches: `finance_account_balances` via `movementForAccount` diffs and `finance_monthly_summaries` (+ `loan.totalPaid`/`saving.totalSaved`) via `applyTransactionToSummaries`. Insert now does all three (Phase C was cycle-only). `../fixes/28-server-trigger-parity.md`. | Moot (closed by Fix 28) |
| 9 | Historical cycle repair for already-stale `finance_recurring` amounts (Phase C item 3). Pre-existing stale cycles are not rebuilt. | **Still open.** Phase C fixes future accepted inserts only; no migration/repair strategy exists. | Still deferred, low-risk (unknown how many stale cycles exist in prod; only affects credit accounts, and local Phase 2b math keeps the originating device correct until a pull overwrites) |
| 10 | Legacy hard deletes leave no tombstones (Phase 2b item 2, Phase 2c item 3): `deleteRoutine`'s cascade, `unassignDay`, empty-note delete, `applySplit` re-split, workout-log deletes — raw `ctx.db.delete` without `recordDeletion`. | **Still open.** Confirmed unchanged in `convex/workout/routines.ts`, `calendar.ts`, `workoutLogs.ts`, `convex/finance/splits.ts`. Other devices keep stale local child rows. | Still deferred, low-risk (no new producer; only affects legacy direct writes, which are dead UI paths) |
| 11 | Server-side soft-deletes are not translated into local deletes (Finding #6 blast radius; Phase 2c item 2, Phase 2b item 2). A pulled row with `deletedAt` is silently dropped by Drizzle, never removed. | **Still open.** `fitness_exercises`, `fitness_workouts`, `health_events`, `health_tracker_items` still carry server `deletedAt`; local schema has none. `WorkoutDetailModal`'s `deleteWorkout` is the only reachable soft-delete, and it is orphaned UI (see doc 11). | Still deferred, low-risk (only reachable through legacy/orphaned paths) |
| 12 | Tombstone deletes for `finance_monthly_summaries` arrive with an empty payload, so the Phase 2c fix's `(userId, monthKey)` match can't fire and the delete no-ops (Phase 2c item 1, Phase 2d edge case). No producer exists; the `recordId` format is undefined. | **Still open.** Phase 2d rejects client **pushes** to the table, and no repository enqueues it; the pull-side tombstone format is still unspecified. | Moot (no producer, and Phase 2d made the push path loudly rejected; if a future producer appears, the `recordId` format must be specified — documented, not guessed) |
| 13 | `lib/db/migrate.ts` bootstrap schema drift: creates `is_deleted` / `deleted_at` columns the Drizzle schema no longer declares (Phase 2c item 4). | **Still open.** Confirmed at `lib/db/migrate.ts:33,58,78,108,119` (`is_deleted`) and `:153` (`deleted_at`). Harmless (Drizzle filters against declared columns) but drift between bootstrap and migration-derived schema. | Still deferred, low-risk (cosmetic; Drizzle never references the extra columns) |
| 14 | Truncation limits (300 / 500) deliberately not raised (Phase 2d item 1). Product decision on limits. | **Closed by Fix 23.** The limits no longer exist — every Finding #9 capped read was replaced with cursor-based pagination (`collectAllPaginated`, `../fixes/23-shared-snapshot-pagination.md`), so raising-vs-keeping is moot. The Phase 2d `*_truncated` warnings had no call sites left and were removed (the `warnIfTruncated` helper is retained as defense-in-depth). | Moot (resolved in Fix 23) |
| 15 | Full pagination for shared snapshots — Finding #9's real fix (Phase 2d item 2). Logging-only mitigation; a grantee still receives at most 300 of a larger dataset. | **Closed by Fix 23.** `convex/finance/sharedAccess.ts` (7 reads), the sync owner cascade + budget-delete detach (`convex/sync/index.ts`), and all four grant listers (`convex/shared/sharing/grants.ts`) now paginate via Convex's `.paginate()`; regression tests seed 350 rows / 550 grants and assert full delivery across pages. | Moot (resolved in Fix 23) |
| 16 | `findGrant` logs a potential truncation on a hot-ish path (Phase 2d item 4). | **Closed by Fix 23.** The `.take(500)` and its warning were removed — `findGrant` now paginates fully like the other grant listers, so the "only fires when a single owner+resource has ≥ 500 grants" concern no longer applies. | Moot (resolved in Fix 23) |
| 17 | `routineRepository.create()` never enqueues its locally-inserted exercises (Finding #34; Phase 2e item 7). | **Closed.** `lib/repositories/fitness/routineRepository.ts` `create()` now enqueues one `fitness_exercises` insert per attached exercise (with `convexId` = local `id`, matching `addExercise`), parent-first, reusing the exact Phase 2e `addExercise` record shape `applyChanges` already handles. 2 regression tests added (`lib/repositories/fitness/routineRepository.test.ts`), both fail on pre-fix code; suite stable. See `../fixes/14-finding-17-exercise-sync-fix.md`. | Moot (fixed in Finding #17 fix) |
| 18 | `health_tracker_items` has no local producer (Phase 2e item 2); the FK remap is defensive. | **Still open.** Confirmed: only read in `lib/repositories/health/trackerRepository.ts:240`; no `enqueueWrite` targets it. No phase created a producer. | Moot (defensive remap correct; no producer reachable) |
| 19 | `finance_notifications.loanId` — no local insert producer (Phase 2e item 3); remap is defensive. | **Still open.** `loanNotificationRepository` only reads/dismisses; notifications are seeded server-side and pulled. No producer added by B/C. | Moot (defensive remap; no producer reachable) |
| 20 | `finance_loans.recurringId` / `finance_recurring.loanId` / `finance_recurring.budgetRuleId` — no current same-batch producer (Phase 2e item 4); the local loan lifecycle omits linked recurring (#35). | **Closed for creation (Fix 25).** `loanRepository.create` now produces the linked recurring (enqueued, `loanId` set), patches `loan.recurringId` in a second push once the recurring round-trips, and auto-links/creates the budget rule (`budgetRuleId` set); `recurringRepository.create` auto-links/creates a budget rule when none is supplied. Same-batch ordering holds via the 16-D `deferPush` pattern. Residual: the **update/delete** lifecycle (15-C/15-D) is still open. | Moot for creation-time auto-linking (Fix 25); update/delete FK maintenance remains future work |
| 21 | Divergent loan / recurring lifecycle logic — local vs Convex duplicate business logic (original audit #35/#36; reconfirmed in 2a/2e). | **Fully closed (Fix 27).** `loanRepository.create` matches the deleted `createLoan` (linked recurring, `recurringId` patch, budget-rule auto-link, seeded rate period enqueued, prorated first-installment transaction, `startsNextMonth` deferral, `firstInstallmentConsumedAt` semantics — `../fixes/25-lifecycle-loan-recurring-autolink.md`). `loanRepository.update` matches the deleted `updateLoan` (exact engine-affecting guard, engine recompute, `nextReviewDate` recompute, first-installment tx reconciliation, `accountId`/`categoryId` propagation to the linked recurring, recurring `amount`/`dayOfMonth` sync); `loanRepository.applyRateReview` matches the deleted `applyRateReview` (installment recompute, loan patch, recurring `amount`, `loan_rate_review` notification dismissal); `useRateReviewForm` wires the dead `nextReviewDate` field (`../fixes/26-lifecycle-loan-update-ratereview.md`). `recurringRepository.create` auto-links budget rules. **`loanRepository.deleteLoan` now matches the deleted `deleteLoan`** (rate periods, amortization events, and notifications deleted; `finance_transactions.loanId` nullified via the transaction write path — never a delete; linked recurring deleted; loan last — one deferred push batch, children before parent, graceful no-ops for every optional piece — `../fixes/27-lifecycle-loan-delete-cascade.md`). **Thread 2 (local lifecycle divergence) is fully closed: create + update/review + delete all done.** Doc 21's `BudgetSwitcher`/`syncWithRecurrings` port (fixes/20) remains. | Moot (fully closed by Fixes 25/26/27 — the create, update/review, and delete sides of #35/#36 are all ported) |
| 22 | Divergent transaction lifecycle — credit-cycle accumulation (original audit #37). | **Closed for the local path.** Phase 2b wired `applyTransactionToCreditCardCycle` into local `applyTransactionTriggers` (insert/update/delete, verified at `transactionRepository.ts:186,222,252`); Phase C closed the sync-insert server path. Residual = item 7 (sync update/delete) and item 8 (server balance/summary), not the local write path. | Moot (local side done; residuals tracked as 7/8) |
| 23 | Strategy 7-A / server upper-bound cursor (Phase A item 1; 07 investigation). Deliberately deferred; `300_000` client overlap + empty-page retry is the only mitigation. | **Still open and still deliberately deferred.** No server sequence, no upper-bound field, no snapshot timestamp. `PULL_OVERLAP_MS = 300_000` (`SyncEngine.ts:70`) plus the same-cursor empty-page retry remain the only defenses. No phase added 7-A. | Still deferred, low-risk (documented residual: multi-page pulls have no single snapshot bound; a >5-min clock-jump/outage can still skip a row) |
| 24 | Old app versions still use the unsafe pre-Phase-A cursor behavior (Phase A item 4). | **Still open.** Server cannot force overlap/retry on old clients; a mixed-version deployment is safe only because the protocol is unchanged. Field presence cannot be determined from this repo (same evidence gap as doc 12). | Needs product decision (whether to keep supporting old clients; gated on field inventory) |
| 25 | Finding #10 fan-out complete only for `finance_transactions` (Phase B item 1); deferred for `finance_recurring`, `finance_loans`, `finance_split_items`, `finance_categories`, `finance_stores`, `finance_budget_rules`, and non-finance tables. | **Still open.** Phase B added fan-out to the transaction insert/update/delete branches only; no other shared-capable table was touched. | Still deferred, low-risk (grantee-originated writes on those tables remain stale-until-backstop; transaction is the common shared-write case and is covered) |
| 26 | Update-move resource coverage for fan-out (Phase B item 2). | **Still open.** The update branch fans out to `doc.accountId` + a distinct payload `accountId`; a move where the payload can't identify old/new reliably would need revisiting. No evidence the representation changed. | Moot (documented as a "if this ever can't be identified" guard; current payload shape reliably distinguishes) |
| 27 | No all-table affected-user framework; `granteeWatermarkIds` not generalized (Phase B item 4). | **Still open.** Each branch calls `bumpWatermarksForResource` directly. | Moot (a general framework is a refactor preference, not a correctness gap; the transaction case that matters is covered) |
| 28 | `weight.ts:294` patches `health_trackers.lastEventAt` without `updatedAt` (Phase 2b item 3) — the one legacy write still missing the timestamp. | **Still open.** Confirmed at `convex/health/weight.ts:294`. The patched row still carries `updatedAt` from its `ensureTracker` insert, so pull visibility is only at risk if the patch is the *only* change. `saveSetup` (the caller) is dead UI (doc 12, health). | Still deferred, low-risk (dead code path; fix it when the health legacy functions are removed or resurrected) |
| 29 | trackerGoals writes in `weight.ts` (Phase 2b item 5; original audit #43). | **Closed.** Table, legacy `convex/finance/goals.ts` CRUD, the `saveSetup` goal-write block, the dead `getSetupState`/`getDashboard` readers, the vestigial `FinanceGoal` type, and `migrateToGoals.ts` Pass C all removed. No backfill — user explicitly accepted loss of the 2 prod weight-goal rows (backfill plan `../plans/15-trackerGoals-backfill-plan.md` superseded). See `../fixes/15-trackerGoals-deletion.md`. | Moot (closed in `../fixes/15-trackerGoals-deletion.md`) |
| 30 | Truncation / shared-snapshot behavior can combine with #7 and #10 (07 cross-finding interactions). A missed shared child can be caused by #7, #9, or the shared loader; logs can't distinguish without cursor telemetry. | **#9 leg closed by Fix 23** (full pagination); the observability gap and the #7/#10 legs remain as documented. | Still deferred, low-risk (documented interaction; #9 truncation is no longer a cause) |
| 31 | `health_tracker_items`, `finance_notifications`, and the defensive FK remaps remain unreachable (Phase 2e items 2-3, 5). | **Still open** but confirmed no producer was created by Phase B/C/2e. | Moot (defensive code correct and inert) |

---

## Summary count

| Classification | Count |
| --- | --- |
| **Moot / safely closeable** | **19** (items 3, 5, 6-inserts, 7, 8, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 26, 27, 29, 31) |
| **Still deferred, low-risk** | **10** (items 2, 4, 9, 10, 11, 13, 23, 25, 28, 30) |
| **Still deferred, higher-priority** | **0** |
| **Partially closed** | **1** (item 1 — Strategy 16-A implemented; 16-B/C/D remain future options) |
| **Needs product decision** | **1** (item 24) |

Total items: **31** de-duplicated (some entries carry sub-items; counts reflect the
table rows above). Items 14/15 were reclassified **Moot** by
`../fixes/23-shared-snapshot-pagination.md` (Finding #9 fully resolved). Item 1
was reclassified **Partially closed** by `../fixes/24-cross-batch-fk-map.md`
(Strategy 16-A landed; 16-B/C/D remain documented future options). Items 3 and
**20** were reclassified **Moot** and item **21** reclassified **Partially
closed** by `../fixes/25-lifecycle-loan-recurring-autolink.md` (creation-time
loan/recurring auto-linking implemented; the update/delete lifecycle — 15-C/
15-D — remained). Fix 26 (`../fixes/26-lifecycle-loan-update-ratereview.md`)
closed item 21's **update/review** side (15-C). Fix 27
(`../fixes/27-lifecycle-loan-delete-cascade.md`) closed item 21's **delete**
side (15-D), reclassifying item 21 **Moot** — **Thread 2 (local lifecycle
divergence) is fully closed.** Fix 28
(`../fixes/28-server-trigger-parity.md`) closed items **7** and **8**
(server update/delete cycle parity + balance/monthly-summary maintenance for
sync-applied writes) — **Thread 1 (server derived-data parity) is fully
closed for go-forward correctness**, leaving only the deliberately-deferred
item 9 (historical cycle repair).

### What this means for closing the migration

- **19 of 31 items can be closed as moot** with no work beyond updating this
  doc — they were superseded by later phases or never had a reachable producer.
  Items 12, 16, 18, 19, 26, 27, 31 are "close the defensive-code note"; 22 is
  done; 5 and 6-inserts are done/incidental; **17 was fixed** (Finding #17 fix —
  `routineRepository.create()` now enqueues its exercises); **29 was closed**
  (trackerGoals deletion — `../fixes/15-trackerGoals-deletion.md`). Fix 23 added
  **14 and 15** (Finding #9's truncation limits and full shared-snapshot
  pagination — see `../fixes/23-shared-snapshot-pagination.md`). Fix 27 closed
  **21** (the loan/recurring **delete** lifecycle — `../fixes/27-lifecycle-loan-delete-cascade.md`).
  **Fix 28 closed 7 and 8** (server trigger parity for sync-applied transaction
  writes — `../fixes/28-server-trigger-parity.md`), bringing the
  moot/closeable total to **19 of 31** and **emptying the higher-priority
  category entirely.**
- **The genuinely open work is now one thread plus the deferred residuals:**
  1. ~~**Server-side derived-data parity** (items 7, 8, 9) — **fully closed for
     go-forward correctness.**~~ Items 7 and 8 landed in
     `../fixes/28-server-trigger-parity.md` (sync update/delete cycle
     accumulation, server balance/monthly-summary triggers for sync-applied
     writes). Item 9 (historical cycle repair for already-stale cycles) is a
     separate, deliberately-deferred migration/repair task.
  2. **Cross-batch FK mapping + cursor depth** (items 1, 2, 23): the
     same-batch-only limitation is **partially closed** — item 1's Strategy 16-A
     (persistent local `sync_id_map` + enqueue-time resolution) landed in
     `../fixes/24-cross-batch-fk-map.md`; 16-B/C/D remain future options. Items 2
     (batch ordering) and 23 (server upper-bound cursor) stay as the deliberately
     deferred "known architectural limits."
  3. ~~**Local lifecycle divergence** (items 3, 20, 21) — **fully closed.**~~
     The creation-time side (items 3, 20, and the create half of 21) landed in
     `../fixes/25-lifecycle-loan-recurring-autolink.md`, the update/review side
     (15-C) in `../fixes/26-lifecycle-loan-update-ratereview.md`, and the
     **delete side (15-D)** in
     `../fixes/27-lifecycle-loan-delete-cascade.md`. **Thread 2 is closed in
     full — 15-A through 15-D are all implemented.**
- **One item needs a human decision** (24 old-app
  versions) before it can be closed. The truncation-limits decision
  (items 14/15) is now moot — resolved by Fix 23.

The migration is therefore **explicitly and narrowly incomplete**: the sync
engine's 12 findings are closed, and of the original three deferred threads,
**Thread 2 (local lifecycle divergence) is fully closed** by Fixes 25/26/27 and
**Thread 1 (server derived-data parity) is fully closed** by Fix 28 — completing
the 16 → 15 → 14 sequence. What remains is Thread 3's residuals (items 2/23 +
the optional 16-B/C/D), the deliberately-deferred historical cycle repair
(item 9), and the single human decision (item 24 old-app versions). **Priority
4 (dead functions) is fully executed**: doc 12's safe-to-remove and
needs-decision categories were both cleared
(`../fixes/21-dead-functions-cleanup.md`,
`../fixes/22-needs-decision-cleanup.md`), which also closed item 24's
old-app-version gate for the dead-function cleanup — the 2-user household
confirmed both are on the current version.
