# Fix 30 — Shared snapshot memoization in `getChangesSinceImpl` (Finding #17, Strategy A)

**Date:** 2026-08-03
**Status:** implemented; production-confirmation pending (see below)
**Related:** `docs/history/local-first-audit/findings/17-convex-io-investigation.md` §7 Part 3

## Summary

`getChangesSinceImpl` rebuilds the complete shared finance snapshots from
scratch for every `via_grants` / `via_loans` table branch that needs shared
data. With the production grant set (4 active account grants + 1 budget
grant) that is up to **9 snapshot-loader invocations per complete pull**, each
re-reading the same ~65 root snapshot documents (~20.2 KB logical).

This fix memoizes each distinct shared root `(ownerId, resourceType,
resourceId)` **once per `getChangesSinceImpl` invocation** and derives every
table branch's `since`-filtered result from that cached snapshot instead of
rebuilding it. It also caches the grantee's/owner's grant lists once per
invocation so the per-table `listGrantsForGrantee` / `listGrantsByOwner`
indexed reads are not repeated.

No schema, index, watermark, or cursor-protocol change was made. This is
entirely a read-side, pull-path change. Fixes 24-28's write-side/loan-lifecycle
logic is untouched.

## What was cached, and where

| Cache | Type | Key | Location |
| --- | --- | --- | --- |
| Shared root snapshots | `SharedSnapshotCache = Map<string, SharedFinanceSnapshot>` | `${ownerId}:${resourceType}:${resourceId}` | `convex/finance/sharedSnapshotRoot.ts` |
| Grant lists | `GrantListCache = Map<string, Doc<"share_grants">[]>` | `grantee:<granteeId>:<domain>` / `owner:<ownerId>` | `convex/shared/sharing/grants.ts` |
| Per-invocation holder | `SharedPullCache` (grant cache + snapshot cache + memoized snapshot array) | n/a (one per query call) | `convex/sync/index.ts` |

### Call path

```
getChangesSinceImpl
  └─ creates SharedPullCache (fresh per invocation)
  └─ loadUserTableChanges(..., pullCache)
      ├─ via_grants → loadViaGrantsTableChanges(..., pullCache)
      │   └─ loadOwnedFinanceRows                     (unchanged, indexed delta)
      │   └─ loadSharedFinanceEntities(..., pullCache)
      │       ├─ accounts / transactions / split_items: direct branches,
      │       │   now pass pullCache.grantCache to listGrantsForGrantee
      │       └─ categories / stores / recurring / loans / budgets /
      │           budget_rules / goals: loadSharedSnapshotsCached(pullCache)
      │           → loadSharedFinanceSnapshots(..., snapshotCache, grantCache)
      └─ via_loans → loadSharedSnapshotsCached(pullCache)   (shared-loan discovery)
      └─ owner-side cascade: listGrantsByOwner(..., pullCache.grantCache)
```

Key refactors:

- **`convex/finance/sharedSnapshotRoot.ts` (new):** holds the per-root snapshot
  builders (`buildAccountSnapshot`, category/store/budget builders,
  `expandCategoryAncestors`) and the new **`buildSharedSnapshotRoot`** root
  loader + `SharedSnapshotCache` type. Moved out of `sharedAccess.ts` so the
  sync path memoizes at the root boundary (and so the regression test can spy
  on the cross-module root loader).
- **`convex/finance/sharedAccess.ts`:** `loadSharedFinanceSnapshots` gained
  optional `cache?: SharedSnapshotCache` and `grantCache?: GrantListCache`
  params. It checks the cache before calling `buildSharedSnapshotRoot`; only
  successful builds are cached. The unmemoized path is unchanged for its other
  callers (`convex/finance/accounts.ts`, `convex/finance/categories.ts`), which
  pass no cache.
- **`convex/shared/sharing/grants.ts`:** `listGrantsForGrantee` /
  `listGrantsByOwner` gained an optional `cache?: GrantListCache` param
  (backwards compatible).
- **`convex/sync/index.ts`:** creates `SharedPullCache` in the handler,
  threads it through `loadUserTableChanges` → `loadViaGrantsTableChanges` →
  `loadSharedFinanceEntities`, and reuses it in the `via_loans` branch via
  `loadSharedSnapshotsCached` (which also memoizes the flat snapshot array so
  all branches + via_loans share one build).

### Convex pagination constraint

The first implementation exposed a Convex runtime restriction in production:
a query or mutation may run only one paginated query. The sync path combines a
grant-list read with root snapshot reads, and account/category snapshots can
themselves contain several complete-set reads. Calling `collectAllPaginated`
for those reads in one `getChangesSinceImpl` invocation therefore failed with
`This query or mutation function ran multiple paginated queries`.

The sync-specific cache path now passes `{ paginate: false }` through grant
loading, root snapshot loading, and the owner-side cascade. Those reads use
the same indexed predicates with `.collect()`; ordinary shared-access callers
continue using `collectAllPaginated`. This preserves complete snapshot loading
without opening multiple pagination cursors in one pull invocation. The
direct-category-grant regression test covers the previously failing path.

## Before/after call counts

Test grant shape mirrors production: **4 account roots + 1 budget root = 5
distinct roots** (`sync.sharedSnapshotMemoization.test.ts`, core test). A
complete no-change pull spans ~5 query invocations; 3 of them visit snapshot
branches (the `via_grants` categories/stores/recurring/loans block, the
budgets/rules/goals block, and the `via_loans` child tables).

| Metric | Before | After |
| --- | ---: | ---: |
| Snapshot-loader invocations per complete pull | 9 | 9 (3 of which do real root building) |
| Root builds in invocation 1 (4 snapshot branches) | 5 × 4 = **20** | **5** (each root once) |
| Root builds per complete no-change pull | 5 × 9 = **45** | 5 × 3 = **15** |
| Snapshot documents read per complete pull (≈65 docs/root build) | 9 × 65 = **585** | 3 × 65 = **195** |
| Logical snapshot bytes per complete pull (≈20.2 KB/root build) | **~181.5 KB** | **~60.5 KB** |

The per-invocation numbers are the strong guarantee: **each distinct root is
built exactly once per invocation**, no matter how many table branches share
it. The per-pull reduction (~67% of the snapshot portion for a no-change pull
with the production grant shape) is lower than doc 17's ~89% upper bound
because of invocation-scoping — see the multi-page caveat below. Pulls with
actual changes page one table at a time, so snapshot-visiting invocations are
spread out; each still builds each root at most once.

## Invocation-scoping guarantee (why no cross-request leakage)

The caches are created **inside the `getChangesSinceImpl` handler** and die
with the invocation. There is no module-level or request-context storage. Two
consequences:

1. **Revocations and new grants are always fresh.** A subsequent pull
   re-reads `share_grants` through a fresh `GrantListCache`, so a grant deleted
   mid-session cannot leak a cached pre-revocation snapshot into the next call.
2. **Convex's transactional snapshot semantics are preserved.** A query reads
   a consistent snapshot; a cache that outlived the query could serve rows that
   were committed in a different snapshot. Invocation-scoping makes that
   impossible by construction.

The owner and grantee sides of a call cannot collide either: grant lists are
keyed separately (`grantee:<id>:<domain>` vs `owner:<id>`), and snapshot cache
keys embed the `ownerId`, so a user who is both owner and grantee keeps the two
views disjoint.

## Correctness risks → regression tests

All tests live in `convex/tests/sync.sharedSnapshotMemoization.test.ts`
(`describe("Strategy A — shared snapshot memoization (doc 17 §7 Part 3)")`).

| # | Risk (doc 17 §7 Part 3 table) | Test |
| --- | --- | --- |
| core | Each distinct root is built at most once per invocation | `builds each distinct shared root exactly once per invocation (core guard)` — 4-account + 1-budget shape; asserts 5 builds in invocation 1 (pre-fix 20) and 10 more across the remaining 2 snapshot-visiting invocations. |
| 4a | Owner-side cascade: grantee-created category/store on owner's shared account | `4a: owner-side cascade — grantee-created category/store reach the owner` — asserts the owner pull delivers the grantee's category and store (the cascade path uses `listGrantsByOwner` + the grant cache; must not be omitted). |
| 4b | Grant revocation / deletion must not leak a cached snapshot | `4b: grant revocation does not leak a cached snapshot into the next call` — grantee sees the category, the grant is hard-deleted, the next pull (fresh invocation) must not re-deliver it. |
| 4c | Newly visible shared root delivers root + descendants on first sight | `4c: a newly visible shared root delivers its root + full descendants on first sight` — grant rows newer than the data; a fresh (since=0, full-resync) pull delivers account, category, store, recurring, loan, budget, rule, and goal exactly once. **Note:** rows predating a *non-zero* `since` are intentionally not delivered (pre-existing behavior, verified before this task, unchanged here — a mid-session grant does not backfill rows older than the grantee's `lastPulledAt`). |
| 4d | Category ancestors (incl. cross-root) | existing `sync.sharedTruncation.test.ts` category-ancestor test unchanged (7 tests), plus `4d: changed child returns its parent chain even when the ancestor lives on a different shared root` — `parentIds` can reference any category id (schema has no ownership constraint) and `expandCategoryAncestors` walks across owners, so an ancestor owned by a second owner on a second shared root is structurally possible; the test asserts parent + child deliver and the parent appears exactly once. |
| 4e | Shared loan children via account grants, no double-building | `4e: shared loan children reach the grantee without double-building roots` — rate period + amortization event deliver via the account grant, and a no-change pull builds the single account root exactly 3 times (once per snapshot-visiting invocation; pre-fix 9). Note: there is no `loan` resource type in the data model (`FinanceResourceType = account/category/store/budget`), so "direct loan grants" do not exist; the account grant is the only path and it is covered. |
| 4f | Multiple grants to the same root: build once, dedupe output | `4f: duplicate grants to the same root build once and deduplicate output` — two identical account-grant rows deliver the category exactly once and build the root exactly 3 times across the no-change drain (same as a single grant). |
| 4g | Pagination over cached results: every changed row exactly once across invocations | `4g: a multi-page pull returns every changed row exactly once across invocations` — 250 shared categories with batchSize 50 force offset pagination inside one table and across tables; asserts all 250 delivered with no duplicate `convexId`. |

## Multi-page caveat (invocation-scoping limit, stated plainly)

Each page of a multi-page pull is a **new `getChangesSinceImpl` invocation with
a fresh cache**. The cache therefore does not span a multi-invocation pull, and
every snapshot-visiting invocation legitimately rebuilds the roots once. This
is expected and is what the 4e/4f build counts demonstrate (3 builds for a
3-invocation no-change drain, not 1). It caps the real-world reduction below
doc 17's ~89% upper bound, which assumed one snapshot build per complete pull.
Achieving one build per *pull* (not per invocation) would require a
per-table/global cursor that survives across invocations (doc 17 Strategy C),
which is out of scope here and would change the watermark protocol. The
per-invocation guarantee is unaffected: within any single invocation, each
root is still built exactly once.

## Fail-before / pass-after evidence

With the pre-fix source (git stash of the three modified convex files, keeping
the new test + `sharedSnapshotRoot.ts`), the memoization test file fails:

```text
❯ convex/tests/sync.sharedSnapshotMemoization.test.ts (8 tests | 3 failed)
AssertionError: expected +0 to be 5   (core guard — pre-fix never calls the root loader)
AssertionError: expected +0 to be 3   (4e build count)
AssertionError: expected +0 to be 3   (4f build count)
```

After the fix, all 8 tests pass. The existing shared-sync suites pass
unchanged:

```text
npm run test -- --run convex/tests/sync.sharedSnapshotMemoization.test.ts
  convex/tests/sync.sharedTruncation.test.ts
  convex/tests/sync.sharedChildren.test.ts
  → 21/21 passed (3/3 consecutive runs)
```

The 7 pre-existing `sync.sharedTruncation.test.ts` category-ancestor tests pass
unchanged (the ancestor fix from the previous task is untouched and re-verified
in the 21-test run above).

## Validation

| Command | Result |
| --- | --- |
| `npm run test` | 1166/1173 passed. The 7 failures are the known pre-existing set (`finance.loanMath`, `transactionTime`, `useRecurringStatus`, `LoanDetailScreen`) plus the flaky timing test `sync.getChangesSince.test.ts:304` (a `serverTimestamp === Date.now()` seed-time race that also fails on the untouched baseline and passes in isolation 3/3). No failure is in the shared-snapshot/sync memoization area. |
| `npx tsc --noEmit` | 44 errors — identical to the pre-existing baseline (Drizzle schema drift in `lib/repositories`/`domains`); **zero errors in `convex/`** from this change. |
| `npm run lint` | expo lint + domain-boundary check pass. |
| `npm run check-sync` | Pass (no `timeField: _creationTime` tables — the existing `sync_meta` strategy validation holds). |
| `npx convex codegen` | Regenerated `convex/_generated/api.d.ts` to register the new `finance/sharedSnapshotRoot` module. No exported Convex function signature changed, so the client `api.*` surface is stable. |

The production pagination error reported after the initial commit was fixed
by this follow-up correction. The targeted suite now passes **22/22**,
including the direct category-grant path that previously raised the runtime
error.

## Production confirmation (pending)

This fix does **not** retroactively change the reported 28.47 MB / ~32.3 KB
per-call dashboard figure. After this ships to production, re-check the
`sync/index.getChangesSinceImpl` database-I/O average in the Convex dashboard
over a comparable window (doc 17 §7 Part 1c's August 01-31 baseline) and
compare it against the ~67% snapshot-portion reduction this fix predicts for
the affected grantee's pulls. The remaining direct-delta, grant, owner-cascade,
and child-table reads are unchanged, so the observed total reduction should be
smaller than the snapshot-portion figure.
