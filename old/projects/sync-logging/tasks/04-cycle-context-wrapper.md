# Task 04 — Wrap sync entry points in `runSyncCycle` (+ lifecycle events)

- Status: DONE
- Note: DONE — sync/push/pullAll wrapped, triggers threaded, cycle_skip events, error-propagation test added

## Goal

Wrap the `SyncEngine` entry points in `runSyncCycle` so every cycle gets a
correlation ID and emits lifecycle events. Remove the cycle-level `[sync-debug]`
console.logs in the same change. Prove error propagation is unchanged.

## Preconditions

- Task 03 (DONE) — `lib/sync/logger.ts` with `runSyncCycle`/`logSyncEvent`.

## Context

- File: `lib/sync/SyncEngine.ts`.
- Entry points to wrap:
  - `sync()` — outer cycle; trigger is `interval` (setInterval), `watermark`
    (subscribe callback), `appstate` (AppState listener), or `manual` (from
    `useSyncEngine`/`enqueueWrite`). Determine the trigger from the caller; simplest
    correct approach: add a `trigger` argument to `sync(trigger = 'manual')` and update
    the three internal call sites in `start()` (interval → 'interval', watermark → 'watermark')
    and `useSyncEngine.ts` (appstate → 'appstate').
  - `push()` — standalone calls from `enqueueWrite` (`lib/sync/queue.ts`) run **outside**
    `sync()`. Wrap the `push()` body in `runSyncCycle('enqueue', …)`; because
    `runSyncCycle` doesn't nest, a `push()` called from inside `sync()` reuses the outer
    cycle id automatically. No trigger plumbing needed here.
  - `pullAll()` — wrap with trigger `restore`.
- Existing cycle-level console.logs to **remove** (replace with the logger, which mirrors
  to console in dev): in `sync()` the `'sync skipped — engine stopped'`, `'sync skipped —
  already syncing'`, `'sync skipped — offline'`, `'sync: starting pull'`, `'sync: pull done'`;
  in `start()` the `'watermark callback fired'`/`skipped` logs. Replace the skip reasons with
  a `cycle_skip` event (info, data `{ reason }`) where the guard returns early — but note:
  a skip happens *before* the cycle wrapper runs, so emit `logSyncEvent({ level:'info',
  event:'cycle_skip', trigger, data:{reason} })` directly at those guard sites.
- Lifecycle `cycle_start`/`cycle_complete`/`cycle_error` are already emitted by
  `runSyncCycle` (task 03). Do **not** duplicate them here.

## Steps

1. Add a `trigger` parameter to `sync()` (default `'manual'`); thread the correct trigger
   from `start()`'s interval + watermark callbacks and from `useSyncEngine.ts`'s appstate call.
2. Wrap the bodies of `sync()`, `push()`, and `pullAll()` in `runSyncCycle`.
3. At the early-return guards in `sync()` and `start()`, emit `cycle_skip` events and delete
   the corresponding `[sync-debug]` console.log lines.
4. Add the error-propagation test: `lib/sync/SyncEngine.errorPropagation.test.ts` — construct
   a `SyncEngine` with a fake `SyncProvider` whose `push`/`pull` rejects; call `sync()`; assert
   the rejection propagates (the promise rejects with the same error) and that a `cycle_error`
   row was logged. Mirror existing engine-test mocking style (see `lib/sync/SyncEngine.delete.test.ts`).
5. Ensure `cycle_start` data includes `clockOffsetMs` (already done in task 03's `runSyncCycle`;
   verify it reads the sync_meta helper).

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run test -- --run lib/sync/SyncEngine.errorPropagation.test.ts` passes.
- `npm run test` shows no new stable failures vs baseline.
- `npm run lint` passes.
- `grep -c "sync-debug" lib/sync/SyncEngine.ts` has **decreased** (cycle-level logs gone;
  push/pull logs remain for tasks 05/06).
