# Finding #17 Fix — `routineRepository.create()` Exercise Sync

Finding #17 in `../findings/13-consolidated-debt-status.md` (original audit **Finding #34**;
Phase 2e item 7) — **closed.** `lib/repositories/fitness/routineRepository.ts`
`create()` locally inserted the exercises attached to a new routine but enqueued
only the routine's own insert, so the exercises never reached Convex and were
permanently invisible to every other device. This phase makes `create()`
enqueue one `fitness_exercises` insert per exercise, matching the exact record
shape the Phase 2e `addExercise` path produces.

This is the last of the "local lifecycle divergence + routine sync" thread
(item 17 in the consolidated-debt classification of "still deferred,
higher-priority"). The fix is purely in the repository — no Convex file, schema,
migration, or provider changed.

## The bug being fixed

`create()` (previously `lib/repositories/fitness/routineRepository.ts:77-126`)
inserted each attached exercise into `fitness_exercises` locally with a freshly
generated `convexId`, but only the routine insert was passed to `enqueueWrite`.
The `sync_queue` therefore contained a single `fitness_routines` insert and no
`fitness_exercises` rows.

On a device that creates a routine with exercises attached in the same call,
the exercises existed in local SQLite but were never pushed. The routine synced
to Convex and to other devices; the exercises did not. Since the routine's
`exercises` JSON field is deliberately stripped by `applyChanges`
(`_dropExercises1` in the `fitness_routines` insert case), the children had no
representation server-side at all — a real, live data-loss path for that flow
(not defensive/unreachable code like several other audited items).

## What changed

`lib/repositories/fitness/routineRepository.ts` — `create()` only. Two edits:

1. The exercise-insert block now builds `exerciseRows` up front (capturing each
   exercise's generated id) and sets `convexId: exId` (the same value as the
   row's local `id`), matching the Phase 2e `addExercise` pattern exactly.
   Previously each exercise got a **separate** `convexId: generateId()`, so the
   local `id` and `convexId` diverged — harmless before (nothing consumed it)
   but wrong once the enqueue must reference the row by the same UUID the
   SyncEngine's post-push `UPDATE ... SET convex_id = ? WHERE convex_id = ?`
   rewrite matches on.
2. After the routine's `enqueueWrite`, a loop enqueues one `fitness_exercises`
   **insert** per exercise, in order, with `recordId: row.id` (=== `convexId`)
   and the same payload shape `addExercise` produces:
   `{ id, routineId, name, sets, reps, order, trackSides, notes, createdAt, updatedAt }`.

The routine insert is enqueued first, then the exercises, preserving
parent-before-child ordering so `applyChanges` resolves each exercise's
`routineId` through `insertIdMap` within the same push batch (the Phase 2e
fitness remap; this is the ordering invariant item #2 of the consolidated debt
depends on). Enqueue order in `sync_queue` is preserved by the push path: the
`doPush` select (`lib/sync/SyncEngine.ts:274-279`) has no `ORDER BY`, and
SQLite returns rows in rowid (insertion) order for pending rows because no
pending row is ever deleted before being marked `synced`/`conflict`.

### Convex-side verification (no Convex change needed)

- The legacy routine-create mutation lives in **`convex/workout/routines.ts`**
  (`createRoutine`), not `convex/finance/routines.ts`. It inserts a routine only
  — it never accepts exercises in the payload. Exercises are created as separate
  `addExercise`-shaped pushes, which is exactly what the sync path already
  handles: the `fitness_exercises` insert case in
  `convex/sync/index.ts:535-556` resolves `routineId` via `insertIdMap`,
  authorizes by the resolved routine's owner, strips Drizzle-only fields, and
  inserts. No change required there.
- The new enqueue reuses the Phase 2e `addExercise` record shape verbatim
  (same fields, same `operation: 'insert'`, same `tableName:
  'fitness_exercises'`), so `applyChanges` treats exercises created inside
  `create()` exactly like exercises added later via `addExercise`. No new shape
  was invented.

## Test evidence

New file `lib/repositories/fitness/routineRepository.test.ts` (2 tests), using
the same in-memory-store mock pattern as
`lib/repositories/finance/loanRepository.test.ts`: `getDb` is a fake with
`insert`/`$client.runAsync`, `generateId` returns sequential `test-uuid-N`, and
`enqueueWrite` records its calls into `state.enqueued`.

| Test | Assertion |
| --- | --- |
| 1. **Enqueues an insert for every exercise created with the routine** | After `create({ ... exercises: [3] })`, `sync_queue` (via the mocked `enqueueWrite`) contains exactly 1 `fitness_routines` insert **and** 3 `fitness_exercises` inserts. Each exercise enqueue has `operation: 'insert'`, `recordId` equal to the local row's `convexId`, and the `addExercise` payload shape (`id`, `routineId` = the routine's recordId, `name`, `sets`, `reps`, `order`, `trackSides`, `notes`, `createdAt`, `updatedAt`). |
| 2. **Enqueues the routine before its exercises and survives a push round-trip remap** | The queue order is `['fitness_routines', 'fitness_exercises', 'fitness_exercises']` (parent-first). Then simulates the server accepting every insert and returning real Convex `_id`s via `insertIdMap`, runs the exact `SyncEngine.doPush` `UPDATE ... SET convex_id = ? WHERE convex_id = ?` SQL against the mock store, and asserts the routine **and both exercises** carry `convex-1`/`convex-2`/`convex-3` — proving each enqueued `recordId` matched the locally inserted row so a downstream remap resolves. |

### Fail-before / pass-after evidence

Both tests were written and run against the **pre-fix** implementation first:

| Test | Pre-fix result | Pre-fix failure reason | Post-fix |
| --- | --- | --- | --- |
| 1. Enqueues an insert for every exercise | **FAIL** | `expect(exerciseEnqueues).toHaveLength(3)` → received `[]` (length 0) — the queue held only the routine insert, confirming the data-loss path | **PASS** |
| 2. Routine before exercises + round-trip remap | **FAIL** | `expected [ 'fitness_routines' ] to deeply equal [ 'fitness_routines', 'fitness_exercises', 'fitness_exercises' ]` — no exercise entries existed to order or remap | **PASS** |

### Targeted existing tests (re-run after the fix)

`lib/repositories/**`, `lib/sync/**`, and `convex/tests/sync.*` (the repository
and sync suites most related to this change):

- **34 test files, 181/181 pass** in one run (includes the new file).
- Full suite (`npm run test`): **1463 passed, 11 failed** (1474 total, +2 new
  tests). The 11 failures are the exact pre-existing set from `AGENTS.md` and
  every prior phase doc — `dashboardExclusion` (1), `finance.dashboardQueries`
  (2), `finance.loanMath` (1), `finance.loans` (2), `transactionTime` (1),
  `LoanDetailScreen` (1), `useRecurringStatus` (3) — plus the documented
  `sync.getChangesSince` timestamp flake (1). No new or stable failure.

## Final Validation

| Check | Result |
| --- | --- |
| `git diff --check` | clean; only the intended two files changed (`lib/repositories/fitness/routineRepository.ts`, `lib/repositories/fitness/routineRepository.test.ts`) |
| New regression test file | **2/2 pass** after fix; both **fail on pre-fix** for the intended reasons |
| Targeted repository + sync suites | 181/181 pass (34 files) |
| `npm run test` (full suite) | **1463 passed, 11 failed** (+2 new tests; same 11 pre-existing) |
| `npx tsc --noEmit` | 44 errors — identical to the documented baseline, none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-sync` | pass (no `_creationTime` timeField tables) |

## Noticed but not fixed

1. **The current UI flow never passes exercises to `create()`.** The only
   caller, `domains/routines/hooks/useRoutines.ts:79`, calls
   `routineRepository.create({ userId, name })` and then adds exercises one at a
   time via `addExercise` — which Phase 2e already fixed and which enqueues each
   exercise. So today the practical exposure is a direct `create({ exercises })`
   call (the repository's documented API). This fix closes that repository-level
   gap so the supported API shape is correct regardless of how it is called, and
   keeps `create()`'s behavior consistent with `addExercise`. Closing this also
   unblocks a future UI flow that creates a routine with its exercises in one
   offline batch (the scenario the audit describes) without that flow silently
   dropping children.
2. **Editing a routine does not add exercises through `create()`.** The edit
   path (`update()`, `updateExercise`, `deleteExercise`, `reorderExercises`)
   handles name edits and exercise lifecycle separately; `update()` only patches
   the name and never touches the `exercises` JSON/child rows, so there is no
   edit-time bulk exercise-creation path to enqueue. Exercises added during
   "edit" still go through `addExercise` (already synced).
3. **Batch ordering is still convention, not enforced.** This fix relies on the
   queue preserving insertion order (routine before its exercises) for the
   same-batch `insertIdMap` remap. Nothing enforces the order in
   `SyncEngine.doPush`'s select — this is the pre-existing item #2 of the
   consolidated debt (fail-loud if violated, not corrupting). A child-first
   batch would be rejected loudly rather than silently mis-inserted.
4. **Cross-batch FK mapping remains out of scope** (item #1). The remap works
   when the routine and its exercises land in the same push batch, which this
   fix guarantees by enqueueing them together in `create()`. Exercises created
   via `create()` are always parent-first with their routine, so the same-batch
   case is now fully covered for this flow; a future flow that inserts children
   against a not-yet-pushed parent across separate pushes would still hit the
   documented latent limitation.
