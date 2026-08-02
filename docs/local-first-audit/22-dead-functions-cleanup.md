# Dead Convex Functions — Cleanup Pass (Priority 4 execution)

**Status: implemented (2026-08-02)**

This pass executed doc 12's **safe-to-remove** category: every function doc 12
marked safe-to-remove (with no caller, no cron/HTTP/migration reference, and no
snapshot telemetry call count) was re-verified against the current code with
fresh `rg` searches, then deleted table-by-table / file-by-file following doc
12's structure. The **needs-decision** category was **not touched** (finance
dashboard/transactions/loans/health/workout read families, `listStores`,
`listBudgets`, `getUpcomingRecurring`, `getRecurringYearProjection`, budget
engine/tree queries, etc. — gated on confirming old app versions left the field,
a human decision).

## What was deleted, by doc 12's lettered groups

### a. Finance accounts — `convex/finance/accounts.ts`
Deleted: `createAccount`, `updateAccount`, `deleteAccount`, `listAccounts`.
Kept: `getFinanceAccounts`, `getOwnedAccounts`, `readAccountData`,
`FinanceAccountData` (still used by `dashboard.ts`, `billingCyclesQueries.ts`,
`listCycleBoundaries.ts`).

### b. Finance categories — `convex/finance/categories.ts`
Deleted: `createCategory`, `updateCategory`, `deleteCategory`, `listCategories`.
Kept: `getFinanceCategories`, `readCategoryData`, `FinanceCategoryData` (used by
`dashboard.ts`, tests).

### c. Finance stores — `convex/finance/stores.ts`
Deleted: `createStore`, `updateStore`, `deleteStore`.
Kept: `listStores` (**needs-decision**), `getFinanceStores`, `readStoreData`,
`FinanceStoreData`.

### d. Finance recurring — `convex/finance/recurring.ts`
Deleted: `createRecurring`, `updateRecurring`, `deleteRecurring`, `listRecurring`.
Kept: `getRecurringYearProjection`, `getUpcomingRecurring` (**needs-decision**),
plus helpers `getFinanceRecurring`, `readRecurringData`, `getDueDatesInMonth`,
`findNextDueDates`, `isDueOn`, `getLastDayOfMonth`, `resolveDayOfMonth`,
`loadOwnedAccountIds`, types `FinanceRecurringData` / `UpcomingRecurringEntry`.

### e. Finance budgets — `convex/finance/budgets.ts`
Deleted: `archiveBudget`, `createBudget`, `getActiveBudget`,
`getActiveBudgetId`, `getBudget`, `setActiveBudget`, `updateBudget`,
`duplicateBudget`, `devWipeAllFinanceData`, `syncBudgetWithRecurrings`
(the last one moved from **keep** to **safe-to-remove** by doc 21 — re-verified
zero `api.*` callers before deleting).
Kept: `listBudgets` (**needs-decision**).

### f. Finance budget rules — `convex/finance/budgetRules.ts`
Deleted: `archiveBudgetRule`, `createBudgetRule`, `getRuleById`,
`listGoalRulesForUser`, `updateBudgetRule`, `setBudgetForMonth`,
`listBudgetRules` (`setBudgetForMonth` + `listBudgetRules` moved from **keep**
by doc 20 — re-verified zero callers).
Kept: `archiveBudgetRuleFromMonth` (live local port
`budgetRuleRepository.archiveBudgetRuleFromMonth` is the app path, but the
Convex mutation was **not** in doc 12's safe-to-remove list and still has test
coverage).

### g. Finance budget engines/trees — **DISCREPANCY — NOT DELETED**
Doc 12 listed `computePlannedForRule`, `budgetMath.*`, `goalMath.*`,
`monthKeys.*`, `validators.*` as **safe-to-remove** ("exported via barrel only,
no runtime callers"). Fresh re-verification found these **do have live callers**:

- `budgetMath.*` — imported by live `recurring.ts`, `budgetTree.ts`,
  `transactionHelpers.ts`, `dashboard.ts`, `budgetEngine.ts`, AND the frontend
  `lib/repositories/finance/budgetEngine.ts`.
- `goalMath.*` — imported by live `budgetTree.ts`, `budgetEngine.ts`,
  `splitExpansion.ts`.
- `monthKeys.*` — imported by live `loans.ts`, `budgetRules.ts`,
  `budgetTree.ts`, `recurring.ts`.
- `validators.*` — imported by live `schema.ts`, `budgetEngine.ts`,
  `budgetTree.ts`, `budgetRules.ts`, `createTransaction.ts`,
  `updateTransaction.ts`, `splitExpansion.ts`, `shared/social/index.ts`.
- `computePlannedForRule` — used internally by `budgetTree.ts` (kept queries).

Per the task rule ("if a function marked safe-to-remove now shows a caller,
STOP and flag it — do not delete it"), these were **kept** and their barrel
re-exports preserved. **Discrepancy noted:** doc 12's "exported via barrel only"
claim was inaccurate for these modules; they are internal helper libraries for
kept Convex functions (and the local-first frontend engine).

### h. financeGoals.ts — `convex/finance/financeGoals.ts`
Deleted the **whole file**: `createGoal`, `updateGoal`, `archiveGoal`,
`listGoals`, `listGoalsWithProgress`, `getGoal`. No live callers; local
`goalRepository` replaced them. (Distinct from the legacy `trackerGoals`
`goals.ts` file, which was already deleted in doc 16.)

### i. savings.ts — `convex/finance/savings.ts`
Deleted: `createSavingGoal`, `listSavingsStatus`.
Kept: `getFinanceSavings` (used by live `dashboard.ts`).

### j. grants.ts — `convex/finance/grants.ts`
Deleted: `createShareGrant`, `revokeShareGrant`, `listGrantsForEntity`,
`listMyGrants`. Share modals write via local `grantRepository`.
Kept: `bumpWatermarksForResource` (live shared helper, imported by `sync/` and
finance files — explicitly out of the delete list per doc 12).

### k. splits.ts — `convex/finance/splits.ts`
Deleted: `createTransactionAndSplit`, `splitTransaction`,
`updateSplitTransaction`, `unSplitTransaction`, `deleteSplitTransaction`.
Removed their re-exports from `convex/finance/transactions.ts`.
Kept: `listSplitItemsForTransaction` (doc 12 flags a dev-only snapshot signal to
recheck — skipped in this pass per the task), plus `batchLoadSplitItems`,
`MAX_SPLIT_ITEMS_PER_PARENT`, `SPLIT_CONFLICT_CODE`, `ExpandedLine`,
`SplitConflictData` re-exports.

### l. transactionEnhancements.ts — `convex/finance/transactionEnhancements.ts`
Deleted the **whole file**: `createTransactionWithAllocations`,
`updateTransactionWithAllocations`. Also removed the stale
`updateTransactionWithAllocations` comment reference in
`convex/finance/cycleAccumulation.ts` (was lines 374-375).

### m. cycleBoundaryShift.ts — `convex/finance/cycleBoundaryShift.ts`
Deleted the **whole file**: `shiftCycleEndDay` (moved from **keep** by doc 19;
the app now calls `billingCycleRepository.shiftCycleEndDay`).

### n. One-off scripts
Deleted whole files: `convex/finance/_deleteDuplicateRule.ts` (`run`),
`convex/finance/migrateRecurringToBudgetRule.ts`
(`migrateRecurringToBudgetRule`), `convex/finance/fixLoanFirstInstallmentBug.ts`
(`cleanupBug`, `backfillSentinels`).

### o. Social
- `convex/social/friendships.ts` — deleted `getFriendshipStatus`. Kept
  `listFriends`, `listPendingIncomingRequests`, `listPendingOutgoingRequests`.
- `convex/social/friendRequests.ts` — deleted `expireFriendRequest` (internal;
  no scheduler/caller). Kept `sendFriendRequest`, `acceptFriendRequest`,
  `rejectFriendRequest`, `removeFriend`.

### p. Users — `convex/users.ts`
Deleted `getSyncSalt` (only mocked in `lib/sync/keyStore.test.ts`);
`ensureSyncSalt` (live) untouched.

### q. Workout — `convex/workout/workouts.ts`
Deleted: `getWorkoutDetail`, `updateWorkoutUserMetadata`, `deleteWorkout`
(moved from **keep** by plan 17 — re-verified zero `api.workout.workouts.*`
callers post-reconnect). Kept `getWorkoutsForUser` (**needs-decision**).

### r. Workout routines/calendar/logs
- `convex/workout/routines.ts` — deleted `listAll`, `createRoutine`,
  `renameRoutine`, `deleteRoutine`, `addExercise`, `updateExercise`,
  `deleteExercise`, `reorderExercises`. Kept `getExercises` (**needs-decision**).
- `convex/workout/calendar.ts` — deleted `getAssignmentForDay`,
  `getAssignmentsForRange`, `assignRoutine`, `unassignDay`. Kept
  `getTodayContext` (**needs-decision**).
- `convex/workout/workoutLogs.ts` — deleted `logSet`, `getLogsForDay`,
  `upsertExerciseNote`, `getNotesForDay`. Kept `getSessionData`,
  `getVolumeForRange` (**needs-decision**), and `getPreviousNotesForExercises` /
  `getPreviousLogsForExercises` (doc 12 flags a dev-call recheck — skipped in
  this pass per the task).

### s. Health
- `convex/health/steps.ts` — deleted `logSteps`, `setMonthlyStepsGoal`,
  `updateStepsEntry`. Kept `listStepsHistory` (**needs-decision**).
- `convex/health/weight.ts` — deleted `updateWeightEntry`, `saveSetup`.
  Re-verified `saveSetup`'s remaining body (health_events weight insert +
  tracker config) is fully dead before deleting the whole function — no
  `api.health.*` caller, and the trackerGoals write block was already removed
  in doc 16. Kept `listWeightHistory` (**needs-decision**).
- `convex/health/measurements.ts` — deleted `logMeasurements`,
  `createHealthMeasurement`, `updateMeasurementEntry`,
  `updateHealthMeasurement`, `deleteHealthMeasurement`. Kept
  `listMeasurementHistory`, `listHealthMeasurements` (**needs-decision**).
- `convex/health/medication.ts` — deleted `logInjection`,
  `logInjectionDayEffects`, `logSideEffects`, `updateInjectionEntry`,
  `deleteInjectionDayEffects`, `getActiveInjectionCycleDay`, `getInjectionCycle`.
  Kept `listInjectionCycles` (**needs-decision**).
- `convex/health/sideEffects.ts` — deleted the **whole file**
  (`listSideEffectsHistory`, `updateSideEffectsEntry`). Both had no callers and
  no snapshot calls.
- `convex/health/calories.ts` — deleted the **whole file**
  (`listCaloriesHistory`).
- `convex/health/utils.ts` — deleted the **whole file** (`updateEntryDayKey`,
  `deleteHistoryEntry`).
- `convex/health/dashboard.ts` — deleted `getActivityFeed`. Kept
  `getSetupState`, `getDashboard`, `getStepsGoalsForRange`, `getReferenceData`
  (**needs-decision**).

### Barrel cleanup
- `convex/finance/index.ts` — removed re-exports for every deleted finance
  function; kept `listStores`, `listBudgets`, `getRecurringYearProjection`,
  `archiveBudgetRuleFromMonth`, engine/tree/math helpers (group g), loans,
  dashboard, transactions.
- `convex/workout/index.ts` — kept only `getExercises`, `getTodayContext`,
  `getSessionData`, `getVolumeForRange`, `getPreviousNotesForExercises`,
  `getPreviousLogsForExercises`, `getWorkoutsForUser`.
- `convex/health/index.ts` — kept only `listStepsHistory`, `listWeightHistory`,
  `listMeasurementHistory`, `listHealthMeasurements`, `listInjectionCycles`,
  `getSetupState`, `getDashboard`, `getReferenceData`, `getStepsGoalsForRange`.

## Tests updated/deleted

Test files that exercised deleted functions were updated per the task rule
("fix forward, don't leave broken tests"). Files testing **only** deleted
functions were removed whole; files with surviving kept-function coverage were
surgically trimmed and, where a deleted mutation was used only to **seed** a
kept query, re-seeded with raw `t.run` inserts.

| File | Change |
| --- | --- |
| `accountValidation.test.ts` | Deleted (tested only createAccount/updateAccount) |
| `finance.stores.test.ts` | Deleted (tested only create/update/deleteStore) |
| `finance.budgetRulesOwnerVisibility.test.ts` | Deleted (tested only listBudgetRules) |
| `finance.budgetSync.test.ts` | Deleted (tested only syncBudgetWithRecurrings) |
| `finance.transactionEnhancements.test.ts` | Deleted (tested only createTransactionWithAllocations) |
| `finance.goalAllocations.test.ts` | Deleted (tested only createTransactionWithAllocations) |
| `finance.listGoalsOwnerVisibility.test.ts` | Deleted (tested only listGoals) |
| `finance.grants.test.ts` | Deleted (tested only finance grant CRUD) |
| `friendship.queries.test.ts` | Deleted (tested only getFriendshipStatus) |
| `crossOwnership.test.ts` | Fixture re-seeded to raw `share_grants` inserts; kept `Transaction` describe + 1 non-member `createTransaction` test; removed 12 dead describes |
| `finance.budgetShare.test.ts` | Kept 2 `listBudgets` tests; removed 5 dead |
| `systemCategory.test.ts` | Kept 3 `openBillingCycle` tests; removed 2 `listCategories` tests |
| `finance.budgetEngineYearly.test.ts` | Re-seeded 2 `createBudgetRule` calls as `t.run` inserts |
| `finance.budgetEngineOwnerVisibility.test.ts` | Re-seeded `createBudgetRule`×2 + `createRecurring`×1 as `t.run` inserts |
| `finance.budgetEngine.test.ts` | Re-seeded 2 `createBudgetRule` calls as `t.run` inserts |
| `finance.budgetTree.test.ts` | Re-seeded 3 `createRecurring` + 5 `createBudgetRule`/`updateBudgetRule` calls as `t.run` inserts |
| `finance.budgetTreeOwnerVisibility.test.ts` | Re-seeded 2 `createBudgetRule` calls as `t.run` inserts |
| `finance.budgetRules.test.ts` | Kept only `archiveBudgetRuleFromMonth` describe; removed 7 dead describes |
| `finance.budgets.test.ts` | Kept only `listBudgets` describe; removed 7 dead describes |
| `finance.splits.test.ts` | Kept only `expandSplits` describe; removed 5 dead describes |
| `finance.dashboardQueries.test.ts` | Re-seeded 5 `createShareGrant` setup calls as raw `share_grants` inserts (all tests kept) |
| `finance.loans.test.ts` | Removed 1 `listRecurring` test + a 6-line `listRecurring` assertion block; ~40 loans tests kept |
| `finance.shareContract.test.ts` | Kept 1 `getPillarBubbleView` test; removed 3 dead |
| `sync.recordDeletion.test.ts` | Re-seeded to drive tombstone dedup via `api.sync.index.applyChanges` (share_grants delete) instead of deleted grant mutations |
| `sync.legacyUpdatedAt.test.ts` | Kept 3 loans tests; removed 7 tests exercising deleted workout/health/split mutations |
| `friendship.mutations.test.ts` | Kept 9 tests; removed 1 `expireFriendRequest` test |
| `finance.categoriesSubcategory.test.ts` | Removed dead `createCategory` describe (4 tests); kept 10 `getFinanceCategories` tests |

## Validation results

| Check | Result |
| --- | --- |
| `npx convex codegen` | Passed; `convex/_generated/` regenerated. |
| `npx tsc --noEmit` | **44 errors — identical to the documented pre-existing baseline** (`useSplitTransaction`, `accountRepository`, `billingCycleRepository`, `budgetEngine`, `goalRepository`, `recurringRepository`, `triggers`, `workoutRepository`, `SyncEngine`, `prune`). **Zero errors in any edited file.** |
| `npm run test` | **1241-1242 passed, 11 stable failures + 1 rotating flake.** The 11 stable failures are exactly the documented pre-existing set (`finance.dashboardQueries` ×2, `finance.loans` ×2, `finance.loanMath`, `transactionTime`, `dashboardExclusion`, `useRecurringStatus` ×3, `LoanDetailScreen`). The 12th rotates between the two documented scheduling-race flakes (`sync.getChangesSince` and `finance.loans.seedRateReviewNotifications`) across runs. **No new stable failures.** Test count dropped from ~1546 to 1253 because 28 test cases across the removed files and ~10 re-seeded `it`s were deleted along with the dead functions. |
| `npm run lint` | Passed (expo lint + domain-boundary check). |
| `npm run check-domains` | Passed, no cross-domain violations. |
| `npm run check-sync` | Passed (no `_creationTime` timeField tables). |
| Final `rg` sweep of all deleted function names in `convex/` | Zero **code** references remain. Only doc-style comments mention deleted names (e.g. `cycleOpen.ts` "Called from createAccount", `schema.ts` "Set by setActiveBudget", `budgetTree.ts`/`budgetEngine.ts` comments referencing `archiveBudget`/`setBudgetForMonth`, test comments). Per doc 12's method, comments do not count as callers. |

## Discrepancies flagged

1. **Group g (engines/trees/math) — doc 12 said safe-to-remove, now has callers.**
   `computePlannedForRule`, `budgetMath.*`, `goalMath.*`, `monthKeys.*`,
   `validators.*` are imported by **live** Convex functions (`recurring.ts`,
   `budgetTree.ts`, `budgetEngine.ts`, `loans.ts`, `transactionHelpers.ts`,
   `dashboard.ts`, `splitExpansion.ts`, `createTransaction.ts`,
   `updateTransaction.ts`, `schema.ts`) and the frontend
   `lib/repositories/finance/budgetEngine.ts`. They were **kept** and their
   barrel re-exports preserved. Doc 12's "exported via barrel only" claim was
   inaccurate.
2. **`saveSetup` — re-verified fully dead.** Doc 16 already removed its
   trackerGoals write block; the remaining `health_events` insert + tracker
   config writes have zero `api.health.*` callers. Deleted the whole function.
3. **No other doc-12-safe function gained a caller.** Every other item in doc
   12's safe-to-remove list was re-verified as still caller-free before deletion.

## Files changed

- Deleted source files: `convex/finance/financeGoals.ts`,
  `convex/finance/transactionEnhancements.ts`, `convex/finance/cycleBoundaryShift.ts`,
  `convex/finance/_deleteDuplicateRule.ts`,
  `convex/finance/migrateRecurringToBudgetRule.ts`,
  `convex/finance/fixLoanFirstInstallmentBug.ts`, `convex/health/calories.ts`,
  `convex/health/sideEffects.ts`, `convex/health/utils.ts`.
- Edited source files: `convex/finance/{accounts,categories,stores,recurring,budgets,budgetRules,grants,savings,splits,transactions,index,cycleAccumulation}.ts`,
  `convex/health/{steps,weight,measurements,medication,dashboard,index}.ts`,
  `convex/workout/{workouts,routines,calendar,workoutLogs,index}.ts`,
  `convex/social/{friendships,friendRequests}.ts`, `convex/users.ts`.
- Deleted test files (9): see table above.
- Edited test files (18): see table above.
- `convex/_generated/` (regenerated by codegen).

## Remaining (needs-decision — out of scope)

Doc 12's **needs-decision** category was untouched. It remains gated on the
human field-presence decision: finance dashboard queries, transactions
list/paginated/shared, loans, `listStores`, `listBudgets`,
`getUpcomingRecurring`, `getRecurringYearProjection`, budget engine/tree
queries, health read queries, workout read queries (`getWorkoutsForUser`,
`getTodayContext`, `getSessionData`, `getVolumeForRange`, `getExercises`),
`getExternalIngestionSecret`, and the two dev-signal rechecks
(`listSplitItemsForTransaction`, `getPreviousNotesForExercises` /
`getPreviousLogsForExercises`).
