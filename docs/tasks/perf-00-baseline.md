# Task perf-00 — Baseline instrumentation and release APK validation

## Status

Accepted with limitations

Closed 2026-08-28. The available coarse Android release-APK evidence is accepted
for closure, with the limitations and follow-up work recorded below. This task
does not claim a causal bottleneck ranking or an optimization opportunity.

## Purpose

Establish a reproducible performance baseline before changing query ownership,
mounting, preload, concurrency, or rendering behavior. This task is diagnostic only:
it must not change production behavior, data semantics, sync scheduling, navigation
policy, or user-visible copy.

## Scope

- Build and install a release APK using the repository’s existing build path.
- Measure cold and warm startup, route transitions, Finance screen readiness, frame
  pacing, memory, SQLite activity, and SyncEngine activity.
- Add only low-overhead instrumentation that is disabled or behavior-neutral outside
  measurement. Prefer existing logging/profiling facilities.
- Record the query catalog entries needed to explain each measured Finance flow.
- Identify the slowest diagnostic variants, without fixing them in this commit.

## Files likely involved

Inspect and change only the smallest necessary set. Likely inspection targets are:

- `package.json` — existing test, lint, and local release-build commands;
- `scripts/local-build.sh` — release image/build conventions if applicable;
- `app/_layout.tsx`, `app/index.tsx`, and Finance route shells — startup/navigation
  timing boundaries;
- `domains/finance/screens/OverviewScreen.tsx`, `TransactionsScreen.tsx`,
  `BudgetScreen.tsx`, `AccountsScreen.tsx`, `WealthScreen.tsx`, and
  `ConfigurationScreen.tsx` — diagnostic Finance surfaces;
- `domains/finance/hooks/` — query/load boundaries and screen readiness;
- `lib/db/driver.ts`, `lib/db/localDataReadiness.ts`, and `lib/db/drivers/` — SQLite
  open/read timing boundaries;
- `lib/sync/SyncEngine.ts`, `lib/sync/logger.ts`, and
  `lib/sync/providers/ConvexSyncProvider.ts` — sync-cycle diagnostics;
- `docs/projects/performance/app-performance-program.md` and
  `docs/projects/performance/query-catalog-template.md` — durable measurement decisions and
  catalog entries.

Do not modify schema, migrations, native files, package files, tests, or production
behavior for this task. If instrumentation cannot be added without violating those
limits, record the missing boundary instead of widening scope.

## Device and build matrix

1. **First:** Android emulator configured for Android 10, with a documented device
   profile, API level, RAM, resolution, and storage state. Use a release APK, not a
   development client.
2. Repeat cold and warm runs after a clean install and after a representative local
   dataset is loaded.
3. **Later, only if needed:** a physical five-year-old LineageOS phone with its OS,
   API level, RAM, battery, and thermal state recorded.
4. Confirm that no conclusion removes distribution support below Android API 24.

iOS 16.4 and web are not gates for this first task; the measurements must be labeled
Android-only rather than generalized.

## Measurements

Capture timestamped traces or a table with build fingerprint and run number for:

- process start -> first frame -> first meaningful content -> interactive;
- cold and warm navigation to each selected Finance screen;
- route transition -> first snapshot/data -> interactive, including loading flashes;
- number and duration of repository/SQLite reads per screen and duplicate reads;
- SyncEngine start/cycle duration, push/pull counts, retries, queue age, and overlap;
- JS/UI frame time, dropped frames, and long tasks during startup and navigation;
- peak memory, CPU, database size/row-count profile, and battery/thermal notes;
- offline startup and local write latency where available;
- restore duration, a write initiated during restore, and complete logout DB clearing.

Use medians and p95 where there are enough runs. Keep full IDs, credentials, and
user-entered content out of traces. Record measurement uncertainty and whether the
run was cold, warm, offline, or post-restore.

## Diagnostic Finance variants

Run at least these variants, keeping the dataset and account scope explicit:

- Overview with an empty/local-minimal dataset;
- Overview with a representative populated dataset and the default date range;
- Transactions with a short range and a long range, including splits/transfers if
  present;
- Budget with the current year and a multi-year populated budget;
- Accounts with few accounts and many accounts;
- Wealth with goals/emergency-fund data present and absent;
- Configuration/sharing with no grants and representative grants;
- first navigation from Home into Finance versus revisiting a warm Finance surface;
- online, offline, and online-after-offline-resume where the environment permits.

The purpose is to distinguish data volume, query shape, rendering, navigation, and
sync effects. Do not optimize a variant in this task.

## Tests and verification

- Run the existing focused tests for any touched instrumentation boundary.
- Run `npm run test` and report baseline failures separately; do not rewrite tests to
  make the baseline look clean.
- Run `npx tsc --noEmit`, `npm run lint`, and `npm run check-domains` if files are
  touched. Report environmental blockers precisely.
- Run `npm run check-sync` if sync files are touched.
- Install and launch the release APK on the Android 10 emulator. Confirm login,
  Home, each selected Finance variant, local write, offline read/write, resume, and
  logout. Confirm logout leaves no prior user data when the next session starts.
- Verify instrumentation is behavior-neutral: no changed query results, route
  structure, sync interval, preload, screen mounting, or concurrency policy.

## Stop criteria

Stop and report rather than expanding scope if:

- a release APK cannot be built or installed;
- instrumentation requires native/package/schema/migration changes;
- a proposed measurement changes timing-sensitive production behavior materially;
- restore or logout cannot be tested safely without changing behavior;
- emulator results are not repeatable enough to establish a baseline; or
- a fix, preload, worker, query-runtime, or rendering optimization becomes necessary
  to explain a result.

## Deliverables

- A baseline report linked or recorded in the task/implementation notes, with raw
  run identifiers and summarized medians/p95s.
- Initial entries in the query catalog for measured Screen -> Hook ->
  Repository/Convex query paths.
- A short list of the top three measured bottlenecks and proposed follow-up tasks,
  without implementing those follow-ups.

## One-commit boundary

One commit only: baseline instrumentation and its durable documentation/report.
Do not include query-runtime work, preload, worker/concurrency changes, rendering
rewrites, schema/migration changes, native changes, package changes, test rewrites,
or unrelated cleanup. If the boundary cannot be respected, stop before editing and
return the blocker.

## Closure and limitations

- Coarse Android evidence from the available Android 15/API 35 physical device and
  API 37 emulator is accepted; the required Android 10/API 29 profile was not
  available.
- Runtime instrumentation did not emit records in the release APK, so internal
  startup, query, SQLite, Finance-readiness, and SyncEngine durations are not
  claimed.
- The full diagnostic matrix was not completed. Offline/restore/logout validation,
  Android 10 coverage, and runtime instrumentation are follow-up work.
- The observed frame and memory counters are coarse, single-run/system-level
  observations and are not causal attribution.
- No causal bottleneck ranking or optimization claim is made, and no optimization
  is included in this closure.

Suggested next architecture task: `perf-01-query-runtime-contract-and-finance-inventory`.
It should define the query-runtime contract and complete the Finance inventory;
the missing Android 10, runtime-instrumentation, full-matrix, and offline/restore/
logout evidence should follow as a later evidence task.
