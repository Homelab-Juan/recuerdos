# Plan 17 — WorkoutDetailModal Reconnect

**Status: implemented (2026-08-02) — see [`16-workoutdetailmodal-reconnect.md`](../fixes/16-workoutdetailmodal-reconnect.md)**

## Summary

`WorkoutDetailModal` is an unfinished refactor, not an orphan-by-decision. It
was live until commit `fa2033a` (2026-04-28), which swapped the modal's internal
render for an `onWorkoutPress` callback prop on `WorkoutsCard`; no commit since
has wired that prop. `fitness_workouts.userMeta` / `healthKitData` already sync
correctly (via `ingestWorkoutHttp` + the existing sync path). Only the UI path
to view a synced workout's detail is broken.

This plan reconnects the modal, ports the three orphaned Convex reads
(`getWorkoutDetail`, `updateWorkoutUserMetadata`, `deleteWorkout`) to local
repository methods, and recommends moving the modal into `domains/workouts/` so
the dependency points the natural way.

## Placement recommendation: move into `domains/workouts/`

**Move** `WorkoutDetailModal` from `domains/health/` to `domains/workouts/`.

Reasoning:
- Its only consumer, `WorkoutsCard`, already lives in `domains/workouts/`.
  Wiring `onWorkoutPress` from `WorkoutsScreen` to a modal still under
  `domains/health/` would force a cross-domain import
  (`domains/workouts → @/domains/health/...`), which the domain-boundary rules
  (`eslint-rules/no-cross-domain.js`, `scripts/check-domain-boundaries.js`)
  only permit through the public barrel — the friction identified in
  investigation doc 15 as the likely reason the wiring was never finished.
- After the Convex→local port (Step 2 below) the modal becomes a pure local
  component with **no** `api.workout.*` or Convex imports at all, so it is no
  longer coupled to anything in `domains/health/`. Its remaining imports are all
  `@/shared/ui`, `@/i18n`, `@/lib/repositories`, `@/shared/utils` — all
  legal from `domains/workouts`.
- The modal's purpose (view a HealthKit-synced workout: duration, active
  energy, heart rates, user URL/location metadata) is a workout concern, not a
  health concern.
- `domains/health/components/index.ts:7` currently exports it from the health
  barrel; remove that line when moving.

## Files to touch (re-verified fresh)

### Step 1 — move the modal into `domains/workouts/`

- **Move:** `domains/health/components/modals/WorkoutDetailModal.tsx` →
  `domains/workouts/components/modals/WorkoutDetailModal.tsx` (new `modals/`
  subfolder, or reuse existing component layout).
- `domains/health/components/index.ts:7` — delete the
  `export * from './modals/WorkoutDetailModal';` line.
- `domains/workouts/components/index.ts` — add
  `export * from './modals/WorkoutDetailModal';` and create
  `domains/workouts/components/modals/index.ts` (or export from the new file
  directly).
- `i18n/es.ts:1053-1066` and `i18n/en.ts:1053-1066` — the `healthWorkouts.*`
  keys are already present and still used by both `WorkoutsCard` and the modal.
  Keep them (no rename needed; renaming is out of scope unless desired).

No behavior change in this step — pure relocation. Run `npm run check-domains`
after moving; the moved file must not introduce any deep cross-domain import.

### Step 2 — port the three Convex reads to local repository methods

Add three methods to `lib/repositories/fitness/workoutRepository.ts` (currently
ends at line 512; export block at 499-512). Follow the file's existing
`drizzleRowTo*` + `enqueueWrite` pattern. The `fitness_workouts` table
(`lib/db/schema/fitness.ts:68-84`) carries `healthKitData` and `userMeta` JSON
columns, which map to the flat fields the modal reads.

Method signatures:

```ts
// Read: returns the flat detail shape the modal renders.
// Maps: userMeta.url -> userMetaUrl, userMeta.lugar -> userMetaLugar,
// healthKitData.activeEnergyBurnedKJ -> activeEnergyKJ,
// healthKitData.avgHeartRate|maxHeartRate|minHeartRate -> avg/max/minHeartRate.
async function getById(
  userId: string,
  workoutId: string,
): Promise<WorkoutDetail | null>

// Write: patches userMeta { url, lugar } and enqueues an 'update'.
// Signature mirrors updateWorkoutUserMetadata's { url, lugar } args.
async function updateUserMetadata(
  userId: string,
  workoutId: string,
  data: { url?: string; lugar?: string },
): Promise<WriteResult<Workout>>

// Delete: local hard delete + enqueueWrite('delete').
async function deleteWorkout(
  userId: string,
  workoutId: string,
): Promise<WriteResult<void>>
```

Notes:

- Query by `fitnessWorkouts.id === workoutId` (and optionally verify
  `userId`); `drizzleRowToWorkout` already surfaces `convexId`/`id`.
- `enqueueWrite` (`lib/sync/queue.ts`) bumps the write count, which refreshes
  any hook keyed on `useSwipeableTab().writeCount` — the same reactivity every
  other migrated domain uses.
- Add a `WorkoutDetail` flat type (in `lib/types/fitness.ts`, next to
  `Workout` at line 54-68) so the modal's render tree stays unchanged: the modal
  already reads `workout.userMetaUrl`, `workout.userMetaLugar`,
  `workout.activeEnergyKJ`, `workout.avgHeartRate`, etc. (`WorkoutDetailModal.tsx`
  lines 87-88, 233-259, 293-351). This is the "read shape maps to local
  `userMeta`/`healthKitData`" port called out in
  `../findings/11-ui-migration-investigation.md` Component 6.

### Step 3 — soft-delete → hard-delete semantic (handle + surface)

- Server `deleteWorkout` (`convex/workout/workouts.ts:126-130`) soft-deletes via
  `deletedAt`.
- The local `fitness_workouts` table has **no `deletedAt` column** (dropped by
  migration `0008_living_cerise.sql`). The local `workoutRepository.deleteWorkout`
  is therefore a **hard delete** enqueue — the local-first norm, and consistent
  with how `workoutRepository` deletes elsewhere.
- Surface this in the UI copy: the modal's delete confirm
  (`i18n healthWorkouts.confirm_delete`) already reads as a plain delete; no
  copy change is strictly required, but the executor should confirm the
  confirmation text doesn't promise "hide" or "restore".
- Note: sync `applyChanges` for `fitness_workouts` already supports hard
  `delete` (a `ctx.db.delete` branch exists), so the enqueued delete resolves
  cleanly server-side. This is the documented Finding #6 gap (server
  soft-deletes are not translated into local deletes) but the reverse direction
  (local hard delete → server delete) works.

### Step 4 — wire `onWorkoutPress` in `WorkoutsScreen.tsx` / `WorkoutsCard.tsx`

Current state (re-verified fresh):

- `domains/workouts/WorkoutsScreen.tsx:243` renders
  `<WorkoutsCard dayKey={selectedDayKey} hideWhenEmpty />` — no
  `onWorkoutPress`.
- `domains/workouts/components/WorkoutsCard.tsx:84` calls
  `onPress={() => onWorkoutPress?.(item.id)}`, which is a no-op because
  `onWorkoutPress` is never passed; `DataCard` only wraps content in a
  `Pressable` when `onPress` is truthy (`shared/ui/components/DataCard.tsx:391`),
  so rows aren't even tappable today.

Changes in `WorkoutsScreen.tsx`:

1. Import the moved modal: `import { WorkoutDetailModal } from
   '@/domains/workouts/components/modals/WorkoutDetailModal';` (same-domain deep
   import is legal).
2. Add state: `const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);`
   (next to `plannerVisible` state at line 34).
3. Render the modal beside `DayPlannerModal` (lines 302-311):

   ```tsx
   <WorkoutDetailModal
     visible={selectedWorkoutId !== null}
     workoutId={selectedWorkoutId ?? ''}
     onClose={() => setSelectedWorkoutId(null)}
   />
   ```

4. Pass the handler: `<WorkoutsCard dayKey={selectedDayKey} hideWhenEmpty
   onWorkoutPress={setSelectedWorkoutId} />` (line 243).

`WorkoutsCard.tsx` needs no change — the prop is already declared (line 15) and
already invoked (line 84).

### Step 5 — swap the modal's Convex calls for the local hook

`WorkoutDetailModal.tsx` currently uses:
- `useCachedQuery(api.workout.workouts.getWorkoutDetail, …)` (lines 77-80),
- `useConvexMutation(api.workout.workouts.updateWorkoutUserMetadata)` (line 82),
- `useConvexMutation(api.workout.workouts.deleteWorkout)` (line 83).

Replace with a local hook `useWorkoutDetail(workoutId)` that calls
`workoutRepository.getById` / `updateUserMetadata` / `deleteWorkout`, following
the migrated-hook pattern in `domains/finance/hooks/useTransactions` (useState +
useCallback + useEffect, keyed on `userId` + `workoutId` + `writeCount`). The
modal keeps its existing `editingUrl`/`editingLugar`/`isEditing` state and
render tree unchanged; `handleSave`/`handleDelete` now call the hook's local
methods and `onClose`/refetch via the returned refresh.

Place the hook at `domains/workouts/hooks/useWorkoutDetail.ts` and export it from
`domains/workouts/hooks/index.ts`.

## Tests (fail-before / pass-after)

1. **Repository unit test** — `lib/repositories/fitness/workoutRepository.test.ts`
   (co-located, mirroring `routineRepository.test.ts`'s vi.mock'd
   in-memory-store pattern, or the finance repository test pattern):
   - `getById` returns mapped flat detail for a seeded row (fail-before: method
     doesn't exist / returns null).
   - `updateUserMetadata` patches `userMeta` and enqueues an `update`
     (fail-before: no method).
   - `deleteWorkout` removes the local row and enqueues a `delete`
     (fail-before: no method).
   - Assert `enqueueWrite` receives the correct `tableName:
     'fitness_workouts'` and operation for each.
2. **Frontend wiring contract test** —
   `domains/workouts/WorkoutsScreen.test.ts` (source-contract pattern used in
   `domains/finance`): read `WorkoutsScreen.tsx` with `fs` and assert
   - it imports `WorkoutDetailModal`,
   - it passes `onWorkoutPress` to `WorkoutsCard`,
   - it renders `WorkoutDetailModal` with `visible`, `workoutId`, and `onClose`.
   - fail-before: `onWorkoutPress` absent → test fails.
3. **Modal local-read contract test** — `domains/workouts/components/modals/WorkoutDetailModal.test.ts`:
   read the source and assert it no longer imports `@/lib/convex` /
   `api.workout.*` / `useCachedQuery` / `useConvexMutation`, and that it uses
   `useWorkoutDetail`. fail-before: imports still present → test fails.
4. **Domain boundary** — `npm run check-domains` must pass with the modal in
   `domains/workouts/` and no deep `@/domains/health/...` import.

## Noticed but not fixed (flag for executor)

- `workoutRepository` has no `getById`-style read today, so the port needs a new
  flat `WorkoutDetail` type; this is intentional and local to
  `lib/types/fitness.ts` + the repository.
- The three Convex functions (`convex/workout/workouts.ts: getWorkoutDetail,
  updateWorkoutUserMetadata, deleteWorkout`) become fully dead once the modal is
  ported. Removing them is out of scope for this reconnect plan (it would change
  the dead-functions inventory doc); note it for the follow-up cleanup, do not
  delete here.
- Soft-delete → hard-delete changes the delete semantics (doc 11 Finding #6
  blast radius). Since the modal is currently unreachable, this is theoretical
  until wired; the sync delete branch already handles hard deletes.
- `WorkoutsCard` refreshes via its own `useEffect` keyed on
  `[userId, dayKey]` (line 34). After a delete/metadata update the list should
  re-read; confirm the modal's hook bumps the write count (via `enqueueWrite`)
  so `WorkoutsCard`'s effect re-runs, or add `useWriteCount` to its deps. Verify
  during implementation; do not assume.
- YouTube `oembed` fetch and `Linking.openURL` in the modal are untouched; they
  keep working from the moved location.

## Validation checklist

1. `npm run check-domains` (must pass; modal now in workouts, no cross-domain
   deep import).
2. `npm run test -- --run lib/repositories/fitness/workoutRepository.test.ts`
   (new).
3. `npm run test -- --run domains/workouts/WorkoutsScreen.test.ts
   domains/workouts/components/modals/WorkoutDetailModal.test.ts` (new).
4. `npm run test` — full suite; no new stable failures.
5. `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`,
   `npm run check-sync`.
6. Manual smoke: open `/workouts` (via `domains/activity/screens/WorkoutsRoutinesScreen.tsx`
   → `WorkoutsScreen`), tap a synced workout row, confirm detail sheet opens,
   shows duration/energy/heart rates, edit URL/location saves, delete removes
   the row locally and via sync.
