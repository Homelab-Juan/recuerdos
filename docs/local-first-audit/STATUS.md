# Sync Engine Audit Status

- [x] 1. Missing local `updatedAt` and legacy timestamp/watermark writes — **partial**
- [x] 2. `finance_monthly_summaries` metadata/delete mismatch — **partial** (delete branch fixed in Phase 2c; tombstone no-op gap remains)
- [x] 3. `finance_monthly_summaries` / `sync_deletions` no-op acceptance — **confirmed** (fixed in Phase 2d)
- [x] 4. Foreign-key remapping coverage — **confirmed**
- [x] 5. Missing local `convexId` on loan children — **confirmed**
- [x] 6. `deletedAt` field mismatch — **partial** (pull-side handling confirmed harmless in Phase 2c; server soft-delete → local delete still open)
- [x] 7. Pull cursor advancement race — **confirmed**
- [x] 8. Shared loan/split child omission — **confirmed** (fixed in Phase 2c)
- [x] 9. Shared-data `.take(300)` truncation — **confirmed** (observability added in Phase 2d; pagination still open)
- [x] 10. Watermark fan-out — **partial**
- [x] 11. Tombstone collision — **confirmed**
- [x] 12. Duplicate trigger paths and stale derived data — **confirmed**

## Phase 2a fixes

- [x] **Fix 1 — Missing local `convexId` on loan children (Finding #5)** —
  `loanRepository.ts` now sets `convexId` (client UUID) on the three loan-child
  insert sites so the SyncEngine post-push update matches. Done; 2 regression
  tests added, suite stable (see `02-phase2a-fixes.md`).
- [x] **Fix 2 — Tombstone collision on grant revocation (Finding #11)** —
  `recordDeletion` dedup key now includes `userId` via the new
  `by_record_user` index on `sync_deletions`; both owner and grantee get their
  own tombstone. Done; 2 regression tests added, suite stable.
- [x] **Fix 3 — Foreign-key remapping for loans (Finding #4, loans only)** —
  `applyChanges` now remaps `loanId` (and `principalTransactionId` /
  `feeTransactionId`) on loan-child inserts through `insertIdMap` within the
  same batch. Done (partial scope: loans only); 2 regression tests added, suite
  stable.

## Phase 2b fixes

- [x] **Fix 1 — Legacy Convex writes missing server-side `updatedAt` (Finding
  #1)** — every `ctx.db.insert`/`ctx.db.patch` on a synced table in
  `convex/workout/routines.ts`, `calendar.ts`, `workoutLogs.ts`,
  `convex/shared/trackerUtils.ts`, `convex/finance/splits.ts`, and
  `convex/finance/loans.ts` now stamps `updatedAt` (schema field stays
  optional). Also fixed `seedRateReviewNotifications` so a brand-new
  notification adds its owner to `ownersToBump` (watermark now bumps on seed,
  not just on overdue-flip). Done; 11 regression tests added, suite stable.
- [x] **Fix 2 — Local credit-card cycle accumulation (Finding #12, case 1)** —
  new local port of `applyTransactionToCreditCardCycle` in
  `lib/repositories/finance/triggers.ts`
  (`computeCycleAccumulationOps` + `applyTransactionToCreditCardCycles`),
  wired into `applyTransactionTriggers`, so a local transaction write on a
  credit account updates the local open-cycle amount on `finance_recurring`.
  Non-credit accounts are untouched. Done; 16 regression tests added, suite
  stable. (Case 2 — sync-applied writes not updating the Convex-side cycle
  accumulation — remains open, see `03-phase2b-fixes.md`.)

## Phase 2c fixes

- [x] **Fix 1 — `finance_monthly_summaries` delete branch uses undefined
  `convexId` (Finding #2)** — `SyncEngine.applyPulledRecords` delete branch now
  special-cases `finance_monthly_summaries`, matching the local `(userId,
  monthKey)` key (mirroring the insert/update special case) instead of the
  nonexistent `convex_id` column. Defensive: no producer exists today, but the
  old generic branch rendered an invalid `WHERE = ?` SQL. Done; 3 regression
  tests added (2 fail on pre-fix code), suite stable (see
  `04-phase2c-fixes.md`).
- [x] **Fix 2 — Shared loan children + split items omitted for grantees
  (Finding #8)** — the `via_loans` loader now unions loans shared to the
  requester (via `loadSharedFinanceSnapshots`) with owned loans so grantee pulls
  include `finance_loan_rate_periods` / `finance_loan_amortization_events`;
  `finance_split_items` moved from the per-user strategy to `via_grants` with an
  owned branch in `loadOwnedFinanceRows` and a shared branch in
  `loadSharedFinanceEntities` (same account-grant lookup the transactions branch
  uses). Done; 6 regression tests added (2 fail on pre-fix code), suite stable.
- [x] **Fix 3 — Pulled `deletedAt` field (Finding #6)** — investigated,
  **confirmed harmless, no code change**: Drizzle's SQLite dialect filters
  insert/update values against declared columns, so the server-side `deletedAt`
  on `fitness_exercises` / `fitness_workouts` / `health_events` /
  `health_tracker_items` is silently dropped; no local code reads a
  `deletedAt`-shaped field. 3 regression-guard tests added to lock in the
  silent-drop behavior. (Server soft-deletes are still not translated into
  local deletes — a data-visibility gap, not a stale-field-read bug.)

## Phase 2d fixes

- [x] **Fix 1 — No-op `applyChanges` cases for `finance_monthly_summaries` /
  `sync_deletions` (Finding #3)** — a client push to either server-write-only
  table used to fall through the switch, be reported **accepted**, and bump the
  watermark while persisting nothing. `applyChanges` now rejects both via a
  `SERVER_WRITE_ONLY_TABLES` guard (with a `[sync-mutation]` reason log) before
  the switch. Pull paths are untouched. Done; 5 regression tests (4 new in
  `sync.clientWriteReject.test.ts` + strengthened assertions in
  `sync.watermarkCoverage.test.ts`), all fail on pre-fix code, suite stable.
- [x] **Fix 2 — Shared-data truncation observability via `.take(N)` warnings
  (Finding #9)** — every capped shared-snapshot read
  (`convex/finance/sharedAccess.ts` ×7, `convex/sync/index.ts` owner cascade,
  `convex/shared/sharing/grants.ts` ×4) now fires a
  `LOG  [finance] *_truncated` `console.warn` when `.take(N)` returns exactly N
  rows (the only signal Convex gives that the real dataset is larger). New
  helper `convex/shared/log.ts` (`warnIfTruncated`), matching the existing
  `LOG  [finance]` convention. Limits left unchanged; no caller-facing shape
  changed. Done; 4 regression tests added (`sync.sharedTruncation.test.ts`), 2
  fail on pre-fix code, suite stable. Full pagination remains a future
  product decision informed by the new logs.

## Phase 2e fixes

- [x] **Foreign-key remapping for the remaining Finding #4 tables (all except
  loans)** — `applyChanges` now resolves, via `insertIdMap` within the same
  batch (the Phase 2a loans pattern), every remaining FK in the Finding #4
  inventory: fitness (`fitness_exercises.routineId`,
  `fitness_calendar_assignments.routineId`, `fitness_workout_logs.exerciseId`,
  `fitness_exercise_notes.exerciseId`), health (`health_events.trackerId` /
  `parentEventId`, `health_tracker_items.trackerId` / `parentId`), and finance
  (`finance_accounts.parentAccountId`, `finance_categories.parentId` +
  per-element `parentIds`, `finance_loans.accountId` / `recurringId`,
  `finance_recurring.accountId` / `categoryId` / `loanId` / `budgetRuleId` /
  `creditAccountId`, `finance_budget_rules.categoryId` / `budgetId` / `goalId`
  — with the `budgetId` inconsistency fixed so the **resolved** value is now
  persisted, `finance_goals.categoryId`, `finance_split_items.transactionId` /
  `categoryId` / `savingId`, `finance_notifications.loanId`,
  `share_grants.resourceId`). `user_preferences.activeBudgetId` verified
  already-correct (no code change, regression test added).
  `finance_loans.counterpartyId` and `share_grants.ownerId`/`granteeId` are
  auth user IDs and are deliberately not remapped. Done; 13 regression tests
  added across 5 new files, suite stable (final flake-free run: 1448 passed,
  11 failed — same 11 pre-existing). Same-batch only; cross-batch mapping
  remains out of scope (see `06-phase2e-fixes.md`).

## Timing & multi-user investigation

- [x] **Investigation — Findings #7, #10, and #12 case 2** — detailed scenarios,
  mitigation coverage, candidate strategies, risk assessment, and cross-finding
  interactions are documented in `07-timing-multiuser-investigation.md`. No
  fixes have been applied for the cursor race, grantee-originated watermark
  fan-out, or sync-applied Convex cycle accumulation.

## Phase A fixes

- [x] **Finding #7 — cursor overlap and empty-pull retry (client-side)** —
  `SyncEngine.pull()` in `lib/sync/SyncEngine.ts` now (1) queries every pull
  from `effectiveSince = max(0, storedSince - 300_000)` (a fixed five-minute
  overlap computed once per pull run), (2) retries an ordinary empty page once
  with the exact same `since` and page cursor before processing it, and (3)
  never advances `sync_meta.lastPulledAt` on an ordinary empty page (ciphertext
  rewinds below `storedSince` still rewind, non-empty pages still advance).
  Wire protocol and `PullResult` unchanged; no Convex file touched. Done; 5
  regression tests added in `lib/sync/SyncEngine.cursor.test.ts` (4 fail on
  pre-fix code; the ciphertext-rewind guard passes both ways), suite stable
  (final flake-free run: 1453 passed, 11 failed — same 11 pre-existing). See
  `08-phase-A-fixes.md`.

## Phase B fixes

- [x] **Finding #10 — `finance_transactions` watermark fan-out (server-side)** —
  `applyChanges` in `convex/sync/index.ts` now fans out for the
  `finance_transactions` insert/update/delete branches: it reuses the existing
  `bumpWatermarksForResource` helper unchanged (bumps every active grantee of
  the transaction's account) plus an explicit owner bump (skipped when the owner
  is the caller, since the existing final caller bump covers it). Update handles
  both old (`doc.accountId`) and, when present as a distinct string, the
  payload's target `accountId`; delete saves `doc.accountId` before the hard
  delete. This is a deliberate correction to the plan's Steps 2-4 (the helper
  bumps grantees only, never the owner), needed to satisfy the plan's own
  Summary goal and Step 6 test 1. No schema/migration/index change; the final
  caller bump and `share_grants` grantee loop are untouched. Done; 5 regression
  tests added in `convex/tests/sync.transactionWatermarkFanout.test.ts` (all 5
  fail on pre-fix code), suite stable (final flake-free run: 1458 passed, 11
  failed — same 11 pre-existing). See `09-phase-B-fixes.md`.

## Phase C fixes

- [x] **Finding #12, case 2 — sync-applied transaction inserts now update the
  Convex billing cycle (server-side, insert-only)** — a `finance_transactions`
  insert arriving through `applyChanges` was previously stored raw while the
  server's `finance_recurring` cycle amount stayed stale. The insert branch now
  calls the existing `applyTransactionToCreditCardCycle(ctx, tx, +1)` helper
  immediately after `ctx.db.insert`, passing the actual Convex transaction ID
  (`insertIdMap[recordId]`) and the resolved account ID (`realAccountId`,
  including same-batch remapping) — never the client UUID. Strategy 12-A
  insert-only: update/delete diff parity, server balance/summary triggers, and
  historical cycle repair are explicitly deferred. No schema/migration/index
  change; the update and delete branches and the `accepted`/watermark paths are
  untouched. Done; 3 regression tests added in
  `convex/tests/sync.transactionCycleAccumulation.test.ts` (positive tests 1
  and 3 fail on pre-fix code for the intended reasons; guard 2 passes both
  ways), suite stable (final flake-free run: 1461 passed, 11 failed — same 11
  pre-existing). See `10-phase-C-fixes.md`.

## Finding #17 fix

- [x] **`routineRepository.create()` now enqueues its exercises (original audit
  Finding #34; consolidated-debt item #17, classified "still deferred,
  higher-priority")** — `create()` locally inserted the exercises attached to a
  new routine but only enqueued the routine insert, so the exercises were
  invisible to Convex and every other device. It now builds each exercise row
  with `convexId` = local `id` (matching `addExercise`) and enqueues one
  `fitness_exercises` insert per exercise, parent-first, reusing the exact
  Phase 2e `addExercise` record shape that `applyChanges` already handles
  (resolving `routineId` via `insertIdMap` in the same batch). Purely a
  repository change — no Convex file, schema, migration, or provider touched.
  Done; 2 regression tests added in
  `lib/repositories/fitness/routineRepository.test.ts` (both fail on pre-fix
  code for the intended reasons), suite stable (full run: 1463 passed, 11
  failed — same 11 pre-existing; targeted repository+sync suites 181/181). See
  `14-finding-17-exercise-sync-fix.md`.

## trackerGoals deletion

- [x] **`trackerGoals` table and all dead code removed (debt item #29)** — the
  legacy Convex-only goals table (`convex/schema.ts`), the whole
  `convex/finance/goals.ts` CRUD file (+ its `convex/finance/index.ts`
  re-export), the `saveSetup` goal-write block in `convex/health/weight.ts`, the
  dead `getSetupState`/`getDashboard` `trackerGoals` readers in
  `convex/health/dashboard.ts`, the vestigial `FinanceGoal`/`FinanceGoalProgress`
  types in `domains/finance/types/finance.types.ts`, and `migrateToGoals.ts`
  Pass C were deleted. Per explicit user decision the planned backfill
  (`plans/16-trackerGoals-backfill-plan.md`) was **not** run — the 2 prod
  weight-goal rows' data is intentionally lost; `health_trackers.config` was not
  touched. Full suite: 1463 passed / 11 failed (same 11 pre-existing), tsc 44
  pre-existing errors (none new), lint/check-domains/check-sync clean. See
  `16-trackerGoals-deletion.md`.

## Final migration closure investigation

A read-only closing investigation of the two untouched original-audit
priorities (Priority 1: six direct-Convex UI components; Priority 4: ~174 dead
server functions) plus a fresh re-audit of every deferred "Noticed but not
fixed" item. Three new documents, no code changes:

- [`11-ui-migration-investigation.md`](11-ui-migration-investigation.md) — Part 1:
  per-component current behavior, local-equivalent status, effort estimate,
  risk notes (with the 2e/B/C phase coupling that changed each risk profile),
  and a proposed 6-step migration order.
- [`12-dead-functions-inventory.md`](12-dead-functions-inventory.md) — Part 2:
  verified three-way inventory (safe-to-remove / needs-decision / keep) using
  the July-3 `usage/` telemetry, plus the trackerGoals section with measured
  row counts (prod 2, dev 1, last written 2026-05-28) and both product options.
- [`13-consolidated-debt-status.md`](13-consolidated-debt-status.md) — Part 3:
  31 de-duplicated deferred items re-verified; 9-10 closeable as moot, 13 still
  deferred low-risk, 6 still deferred higher-priority, 3 needing a product
  decision.

Bottom line on remaining work:

- **Priority 1 (6 UI components):** **100% complete.** The two read-only swaps
  (`FiltersSheet`, `CategoryTransactionsModal`), the three write ports
  (`useCycleBoundaries` → `shiftCycleEndDay`,
  `EditableBudgetCell` → `setBudgetForMonth`,
  `BudgetSwitcher` → `syncWithRecurrings`), and `WorkoutDetailModal` (closed by
  plan 17, reconnected via `onWorkoutPress`, moved into `domains/workouts/`,
  ported to local reads; see
  [`17-workoutdetailmodal-reconnect.md`](17-workoutdetailmodal-reconnect.md))
  are all migrated. Every Convex function they used has **zero `api.*`
  callers** and is reclassified **safe-to-remove** in doc 12.
- **Priority 4 (dead functions):** only ~8 rows (~14 functions) are genuinely
  live today (`users.*` writes + social). The bulk (~120+) is safe-to-remove;
  the finance dashboard/transactions/loans/health/workout read families are
  needs-decision gated on confirming old app versions left the field.
- **Deferred debt:** the genuinely open work clusters into server derived-data
  parity (sync update/delete cycle accumulation, server balance/summary
  triggers, historical cycle repair), local lifecycle divergence (the
  loan/recurring side-effect graph — `routineRepository.create` exercise sync
  is now fixed, see the Finding #17 fix section; `syncWithRecurrings` closed the
  sync direction of debt item #21, doc 21), and the deliberately-deferred
  cross-batch FK map / server upper-bound cursor. Two items need a human
  decision (truncation limits, old-app-version support) — the third,
  trackerGoals, is closed (see the trackerGoals deletion section).

The sync engine's 12 audit findings remain fully closed; the migration is now
explicitly and narrowly incomplete in exactly the areas above.

## Plan 17 — WorkoutDetailModal reconnect

- [x] **`WorkoutDetailModal` reconnected (Priority 1 component #6, closed)** —
  the orphaned modal was wired back via `WorkoutsCard`'s `onWorkoutPress` and
  moved from `domains/health/` into `domains/workouts/` so the dependency points
  the natural way. Its three Convex reads (`convex/workout/workouts.ts:
  getWorkoutDetail`, `updateWorkoutUserMetadata`, `deleteWorkout`) were ported to
  local methods on `workoutRepository` (`getById`, `updateUserMetadata`,
  `deleteWorkout`) behind a new flat `WorkoutDetail` type in `lib/types/fitness.ts`
  and a new `useWorkoutDetail(workoutId)` hook. Delete is a local hard delete
  enqueued as `fitness_workouts`/`delete` — `applyChanges` already had the
  hard-delete branch, so no sync code changed. `WorkoutsCard` gained a
  `useWriteCount` effect dependency so the list re-reads after an edit/delete.
  Done; 15 new tests (repository + screen + modal contracts), all pass,
  suite stable (1478 passed, 11 failed — same 11 pre-existing), tsc 44
  pre-existing errors (none new), lint/check-domains/check-sync clean. See
  `17-workoutdetailmodal-reconnect.md`. The three Convex functions are now
  **safe-to-remove** (updated in `12-dead-functions-inventory.md`).

## UI migration — Components 1+2 (read-only Convex consumers)

- [x] **Priority 1 components #1 and #2 migrated (steps 1-2 of the 6-step order,
  closed)** — `FiltersSheet` and `CategoryTransactionsModal` were the app's last
  read-only `useCachedQuery` finance consumers. `FiltersSheet` swapped
  `api['finance/accounts'].listAccounts` →
  `useVisibleAccounts()` and `api['finance/categories'].listCategories` →
  `useFinanceCategories()`; `CategoryTransactionsModal` swapped the same
  categories read → `useFinanceCategories()` and
  `api["finance/recurring"].listRecurring` →
  `useRecurringStatus(monthKey)`. `useFinanceScope`/`scopeQueryParams` and the
  `any` casts were dropped. All three Convex functions
  (`listAccounts`, `listCategories`, `listRecurring`) now have **zero `api.*`
  callers** in app code (verified via `rg`) and are reclassified
  **safe-to-remove** in `12-dead-functions-inventory.md`. Done; 17 new
  source-contract tests (14 fail on pre-migration code, all pass after), suite
  stable (1495 passed, 11 failed — same 11 pre-existing), tsc 44 pre-existing
  errors (none new), lint/check-domains/check-sync clean. See
  `18-ui-migration-components-1-2.md`. Steps 3-5 (`useCycleBoundaries`,
  `EditableBudgetCell`, `BudgetSwitcher`) then landed in
  `19-ui-migration-component-3-cycle-boundaries.md`,
  `20-ui-migration-component-4-budget-cell.md`, and
  `21-ui-migration-component-5-budget-switcher.md`; step 6 was closed by plan 17.

## UI migration — Component 3 (cycle-boundary shift write)

- [x] **Priority 1 component step 3 migrated (step 3 of the 6-step order,
  closed)** — the `useShiftCycleBoundary` write in `useCycleBoundaries.ts`
  stopped calling `useConvexMutation(api.finance.cycleBoundaryShift.shiftCycleEndDay)`
  and now calls the new `billingCycleRepository.shiftCycleEndDay(userId,
  cycleId, deltaDays)` port (`lib/repositories/finance/billingCycleRepository.ts`),
  which validates owner-only, shifts `cycleEndDayKey` ±1, adjusts the contiguous
  next open cycle's start, recomputes the cycle `amount` (the Phase 2b
  branch-(a) `sign * Σ amount` arithmetic) and patches `cycleAttributionStatus`
  on the boundary-day transactions — three separate `enqueueWrite`s. The
  `TransactionsScreen` call site dropped its now-unneeded `cycleId as any`
  cast. `finance/cycleBoundaryShift.shiftCycleEndDay` now has **zero `api.*`
  callers** in app code (verified via `rg`) and is reclassified
  **safe-to-remove** in `12-dead-functions-inventory.md` (function not deleted —
  dead-functions cleanup pass). Components 4-5 (`EditableBudgetCell`,
  `BudgetSwitcher`) landed next (docs 20 and 21). Done; 19 new tests (9 repository
  + 6 hook contract
  + 4 screen contract, all fail on pre-migration code, all pass after), suite
  stable (1514 passed, 11 failed — same 11 pre-existing), tsc 44 pre-existing
  errors (none new), lint/check-domains/check-sync clean. See
  `19-ui-migration-component-3-cycle-boundaries.md`.

## UI migration — Component 4 (EditableBudgetCell budget-rule write)

- [x] **Priority 1 component step 4 migrated (step 4 of the 6-step order,
  closed)** — the year-grid cell edit in `EditableBudgetCell.tsx` stopped calling
  `useOptimisticConvexMutation(api['finance/budgetRules'].setBudgetForMonth, …)`
  (with its `localStore.getQuery/setQuery` rewrite of the `listBudgetRules`
  cache) and now writes through the new `useSetBudgetForMonth()` hook →
  `budgetRuleRepository.setBudgetForMonth(userId, { categoryId, monthKey,
  pillar, amount })`. The repository method mirrors the server mutation's
  validation (monthKey/amount/income-expense-only pillar), resolves the active
  budget via `budgetRepository.getActive` (throws when none), finds/patches the
  existing `one_month` rule scoped to that budget (adopting legacy unbudgeted
  rules) or inserts, and enqueues via `enqueueWrite` (Phase 2e `budgetId`
  convention). **Ownership gate deliberately not mirrored locally** (rely on
  `applyChanges` server-side rejection) and the **`listBudgetRules` cache had no
  other consumer** (bubble-view pencil icon + year grid already read local
  SQLite) — both decisions documented in `20-ui-migration-component-4-budget-cell.md`.
  `finance/budgetRules.setBudgetForMonth` and `finance/budgetRules.listBudgetRules`
  now have **zero `api.*` callers** in app code (verified via `rg`) and are
  reclassified **safe-to-remove** in `12-dead-functions-inventory.md` (functions
  not deleted — dead-functions cleanup pass). Component 5 (`BudgetSwitcher`)
  remained. Done; 17 new tests (8 repository + 3 hook contract + 6 cell contract,
  all fail on pre-migration code, all pass after), suite stable (1531 passed, 11
  failed — same 11 pre-existing; the documented rotating `sync.getChangesSince`
  flake fired on the first full run and cleared on re-run), tsc 44 pre-existing
  errors (none new), lint/check-domains/check-sync clean. See
  `20-ui-migration-component-4-budget-cell.md`.

## UI migration — Component 5 (BudgetSwitcher sync with recurrings)

- [x] **Priority 1 component step 5 migrated (step 5 of the 6-step order,
  closed)** — the sync/refresh button in `BudgetSwitcher.tsx` stopped calling
  `useConvexMutation(api['finance/budgets'].syncBudgetWithRecurrings)` and now
  calls the new `useSyncBudgetWithRecurrings()` hook →
  `budgetRepository.syncWithRecurrings(userId, budgetId)`, a local port of the
  server mutation's three-way decision tree (leave-and-sync / move-and-sync /
  create-and-link) over `recurringRepository.list` +
  `budgetRuleRepository.{getById,create,update}` + `recurringRepository.update`.
  The create-and-link path enqueues the `finance_budget_rules` INSERT **before**
  the `finance_recurring.budgetRuleId` UPDATE within the same batch, satisfying
  the Phase 2e same-batch FK remap and consolidated-debt item #2 ordering
  invariant. `active._id` verified to equal the Convex `_id` once synced
  (matching the mutation's `budgetId` argument); ownership gate not mirrored
  locally (doc 20 policy). `finance/budgets.syncBudgetWithRecurrings` now has
  **zero `api.*` callers** in app code (verified via `rg`) and is reclassified
  **safe-to-remove** in `12-dead-functions-inventory.md` (function not deleted —
  dead-functions cleanup pass). **This closes the last of the six original
  Priority-1 UI components.** Done; 15 new tests (7 repository + 3 hook contract
  + 5 component contract, all fail on pre-migration code, all pass after), suite
  stable (1546 passed, 11 failed — same 11 pre-existing; two known scheduling-
  race flakes —   `sync.getChangesSince` and
  `finance.loans.seedRateReviewNotifications` — fired on separate middle runs
  and cleared on the final full-suite re-run), tsc 44 pre-existing errors (none
  new), lint/check-domains/check-sync clean. See
  `21-ui-migration-component-5-budget-switcher.md`.

## Dead-functions cleanup (Priority 4 execution)

- [x] **Doc 12's full safe-to-remove category executed** — every function doc 12
  marked **safe-to-remove** was re-verified for zero callers (fresh `rg` per
  function, doc 12's method) and then deleted table-by-table / file-by-file
  (finance accounts/categories/stores/recurring CRUD + list queries, budgets
  CRUD incl. `syncBudgetWithRecurrings`, budget-rules CRUD incl.
  `setBudgetForMonth`/`listBudgetRules`, `financeGoals.ts` whole file, savings
  writes, grants CRUD, splits writes, `transactionEnhancements.ts` whole file,
  `cycleBoundaryShift.ts` whole file, the three one-off scripts,
  `getFriendshipStatus`, `expireFriendRequest`, `getSyncSalt`,
  workout/routine/calendar/log writes + reads, and the health write/utility
  surface incl. `saveSetup`). **One discrepancy flagged:** the group-g helper
  modules (`budgetMath.*`, `goalMath.*`, `monthKeys.*`, `validators.*`,
  `computePlannedForRule`) doc 12 listed as safe-to-remove turned out to have
  **live callers** in kept Convex functions and the frontend
  `lib/repositories/finance/budgetEngine.ts` — they were kept. 9 whole test
  files deleted; 18 surgically trimmed / re-seeded (raw `t.run` inserts replace
  deleted seeding mutations; `sync.recordDeletion.test.ts` now drives tombstone
  dedup via `applyChanges`). Done; suite stable (1253 tests — down from ~1546
  because ~28 cases testing dead functions were removed — with the same 11
  pre-existing stable failures and the two documented scheduling-race flakes
  rotating; no new stable failures), tsc 44 pre-existing errors (none new, zero
  in edited files), lint/check-domains/check-sync clean. **Only the
  needs-decision category remains, gated on the human field-presence decision.**
  See `22-dead-functions-cleanup.md`.
