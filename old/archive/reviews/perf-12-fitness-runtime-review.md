# perf-12 Fitness local snapshots review

## Verdict

**PASS_WITH_COMMENTS — safe to stage the reviewed application files.**

The remediation is complete for the reviewed health-history, workouts, and
routines paths. Local reads use shared, user-scoped runtime snapshots; stale
data remains available during refresh; disabled queries no longer expose a
previous snapshot; and the duplicate workout-card read was removed.

## Verified behavior

- `useStaleWhileRevalidate` includes `userId` in runtime keys when supplied.
  Anonymous and named identities use separate key spaces.
- Enabled → disabled transitions return `data: undefined`, `error: undefined`,
  and both loading flags false. The runtime entry remains available for a safe
  later re-enable.
- Refreshes preserve the previous snapshot, including valid empty arrays and
  `null` values. Cold reads remain distinguishable from confirmed empty data.
- Health History setup is explicitly keyed as `health.history.setup` and
  user-scoped.
- Routines use shared list and selected-exercise snapshots. Selection is
  derived without render-triggered state synchronization and remains valid
  after routine changes.
- Workout day query keys include user identity and the relevant day, routine,
  exercise, planner, and date-range parameters.
- `useActivityDay` and `WorkoutsCard` share `useWorkoutList`; the card no
  longer calls `workoutRepository.listWorkouts` independently.
- Public workout hook exports remain available through the workouts hooks
  barrel.
- Reviewed health, workouts, and routines reads use local repositories and
  `queryRuntime`; no Convex query or network dependency is required for
  interactive local data.
- The existing YouTube oEmbed request in the workout-detail modal is optional
  metadata and is not required to display the locally stored workout.

## Validation evidence

- Focused health/fitness/runtime tests: **37 passed in 9 files**.
- Targeted ESLint: **0 errors**, 10 warnings only; warnings are existing
  duplicate-import, dependency, and hook-dependency warnings.
- `npm run check-domains`: **passed**.
- `npm run check-sync`: **passed**.
- `git diff --check`: **passed**.
- No application files were staged or committed by this review.

The test runner emits the repository's existing React test-renderer and
`act(...)` warnings; they do not fail the suite.

## Safe-to-stage files

These files are within the reviewed perf-12 application slice:

- `shared/hooks/useStaleWhileRevalidate.ts`
- `shared/hooks/useStaleWhileRevalidate.test.ts`
- `domains/health/HealthHistoryScreen.tsx`
- `domains/routines/RoutinesScreen.tsx`
- `domains/routines/hooks/useRoutines.ts`
- `domains/workouts/components/WorkoutsCard.tsx`
- `domains/workouts/hooks/index.ts`
- `domains/workouts/hooks/useActivityDay.ts`
- `domains/workouts/hooks/useWorkoutDay.ts`
- `domains/workouts/hooks/useWorkoutDetail.ts`
- `domains/workouts/hooks/useWorkoutList.ts`
- `domains/workouts/hooks/useWorkoutList.test.ts`

## Scope exclusions

The following dirty files are unrelated finance/wealth work and must remain
unstaged for perf-12:

- `domains/finance/components/transactions/FundsSourceSelector.tsx`
- `domains/finance/hooks/index.ts`
- `domains/finance/hooks/useFundsSource.test.ts`
- `domains/finance/hooks/useFundsSource.ts`
- `domains/finance/hooks/useWealthManagement.test.ts`
- `domains/finance/hooks/useWealthManagement.ts`
- `domains/finance/screens/WealthScreen.test.ts`
- `domains/finance/screens/WealthScreen.tsx`
- `i18n/en.ts`
- `i18n/es.ts`
- `lib/repositories/finance/goalRepository.ts`
- `lib/repositories/finance/transactionRepository.ts`
- `lib/types/finance.ts`

The task/documentation state files are also outside this application review
and should be handled separately by the orchestrator.

## Comments / follow-ups

- The reviewed compatibility wrapper currently relies on refresh counters for
  invalidation and does not attach domain scopes. Scope-based invalidation can
  be added when these legacy callers are migrated fully to direct
  `useQueryRuntime` hooks.
- Health Settings measurement-chip saves and bounded route warming remain
  separate follow-up slices; they are not part of this reviewed diff.
- Native emulator smoke testing remains recommended for gesture/back behavior
  and first-frame timing.
