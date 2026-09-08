# Phase A Fixes — Cursor Overlap and Empty-Pull Retry

Phase A implements the two client-side defenses for **Finding #7** (pull cursor
advancement race) chosen in `../plans/phase-A-cursor-overlap-plan.md`:

1. Query each pull from a **fixed five-minute overlap** before the persisted
   `lastPulledAt` cursor.
2. **Never advance `lastPulledAt`** on an ordinary empty page, and retry an
   ordinary empty page **once with the exact same `since` and page cursor**
   before processing the page.

The production change is entirely in `lib/sync/SyncEngine.ts` (`SyncEngine.pull`).
No Convex file, schema, migration, generated API, provider interface,
repository, domain hook, or UI file changed. The pull wire protocol is
unchanged: the server still receives the same `since`, `cursor`, and `batchSize`
arguments.

## The bug being fixed

The sync client advances `lastPulledAt` to the phone's `Date.now()` when a pull
returns no decoded changes. A server write can commit after the pull query's
snapshot but before the phone records that later client time; the next
`.gte("updatedAt", since)` query can then skip that write forever. Prior phases
documented this as the `sync.getChangesSince` timestamp-derivation hazard
(Finding #7 / the #1-#7 timing flake). Phase A reduces the exposure window on
the client without changing the server protocol.

## What changed

`lib/sync/SyncEngine.ts` only. Three edits inside `SyncEngine.pull()` plus one
module constant:

| Change | Location | Detail |
| --- | --- | --- |
| `PULL_OVERLAP_MS = 300_000` | module constant (near `BATCH_SIZE`/`RETRY_LIMIT`) | Exactly five minutes, as fixed by the plan. |
| `storedSince` + `effectiveSince` | top of `pull()` | The persisted cursor is read into `storedSince`; `effectiveSince = Math.max(0, storedSince - 300_000)` is computed **once** per pull run and passed to every `provider.pull()` call. |
| Same-cursor empty-page retry | `while (hasMore)` loop | If a page comes back with `changes.length === 0` and `timestamp >= storedSince` (an ordinary empty page), the same `provider.pull(effectiveSince, cursor ?? undefined)` is called **one more time** with the original `effectiveSince` and the original page cursor (never the empty result's returned cursor or timestamp). Non-empty pages and ciphertext rewinds (`timestamp < storedSince`) are never retried. |
| No cursor advance on ordinary empty pages | metadata write block | `sync_meta.lastPulledAt` is updated only when the page is **not** an ordinary empty page: non-empty pages persist their `timestamp` as before, ciphertext rewinds persist the lower rewind timestamp as before, and ordinary empty pages (including the second empty result after the retry, and an empty page with `hasMore === true`) are left unchanged. |

### Explicitly unchanged

- `ConvexSyncProvider.pull()` and `PullResult` — the `timestamp`/`cursor`/`hasMore`
  wire shape is untouched (no upper-bound cursor field was added).
- Server `.gte("updatedAt", since)` queries and `getChangesSince` pagination.
- The existing `cursor`/`hasMore` protocol — when an empty page reports
  `hasMore === true`, the returned page cursor is still used to continue
  scanning, but `lastPulledAt` is not advanced for that page.
- Push retry constants and `SyncEngine.push()`.
- Any local domain table or `sync_meta` schema.
- `totalPulled`, `pulledFinanceTransactions`, the post-pull local rebuild, and
  the `onProgress` callback.

## Why this is safe

- **Reprocessing overlap rows is idempotent** — `applyPulledRecords` uses
  upsert behavior and the existing local derived rebuilds already run after
  pulled transactions, so re-fetching rows whose `updatedAt` falls in the
  five-minute window is harmless.
- **Rewind semantics are preserved** — a decoded-empty page whose timestamp is
  below `storedSince` is the provider's existing encryption-rewind signal
  (a skipped ciphertext row). It is still persisted, never classified as an
  ordinary empty page, and never retried/overwritten by the retry policy.
- **The overlap is finite** — `300_000` matches the existing five-minute sync
  backstop and avoids an unbounded duplicate-read window. A value this large
  covers the normal pull response, mobile scheduling delay, and moderate
  client/server clock skew.

## Test evidence

New file `lib/sync/SyncEngine.cursor.test.ts` (5 tests). It mocks
`@/lib/db/driver` with a minimal chainable fake over the `sync_meta` row and the
`finance_transactions` insert path, stubs the finance rebuild functions and
`bumpWriteCount`, and uses a fake `SyncProvider` whose `pull()` records
`{ since, cursor }` and returns a controlled sequence. It drives the private
`pull()` through `(engine as any).pull()`, matching the existing focused-test
pattern (`SyncEngine.delete.test.ts`). No real network, Convex deployment, or
wall-clock sleeps.

### Fail-before / pass-after evidence

Each new regression test was run against the **pre-fix** implementation (with
the `SyncEngine.ts` change stashed) and recorded failing for the intended
reason, then run against the fixed implementation and recorded passing:

| Test | Pre-fix result | Pre-fix failure reason | Post-fix |
| --- | --- | --- | --- |
| 1. **Overlap applied once and recovers a near-cursor row** (stored `1_000_000`, row `serverTimestamp 999_500`) | **FAIL** | `expected { since: 1000000, cursor: undefined } to deeply equal { since: 700000, cursor: undefined }` — pre-fix queried from the stored cursor, not the overlap start | **PASS** (1 call, `since 700_000`, meta `999500`) |
| 2. **Empty-page race recovered by the retry** (empty `timestamp 2_000_000` → row `serverTimestamp 1_000_060`) | **FAIL** | `expected [ { since: 1000000, …(1) } ] to have a length of 2 but got 1` — pre-fix made one call (no retry) and advanced the cursor to the empty page's client timestamp | **PASS** (2 calls both `since 700_000`, meta `1000060`, apply path hit once) |
| 3. **Two empty responses do not advance the cursor** (`2_000_000` then `2_000_001`) | **FAIL** | `expected [ { since: 1000000, …(1) } ] to have a length of 2 but got 1` — pre-fix wrote the empty-page timestamp to `sync_meta` | **PASS** (2 calls, meta stays exactly `1000000`) |
| 4. **Ciphertext rewind remains intact** (empty `timestamp 899_999` < stored) | **PASS** (both before and after — regression guard) | n/a — pre-existing rewind path already correct; locked in so the retry policy cannot retry or overwrite it | **PASS** (1 call, meta rewound to `899999`) |
| 5. **A later non-empty page can still advance after an earlier empty page** | **FAIL** | `expected { since: 1000000, … } to deeply equal { since: 700000, … }` on call 0 — pre-fix used the stored cursor and had no retry/cursor flow | **PASS** (3 calls: same-cursor retry on the empty page, next page uses returned cursor `"page-2"`, meta `1000100`) |

The exact retry assertions lock in the plan's core constraint: the retry reuses
the original `effectiveSince` and the **original page cursor** — never the empty
result's returned cursor or timestamp — because retrying from a newer cursor
would recreate the bug.

### Targeted existing tests (re-run after each implementation step)

`lib/sync/encryptionRoundtrip.test.ts`, `lib/sync/SyncEngine.delete.test.ts`,
`lib/sync/SyncEngine.deletedAt.test.ts`, and
`convex/tests/sync.getChangesSince.test.ts`:

- **Baseline (before any change):** 12/12 pass.
- **After Step 1 (overlap + effective cursor):** 12/12 pass.
- **After Steps 2 & 3 (retry + no-advance):** 12/12 pass.
- **Step 5 recheck:** `sync.getChangesSince` 5/5 in isolation; existing sync
  unit tests 7/7.

## Final Validation

| Check | Result |
| --- | --- |
| `git diff --check` | clean; only the two intended Phase A files changed (`lib/sync/SyncEngine.ts`, `lib/sync/SyncEngine.cursor.test.ts`) |
| New focused test file | **5/5 pass** after fix; 4/5 fail on pre-fix code (test 4 passes both, as designed) |
| Existing sync unit tests | 7/7 pass |
| `convex/tests/sync.getChangesSince.test.ts` in isolation | **5/5 pass** |
| `npm run test` (full suite, flake-free run) | **1453 passed, 11 failed** (1464 total, +5 new tests) |
| `npx tsc --noEmit` | 44 errors — identical to baseline, none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | pass (no-op: no Convex source changed; regenerated types are identical) |

The 11 failures are the exact pre-existing set from `AGENTS.md` and every prior
phase doc: `finance.dashboardQueries` (2), `finance.loans` (2),
`LoanDetailScreen` (1), `useRecurringStatus` (3), `dashboardExclusion` (1),
`transactionTime` (1), `finance.loanMath` (1). The **pre-existing rotating
flake** in `convex/tests/sync.getChangesSince.test.ts` fired on one full-suite
run and returned to baseline on the next — same behavior as prior phases and
unrelated to these client-only changes.

## Noticed but not fixed

From the plan's **Explicit Boundaries** (out of scope for Phase A):

1. **Strategy 7-A / server upper-bound cursor remains deliberately deferred.**
   No server sequence, no upper-bound field, no query snapshot timestamp was
   added, and none should be assumed to exist. The wire protocol is unchanged
   and older app versions remain vulnerable.
2. **No snapshot consistency across pages of a multi-page pull.** The overlap
   and empty-page retry reduce the risk but do not create a single upper bound
   for all pages of one pull. A write landing between page reads can still be
   missed within a single multi-page pull run.
3. **Unbounded delay / clock-jump risk remains.** The `300_000` overlap is
   deliberately finite. A device clock jump, a response delay, or an outage
   longer than five minutes is not fully defended against, and rows already
   skipped by a cursor more than five minutes ahead are not repaired unless the
   overlap reaches them or a full restore / other explicit rewind is performed.
4. **Old app versions still use the unsafe behavior.** The server cannot force
   overlap or retry on old clients. A mixed-version deployment is safe because
   the protocol is unchanged, but the race is only closed on upgraded clients.
5. **Watermark fan-out (Finding #10) and sync-applied Convex cycle accumulation
   (Finding #12 case 2) remain reserved for Phase B and Phase C**, untouched by
   this phase. Phase A lands first specifically to reduce cursor-race exposure
   before fan-out increases pull frequency.

## Rollout

- Client-side only. Ships independently of the server; `npx convex codegen` was
  a clean no-op because no Convex source changed.
- The existing server accepts the same `since`, `cursor`, and `batchSize`
  arguments, so no server deployment is coupled to this change.
