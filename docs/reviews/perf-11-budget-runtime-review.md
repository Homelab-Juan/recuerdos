# Review: perf-11 Phase 0 + Budget runtime slice

## Verdict

PASS_WITH_COMMENTS

The bounded prewarm primitive and `useBudgetTree` migration are narrowly scoped,
implemented on top of the existing runtime, and pass the focused validation.
No application code was changed during this review.

## Evidence

- `npx vitest run lib/queryRuntime.test.ts domains/finance/hooks/useBudgetTree.test.ts`
  — 2 files, 10 tests passed.
- `npm run lint` — passed, including domain-boundary validation.
- `npm run check-domains` — passed.
- `npm run check-sync` — passed.
- `git diff --check` — passed.
- `npx tsc --noEmit` — failed on existing errors outside the reviewed files,
  including `tabRoutes.test.ts`, `useSplitTransaction.ts`, several finance
  repositories, fitness repositories, `LlamaRnDriver.ts`, and `SyncEngine.ts`.

## Findings

### 1. Prewarm behavior is correctly bounded and failure-isolated

`queryRuntime.prewarm()` limits workers to the requested concurrency, routes each
job through `fetch()`, and catches an individual warm-read failure so later jobs
continue. Because `fetch()` uses the entry's `inFlight` promise, same-key active
reads are coalesced. It does not mount UI, subscribe listeners, log payloads, or
cross into Convex. The implementation is appropriately data-only for this slice.

### 2. Budget snapshot semantics are correct

The Budget key includes `userId`, month, and active budget identity. The loader
continues to read through `budgetEngineRepository`, and the runtime scopes cover
the data that contributes to the budget tree. Refresh and write counters invalidate
only the current key. `tree` remains available from the prior snapshot while a
refresh is active, and a resolved empty tree remains distinguishable from an
unloaded snapshot.

### 3. Comment — prewarm deduplication is not directly covered by a test

The existing runtime implementation does deduplicate same-key requests, and the
prewarm test proves bounded concurrency and failure continuation. However, the new
prewarm contract does not explicitly test a warm job sharing an in-flight promise
with a visible `fetch()` or another warm job. Add that test before expanding route
warming, so a future refactor cannot accidentally make the warmer issue duplicate
SQLite reads.

### 4. Comment — user isolation is convention-based, not enforced by prewarm

The Budget caller supplies a user-scoped key and `userId`, and `clearUser()` is
covered by existing runtime tests. However, `QueryPrewarmJob` accepts an arbitrary
key independently of `options.userId`; the runtime does not validate that a key is
user-scoped or reject a mismatched key/user pair. This is acceptable for the
current bounded slice because no user data is logged and the Budget key is correct,
but the route-warmer API should centralize key construction or add an explicit
user-scope assertion before it becomes broadly used. Add a test proving that a
prewarm entry cannot be observed through another user's key/session, and retain
late-result isolation across logout/identity changes.

## Scope and architecture

The application diff is limited to `lib/queryRuntime.ts`, its tests,
`useBudgetTree.ts`, and its contract tests. The task/ADR/index changes are
coordination documentation; unrelated existing worktree changes were not touched.
The hook preserves the screen-to-hook-to-repository chain and introduces no
cross-domain imports or Convex reads.

## Follow-up required before broader rollout

- Add explicit prewarm same-key deduplication coverage.
- Make user-scoped prewarm keys harder to misuse (central key builder or runtime
  validation) and cover identity isolation.
- Wire prewarm to navigation only after those contracts and route-level profiling
  are in place; this review does not approve eager mounting or all-route warming.
