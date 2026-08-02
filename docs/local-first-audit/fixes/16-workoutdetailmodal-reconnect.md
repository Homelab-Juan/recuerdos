# Plan 17 — WorkoutDetailModal Reconnect

**Status: implemented (2026-08-02)**

Implements [`16-workoutdetailmodal-reconnect-plan.md`](../plans/16-workoutdetailmodal-reconnect-plan.md).
Reconnects the orphaned `WorkoutDetailModal` via `WorkoutsCard`'s `onWorkoutPress`,
moves it into `domains/workouts/`, and ports its three Convex reads
(`getWorkoutDetail`, `updateWorkoutUserMetadata`, `deleteWorkout`) to local
repository methods.

## What was done, per step

### Step 1 — move the modal into `domains/workouts/`

- `git mv` `domains/health/components/modals/WorkoutDetailModal.tsx` →
  `domains/workouts/components/modals/WorkoutDetailModal.tsx`.
- Removed the `export * from './modals/WorkoutDetailModal';` line from
  `domains/health/components/index.ts` (was line 7).
- Added `domains/workouts/components/modals/index.ts` and appended
  `export * from './modals';` to `domains/workouts/components/index.ts`.
- The `healthWorkouts.*` i18n keys (already at `i18n/es.ts:1053-1066` /
  `i18n/en.ts:1053-1066`) are still used by the moved modal and by
  `WorkoutsCard`, so they were left untouched, per the plan.
- Pure relocation; no behavior change in this step. `npm run check-domains`
  passes with the modal in its new home.

### Step 2 — port the three Convex reads to local repository methods

Added `getById`, `updateUserMetadata`, `deleteWorkout` to
`lib/repositories/fitness/workoutRepository.ts`, plus a new flat `WorkoutDetail`
type in `lib/types/fitness.ts` (next to `Workout`). Followed the file's existing
`drizzleRowTo*` + `enqueueWrite` pattern.

- `drizzleRowToWorkoutDetail(row)` maps the JSON columns to the flat fields the
  modal already reads: `healthKitData.activeEnergyBurnedKJ` → `activeEnergyKJ`,
  `healthKitData.avgHeartRate|maxHeartRate|minHeartRate` →
  `avgHeartRate|maxHeartRate|minHeartRate`, `userMeta.url` → `userMetaUrl`,
  `userMeta.lugar` → `userMetaLugar`. Identity/base fields
  (`id`, `userId`, `externalId`, `dayKey`, `startedAt`, `endedAt`,
  `durationSeconds`, `name`) pass through. `id` uses `convexId ?? id`, matching
  `drizzleRowToWorkout` and the value `WorkoutsCard` already hands the handler.
- `getById(userId, workoutId)` queries `fitnessWorkouts` by
  `and(eq(id, workoutId), eq(userId, userId))` and returns
  `WorkoutDetail | null`.
- `updateUserMetadata(userId, workoutId, { url?, lugar? })` reads the row,
  throws `Workout not found: <id>` if absent (same convention as
  `transactionRepository.update`), rebuilds `userMeta` from the provided fields
  only (mirroring the server's wholesale `userMeta: { url, lugar }` overwrite —
  so clearing a field removes it locally too), writes `userMeta` + `updatedAt`,
  and `enqueueWrite`s an `update` for `fitness_workouts` with the full updated
  `Workout` payload.
- `deleteWorkout(userId, workoutId)` reads the row, throws if absent, hard-deletes
  the local row, and `enqueueWrite`s a `delete` for `fitness_workouts` with
  `recordId = convexId ?? id`.

All three are exported from the `workoutRepository` object and reachable through
`lib/repositories/index.ts`.

### Step 3 — soft-delete → hard-delete semantic (handled + surfaced)

- Server `convex/workout/workouts.ts:126-130` `deleteWorkout` soft-deletes via
  `deletedAt`. The local `fitness_workouts` table has **no `deletedAt` column**
  (dropped by migration `0008_living_cerise.sql`), so the local
  `workoutRepository.deleteWorkout` is a **hard delete** enqueue — the
  local-first norm.
- Verified (not assumed) that `applyChanges` in `convex/sync/index.ts` already
  has a `fitness_workouts` **delete** branch (`ctx.db.delete` at lines 767-780)
  — **no new branch was added**. The enqueued hard delete resolves cleanly
  server-side. This is the documented Finding #6 gap in one direction only:
  server soft-deletes are not translated into local deletes, but the reverse
  (local hard delete → server delete) works.
- UI copy: `i18n/es.ts:1066` `healthWorkouts.confirm_delete` reads
  "¿Eliminar este entrenamiento?" — a plain delete with no "hide"/"restore"
  promise, so no copy change was required.
- The three Convex functions become fully dead once the modal is ported; they
  were **not** deleted here (out of scope) but were moved to **safe-to-remove**
  in `../findings/12-dead-functions-inventory.md` for the next cleanup pass.

### Step 4 — wire `onWorkoutPress` in `WorkoutsScreen.tsx`

- Imported the moved modal (`@/domains/workouts/components/modals/WorkoutDetailModal`).
- Added `const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);`
  next to `plannerVisible`.
- Passed `onWorkoutPress={setSelectedWorkoutId}` to `<WorkoutsCard dayKey={selectedDayKey} hideWhenEmpty … />`.
- Rendered beside `DayPlannerModal`:

  ```tsx
  <WorkoutDetailModal
    visible={selectedWorkoutId !== null}
    workoutId={selectedWorkoutId ?? ''}
    onClose={() => setSelectedWorkoutId(null)}
  />
  ```

- `WorkoutsCard.tsx` needed no prop change — `onWorkoutPress` was already
  declared (line 15) and already invoked (line 84). Rows become tappable now
  that the prop is finally supplied (`DataCard` only wraps content in a
  `Pressable` when `onPress` is truthy).

### Step 5 — swap the modal's Convex calls for the local hook

- New `domains/workouts/hooks/useWorkoutDetail.ts` (exported from the hooks
  barrel), following the migrated-hook pattern in
  `domains/finance/hooks/useTransactions`: `useState` + `useCallback` +
  `useEffect`, keyed on `userId` + `workoutId` + `refreshKey` + `writeCount`
  (via `useSwipeableTab()`), calling `workoutRepository.getById` /
  `updateUserMetadata` / `deleteWorkout` and re-loading after each write.
- `WorkoutDetailModal.tsx` dropped `@/convex/_generated/dataModel`,
  `@/shared/hooks/useCachedQuery`, `@/lib/convex/mutations`, `@/lib/convex/queries`
  and now calls `const { workout, saveUserMetadata, removeWorkout } = useWorkoutDetail(workoutId)`.
  `handleSave` calls `saveUserMetadata({ url, lugar })`, `handleDelete` calls
  `await removeWorkout()` then `onClose()`. The `editingUrl` / `editingLugar` /
  `isEditing` state and the full render tree (duration / energy / heart-rate
  rows, YouTube oembed thumbnail, URL/location edit inputs) are unchanged —
  only the data-fetching plumbing changed.

## Write-count / list-refresh finding

**Verified: `WorkoutsCard` needed an explicit `writeCount` dependency.** Its
own `useEffect` was keyed on `[userId, dayKey]` only. The modal's hook bumps the
write count (via `enqueueWrite` → `bumpWriteCount` in `lib/sync/queue.ts`), but
`WorkoutsCard` did not subscribe to it, so after a metadata update or delete the
list would **not** re-read until `userId` or `dayKey` changed. Fixed by adding
`const writeCount = useWriteCount()` (from `@/lib/repositories/writeCounter`) and
including it in the effect's dependency array. Now an edit/delete re-runs the
`listWorkouts` read immediately.

## Test evidence (fail-before / pass-after)

All three new test files were written first and run against the pre-fix tree,
then re-run after implementation.

| Test | Fail-before | Pass-after |
| --- | --- | --- |
| `lib/repositories/fitness/workoutRepository.test.ts` (8 tests) | 8/8 failed — `workoutRepository.getById/updateUserMetadata/deleteWorkout is not a function` (methods did not exist). | 8/8 passed: `getById` returns the mapped flat detail for a seeded row (energy/heart/userMeta fields) and `null` for unknown id / other-user's row; `updateUserMetadata` patches `userMeta`, stamps `updatedAt`, clears a field when the value is `undefined`, and enqueues `{ tableName: 'fitness_workouts', operation: 'update', recordId: 'w-1' }`; `deleteWorkout` removes the local row and enqueues `{ tableName: 'fitness_workouts', operation: 'delete', recordId: 'w-1' }`; both throw on a missing row without enqueueing. |
| `domains/workouts/WorkoutsScreen.test.ts` (3 tests) | 3/3 failed — screen did not import `WorkoutDetailModal`, did not pass `onWorkoutPress` to `WorkoutsCard`, and did not render the modal with `visible`/`workoutId`/`onClose`. | 3/3 passed (source-contract assertions). |
| `domains/workouts/components/modals/WorkoutDetailModal.test.ts` (4 tests) | 4/4 failed — `ENOENT` (file had not been moved to the new location). | 4/4 passed: modal no longer imports `@/lib/convex`, no `api.workout.*`, no `useCachedQuery`/`useConvexMutation`, and does use `useWorkoutDetail`. |
| Domain boundary (test 4) | — (structural) | `npm run check-domains` passes; no deep `@/domains/health/...` import remains. |

## Validation results

| Check | Result |
| --- | --- |
| `npm run check-domains` | Passed — no cross-domain violations. |
| `npm run test -- --run lib/repositories/fitness/workoutRepository.test.ts domains/workouts/WorkoutsScreen.test.ts domains/workouts/components/modals/WorkoutDetailModal.test.ts` | 15/15 passed. |
| `npm run test` (full) | **1478 passed, 11 failed — the same 11 documented pre-existing failures** (`finance.dashboardQueries` ×2, `finance.loans` ×2, `finance.loanMath`, `transactionTime`, `dashboardExclusion`, `useRecurringStatus` ×3, `LoanDetailScreen`). No new stable failures. |
| `npx tsc --noEmit` | 44 errors — **identical to the pre-change baseline** (44, verified via `git stash`); the only `workoutRepository` errors (lines 406/420) are in the pre-existing `getVolumeForRange` function, none in the added code. |
| `npm run lint` | Passed (expo lint + domain-boundary check). |
| `npm run check-sync` | Passed (no `_creationTime` timeField tables). |

## Files changed

- `domains/health/components/modals/WorkoutDetailModal.tsx` → moved to `domains/workouts/components/modals/WorkoutDetailModal.tsx` (git rename)
- `domains/health/components/index.ts`
- `domains/workouts/components/index.ts`
- `domains/workouts/components/modals/index.ts` (new)
- `domains/workouts/WorkoutsScreen.tsx`
- `domains/workouts/components/WorkoutsCard.tsx`
- `domains/workouts/hooks/index.ts`
- `domains/workouts/hooks/useWorkoutDetail.ts` (new)
- `lib/repositories/fitness/workoutRepository.ts`
- `lib/types/fitness.ts`
- `lib/repositories/fitness/workoutRepository.test.ts` (new)
- `domains/workouts/WorkoutsScreen.test.ts` (new)
- `domains/workouts/components/modals/WorkoutDetailModal.test.ts` (new)

Out of scope (noted for follow-up): the three now-dead Convex functions
(`convex/workout/workouts.ts: getWorkoutDetail`, `updateWorkoutUserMetadata`,
`deleteWorkout`) and the UI migration plan's components 1-5.
