# Dead Convex Server Functions — Verified Inventory (Original Audit Priority 4)

This is a read-only re-verification of the ~174 "dead" public Convex functions
listed in `00-original-audit.md`, against the current code plus the only
production telemetry available in the repository (`usage/function_calls.md`,
`usage/database_io.md`, `usage/compute.md`, a snapshot dated 2026-07-03).
Every function/category was checked for real call sites (client code, other
Convex functions, cron, HTTP, migrations) and cross-checked against same-named
**local** repository methods so name collisions do not produce false positives.
No code was changed.

## Method and evidence limits

- **Call sites:** grep over `api.*` / `api['…']` / `internal.*` /
  `client.mutation/query/action` / `ctx.runQuery/runMutation`, excluding the
  function's own file, the barrel files, `convex/tests/`, `docs/`, `usage/`,
  and `convex/_generated/`. Comments and type-only imports do not count.
- **Operational callers:** `convex/crons.ts`, `convex/http.ts`,
  `convex/publicIngestion.ts`, `convex/migrations.ts` (+ finance migrations),
  `convex/auth.ts`.
- **Telemetry:** `usage/function_calls.md` is the only runtime call evidence in
  the repo. It is a **2026-07-03 snapshot** — before/overlapping the local-first
  migration rollout — so prod call counts prove *something called these
  functions as of July 3* (most plausibly deployed app versions running the
  pre-local-first build, or developer/dev usage), but they do **not** prove
  current callers. Notably, several functions the snapshot lists
  (`finance/visibility.listVisibleAccounts` ~1K prod, `finance/groups.listUserGroups`
  315 prod, `social/grants.listGrantsForFinanceEntity` 121 prod) **no longer
  exist in the current codebase** — `convex/finance/visibility.ts` was deleted
  in commit `907aa42` ("Refactor finance hooks and update API calls") and the
  other two files are absent. This is precedent that legacy APIs with real prod
  callers have already been removed in this codebase.
- **Whether old app versions are still in the field cannot be determined from
  static reading or from this repo's files.** That requires app-store / deploy
  inventory or the Convex dashboard's per-function invocation logs. Categories
  with prod call counts in the July-3 snapshot are therefore classified
  **needs-decision**, not safe-to-remove.

## Verified operational callers (keep)

| Caller | References |
| --- | --- |
| `convex/crons.ts:9` | `internal.finance.autoRecurring.processRecurringDueDates` (daily) |
| `convex/crons.ts:16` | `internal.finance.loans.seedRateReviewNotifications` (daily) |
| `convex/crons.ts:29` | `internal.finance.cycleClose.closeAllOverdueCycles` (daily safety net) |
| `convex/finance/cycleOpen.ts:160` | `internal.finance.cycleClose.resetAndOpenNextScheduled` |
| `convex/http.ts:7` | `auth.addHttpRoutes(http)` (Convex Auth routes) |
| `convex/http.ts:9-19` | `/public/health-ingest`, `/public/workout-ingest` → `publicIngestion.ts` `ingestHealthHttp` / `ingestWorkoutHttp`, which write `health_events` / `fitness_workouts` / `health_trackers` directly (via `ensureTracker`) — **not** through any dead public function |
| `convex/migrations.ts`, `convex/finance/migrations.ts`, `convex/finance/migrateToGoals.ts` | CLI-run backfills (`migrations:runBackfillUpdatedAtAll` etc.). No code callers; referenced operationally per `AGENTS.md` |
| `lib/sync/keyStore.ts:29` | `api['users'].ensureSyncSalt` (live) |
| `domains/settings/hooks/useUserSettings.ts:77,108` | `api.users.ensureExternalIngestionSecret`, `api.users.regenerateExternalIngestionSecret` (live) |

The internal billing-cycle scheduler chain (`cycleClose` / `cycleOpen` /
`autoRecurring`) is kept regardless of the dead list: those functions own the
credit-cycle lifecycle and are referenced by the crons above.

## Live functions that the original list flagged as dead

The following were on (or adjacent to) the original dead list but **have real
first-party callers today** and are therefore **keep**:

| Function | Live caller |
| --- | --- |
| `users.viewer` | `lib/auth/useAuthState.ts:27`, `shared/hooks/useViewer.ts:5` |
| `users.normalizeUserId` | `useSocialHub.ts:50` |
| `users.getUsersPublicProfiles` | `useSocialHub.ts:65`, 4 share modals |
| `users.ensureSyncSalt` | `lib/sync/keyStore.ts:29` |
| `users.ensureExternalIngestionSecret` / `regenerateExternalIngestionSecret` | `useUserSettings.ts:77,108` |
| `social/friendships.listFriends` / `listPendingIncomingRequests` / `listPendingOutgoingRequests` | `useSocialHub.ts:46-48` + 4 share modals |
| `social/friendRequests.sendFriendRequest` / `acceptFriendRequest` / `rejectFriendRequest` / `removeFriend` | `useSocialHub.ts:54-57` |

Components 1, 2, 3, 4, and 5 migrated (see `../fixes/17-ui-migration-components-1-2.md`,
`../fixes/18-ui-migration-component-3-cycle-boundaries.md`,
`../fixes/19-ui-migration-component-4-budget-cell.md`, and
`../fixes/20-ui-migration-component-5-budget-switcher.md`): their rows were removed from
this table and reclassified **safe-to-remove** in their sections below.
`syncBudgetWithRecurrings` was the last of the six — doc 21 moved it out of
this list and made it dead. (The `workout/workouts.*` row was removed when plan
17 reconnected `WorkoutDetailModal` onto `workoutRepository` — see the Workout
section below.)

---

## Categorized inventory

Legend: **keep** = active first-party caller or operational (cron/HTTP/migration)
reference; **needs-decision** = verified no first-party caller, but the July-3
telemetry shows prod/dev call counts from something (likely old app versions),
or purpose is unclear; **safe-to-remove** = verified no caller anywhere, not
cron/HTTP/migration-referenced, no external-API name pattern.

### Finance accounts — `convex/finance/accounts.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `createAccount` | **safe-to-remove** | No caller; local `accountRepository.create` used instead. `deleteAccount` is not even in the barrel. |
| `updateAccount` | **safe-to-remove** | No caller; local `accountRepository.update`. |
| `deleteAccount` | **safe-to-remove** | No caller; not re-exported in `convex/finance/index.ts:2`. |
| `listAccounts` | **safe-to-remove** | No `api.*` caller remains after Component 1 migrated (`../fixes/17-ui-migration-components-1-2.md`); `FiltersSheet` now reads `useVisibleAccounts()`. |

### Finance categories — `convex/finance/categories.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `createCategory` | **safe-to-remove** | No caller; local `categoryRepository.create`. |
| `updateCategory` | **safe-to-remove** | No caller; local `categoryRepository.update`. |
| `deleteCategory` | **safe-to-remove** | No caller; local `categoryRepository.deleteCategory`. |
| `listCategories` | **safe-to-remove** | No `api.*` caller remains after Components 1+2 migrated (`../fixes/17-ui-migration-components-1-2.md`); both now read `useFinanceCategories()`. (1.3K prod calls in the July-3 snapshot were from old versions.) |

### Finance stores — `convex/finance/stores.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `createStore` | **safe-to-remove** | No caller; local `storeRepository.create`. |
| `updateStore` | **safe-to-remove** | No caller; local `storeRepository.update`. |
| `deleteStore` | **safe-to-remove** | No caller; local `storeRepository.deleteStore`. |
| `listStores` | **needs-decision** | No first-party caller (local `storeRepository.list`), but 742 dev / 315 prod calls in the July-3 snapshot. |

### Finance recurring — `convex/finance/recurring.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `createRecurring` | **safe-to-remove** | No caller; local `recurringRepository.create`. |
| `updateRecurring` | **safe-to-remove** | No caller; local `recurringRepository.update`. |
| `deleteRecurring` | **safe-to-remove** | No caller; local `recurringRepository.deleteRecurring`. |
| `listRecurring` | **safe-to-remove** | No `api.*` caller remains after Component 2 migrated (`../fixes/17-ui-migration-components-1-2.md`); `CategoryTransactionsModal` now reads `useRecurringStatus(monthKey)`. (1.1K prod calls in the July-3 snapshot were from old versions.) |
| `getRecurringYearProjection` | **needs-decision** | No first-party caller (local `recurringRepository.getYearProjection`), but 572 dev / 150 prod calls in snapshot. |
| `getUpcomingRecurring` | **needs-decision** | No first-party caller, but 318 dev / 145 prod calls in snapshot. |

### Finance loans — `convex/finance/loans.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `createLoan`, `updateLoan`, `deleteLoan`, `getLoanDetail`, `getLoanStatus`, `getYearlyLoansProjection` | **needs-decision** | No first-party caller for any (local `loanRepository` used; `setNextReviewDate` used in `LoanDetailScreen.tsx:82` is the **local hook**, not this mutation). But `getLoanStatus` has 1.2K dev / 627 prod calls, `getLoanDetail` 134 dev, `getYearlyLoansProjection` in dev+prod in the snapshot. |
| `applyRateReview`, `recordAmortization`, `listLoanNotifications`, `dismissLoanNotification` | **needs-decision** | No first-party caller; purpose is part of the loan lifecycle that still runs server-side (rate review seeding, amortization, notifications). `seedRateReviewNotifications` (internal) is **keep** via cron. |
| `seedRateReviewNotifications` (internal) | **keep** | `convex/crons.ts:16`. |

### Finance budgets — `convex/finance/budgets.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `syncBudgetWithRecurrings` | **safe-to-remove** | **Moved here from `keep` by doc 21.** `BudgetSwitcher` now calls the local `budgetRepository.syncWithRecurrings` via `useSyncBudgetWithRecurrings` (`../fixes/20-ui-migration-component-5-budget-switcher.md`); no `api.finance.budgets.syncBudgetWithRecurrings` caller remains anywhere in app code. The next dead-functions cleanup pass should delete it. |
| `archiveBudget`, `createBudget`, `getActiveBudget`, `getActiveBudgetId`, `getBudget`, `setActiveBudget`, `updateBudget`, `duplicateBudget` | **safe-to-remove** | No callers; all replaced by local `budgetRepository` methods. |
| `listBudgets` | **needs-decision** | No first-party caller (local `budgetRepository.list`), but 484 dev / 315 prod calls in snapshot. |
| `devWipeAllFinanceData` | **safe-to-remove** | No caller; dev-only destructive helper, not referenced anywhere. |

### Finance budget rules — `convex/finance/budgetRules.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `setBudgetForMonth` | **safe-to-remove** | **Moved here from `keep` by doc 20.** `EditableBudgetCell` now calls the local `budgetRuleRepository.setBudgetForMonth` (`../fixes/19-ui-migration-component-4-budget-cell.md`); no `api['finance/budgetRules'].setBudgetForMonth` caller remains anywhere in app code. The next dead-functions cleanup pass should delete it. |
| `listBudgetRules` | **safe-to-remove** | **Moved here from `keep` by doc 20.** The optimistic-update cache rewrite was the last app-code caller and is gone (`../fixes/19-ui-migration-component-4-budget-cell.md`); the bubble-view pencil icon and year grid already read local `budgetRuleRepository` / `budgetEngineRepository`. No `api.finance.budgetRules.listBudgetRules` caller remains anywhere in app code. (1.2K dev / 319 prod calls in the July-3 snapshot were from old versions.) |
| `archiveBudgetRule`, `createBudgetRule`, `getRuleById`, `listGoalRulesForUser`, `updateBudgetRule` | **safe-to-remove** | No callers; replaced by local `budgetRuleRepository` methods. `archiveBudgetRuleFromMonth` is also dead on Convex but has a same-named local method (`budgetRuleRepository.archiveBudgetRuleFromMonth`, used in `useBudgetScreenData.ts:74`) — the local one stays. |

### Finance budget engines/trees

| Function | Status | Reasoning |
| --- | --- | --- |
| `budgetEngine.getPillarBubbleView` | **needs-decision** | No first-party caller (local `budgetEngineRepository.getPillarBubbleView`), but 556 dev calls / prod 590.79 KB IO in snapshot. |
| `budgetTree.getBudgetTree` | **needs-decision** | No caller, but 1.4K dev / 372 prod calls in snapshot. |
| `budgetTree.getBudgetTreeForYear` | **needs-decision** | No caller, but 910 dev / 168 prod calls in snapshot. |
| `budgetTree.computePlannedForRule`, `budgetMath.*`, `goalMath.*`, `monthKeys.*`, `validators.*` | **safe-to-remove** (exported via barrel only) | Re-exported in `convex/finance/index.ts` but no runtime callers. Note `monthKeys.*`/`validators.*` may be imported by tests; keep if tests are a required consumer until tests are updated. |

### Finance dashboard — `convex/finance/dashboard.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `getMonthlySummary`, `getCategoryBreakdown`, `getAccountBalances`, `getFinanceDashboard`, `getFinanceDashboardAsOf`, `hasAnyTransactions` | **needs-decision** | No first-party callers (local `dashboardRepository` used), but the snapshot shows the **heaviest prod call counts in the app**: `getFinanceDashboard` 964 prod (121 MB IO), `getMonthlySummary` 674 prod, `getAccountBalances` 569 prod, `getCategoryBreakdown` 914 prod, `getFinanceDashboardAsOf` 258 prod, `hasAnyTransactions` 309 prod. This category is the strongest evidence of old app versions still calling legacy endpoints; cannot be removed until field presence is confirmed. |

### Finance goals / savings / grants / splits

| Function | Status | Reasoning |
| --- | --- | --- |
| `goals.ts` (legacy `trackerGoals` domain): `listGoals`, `listActiveGoals`, `getGoal`, `createGoal`, `updateGoal`, `deleteGoal`, `hardDeleteGoal`, `getGoalProgress` | **needs product decision** | See the dedicated trackerGoals section below. |
| `financeGoals.ts`: `createGoal`, `updateGoal`, `archiveGoal`, `listGoals`, `listGoalsWithProgress`, `getGoal` | **safe-to-remove** | No callers; local `goalRepository` replaced them. No prod calls in snapshot. |
| `savings.ts`: `createSavingGoal`, `listSavingsStatus` | **safe-to-remove** | No callers; no snapshot calls. |
| `grants.ts`: `createShareGrant`, `revokeShareGrant`, `listGrantsForEntity`, `listMyGrants` | **safe-to-remove** | No callers; share modals write via local `grantRepository` (`useShareAccountModal.ts:167,193`). The plain helper `bumpWatermarksForResource` (same file) is **keep** — imported by `sync/index.ts` and finance files. |
| `splits.ts`: `createTransactionAndSplit`, `splitTransaction`, `updateSplitTransaction`, `unSplitTransaction`, `deleteSplitTransaction`, `listSplitItemsForTransaction` | **safe-to-remove** | No callers; local `splitRepository` used. (`listSplitItemsForTransaction` appears 175 dev in snapshot — dev-only, likely stale client/dev server; recheck before removing.) |

### Finance transactions — `createTransaction.ts` / `updateTransaction.ts` / `listTransactions.ts` / `transactions.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `createTransaction`, `updateTransaction`, `deleteTransaction` | **safe-to-remove** | No callers; local `transactionRepository` used. |
| `listTransactions` | **needs-decision** | No first-party caller, but 3K dev / 922 prod calls in snapshot. |
| `paginatedListTransactions` | **needs-decision** | 1.2K dev / 259 prod calls. |
| `listSharedTransactions` | **needs-decision** | 799 dev / 251 prod calls. |
| `listGroupTransactions`, `listTransactionsPage` | **needs-decision** | No calls in snapshot top-74; dead in current code, but same file as the above list — treat the file as one unit for removal. |
| `transactionEnhancements.createTransactionWithAllocations` / `updateTransactionWithAllocations` | **safe-to-remove** | No callers; only a comment reference in `cycleAccumulation.ts:374-375`. |

### Finance cycle infrastructure (keep as a group)

| Function | Status | Reasoning |
| --- | --- | --- |
| `cycleBoundaryShift.shiftCycleEndDay` | **safe-to-remove** | **Moved here from `keep` by doc 19.** `useShiftCycleBoundary` now calls local `billingCycleRepository.shiftCycleEndDay` (`../fixes/18-ui-migration-component-3-cycle-boundaries.md`); no `api.finance.cycleBoundaryShift` caller remains anywhere. The next dead-functions cleanup pass should delete the file. |
| `listCycleBoundaries.listCycleBoundaries`, `billingCyclesQueries.listOpenBillingCycles` | **needs-decision** | No first-party callers (local `billingCycleRepository.listBoundaries`/`listOpen` used), but `listOpenBillingCycles` has 293 dev / prod calls in snapshot (path was `finance/billingCyclesQueries.listOpenBillingCycles`). |
| `cycleClose.*`, `cycleOpen.*`, `autoRecurring.processRecurringDueDates` | **keep** | Cron + internal scheduler chain (`crons.ts:9,29`, `cycleOpen.ts:160`). |
| `_deleteDuplicateRule.run` | **safe-to-remove** | Zero references anywhere; not in any barrel. |
| `migrateRecurringToBudgetRule.migrateRecurringToBudgetRule`, `fixLoanFirstInstallmentBug.*` | **safe-to-remove** | No callers, not in barrels. |
| `finance/migrations.ts`, `migrations.ts`, `migrateToGoals.ts` | **keep** | CLI-run migration commands per `AGENTS.md`; `migrateToGoals.ts` is directly relevant to the trackerGoals decision below. |

### Health — `convex/health/*.ts`

All public queries/mutations in `dashboard.ts` (getSetupState, getDashboard,
getActivityFeed, getStepsGoalsForRange, getReferenceData), `measurements.ts` (7),
`weight.ts` (3), `sideEffects.ts` (2), `steps.ts` (4), `calories.ts` (1),
`medication.ts` (9), `utils.ts` (2), `internal.ts` (0) have **no `api.health.*`
caller anywhere** in current code. The `health:getSetupState` /
`health:getReferenceData` strings in `shared/hooks/useCachedQuery.ts:41` are a
cache-TTL lookup only, not a function reference.

| Status | Functions | Reasoning |
| --- | --- | --- |
| **needs-decision** | `getSetupState`, `getDashboard`, `getStepsGoalsForRange`, `getReferenceData`, `listWeightHistory`, `listStepsHistory`, `listMeasurementHistory`, `listHealthMeasurements`, `listInjectionCycles` | The July-3 snapshot shows substantial **prod** calls: `getSetupState` 535, `getDashboard` 505, `listWeightHistory` 486, `listMeasurementHistory` 486, `listHealthMeasurements` 486, `listInjectionCycles` 478, `getStepsGoalsForRange` 477, `listStepsHistory` 477. Strongest "old app versions in the field" signal after dashboard. |
| **safe-to-remove** | `logSteps`, `setMonthlyStepsGoal`, `updateStepsEntry`, `updateWeightEntry`, `saveSetup`, `updateEntryDayKey`, `deleteHistoryEntry`, `logMeasurements`, `createHealthMeasurement`, `updateMeasurementEntry`, `updateHealthMeasurement`, `deleteHealthMeasurement`, `logInjection`, `logInjectionDayEffects`, `logSideEffects`, `updateInjectionEntry`, `deleteInjectionDayEffects`, `getActiveInjectionCycleDay`, `getInjectionCycle`, `listSideEffectsHistory`, `updateSideEffectsEntry`, `listCaloriesHistory`, `getActivityFeed` | No callers, no snapshot calls. `saveSetup` is the only live writer of `trackerGoals` (see below). |

### Workout — `convex/workout/*.ts`

| Status | Functions | Reasoning |
| --- | --- | --- |
| **safe-to-remove** | `workouts.getWorkoutDetail`, `updateWorkoutUserMetadata`, `deleteWorkout` | **Moved here from `keep` by plan 17.** `WorkoutDetailModal` (formerly orphaned UI — see Component 6 in `11-ui-migration-investigation.md`) was reconnected and ported to local `workoutRepository.getById` / `updateUserMetadata` / `deleteWorkout`; no `api.workout.workouts.*` caller remains anywhere. The next dead-functions cleanup pass should delete all three. |
| **needs-decision** | `workouts.getWorkoutsForUser`, `calendar.getTodayContext`, `workoutLogs.getSessionData`, `workoutLogs.getVolumeForRange`, `routines.getExercises` | No first-party callers (local `workoutRepository`/`routineRepository` used), but snapshot prod calls: `getWorkoutsForUser` 398, `getTodayContext` 372, `getSessionData` 372, `getVolumeForRange` 357, plus dev calls for `getPreviousLogsForExercises`/`getPreviousNotesForExercises`. |
| **safe-to-remove** | `routines.listAll`, `createRoutine`, `renameRoutine`, `deleteRoutine`, `addExercise`, `updateExercise`, `deleteExercise`, `reorderExercises`, `calendar.getAssignmentForDay`, `getAssignmentsForRange`, `assignRoutine`, `unassignDay`, `workoutLogs.logSet`, `getLogsForDay`, `upsertExerciseNote`, `getNotesForDay`, `getPreviousNotesForExercises`, `getPreviousLogsForExercises` | No callers; replaced by local repositories. (`getPreviousNotesForExercises`/`getPreviousLogsForExercises` show 191-192 dev calls in snapshot — dev-only, likely stale client; recheck before removing.) |

### Users — `convex/users.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `viewer`, `normalizeUserId`, `getUsersPublicProfiles` | **keep** | Live (see table above). |
| `ensureExternalIngestionSecret`, `regenerateExternalIngestionSecret`, `ensureSyncSalt` | **keep** | Live (see table above). |
| `getExternalIngestionSecret` | **needs-decision** | No current caller — `useUserSettings.ts` calls the `ensureExternalIngestionSecret` **mutation** instead of this query. But the snapshot shows 164 dev calls. Possibly used by tests/older code; recheck before removing. |
| `getSyncSalt` | **safe-to-remove** | No caller (only mocked in `lib/sync/keyStore.test.ts`); `ensureSyncSalt` is the live write path. |

### Social — `convex/social/*.ts`

| Function | Status | Reasoning |
| --- | --- | --- |
| `friendships.listFriends`, `listPendingIncomingRequests`, `listPendingOutgoingRequests` | **keep** | `useSocialHub.ts:46-48` + 4 share modals. |
| `friendRequests.sendFriendRequest`, `acceptFriendRequest`, `rejectFriendRequest`, `removeFriend` | **keep** | `useSocialHub.ts:54-57`. |
| `friendships.getFriendshipStatus` | **safe-to-remove** | No caller anywhere. |
| `friendRequests.expireFriendRequest` (internal) | **safe-to-remove** | No scheduler/caller; not in crons. |

---

## trackerGoals — dedicated section

`trackerGoals` (`convex/schema.ts:811-833`) is the Convex-only legacy goals table
flagged in `00-original-audit.md` (#43) and `convex/finance/goals.ts`. It has no
Drizzle table, no `TABLE_MAP` entry, no pull strategy, and no upsert path.

### Current data (measured, not guessed)

Direct read-only inline queries against the deployments:

- **Prod:** **2 rows**, both `metricKey: "weight"`, title `"Weight Goal"`,
  `active: true`, last `updatedAt` **2026-05-28** (both rows same day).
- **Dev:** **1 row**, `weight:Weight Goal active=true`.

Row counts were capped at the query `take()` bounds (5000 prod / 1000 dev); the
returned counts (2 and 1) are below the caps, so they are exact.

### Writers and readers

- **Writers:** `convex/health/weight.ts:255` (inside `saveSetup`, creates/patches
  the weight goal) and `convex/finance/goals.ts` (legacy finance goals CRUD).
  Both writers are **dead** — `saveSetup` has no `api.health.*` caller and the
  `goals.ts` functions have no caller. `convex/publicIngestion.ts` does **not**
  write `trackerGoals`.
- **Readers:** `convex/health/dashboard.ts:69,193` (`getSetupState`/`getDashboard`
  read goals for the old health-setup UI) and `convex/finance/goals.ts`. These
  readers are dead in current code.
- **Live writer/reader: none.** The last write was 2026-05-28 (prod), over two
  months before this investigation.
- **Migration path:** `convex/finance/migrateToGoals.ts` Pass C converts
  `trackerGoals` (finance `metricKey`) → `finance_goals` + `finance_budget_rules`
  (`kind: "goal"`), and Pass A/B handle `finance_savings`/related. It is
  CLI-run-only; there is no evidence in the repo that it has been executed.
- **Type residue:** `domains/finance/types/finance.types.ts:16` still defines a
  `FinanceGoal` type with `id: Id<'trackerGoals'>`, but it has **no consumers**
  outside its own file — the local `goalRepository` imports `FinanceGoal` from
  `lib/types/finance.ts` instead.

### Product options (decision required — this document does not choose)

1. **Run `migrateToGoals.ts` Pass C, then remove.** Convert the (at most 2)
   prod weight-goal rows into `finance_goals` + budget rules via the existing
   CLI migration, then delete the `trackerGoals` table, `convex/finance/goals.ts`,
   the `weight.ts` goal-write block, the dead `trackerGoals` readers in
   `health/dashboard.ts`, and the vestigial `FinanceGoal` type. Preserves the
   goal data for any user who had one; cost is running the migration against
   prod (must be verified on dev first).
2. **Deprecate/remove outright.** Given 2 prod rows, both weight goals with no
   local representation and no live path reading them, delete the table and all
   associated code with no data migration. Loses the 2 weight-goal rows'
   historical goal data (target/start values) for those users.

The deciding factor is whether any deployed user still relies on the old
health-setup weight-goal flow — not determinable from this repo (the July-3
snapshot's `getSetupState`/`getDashboard` prod calls suggest some old clients
were still reading goals, but the goals themselves number 2).

---

## Bottom line

- **~8 rows (~14 functions)** are genuinely **live** today (UI remnants —
  `users.*` writes + social) and must stay until their UI callers migrate.
  `finance/budgets.syncBudgetWithRecurrings` was the last of the six Component
  rows and moved to **safe-to-remove** in doc 21
  (`../fixes/20-ui-migration-component-5-budget-switcher.md`). (Was ~11 before
  Components 1+2 removed the `listAccounts` / `listCategories` / `listRecurring`
  rows and doc 20 removed the two `budgetRules` rows — see
  `../fixes/17-ui-migration-components-1-2.md` and `../fixes/19-ui-migration-component-4-budget-cell.md`.)
- **~30+ functions/groups** were **needs-decision**: verified dead in current
  first-party code but with real dev/prod call counts in the July-3 telemetry
  (finance dashboard, transactions list/paginated/shared, loans, budget engines,
  health reads, workout reads). Removal was gated on confirming old app versions
  are no longer in the field (Convex dashboard logs / app-store inventory).
  **The gate is now cleared and the category is executed** — the user confirmed
  a 2-user household, both on the current app version, so the July-3 counts were
  their own pre-migration usage. Every needs-decision function was re-verified
  caller-free and deleted in
  [`22-needs-decision-cleanup.md`](../fixes/22-needs-decision-cleanup.md).
  **This category is now empty.**
- **The safe-to-remove category is now (effectively) empty — executed in
  [`21-dead-functions-cleanup.md`](../fixes/21-dead-functions-cleanup.md).** Every
  function listed as **safe-to-remove** in this document was re-verified for
  zero callers and deleted (finance accounts/categories/stores/recurring CRUD +
  list queries, budgets CRUD, budget rules CRUD, financeGoals, savings, grants,
  splits writes, transactionEnhancements, cycleBoundaryShift, one-off scripts,
  `getFriendshipStatus`, `expireFriendRequest`, `getSyncSalt`,
  workout/routine/calendar/log writes + reads, and the health write/utility
  surface). **One discrepancy found:** the group-g helper modules
  (`budgetMath.*`, `goalMath.*`, `monthKeys.*`, `validators.*`,
  `computePlannedForRule`) marked safe-to-remove in this document were re-checked
  and found to have **live callers** in kept Convex functions (and the frontend
  `lib/repositories/finance/budgetEngine.ts`) — they were kept. The two
  dev-signal rechecks (`listSplitItemsForTransaction`,
  `getPreviousNotesForExercises`/`getPreviousLogsForExercises`) were re-verified
  zero-caller and deleted in the needs-decision pass
  ([`22-needs-decision-cleanup.md`](../fixes/22-needs-decision-cleanup.md)).
  **What remains is the confirmed-keep surface only.**

