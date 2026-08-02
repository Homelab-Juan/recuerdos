# Fix 23 — Shared-Snapshot Pagination (Finding #9, fully resolved)

Finding #9 (`../findings/01-sync-engine-findings.md` §9) found that every
shared-snapshot read was capped with `.take(300)` / `.take(500)` and no
continuation cursor. Convex returns exactly `N` rows when the real dataset is
larger — no error, no `hasMore` — so a grantee (or owner) of a shared resource
silently received only the first N rows of a larger dataset. Phase 2d
(`./05-phase2d-fixes.md`, Fix 2) made the truncation **observable**
(`warnIfTruncated`) but did not restore the missing rows; its own "Noticed but
not fixed" note (item 2) reserved this follow-up.

This phase replaces every capped read with **real cursor-based pagination**, so
truncation is now *impossible* rather than merely logged. The
`warnIfTruncated` helper is retained in `convex/shared/log.ts` as a
defense-in-depth utility but has **no remaining call sites** — every read it
was guarding is now fully paginated.

## What changed

New shared primitive, `convex/shared/paginate.ts`:

```ts
export async function collectAllPaginated<T extends { _id: string }>(
  ctx: QueryCtx | MutationCtx,
  tableName: TableName,
  index: string,
  indexRange: (q) => IndexRange,
  opts?: { order?: "asc" | "desc"; pageSize?: number },  // default pageSize 200
): Promise<T[]>
```

It loops Convex's built-in `.paginate()` until `isDone`, collecting every
matching document. Callers keep receiving **complete arrays** — this is a
server-internal fetch-all primitive, not a wire-protocol change.

### Per-location before / after

| Location | Read (before) | After | 
| --- | --- | --- |
| `convex/finance/sharedAccess.ts` `loadRulesAndGoalsForCategories` | budget rules per category `.take(300)` | `collectAllPaginated` on `by_user_category` |
| `convex/finance/sharedAccess.ts` `loadAllRulesAndGoalsForOwner` | owner categories `.take(300)` | `collectAllPaginated` on `by_userId` |
| `convex/finance/sharedAccess.ts` `buildAccountSnapshot` | transactions by account `.take(300)` | `collectAllPaginated` on `by_account_day` |
| `convex/finance/sharedAccess.ts` `buildAccountSnapshot` | loans by account `.take(300)` | `collectAllPaginated` on `by_accountId` |
| `convex/finance/sharedAccess.ts` `buildAccountSnapshot` | recurring by account `.take(300)` | `collectAllPaginated` on `by_userId_accountId` |
| `convex/finance/sharedAccess.ts` `loadCategoryWithDescendants` | user categories `.take(300)` | `collectAllPaginated` on `by_userId` |
| `convex/finance/sharedAccess.ts` budget-grant rules | budget rules `.take(300)` | `collectAllPaginated` on `by_budget` |
| `convex/sync/index.ts` owner cascade | account transactions `.take(300)` | `collectAllPaginated` on `by_account_day` |
| `convex/sync/index.ts` budget-delete rule detach | budget rules `.take(300)` | `collectAllPaginated` on `by_budget` |
| `convex/shared/sharing/grants.ts` `listGrantsForGrantee` | `.take(500)` | `collectAllPaginated` on `by_grantee_domain` |
| `convex/shared/sharing/grants.ts` `listGrantsByOwner` | `.take(500)` | `collectAllPaginated` on `by_owner_grantee` |
| `convex/shared/sharing/grants.ts` `listGrantsForResource` | `.take(500)` | `collectAllPaginated` on `by_resource` |
| `convex/shared/sharing/grants.ts` `findGrant` | `.take(500)` | `collectAllPaginated` on `by_owner_resource` |

The `MAX_ROWS = 300` / `MAX_GRANTS = 500` constants and every `warnIfTruncated`
call in the three files were removed. The budget-delete rule detach
(`convex/sync/index.ts`) was not in the original flagged list but is the same
silent-truncation class (a budget with >300 rules would leave rules pointing at
a deleted budget); it is fixed here for consistency.

## Why `.paginate()` (mechanism chosen)

There is codebase precedent: `convex/finance/listTransactions.ts:184`
(`paginatedListTransactions`) already paginates with `.order("desc").paginate(args.paginationOpts)`.

`.paginate()` is the natural fit because:

- **Gap-less, non-overlapping pages.** Convex appends `_creationTime` + the
  document `_id` to every index, so every index key is unique and the total
  order is stable. Feeding `continueCursor` back yields each matching document
  exactly once, and `isDone` is true only after the last one.
- **Bounded per-read I/O.** Each page is capped at `pageSize` (200, matching the
  sync engine's `batchSize`), so a single read cannot balloon past Convex's
  per-transaction read limits the way an unbounded `.collect()` could.
- **Works in both reader and writer contexts** (all four grant helpers are
  called from mutations too; the `markOffline` cron example in the Convex docs
  uses `.paginate()` inside a mutation).

Offset-based pagination was considered and rejected: it re-scans skipped rows on
every page and is not what the existing sync pull uses. The task's guidance —
"reuse the sync engine's pull-cursor spirit (stable ordering key + cursor), not
a new pagination style" — maps onto `.paginate()`'s `continueCursor` exactly.

## Consistency model (torn-read analysis, step 5 of the task)

Convex functions run against a **stable snapshot** per invocation (queries are
snapshot-isolated; mutations are serializable). All of these loaders run inside
a single function invocation (`getChangesSinceImpl` for the sync path, or a
legacy query/mutation), so **no document can be inserted, updated, or deleted
"mid-pagination" from the loop's perspective** — there is no torn read even if
the result set spans many pages.

If a concurrent write does land while a reactive query is executing, Convex
re-executes the entire function against a fresh snapshot; the loop then rebuilds
a fresh, complete set from that snapshot. It never mixes two snapshots. This is
the "snapshot-at-cursor-start" guarantee — stronger than read-committed — and it
comes from Convex's own serializable-read model (documented in the helper's
header comment and the Convex query docs), not from our code.

## End-to-end pull (step 3 of the task)

Pagination happens at **two orthogonal layers**, and both were verified:

1. **Watermark cursor** (`getChangesSinceImpl`'s `since`): *what's new*. `since`
   is computed once per pull round from `lastPulledAt - PULL_OVERLAP_MS` and is
   passed identically to every page. Unchanged by this phase.
2. **Page cursor** (`{ tableIndex, offset }`): *how much of what's new fits in
   one response*. The client (`SyncEngine.pull()`) already loops
   `while (hasMore)` — feeding each page's cursor back until `hasMore` is
   false — so a `via_grants` table whose full (now unpaginated) result set spans
   several pages is drained completely before the resource is considered pulled.
   The Phase A overlap + empty-page retry semantics are untouched; the new
   `lib/sync/SyncEngine.pagination.test.ts` asserts `since` stays fixed at the
   overlap-adjusted value across all pages and that empty-page retries still
   reuse the same cursor.

Because `collectAllPaginated` is server-internal, the **wire protocol is
unchanged**: clients still call `getChangesSince` with `{ since, cursor,
batchSize }` and receive the same `{ results, cursor, hasMore }` shape. No
compatibility break; no external API consumers beyond this app.

## Testing (fail-before / pass-after)

New/rewritten regression tests:

- **`convex/tests/sync.sharedTruncation.test.ts`** (rewritten — supersedes the
  Phase 2d warning assertions) — 6 tests:
  1. **sharedAccess.ts representative**: shared account with 350 transactions,
     each referencing a distinct category → the grantee drains
     `getChangesSinceImpl` and receives **all 350** `finance_categories` rows
     (and all 350 transactions). Pre-fix: `.take(300)` → only ~300 categories.
  2. **sync/index.ts owner cascade representative**: owner shares an account;
     the grantee creates 350 transactions (each with a distinct grantee-owned
     category) on it; the owner drains and receives **all 350** categories.
     Pre-fix: `.take(300)` → 300.
  3. **grants.ts representative**: 550 grants → `listGrantsForGrantee` returns
     **all 550**. Pre-fix: `.take(500)` → 500.
  4. `listGrantsByOwner` with 550 grants → **all 550**. Pre-fix: 500.
  5. Under-cap guards (10 transactions / 10 grants) round-trip cleanly.
- **`lib/sync/SyncEngine.pagination.test.ts`** (new) — 2 tests: a 3-page
  provider sequence is drained (`pull` called with cursors `undefined`,
  `'page-1'`, `'page-2'`, `since` fixed) and all 5 changes land in SQLite; an
  empty page is retried once with the same cursor and the loop continues from
  the retry's cursor.

**Fail-before evidence** (run against the pre-fix code, before any source
change): the four over-cap tests failed with exactly the capped count received
— `expected 500 to be 550` (`listGrantsForGrantee`), `expected 500 to be 550`
(`listGrantsByOwner`), and the two shared-account tests returned only the first
300. After the fix, all 6 + 2 pass.

## Validation

| Check | Result |
| --- | --- |
| `convex/tests/sync.*` (19 files, 90 tests) | pass |
| `convex/tests/finance.budgetTreeYear.test.ts` (12, exercises `collectAllPaginated` via sharedAccess) | pass |
| `lib/sync/` (9 files, 25 tests, incl. new pagination test) | pass |
| Full suite `npm run test` | 16 pre-existing failing files, **zero caused by this change** — see note below |
| `npx tsc --noEmit` | 44 errors — identical to the documented baseline (Phase 2d), none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | pass (adds `shared/paginate` to `api.d.ts`) |

### Full-suite failure attribution (important)

The full suite currently shows **16 failing test files** — far more than the
11-failure baseline in `AGENTS.md`. Every excess failure is caused by **an
in-flight, uncommitted deletion** (staged by another agent working in this repo)
of server modules: `convex/finance/billingCyclesQueries.ts`,
`budgetEngine.ts`, `budgets.ts`, `dashboard.ts`, `listCycleBoundaries.ts`,
`listTransactions.ts`, `stores.ts`. Their tests fail with
`Could not find module for: "finance/<deleted>"` (76 occurrences across
`cycleAccumulation`, `transactionTime`, `finance.dashboardQueries`,
`finance.budgetEngine*`, `billingCyclesQueries`, `finance.budgets`,
`finance.budgetShare`, `dashboardExclusion`, `budgetExclusion`,
`finance.shareContract`). The same agent continued deleting legacy finance
functions during this task (e.g. `createLoan` from `loans.ts`,
`getBudgetTreeForYear` from `budgetTree.ts`), which further shifted the
failure set between runs — none of it caused by this change. The suites that
exercise the files changed here (`sync.*` minus any loan-legacy test,
`lib/sync/*`, and the shared-pagination tests) pass; the remaining stable
failures (`finance.loans`, `finance.loanMath`, `LoanDetailScreen`,
`useRecurringStatus`) are the documented pre-existing set. The failure count
above is a point-in-time snapshot; re-run `npm run test` after the other
agent's deletions land to get the new baseline.

## Noticed but not fixed

1. **`convex/finance/access.ts` `loadOwnedIds`** caps owned-entity scans at
   `.take(500)`. It is *not* a shared-snapshot read (it loads only the caller's
   own accounts/categories/stores/budgets), it is not in the sync pull path
   (used only by legacy `transactionHelpers.ts` reads), and Finding #9's own
   blast radius explicitly scopes to shared-root-derived data. It is left as-is
   by design; if the product ever needs to authorize >500 owned finance
   entities, it should get the same treatment.
2. **Performance of repeated snapshot rebuilds.** `buildAccountSnapshot` runs
   once per `via_grants` table per pull (pre-existing behavior, noted in
   Phase 2d). With caps removed, a very large shared account now reads its full
   transaction set each time to derive referenced categories/stores — inherent
   to the data size and correctness-first, but worth memoizing per
   `getChangesSinceImpl` invocation if a deployment shows heavy pulls.
3. **`convex/social/friendships.ts`** keeps its own `FRIEND_LIST_LIMIT`
   `.take(...)`; social is the one unmigrated read domain and not part of the
   finance shared-snapshot finding.

## Closing note

Finding #9 is **fully resolved**: no shared-snapshot read in
`sharedAccess.ts`, `sync/index.ts`, or `grants.ts` is capped anymore; truncation
cannot silently drop rows. The Phase 2d `warnIfTruncated` observability is
retained as defense-in-depth for any future capped read, and this doc supersedes
the "deferred" classification of items 14/15 in
`../findings/13-consolidated-debt-status.md`.
