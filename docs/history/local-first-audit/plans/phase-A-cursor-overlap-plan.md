# Phase A — Cursor Overlap and Empty-Pull Retry

**Status: implemented — see [08-phase-A-fixes.md](../fixes/08-phase-A-fixes.md)**

## Summary

The sync client currently advances `lastPulledAt` to the phone's
`Date.now()` when a pull returns no decoded changes. A server write can commit
after the pull query's snapshot but before the phone records that later client
time; the next `updatedAt >= lastPulledAt` query can then skip the write
forever. Implement both selected defenses in the client pull loop: query from a
fixed five-minute overlap before the stored cursor, and never persist a newer
cursor for an ordinary empty page. When an ordinary empty page is returned,
retry once with exactly the same `since` and page cursor before continuing. Do
not add a server upper-bound cursor or change the pull wire protocol.

## Ordering

This phase should be implemented before the watermark fan-out phase. Fan-out
will cause more immediate pulls, which increases exposure to the cursor race;
landing this client-side mitigation first reduces rollout risk.

## Current Code To Touch

Line references are from the current tree and must be rechecked by the executor
if unrelated edits land before implementation.

### Production code

- `lib/sync/SyncEngine.ts:393-452`, `SyncEngine.pull()`:
  reads `lastPulledAt`, calls `provider.pull`, applies pages, and persists
  `result.timestamp` after every page. This is the only production function to
  change for this phase.
- `lib/sync/providers/ConvexSyncProvider.ts:135-149`,
  `ConvexSyncProvider.pull()`:
  preserves the existing ciphertext rewind and ordinary empty-page
  `Date.now()` behavior. Read this code while implementing, but do not change
  it for this phase.
- `lib/sync/SyncProvider.ts:34-39`, `PullResult`:
  documents the unchanged wire shape. Do not add an upper-bound field or alter
  this interface.

### Tests

- Add `lib/sync/SyncEngine.cursor.test.ts`.
- Existing reference tests:
  - `lib/sync/encryptionRoundtrip.test.ts:21-43,142-200` shows Vitest mocks
    for the Convex client and sync dependencies.
  - `lib/sync/SyncEngine.delete.test.ts:13-27,58-109` shows a focused fake DB
    test for private `SyncEngine` behavior.
  - `convex/tests/sync.getChangesSince.test.ts:261-305` contains the existing
    timestamp-derived server row test; do not rewrite it as part of this phase.

### No production changes required

- No Convex file, Convex schema, migration, generated API, provider interface,
  repository, domain hook, or UI file should be changed.
- No new test should depend on a real network, a running Convex deployment, or
  wall-clock sleeps.

## Fixed Parameter

Use exactly:

```text
PULL_OVERLAP_MS = 300_000
```

That is five minutes. It is large enough to cover the normal pull response,
mobile scheduling delay, and moderate client/server clock skew, while matching
the existing five-minute sync backstop and avoiding an unbounded duplicate
read window. This is a starting value that can be tuned later from production
telemetry. The executor must use `300_000` now and must not choose a different
value.

Clamp the effective pull start at zero:

```text
effectiveSince = max(0, storedLastPulledAt - 300_000)
```

Use this effective value for every page of one `SyncEngine.pull()` invocation.
Do not subtract the overlap repeatedly for each page.

## Implementation Steps

### Step 1 — Add the overlap constant and effective cursor

In `lib/sync/SyncEngine.ts`, near the existing batch/retry constants around
lines 63-65, add one clearly named module constant for `300_000` milliseconds.

In `SyncEngine.pull()` around lines 393-404:

1. Read the stored value into a clearly named `storedSince` variable.
2. Compute `effectiveSince = Math.max(0, storedSince - PULL_OVERLAP_MS)`.
3. Pass `effectiveSince` to every `provider.pull()` call in this pull run.
4. Keep `storedSince` available for deciding whether a result is an ordinary
   empty page or a ciphertext rewind.

Why: the overlap must defend against a write whose server timestamp falls just
before the client cursor. It must be calculated once from the persisted cursor,
not from the timestamp returned by a previous page.

Do not change:

- `ConvexSyncProvider.pull()` or `PullResult`.
- Server `.gte("updatedAt", since)` queries.
- The existing `cursor`/`hasMore` protocol.
- Push retry constants or `SyncEngine.push()`.
- Any local domain table or `sync_meta` schema.

After this step, inspect the diff and run the targeted existing tests listed in
the validation checklist below. A test failure that was green before this
step is a stop-and-report condition.

### Step 2 — Add one same-cursor retry for ordinary empty pages

Replace the single `provider.pull(since, cursor ?? undefined)` call in the
`while` loop around lines 409-418 with this exact control flow:

1. Call `provider.pull(effectiveSince, cursor ?? undefined)` once.
2. If the first result has `changes.length > 0`, use it normally and do not
   retry.
3. If the first result has `changes.length === 0` **and**
   `firstResult.timestamp >= storedSince`, call
   `provider.pull(effectiveSince, cursor ?? undefined)` one more time.
   Reuse the original `effectiveSince` and original page `cursor`; do not pass
   the first result's returned cursor to the retry.
4. Use the second result as the page result for the rest of the loop.
5. Retry only once for that page. Do not create a loop that retries an empty
   result indefinitely.

Why: a write can land after the first read snapshot but before response
handling. The second query gives the write a chance to appear without changing
the wire protocol. Reusing the exact cursor is required; retrying from a newer
cursor would recreate the bug.

Do not retry:

- Non-empty pages.
- Provider exceptions; preserve the existing throw/error behavior.
- Ciphertext failures: a decoded-empty result with `timestamp < storedSince`
  is the provider's existing rewind signal, so use it directly and do not
  perform the ordinary-empty retry.

After this step, the new focused test should be added and run. It must fail on
the pre-fix code and pass after the step.

### Step 3 — Do not advance metadata for an ordinary empty result

In the metadata write block around lines 429-446, distinguish these cases:

1. **Non-empty result:** persist `result.timestamp` exactly as today.
2. **Ordinary empty result:** if `result.changes.length === 0` and
   `result.timestamp >= storedSince`, do not update or insert `sync_meta`.
   This includes the first empty result after the retry and the second empty
   result when both calls are empty.
3. **Ciphertext rewind:** if the provider returns an empty decoded change list
   with a rewind timestamp below `storedSince`, preserve the existing rewind by
   persisting that lower timestamp. Do not classify this as an ordinary empty
   page.

When an empty page has `hasMore === true`, continue using the returned page
cursor so the pull can finish scanning the remaining tables, but still do not
advance `lastPulledAt` for that empty page. If a later page contains changes,
persist that later non-empty page's timestamp normally. If the entire pull is
empty, the stored cursor remains unchanged.

This matters because the overlap makes `effectiveSince` lower than the
stored value. A skipped ciphertext row can have a timestamp between those two
values and still require the cursor to rewind.

Do not change:

- `totalPulled`, `pulledFinanceTransactions`, or the post-pull local rebuild.
- The `onProgress` callback.
- The existing incremental persistence for non-empty pages.
- The semantics of `hasMore` or the returned cursor.
### Step 4 — Add deterministic focused tests

Create `lib/sync/SyncEngine.cursor.test.ts`. Mock `@/lib/db/driver` with a
minimal chainable fake that supports the `syncMeta` select/update/insert calls
used by `SyncEngine.pull()`. Mock or stub the finance rebuild functions and
`bumpWriteCount` if needed so tests only exercise cursor control flow. Use a
fake `SyncProvider` whose `pull()` records arguments and returns a controlled
sequence. Invoke the private method through `(engine as any).pull()` as the
existing focused tests do.

Implement these exact tests:

1. **Overlap is applied once and recovers a near-cursor row.**
    - Seed `sync_meta.lastPulledAt` with `1_000_000`.
   - Return one non-empty page containing a plaintext
     `finance_transactions` change with `serverTimestamp = 999_500`,
     `hasMore = false`, and a terminal cursor.
   - Make the fake provider assert that it received `since = 700_000`, not
     `1_000_000` and not a value below `700_000`.
   - Assert the metadata is advanced to `999_500` because a non-empty page was
     processed.
   - Assert the provider was called once.
   - This test proves the exact `300_000` overlap and guards against applying
     the subtraction more than once.

2. **The concrete empty-page race is recovered by the retry.**
   - Seed `lastPulledAt = 1_000_000`.
   - First provider response: `changes: []`, `timestamp: 2_000_000`,
     `cursor: null`, `hasMore: false`.
   - Second provider response: one transaction change with
     `serverTimestamp = 1_000_060`, `cursor: null`, `hasMore: false`.
   - Assert both calls used `since = 700_000` and `cursor = undefined` (or the
     exact normalized value used by the implementation), proving the retry did
     not use a newer cursor.
   - Assert the final metadata is `1_000_060`, not the first empty result's
     `2_000_000`.
   - Assert the transaction change was passed to the apply path exactly once.
   - This test must fail before the fix because the old implementation makes
     one call and advances to the client/empty timestamp.

3. **Two empty responses do not advance the cursor.**
   - Seed `lastPulledAt = 1_000_000`.
   - Return two empty terminal responses with timestamps `2_000_000` and
     `2_000_001`.
   - Assert exactly two provider calls, both with `since = 700_000` and the
     same original page cursor.
   - Assert `sync_meta.lastPulledAt` remains exactly `1_000_000`.
   - This must fail before the fix because the old code writes the empty-page
     timestamp.

4. **Ciphertext rewind remains intact.**
   - Seed `lastPulledAt = 1_000_000`.
   - Return a page whose raw provider result causes the provider to report no
     decoded changes and `timestamp = 899_999` (the equivalent of a skipped
     row at `900_000`), with no ordinary changes.
   - Ensure the test distinguishes this from an ordinary empty page, for
     example by using a provider stub that directly returns the already-decoded
     `PullResult` and a value below `storedSince`.
    - Assert metadata is rewound to `899_999`, not left at `1_000_000`.
    - Assert the provider was called once; the retry policy must not retry or
      overwrite the rewind with a newer empty timestamp.
   - This is a regression guard for the pre-existing encryption safety path.

5. **A later non-empty page can still advance after an earlier empty page.**
    - Seed `lastPulledAt = 1_000_000`.
    - First page: empty, `hasMore = true`, returned cursor `"page-1"`.
    - Retry the same input cursor; return an empty result with `hasMore = true`
      and returned cursor `"page-2"`.
    - Next call must use input cursor `"page-2"` and return a non-empty page.
    - Next page: non-empty, `serverTimestamp = 1_000_100`, `hasMore = false`.
    - Assert the empty page did not write metadata, the next page did, and the
      final value is `1_000_100`.
    - Assert there is no infinite retry and the cursor passed to the next page
      is `"page-2"`, the second empty-page result's returned cursor.

The exact fake-provider sequence may use a helper to make page results, but it
must preserve these call and metadata assertions. Do not add a test that mocks
`Date.now()` as the only proof; the selected fix must be tested through the
`SyncEngine.pull()` control flow.

### Step 5 — Recheck existing timestamp coverage

Run the existing `sync.getChangesSince` test in isolation. Its current test at
`convex/tests/sync.getChangesSince.test.ts:261-305` expects a row's
`serverTimestamp` to equal its `updatedAt`; the historical audit documents a
known timing flake under full-suite parallelism. Do not alter that test or
change `toSyncRow` in this phase. If it fails in isolation after this phase's
client-only changes, stop and report it.

## Explicit Boundaries

This phase does **not**:

- Implement Strategy 7-A, a server upper-bound cursor, a server sequence, or
  any protocol field.
- Make Convex expose a query snapshot timestamp.
- Create a single upper bound for all pages of a multi-page pull. The overlap
  and empty-page retry reduce the risk but do not provide snapshot consistency
  across pages.
- Guarantee safety against a device clock jump, a response delay, or an outage
  longer than five minutes. The `300_000` overlap is deliberately finite.
- Repair rows already skipped by a cursor that is more than five minutes ahead,
  unless the overlap reaches them or a full restore/other explicit rewind is
  performed.
- Change watermark subscriptions, the 300-second backstop, push behavior,
  encryption, local rebuilds, shared-data loaders, or server timestamps.

The resulting fix document's **Noticed but not fixed** section should record
the remaining unbounded-delay/clock-jump risk, multi-page snapshot limitation,
and old app versions still using the unsafe behavior. It should also record
that Strategy 7-A remains deliberately deferred.

Stop and ask for guidance only if the current provider/engine contract makes it
impossible to distinguish a ciphertext rewind (`result.timestamp <
storedSince`) from an ordinary empty page, or if preserving an empty page's
cursor would require changing the server protocol. Do not broaden the phase to
solve those issues by inventing a new protocol.

## Rollout and Safety

- This is client-side only: `lib/sync/SyncEngine.ts` and its tests.
- No Convex file, schema, index, migration, deployment, or generated API
  change is required.
- It can ship independently of the server. The existing server accepts the
  same `since`, `cursor`, and `batchSize` arguments.
- Older app versions remain vulnerable; the server cannot force them to use
  overlap or retry. A mixed-version deployment is safe because the protocol is
  unchanged.
- Reprocessing overlap rows is safe because `applyPulledRecords` uses
  idempotent upsert behavior and existing local derived rebuilds already run
  after pulled transactions.

## Validation Checklist

Run and record results after each implementation step, not only at the end:

1. Inspect `git diff --check` and confirm only the intended Phase A files are
   changed.
2. Run the new focused test file:
   `npm run test -- --run lib/sync/SyncEngine.cursor.test.ts`.
3. Run the existing sync unit tests:
   `npm run test -- --run lib/sync/encryptionRoundtrip.test.ts lib/sync/SyncEngine.delete.test.ts lib/sync/SyncEngine.deletedAt.test.ts`.
4. Run the timestamp integration test in isolation:
   `npm run test -- --run convex/tests/sync.getChangesSince.test.ts`.
5. Run the full suite required by the phase discipline:
   `npm run test`.
6. Run authoritative type/lint/sync checks:
   `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`, and
   `npm run check-sync`.
7. Run `npx convex codegen` as the standard final audit check, even though no
   Convex source changed; record that it is a no-op/clean result if applicable.
8. Record pass/fail counts and the known baseline failures. Stop and report if
   a previously passing test breaks; do not hide it by changing unrelated
   tests.

The new regression tests must be run against the pre-fix implementation and
recorded as failing for the intended reason, then run against the implementation
and recorded as passing. No code change is complete without this fail-before,
pass-after evidence.
