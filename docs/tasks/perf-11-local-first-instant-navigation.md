# perf-11 — Local-first instant navigation

Status: blocked
Owner: Project team
Dependencies: `perf-01` through `perf-09`, persistent finance tabs
Priority: P1

Implementation resumed after builder capacity became available. Reviewed
runtime/Budget, transaction/planning, Wealth, health, and bounded route slices
have landed in separate commits. The current true-warming slice is blocked by
review findings: TypeScript errors, failing transaction contracts, duplicated
dashboard warm-loader logic, and unrelated concurrent finance edits in the
working tree.

## Objective

Make normal navigation feel instant and premium on native and web by rendering
the latest local SQLite snapshot immediately, warming only useful screens, and
refreshing snapshots in the background. A generic loading surface must not
replace a previously available screen or appear during ordinary tab/route
navigation.

## Product contract

- SQLite remains the source of truth; Convex is never on the interactive read
  path.
- A screen with a cached snapshot renders that snapshot on its first visible
  frame, including while a newer local read or sync refresh is running.
- Reads for the same user, route parameters, and data scope are deduplicated
  through the shared runtime; navigation does not start duplicate repository
  reads.
- Preloading is bounded and evidence-driven: current and likely-next screens
  may warm, but the app must not mount every expensive screen at startup.
- Skeletons are reserved for a true first-ever read with no snapshot. They are
  screen-shaped and themed; they are not the normal navigation state.
- Empty states render only after SQLite has confirmed an empty result.
- Writes update/invalidate the affected snapshot scope; unrelated screens do
  not reload.
- Route and tab identity remain stable so navigation does not remount screens.

## Initial implementation slice

1. Audit the current `queryRuntime` contract and instrument cache hit/miss,
   repository read, refresh, and visible-frame timings without logging user
   data.
2. Convert the highest-impact finance hooks that still start from empty React
   state—budget, transactions, wealth, planning/recurring, and accounts—to
   shared keyed snapshots with stale-while-revalidate semantics.
3. Refine finance route warming to warm data through the same hook/runtime keys,
   with bounded concurrency and no eager rendering of all heavyweight routes.
4. Apply the same snapshot-first contract to health, workouts/routines, and
   settings where local hooks still have a blank first state.
5. Remove or narrow loading branches that blank stable chrome/content when a
   snapshot exists; retain truthful first-read skeletons and errors.
6. Add contract/unit coverage for cache reuse, deduplication, stale rendering,
   scoped invalidation, navigation before first read completion, and route
   retention.

## Acceptance evidence

- Targeted tests cover the runtime contract and each migrated hook/screen.
- Full test suite, typecheck, lint, domain-boundary, and sync validation are
  run; existing baseline failures are recorded separately from regressions.
- Native/web smoke checks cover finance budget, wealth, recurring, accounts,
  deep links, swipe/back navigation, offline startup, and write refreshes.
- Performance evidence reports cold start, warm navigation, cache-hit rate,
  duplicate-read count, and memory impact on representative emulator/device
  profiles. No optimization is called “instant” without measurements.

## Risks and guardrails

- Do not cache across users; clear or namespace runtime entries on logout and
  identity changes.
- Include all route parameters and visibility/share scopes in cache keys.
- Do not weaken repository ownership/share filtering while optimizing reads.
- Avoid a global invalidation event and avoid an all-screen eager workload.
- Preserve existing route error boundaries and secondary-route behavior.

## Delegation sequence

Design/ADR → implementation slices → verification. Keep changes scoped to the
bounded slice; this contract remains the umbrella task and links evidence from
its child tasks as they are created.
