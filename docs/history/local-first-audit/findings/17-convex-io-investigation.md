# Finding 17 - `getChangesSinceImpl` Convex I/O Investigation

**Date:** 2026-08-03
**Scope:** investigation only; no application or schema changes made

## Executive Summary

The Convex CLI alone could not expose the dashboard aggregate period or call
count, but the dashboard values have now been supplied: **28.47 MB over August
01-31 in production, across 881 implementation calls**. That is approximately
32.3 KB of database I/O per call.

The available production log sample is useful for scale, but must not be
confused with that dashboard period:

| Sample | Value |
| --- | ---: |
| Deployment | production (`mild-echidna-341`) |
| Non-cached `getChangesSinceImpl` executions retrieved | 25 |
| Database I/O | 958,385 bytes |
| Documents read | 2,640 |
| Sample average | 38,335 bytes/call, 105.6 documents/call |
| Sample time span | 18m 53s, based on execution timestamps |

Cached query executions report zero database I/O and are not included in the
charged-call average. The sample contains both empty pulls and pulls returning
data. It is not a substitute for the dashboard's reporting window.

At the implementation level, this is a **single global timestamp watermark**
(`lastPulledAt`, with a five-minute overlap), not independent per-table
watermarks. Direct user-owned tables use composite indexes with timestamp
pushdown. The main cost risk is the finance sharing path: every `via_grants`
table can rebuild complete shared snapshots, including complete transaction,
category, recurring, loan, rule, and goal sets, even when the current pull has
no changes for that table. Those snapshots are rebuilt independently for each
`via_grants` table in the same pull.

There was also one concrete filter defect: the shared-category branch returned
all categories from each snapshot without checking `updatedAt >= since`. It is
fixed below with ancestor preservation and a regression test.
This is an obvious over-fetch in the pull path. No fix was made here.

## 1. Baseline Meaning and Telemetry

### What the CLI established

Production logs were queried with:

```text
npx convex logs --prod --history 100 --jsonl
```

The retrieved execution records include `usageStats.databaseIoReadBytes` for
`sync/index:getChangesSinceImpl`. Aggregating the non-cached records yielded
25 calls, 958,385 bytes, and 2,640 documents. The same records include cached
re-executions with zero database I/O; those indicate Convex result reuse and do
not represent another database read in the sample.

`npx convex insights --prod --json` returned no insights. The dashboard values
supplied for the same production window are:

- Window: August 01 through August 31.
- `sync/index.getChangesSinceImpl` calls: 881.
- Database I/O: 28.47 MB.
- Average: approximately 32,316 bytes (31.6 KiB) per implementation call.

This resolves the earlier CLI-only telemetry gap. The CLI sample remains useful
as an independent execution-level comparison: 25 non-cached calls and 958,385
bytes, or 38,335 bytes/call.

### Pull call frequency in code

The client calls `getChangesSince` from `ConvexSyncProvider.pull` with
`batchSize: 200` (`lib/sync/providers/ConvexSyncProvider.ts:72-77`). A pull run
can make multiple server calls when `hasMore` is true.

The engine starts with a five-minute backstop in the current code:

- `useSyncEngine.ts:33-34` calls `engine.start(300_000)`.
- `SyncEngine.ts:134-138` schedules that interval.
- A watermark update invokes `engine.sync()` after a 250 ms debounce
  (`SyncEngine.ts:108-131`), so writes and shared-owner writes can cause
  immediate pulls in addition to the backstop.
- Every foreground transition also calls `engine.sync()`
  (`useSyncEngine.ts:35-39`).
- An ordinary empty page is retried once (`SyncEngine.ts:426-442`), adding a
  second call in that race-handling case.

Thus two low-volume users can still produce many pulls if the app is opened
frequently, if watermark callbacks fire often, or if multiple pages/empty-page
retries occur. A fixed five-minute interval alone would be at most 576 pull
starts per device per day, before foreground and pagination effects.

The design document says the pull is optimized and that the original 143 MB/day
reactive query was avoided (`docs/history/local-first-migration/sync-watermark-design.md:9-16`).
The current implementation has a five-minute backstop, while the status document
still describes a 60-second interval (`sync-watermark-status.md:113-120`); the
source is authoritative for current behavior.

## 2. Exact Read Path

`getChangesSince` is only a thin action wrapper (`convex/sync/index.ts:2246-2255`).
All database work is in the internal query
`getChangesSinceImpl` (`convex/sync/index.ts:2129-2244`). It:

1. Gets the authenticated user.
2. Uses one `since` timestamp for every table.
3. Walks the ordered `TABLES` array.
4. Calls `loadUserTableChanges` for a table.
5. Sorts the returned full documents in memory by `_creationTime` descending.
6. Slices an offset page of at most 200 rows and returns a `{ tableIndex,
   offset }` cursor.
7. Visits at most six empty tables per invocation, returning a cursor to resume
   the remaining tables (`convex/sync/index.ts:2162-2200`).

`toSyncRow` sends the full document as `payload: { ...doc }`, not a projection
(`convex/sync/index.ts:1717-1733`). The server timestamp is a common `Date.now()`
value for the response rows, not each row's change time.

### Table-by-table strategy and index confirmation

The following is the complete `TABLES` order and current strategy. “Indexed”
means the code calls `.withIndex(...)`; it does not mean the query is cheap in
terms of documents read by helper code further down the call path.

| Table | Current loader | Index/filter evidence | Assessment |
| --- | --- | --- | --- |
| `finance_transactions` | `via_grants` | Owned rows: `by_user_updatedAt`, `userId = caller`, `updatedAt >= since` (`1839-1846`). Shared account rows: `by_accountId_updatedAt`, `accountId`, `updatedAt >= since` (`1916-1921`). | Indexed for direct and shared transaction deltas, but shared snapshot work separately reads full account transactions. |
| `finance_accounts` | `via_grants` | Owned: `by_userId_updatedAt`; shared roots use `ctx.db.get` and `updatedAt >= since` (`1831-1838`, `1891-1899`). | No table scan for owned/shared root rows; grant/snapshot enumeration remains. |
| `finance_categories` | `via_grants` | Owned: `by_userId_updatedAt` (`1831-1838`). Shared snapshot category branch now filters at `2004-2009`, retaining ancestors of changed categories. | **Fixed in this task:** the previous branch returned all shared snapshot categories. |
| `finance_stores` | `via_grants` | Owned: `by_userId_updatedAt`; shared snapshot stores are filtered in JS by `updatedAt >= since` (`1985-1990`); owner cascade uses `ctx.db.get` after a full transaction collection. | Root owned path indexed; shared path rebuilds snapshots and owner cascade scans. |
| `finance_recurring` | `via_grants` | Owned: `by_userId_updatedAt`; shared snapshots JS-filter `updatedAt` (`1992-1997`). | Indexed only for owned rows; shared path is snapshot-wide. |
| `finance_loans` | `via_grants` | Owned: `by_userId_updatedAt`; shared snapshots JS-filter `updatedAt` (`1999-2004`). | Indexed only for owned rows; shared path is snapshot-wide. |
| `finance_loan_rate_periods` | `via_loans` | Loads all caller loans via `by_userId`, then each child set via `by_loanId_updatedAt` with `updatedAt >= since` (`1789-1818`). Shared loans are first obtained through full shared snapshots. | Child delta query indexed; parent discovery and shared snapshot construction are not delta-based. |
| `finance_loan_amortization_events` | `via_loans` | Same parent path; child query uses `by_loanId_updatedAt` with pushdown (`1811-1818`). | Same limitation as rate periods. |
| `finance_budgets` | `via_grants` | Owned: `by_user_updatedAt` (`1841-1846`); shared snapshot budgets JS-filter `updatedAt` (`2006-2010`). | Owned indexed; shared path snapshot-wide. |
| `finance_budget_rules` | `via_grants` | Owned: `by_user_updatedAt`; shared snapshot rules JS-filter `updatedAt` (`2013-2017`). | Owned indexed; shared account/category/budget snapshots read complete rule sets. |
| `user_preferences` | `user` | `by_user_updatedAt`, equality on `userId` plus `gte(updatedAt, since)` (`1676`, `1755-1760`). | Correct indexed pushdown. |
| `finance_goals` | `via_grants` | Owned: `by_user_updatedAt`; shared snapshot goals JS-filter `updatedAt` (`2020-2024`). | Owned indexed; shared path snapshot-wide. |
| `finance_savings` | `user` | `by_userId_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1673`, `1755-1760`). | Correct indexed pushdown. |
| `finance_monthly_summaries` | `user` | `by_userId_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1678`, `1755-1760`). | Correct indexed pushdown. |
| `finance_split_items` | `via_grants` | Shared path first queries changed parent transactions with `by_accountId_updatedAt`; then loads every split item per changed parent using `by_transaction_order` and JS-filters `updatedAt` (`1926-1971`). | Parent is delta-indexed; child lookup lacks an updatedAt range and reads all items for each selected parent. |
| `finance_notifications` | `user` | `by_userId_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1690`, `1755-1760`). | Correct indexed pushdown. |
| `share_grants` | `owner_or_grantee` | Two indexed reads: `by_owner_updatedAt` and `by_grantee_updatedAt`, each with `gte(updatedAt, since)` (`2088-2118`). | Correct per-side indexed pushdown, but two reads are intentional. |
| `sync_deletions` | `user` | `by_user_deletedAt`, `userId` plus `gte(deletedAt, since)` (`1694`, `1755-1760`); schema confirms the index (`schema.ts:886-894`). | Correct indexed tombstone pull. |
| `fitness_routines` | `user` | `by_user`, equality on `userId`, then `gte(_creationTime, since)` (`1684`, `1755-1760`). | Indexed user scope, creation-time delta only. |
| `fitness_exercises` | `via_routines` | All caller routines via `by_user` (`1771-1776`), then each exercise query uses `by_routine_updatedAt` plus `gte(updatedAt, since)` (`1778-1785`). | Child delta indexed; parent routine list is read every call. |
| `fitness_calendar_assignments` | `user` | `by_user_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1685`, `1755-1760`). | Correct indexed pushdown. |
| `fitness_workout_logs` | `user` | `by_user_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1686`, `1755-1760`). | Correct indexed pushdown. |
| `fitness_exercise_notes` | `user` | `by_user_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1687`, `1755-1760`). | Correct indexed pushdown. |
| `fitness_workouts` | `user` | `by_user_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1679`, `1755-1760`). | Correct indexed pushdown. |
| `health_trackers` | `user` | `by_user_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1688`, `1755-1760`). | Correct indexed pushdown. |
| `health_events` | `user` | `by_user_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1680`, `1755-1760`). | Correct indexed pushdown. |
| `health_tracker_items` | `user` | `by_user_updatedAt`, `userId` plus `gte(updatedAt, since)` (`1681`, `1755-1760`). | Correct indexed pushdown. |

The strategy table is not a global table scan: direct user paths use indexed
range queries. The important qualification is that `via_grants`, `via_routines`,
and `via_loans` invoke additional helper reads that are not represented by the
single strategy row.

## 3. Ranked Cost Drivers

### 1. Shared snapshot reconstruction on every `via_grants` table

**Evidence:** `loadViaGrantsTableChanges` calls both the owned loader and
`loadSharedFinanceEntities` (`convex/sync/index.ts:1852-1867`). For most shared
finance tables, the latter calls `loadSharedFinanceSnapshots` and then selects
one document array from the resulting snapshots (`1974-2029`).

For an account grant, `buildAccountSnapshot` reads all transactions, loans,
recurring rows, all owner categories, budget rules, goals, and referenced
categories/stores (`sharedAccess.ts:167-235`). Those reads use indexed queries,
but they are full matching sets, not `since` ranges. The same snapshot builder
can therefore be repeated for transactions, accounts, categories, stores,
recurring, loans, budgets, budget rules, and goals in one pull. This is the
strongest code-based explanation for high per-call I/O in a shared 2-user
household.

### 2. Owner-side shared-account cascade reads complete transaction history

**Evidence:** for owner-side category/store visibility, the cascade calls
`collectAllPaginated` on `finance_transactions.by_account_day` with only
`accountId` equality and no `since` range (`convex/sync/index.ts:2031-2077`).
It then does point reads for referenced categories/stores. Fix 23 made this
read complete rather than capped, which is correct for correctness but means
the cost scales with the entire shared account history.

### 3. Shared-category branch returns unchanged rows

**Evidence before this task:** the `finance_categories` case pushed every
`snapshot.categories` row without checking `updatedAt`. The adjacent stores,
recurring, loans, budgets, rules, and goals cases already applied a JS
`updatedAt >= since` check. This asymmetry was a concrete over-fetch, not merely
a theoretical concern. It could also make category result pages large and cause
additional offset pages. The current code filters at
`convex/sync/index.ts:2004-2009` and retains required ancestors.

### 4. Shared split-item lookup lacks child timestamp pushdown

**Evidence:** after finding changed parent transactions, the code queries
`finance_split_items.by_transaction_order` for every parent without a
timestamp range, collects all split items, then filters in JavaScript
(`convex/sync/index.ts:1956-1969`). A parent transaction update can therefore
cause all of its split items to be read even when only one changed. This is
likely small for ordinary transactions, but is a clear per-parent multiplier.

### 5. Global watermark and repeated empty-table work

**Evidence:** one `since` is supplied to every table (`2129-2175`), and the
cursor advances by table index. There are no per-table cursors or a server-side
change manifest. A zero-change call still enters each table loader until the
six-empty-table cap returns a continuation cursor (`2162-2200`). Direct indexed
queries make this substantially cheaper than the pre-Fix-17 full scans, but
the work is not zero. The global watermark itself is not proven to be the main
cost driver; the shared helper branches are more expensive when sharing exists.

### 6. Full-document payloads and offset pagination

**Evidence:** `toSyncRow` copies the entire Convex document into the payload
(`1717-1733`). The server page size defaults to 200 (`2137`), and the client
also sends 200 (`ConvexSyncProvider.ts:73-77`). A page that follows an offset
causes the loader to rebuild and sort the complete changed set, then slice the
next 200 (`2171-2204`). This is acceptable for small result sets, but is not an
efficient large-result pagination design.

## 4. Fix 23 and Fixes 24-28

### Fix 23: shared snapshot pagination

Fix 23 is **in the `getChangesSinceImpl` call path**, not an entirely separate
path. The fix changed `sharedAccess.ts`, `grants.ts`, and the owner cascade in
`sync/index.ts` to use `collectAllPaginated`. The sync loader directly calls
`loadSharedFinanceSnapshots` at `sync/index.ts:1800` and `1975`, and the shared
helpers call `collectAllPaginated`.

The fix removed `.take(300)` / `.take(500)` truncation and uses page size 200
inside `collectAllPaginated` (`convex/shared/paginate.ts:38-67`). This can
increase I/O for large shared datasets because all rows are now read instead of
only the first capped page. That is an expected correctness tradeoff, not by
itself a regression. The Fix 23 document explicitly noted repeated full snapshot
rebuilds as a future performance concern (`23-shared-snapshot-pagination.md:196-201`).

### Fix 24: persistent FK map

Fix 24 is primarily client-side. It does not change what
`getChangesSinceImpl` reads. It can make more child rows sync successfully after
cross-batch creation, which may increase legitimate changed-row volume, but it
does not create a new pull query branch.

### Fix 25: loan/recurring creation lifecycle

Fix 25 adds a linked recurring, rate period, budget rule, and sometimes a first
installment transaction to a loan creation. Those are additional synced rows,
so a loan creation now legitimately produces more pull results. The added rows
also participate in the `via_grants` loan/recurring/rule snapshot work. This is
an expected correctness/data-model effect, not evidence of a pull-loop bug.

### Fix 26: loan update and rate-review lifecycle

Fix 26 can update the loan, linked recurring, first-installment transaction,
insert a rate period, and dismiss notifications in one lifecycle. That increases
legitimate changed-row count for those actions. It does not alter
`getChangesSinceImpl` or its indexes.

### Fix 27: loan delete cascade

Fix 27 produces multiple delete/update operations and therefore multiple
tombstones or changed rows for a loan cascade. This can increase pull volume
after a deletion, but it does not change the query plan. It is a correctness
tradeoff that ensures child cleanup propagates.

### Fix 28: server trigger parity

Fix 28 changes `applyChanges`, not the pull loader. It adds server maintenance
writes to balances and monthly summaries for sync-applied transactions. The
transaction itself already belongs to the pull protocol; derived summary rows
are also in `TABLES`, so they can now produce additional legitimate deltas.
The fix does not make `getChangesSinceImpl` read more tables per invocation,
although it can increase the number of changed rows and watermark-triggered
pulls following transaction writes.

**Conclusion on causality:** the code supports a mixed explanation. Fixes 24-28
can legitimately increase changed-row volume, especially around loan lifecycles
and derived summaries. Fix 23 can increase per-call shared-data I/O by removing
correctness caps. However, the largest pre-existing structural cost is the
shared snapshot loader rebuilding complete datasets for each `via_grants` table.
The available evidence does not support calling the recent fixes a regression;
some extra I/O is the intended price of restoring correctness.

## 5. Candidate Strategies

No strategy was implemented in this investigation.

### A. Make shared pull loading delta-aware and memoized

Change the sync-specific shared loader so it loads grants/root resources once
per `getChangesSinceImpl` invocation, caches each shared snapshot, and applies
`since` filtering while deriving each table's result. Add the missing category
gate and investigate a timestamp-capable split-item query. Preserve the full
snapshot behavior for correctness where ancestor or relationship rows must be
sent.

- Effort: medium; mostly `convex/sync/index.ts` and a sync-specific helper.
- Expected I/O reduction: high. The measured grant set below gives an upper
  bound of roughly 89% for the snapshot-loader portion; the total will be lower
  after retaining direct delta, grant, and cascade reads.
- Risk: high correctness sensitivity around shared category ancestors, owner
  cascades, and grant revocation. Requires regression tests for all shared root
  types.
- Recommendation: **start here**. The dashboard period, call volume, and active
  shared grants are now confirmed, and the arithmetic matches the observed
  per-call I/O without changing the watermark protocol or schema.
- **Status: IMPLEMENTED as Fix 30**
  (`docs/history/local-first-audit/fixes/30-shared-snapshot-memoization.md`). Each
  distinct shared root is now built once per `getChangesSinceImpl` invocation
  (not per table branch); grant lists are loaded once per invocation; the
  `via_loans` shared-loan discovery reuses the same root cache. Per-invocation
  root builds drop from 20 → 5 for the 4-account + 1-budget shape, and the
  per-pull snapshot portion drops ~67% (invocation-scoping means each of the
  snapshot-visiting query invocations rebuilds once — see Fix 30's multi-page
  caveat). **Pending production confirmation:** re-check the
  `getChangesSinceImpl` database-I/O average in the dashboard over a comparable
  window after this ships.

### B. Reduce pull frequency after measuring foreground/watermark behavior

Keep watermark-triggered pulls as the fast path and make the backstop less
frequent or more lifecycle-aware. The source currently uses five minutes, but
foreground transitions and watermark events can still pull immediately.

- Effort: low to medium.
- Expected I/O reduction: proportional to avoidable empty pull calls; near zero
  for genuinely write-triggered pulls.
- Risk: slower recovery when a watermark event is missed, especially offline or
  backgrounded devices. Must retain reconnect/foreground safety.
- Recommendation: second lever, only after obtaining same-window call volume.

### C. Introduce per-table watermarks or a server change manifest

Replace the single global `since` plus table walk with per-table cursors, or
maintain a compact per-user change manifest that tells the pull which tables to
visit. This can avoid querying unrelated direct tables and reduce shared helper
entry points on no-change pulls.

- Effort: high; changes the watermark protocol, client persistence, pull cursor,
  backfill/reconnect semantics, and tests.
- Expected I/O reduction: medium for sparse users with many tables; less useful
  if shared snapshot reconstruction remains unchanged.
- Risk: high, especially for deletes, shared-owner fan-out, clock overlap, and
  missed writes. Not justified before measuring current call composition.

### D. Reduce response fields / tune page size

Return only fields needed by pull application, and benchmark the server/client
page size rather than assuming 200 is optimal. The current function sends full
documents and reconstructs/sorts a full changed array before slicing.

- Effort: medium to high for projections because every table's local upsert
  contract must be audited; low to medium for page-size experiments.
- Expected I/O reduction: low to medium for large documents, especially workout
  and transaction payloads; little effect on server read I/O if Convex still
  reads full documents to build the result.
- Risk: omitted fields can corrupt local state; smaller pages increase calls and
  larger pages increase per-call limits/memory.
- Recommendation: do not start here. It will not address the shared full-history
  reads and may only reduce network/return bytes rather than database I/O.

## 6. Remaining Follow-up

1. The dashboard period and call count are now recorded in §7: August 01-31,
   881 production calls, and 28.47 MB of database I/O.
2. **Strategy A is implemented (Fix 30)** — after it ships to production,
   re-check the `sync/index.getChangesSinceImpl` database-I/O average over the
   same August 01-31-style window and compare it against the ~67% snapshot-
   portion reduction Fix 30 predicts for the affected grantee pulls. Optionally
   export or manually sample per-execution usage (`databaseIoReadBytes`,
   `databaseReadDocuments`, `returnBytes`, user identity, cursor/table position,
   result count) for the same period to confirm attribution.
3. The production query confirmed four active account grants and one active
   budget grant for the grantee in §7. Historical grants point to deleted
   resources and do not contribute snapshots.
4. The concrete category over-fetch at `convex/sync/index.ts:2004-2009` is now
   fixed. It required no schema or index change; the fix is a JS-level filter
   plus ancestor preservation, with a regression test.

## 7. Follow-up Measurement, Bug Fix, and Strategy A Plan

### Part 1: Production grant measurement

The production query was run against `mild-echidna-341` and counted only grants
whose referenced resource still exists. There are many historical
`share_grants` rows whose account/category/store/budget resource has been
deleted; those do not produce a snapshot. The active finance roots are:

| Grantee | Active account grants | Active budget grants | Active category/store grants |
| --- | ---: | ---: | ---: |
| `jx7f44ec2605t00k1bncc5hqx981p4dq` | 4 | 1 | 0 |

All four active account grants are from
`jx78f44ec2605t00k1bncc5hqx981p4dq` to that grantee:

| Account | Transactions | Categories read for owner rules | Recurring | Loans | Rate periods | Amortization | Budget rules | Goals | Snapshot docs | Estimated JSON bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Conjunta Revolut | 2 | 7 | 3 | 0 | 0 | 0 | 5 | 0 | 17 | 5,574 |
| Personal Revolut Q | 0 | 7 | 1 | 0 | 0 | 0 | 5 | 0 | 13 | 3,863 |
| Tarjeta Crédito Sabadell | 1 | 7 | 0 | 0 | 0 | 0 | 5 | 0 | 13 | 3,763 |
| Sabadell | 3 | 7 | 1 | 0 | 0 | 0 | 5 | 0 | 16 | 5,005 |
| **Account total** | **6** | **28** | **5** | **0** | **0** | **0** | **20** | **0** | **59** | **18,205** |

The active budget grant points to one budget containing 5 budget rules and no
goals: 6 snapshot documents and an estimated 1,965 JSON bytes. The “estimated
JSON bytes” values are a comparable logical payload estimate from
`JSON.stringify`, not Convex's exact database page/I/O accounting.

### Part 1b: How often the real snapshots are invoked

The current code differs from the earlier rough table in an important way:

- `via_grants` tables that directly invoke `loadSharedFinanceSnapshots` are
  `finance_categories`, `finance_stores`, `finance_recurring`,
  `finance_loans`, `finance_budgets`, `finance_budget_rules`, and
  `finance_goals`: **7** tables.
- `finance_transactions`, `finance_accounts`, and `finance_split_items` have
  dedicated branches and do not invoke that snapshot helper.
- `finance_loan_rate_periods` and `finance_loan_amortization_events` use
  `via_loans`; each also invokes `loadSharedFinanceSnapshots` to discover
  shared loans (`convex/sync/index.ts:1789-1818`): **2 additional invocations**.

Therefore a complete no-change traversal invokes the snapshot loader **9 times**.
The six-empty-table cap means a complete traversal spans multiple query calls,
but it does not prevent those 9 helper invocations from occurring across the
cursor sequence.

For the active grant set, one snapshot-loader invocation reads approximately:

```text
59 account-root snapshot documents + 6 budget-root documents = 65 documents
18,205 account bytes + 1,965 budget bytes = 20,170 estimated JSON bytes
```

Across the 9 invocations in a complete pull:

```text
65 × 9 = 585 logical documents
20,170 × 9 = 181,530 estimated JSON bytes (~181.5 KB)
```

This excludes grant-list reads, account point reads, category/store point reads,
owner-side cascades, child-table reads, index/page overhead, and rows returned
by direct delta queries. It is therefore a lower-bound-style snapshot estimate,
not a total database-I/O prediction.

### Part 1c: Dashboard arithmetic

The dashboard supplied the previously missing reporting details:

| Metric | Production value |
| --- | ---: |
| Reporting window | August 01 through August 31 |
| `sync/index.getChangesSince` calls | 881 |
| `sync/index.getChangesSinceImpl` calls | 881 |
| `getChangesSinceImpl` database I/O | 28.47 MB |
| Average database I/O per implementation call | ~32,316 bytes (~31.6 KiB) |
| Average implementation calls per day | ~28.4 |

The code's five-minute backstop has a theoretical maximum of 288 pull starts
per device per 24-hour day. The measured 881 implementation calls over a
31-day dashboard window are only 28.4 calls/day across the production
deployment, or about 1.18 calls/hour. Foreground and watermark-triggered pulls
are additional triggers, but the observed volume is far below continuous
five-minute polling on two active devices.

If a no-change pull traverses the 27-table `TABLES` list in about five query
invocations, the observed 881 calls represent roughly 176 complete pull
traversals. The snapshot estimate then predicts:

```text
181,530 bytes/pull ÷ 5 query calls/pull = ~36,306 bytes/query call
~36.3 KB predicted vs. ~32.3 KB observed average
```

This is close enough to be strong supporting evidence that shared snapshot
reconstruction is the dominant production driver for the affected grantee
pulls. The comparison is not a byte-for-byte attribution: database I/O is not
JSON payload size, and the 881 calls combine both users, different cursors, and
pulls with actual changes. Still, the real grant arithmetic fits the dashboard
figure without requiring a high hidden call rate. Strategy A is therefore no
longer speculative and is recommended as a follow-up implementation.

### Part 2: Category over-fetch fix

The fix is in `convex/sync/index.ts:1977-2009`. The shared-category branch now:

- excludes categories whose `updatedAt < since`;
- includes categories whose `updatedAt >= since`; and
- retains every `parentIds` category referenced by a changed child.

The ancestor behavior is required. `finance_categories.parentIds` represents
the category path, and the client category tree treats a missing parent as a
root (`domains/finance/utils/categoryTree.ts:31-50`). Sending a changed child
without its older parent would make the local hierarchy appear detached. The
new test seeds an old parent, a changed child, and an unchanged unrelated
category; it verifies parent and child are returned while the unrelated row is
not.

No schema or index change was required. The existing snapshot reads already
load complete category documents; this was only a missing JavaScript-level
filter. The targeted regression suite passes **7/7 tests**:

```text
npm run test -- --run convex/tests/sync.sharedTruncation.test.ts
```

### Part 3: Strategy A implementation plan

> **Status: IMPLEMENTED** as
> [`docs/history/local-first-audit/fixes/30-shared-snapshot-memoization.md`](../fixes/30-shared-snapshot-memoization.md).
> The plan below is the executed design; the fix doc records the final code
> locations, before/after call counts, the regression matrix, and the
> **pending production confirmation** note for the post-deploy dashboard
> check of `getChangesSinceImpl` I/O.

#### Proposed mechanism

Add a per-invocation cache in the sync pull path, keyed by the distinct shared
root `(ownerId, resourceType, resourceId)`. Load each root snapshot at most once
per `getChangesSinceImpl` invocation, then derive the requested table's
`since`-filtered rows from the cached snapshot. The cache must live inside the
single query invocation; it must not be persisted or reused across calls because
Convex query snapshots and grant revocations must remain transactionally fresh.

The most direct shape is a sync-local loader around
`loadSharedFinanceSnapshots`, or a shared-loader option that accepts a cache:

1. Load the grantee's finance grants once per invocation.
2. Build each distinct account/category/store/budget root once.
3. Cache the complete root snapshot because ancestor/category and relationship
   expansion need the complete set for correctness.
4. For each table branch, select and filter only that table's changed documents.
5. Keep direct transaction/account/split branches separate; they already use
   specialized delta logic.
6. Keep the `via_loans` parent discovery cache separate or reuse the same root
   cache, so the two child-table branches do not rebuild every shared root.

#### Exact code locations

- `convex/sync/index.ts:1746-1821`: dispatches `user`, `via_grants`,
  `via_routines`, and `via_loans`; add invocation-scoped cache plumbing here.
- `convex/sync/index.ts:1852-1867`: `loadViaGrantsTableChanges`; preserve owned
  delta reads and pass the cache to shared loading.
- `convex/sync/index.ts:1885-2107`: `loadSharedFinanceEntities`; replace the
  repeated snapshot construction with cached-root selection and table-specific
  delta filtering.
- `convex/sync/index.ts:1975-2009`: current snapshot selection and the new
  category ancestor-preserving filter.
- `convex/sync/index.ts:1789-1818`: `via_loans`; reuse cached shared roots when
  discovering shared loans for rate periods and amortization events.
- `convex/finance/sharedAccess.ts:285-357`: `loadSharedFinanceSnapshots` and
  `buildAccountSnapshot`; either accept a per-call cache/context or expose a
  root loader that the sync path can call once.
- `convex/shared/sharing/grants.ts:26-37`: avoid repeating the same
  `listGrantsForGrantee` indexed read across the nine branches by passing the
  already-loaded grant list.

#### Correctness risks and required tests

| Risk | Required regression coverage |
| --- | --- |
| Owner-side cascade: grantee-created categories/stores on an owner's shared account | Owner pull receives changed grantee category/store; cache must not omit owner-side `listGrantsByOwner` path. |
| Grant revocation / deletion | Both owner and grantee pull the grant/tombstone; cached snapshots must not outlive the current invocation or reintroduce revoked rows. |
| New shared root | A newly visible account/category/store/budget still delivers its required root and descendants even if older rows predate `since`. |
| Category ancestors | Changed child returns its old parent chain; unchanged unrelated categories remain excluded. Existing new test is the starting contract. |
| Shared loan children | Rate periods and amortization events remain available through account and direct loan grants without rebuilding roots twice. |
| Multiple grants to the same root | Same `(ownerId, resourceType, resourceId)` is read once and output is deduplicated. |
| Pagination over cached results | Multi-page pulls preserve stable ordering and return every changed row exactly once. |

#### Effort and revised I/O estimate

- Effort: **medium**, approximately 2-4 focused implementation days including
  helper refactor, cache plumbing, and the regression matrix above. No schema or
  watermark protocol change is required.
- Current measured active grant set: 9 snapshot-loader invocations per complete
  pull, 181.5 KB logical snapshot reads per pull.
- Memoizing distinct roots reduces the four account-root builds and one budget
  root build from 9 repetitions to 1 repetition per complete pull. The upper
  bound for this grant set is therefore approximately:

  ```text
  181.5 KB -> 20.2 KB per complete pull
  ~89% reduction in snapshot-loader logical document reads/bytes
  ```

- The actual total database-I/O reduction will be lower because direct delta
  queries, grants, owner cascades, and child reads remain. Given the observed
  28.47 MB dashboard total and the ~32.3 KB/call average, an 89% reduction in
  the snapshot portion could plausibly remove most of the current total, but
  should be validated with the same dashboard window after implementation.

**Recommendation:** proceed with Strategy A as a follow-up. The real production
grant has four active shared accounts and one budget root, the measured
per-call I/O closely matches the independently estimated repeated snapshot
work, and the expected reduction is substantial without changing schemas or
watermark semantics. Implement the cache and delta derivation first; defer any
per-table watermark protocol redesign unless post-change production telemetry
shows a separate material driver.
