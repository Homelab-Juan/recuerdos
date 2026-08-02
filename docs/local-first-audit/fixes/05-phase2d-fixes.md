# Phase 2d Fixes — Sync Engine

> **Superseded:** Fix 2 (observability-only) was replaced by
> [`23-shared-snapshot-pagination.md`](23-shared-snapshot-pagination.md) — the
> `.take(300)` / `.take(500)` caps were removed entirely in favor of real
> cursor-based pagination, and the `warnIfTruncated` call sites this phase added
> were removed. Finding #9 is fully resolved; this doc remains as the historical
> record of the observability step.

Phase 2d implemented exactly two of the confirmed bugs from
`../findings/01-sync-engine-findings.md`: **Finding #3** (no-op `applyChanges` cases for
`finance_monthly_summaries` and `sync_deletions` — a client push was reported
as accepted and bumped the watermark while persisting nothing) and **Finding #9**
(shared-data truncation via unbounded `.take(300)` / `.take(500)` with no
continuation and no signal that rows were dropped). No other code was touched.
Each fix is a small, independently revertable change with regression tests that
fail on the pre-fix code and pass after.

Both fixes are **defensive**: no repository today enqueues a push to either
server-write-only table, and the truncation limits only bite long-lived shared
accounts. The value is loudness — a stray write is now rejected instead of
silently "accepted", and a truncated shared snapshot now shows up in production
logs instead of silently missing rows.

## Test Baseline (before any change)

- `npm run test`: **1427 passed, 11 failed** (the 11 are the pre-existing
  failures documented in `AGENTS.md`: `finance.dashboardQueries`,
  `finance.loans`, `LoanDetailScreen`, `useRecurringStatus`, `dashboardExclusion`,
  `transactionTime`, `finance.loanMath`).
- `npx tsc --noEmit`: **44 errors**, all in files unrelated to this task.
- `npm run lint`, `npm run check-sync`: pass.

---

## Fix 1 of 2 — No-op `applyChanges` cases for `finance_monthly_summaries` and `sync_deletions` (Finding #3)

### What changed

`convex/sync/index.ts` — `applyChanges` now rejects client pushes to the two
tables the server owns:

1. Added a module-level `SERVER_WRITE_ONLY_TABLES = new Set(["finance_monthly_summaries", "sync_deletions"])`.
2. Inside the per-change loop, immediately after the existing `TABLE_MAP`
   name guard, a push whose `tableName` is in that set is rejected with a
   `console.log('[sync-mutation] rejected: client-write not allowed (server-write-only table)', {...})`
   and `rejected.push(recordId)` — before it ever reaches the switch.

### Decision: reject outright (verified against the code, not assumed)

Both tables are written **only** by the server:

- `finance_monthly_summaries` is recomputed server-side from transactions
  (`convex/finance/summaryTrigger.ts`) and locally from SQLite triggers
  (`lib/repositories/finance/triggers.ts:519-565`). The `applyChanges` switch
  deliberately has **no** write case for it — the pre-existing comment at the
  end of the switch says "finance_monthly_summaries is computed server-side —
  client must NOT push". No repository enqueues it (grep across `lib/`,
  `domains/`, `shared/` found no `sync_queue` producer). It still needs to be
  **pullable** (grantees receive server-generated summaries via
  `TABLE_SYNC_STRATEGY` → `by_userId_updatedAt`), so it stays in `TABLE_MAP`
  and `TABLES` — only the client **push** path rejects it.
- `sync_deletions` is the server-only tombstone protocol table (`convex/schema.ts:904-918`
  documents it as the sync delete log). Rows are written exclusively by
  `recordDeletion()` server-side; `applyChanges` itself calls `recordDeletion`
  for its own delete handling. Clients only ever **pull** tombstones; there is
  no local Drizzle table for them (`lib/sync/tableMap.ts` omits it), so a client
  cannot even produce a well-formed local row to push.

Before the fix the switch had no case for either table, but the code
**unconditionally** ran `accepted.push(recordId)` after the switch (and bumped
the watermark). A client pushing either table got a false "accepted" and marked
its local `sync_queue` row `synced` while nothing was persisted. Rejecting
before the switch makes the stray push loud instead.

### Does any path legitimately write these through `applyChanges`?

**No.** `recordDeletion` writes `sync_deletions` directly via `ctx.db.insert`
(server-side, not through `applyChanges`), and the server summary trigger writes
`finance_monthly_summaries` directly. Both pull paths (the `getChangesSinceImpl`
strategy) are untouched — only the client push path is blocked.

### Test

1. **Strengthened `convex/tests/sync.watermarkCoverage.test.ts`** (same single
   test, loop over the source-of-truth `TABLES`): for the two server-write-only
   tables the loop now asserts `result.rejected` contains the `recordId`,
   `result.accepted` is empty, **nothing was persisted** to the target table
   (direct `ctx.db` count), and **the watermark does not advance**. All other
   tables keep the original assertions (accepted + watermark increases).
2. **New `convex/tests/sync.clientWriteReject.test.ts`** (4 tests): per table,
   an **insert** and an **update** push both land in `rejected` (not
   `accepted`), persist nothing, and do not bump the watermark.

Verified **all 5 fail on pre-fix code** (the two tables were silently accepted,
watermark advanced) and **pass after**. Ran the whole `sync.watermarkCoverage`
+ `sync.clientWriteReject` set green.

### Full-suite result after Fix 1

`npm run test`: **1431 passed, 11 failed** (same 11 pre-existing; no regression;
+4 new tests).

### Edge cases (unsure)

- The `recordId` format for these tables' tombstones is still undefined (see
  "Noticed but not fixed" in Phase 2c); this fix does not change the pull side,
  so tombstone-payload behavior is unchanged.
- A future legitimate producer for either table (e.g. if the product decides
  clients may push monthly-summary overrides) would now hit the rejection and
  would need a real write case in the switch — the loud rejection is the
  desired failure mode until such a product decision exists.

---

## Fix 2 of 2 — Shared-data truncation via unbounded `.take(300)` / `.take(500)` (Finding #9)

### What changed

Made every capped shared-snapshot read **observable** when it likely truncates.
Added one shared helper, `convex/shared/log.ts`:

```ts
warnIfTruncated({ limit, rowsLength, event, context })
```

It fires `console.warn("LOG  [finance] <event> limit=N rows=M key=value ...")`
whenever `rowsLength >= limit` — i.e. when a `.take(N)` returned exactly N rows,
the only signal Convex gives that the real dataset is larger. This matches the
existing `LOG  [finance] <event> key=value` convention already used for abnormal
conditions in `convex/finance/splitExpansion.ts` (`splitItems_over_cap`) and
`convex/finance/loans.ts` (`loanReviewReminders_over_batch_size`); there is no
structured logger or Sentry integration in this codebase. Logs contain IDs and
counts only — never record contents or sensitive values.

Call sites (all now warn on truncation):

| File | Call site | Event | Context logged |
| --- | --- | --- | --- |
| `convex/finance/sharedAccess.ts` | `loadRulesAndGoalsForCategories` — budget rules per category (`.take(MAX_ROWS)`) | `sharedAccess_budgetRules_truncated` | `ownerId`, `categoryId` |
| `convex/finance/sharedAccess.ts` | `loadAllRulesAndGoalsForOwner` — all owner categories | `sharedAccess_ownerCategories_truncated` | `ownerId` |
| `convex/finance/sharedAccess.ts` | `buildAccountSnapshot` — transactions by account | `sharedAccess_accountTransactions_truncated` | `ownerId`, `accountId` |
| `convex/finance/sharedAccess.ts` | `buildAccountSnapshot` — loans by account | `sharedAccess_accountLoans_truncated` | `ownerId`, `accountId` |
| `convex/finance/sharedAccess.ts` | `buildAccountSnapshot` — recurring by account | `sharedAccess_accountRecurring_truncated` | `ownerId`, `accountId` |
| `convex/finance/sharedAccess.ts` | `loadCategoryWithDescendants` — categories for a user | `sharedAccess_categoryTree_truncated` | `userId`, `categoryId` |
| `convex/finance/sharedAccess.ts` | budget-grant rules in `loadSharedFinanceSnapshots` | `sharedAccess_budgetGrantRules_truncated` | `ownerId`, `budgetId` |
| `convex/sync/index.ts` | owner-side cascade — transactions by account (`.take(MAX_ROWS)`) | `sync_ownerCascadeTransactions_truncated` | `ownerId`, `accountId` |
| `convex/shared/sharing/grants.ts` | `listGrantsForGrantee` (`.take(MAX_GRANTS)`) | `grants_forGrantee_truncated` | `granteeId`, `domain` |
| `convex/shared/sharing/grants.ts` | `listGrantsByOwner` | `grants_byOwner_truncated` | `ownerId` |
| `convex/shared/sharing/grants.ts` | `listGrantsForResource` | `grants_forResource_truncated` | `domain`, `resourceType`, `resourceId` |
| `convex/shared/sharing/grants.ts` | `findGrant` | `grants_find_truncated` | `ownerId`, `resourceId` |

### Why (and why NOT pagination)

The audit's Finding #9 blast radius is real: a grantee of a shared account with
more than 300 transactions / loans / recurring rows / categories / rules — or a
user with more than 500 grants — silently receives a shorter array with no error
and no `hasMore` flag. Full cursor-based pagination across every call site (and
every client-side consumer) is a large feature explicitly out of scope for this
task. The safe, small change is to keep the current limits and caller-facing
return shapes, and surface the truncation in logs so ops can confirm whether a
specific deployment actually hits it (and how often) before investing in real
pagination.

**Limits were NOT raised.** Per the task, `.take(300)` / `.take(500)` are left
unchanged: no codebase evidence (comment, product decision, or test) suggests a
specific limit is unreasonably low, and silently changing behavior would be
riskier than documenting it. See "Noticed but not fixed".

### Test

New `convex/tests/sync.sharedTruncation.test.ts` (4 tests):

1. **Warns on an oversized shared account** — owner seeds an account with
   `MAX_ROWS + 1` (301) transactions and shares it with a grantee; the grantee
   drains `getChangesSinceImpl`; a `console.warn` containing
   `sharedAccess_accountTransactions_truncated limit=300 rows=300` fired.
   **Fails on pre-fix code** (no logging existed).
2. **No warning under the limit (regression guard)** — 10 transactions on the
   shared account; same drain; zero warnings for that event.
3. **Warns on an oversized grant list** — 501 grants to one grantee;
   `listGrantsForGrantee` warns with `grants_forGrantee_truncated limit=500 rows=500`.
   **Fails on pre-fix code**.
4. **No warning under the grant limit (regression guard)** — 10 grants; zero
   warnings for that event.

`console.warn` is spied with the same `vi.spyOn(console, "warn")` pattern used
in `convex/tests/finance.loans.test.ts`. Verified **2 of 4 fail on pre-fix code**
(the two "fires" tests; the two no-warning guards trivially pass on pre-fix code
and protect against future regressions) and **4/4 pass after**.

### Full-suite result after Fix 2

`npm run test`: **1435 passed, 11 failed** (same 11 pre-existing; no regression;
+4 new tests). The pre-existing rotating `sync.getChangesSince` flake fired on
one adjacent run (1434 passed / 12 failed) and passed 5/5 in isolation on the
same check — identical ±1 behavior to every prior phase, unrelated to these
fixes.

### Edge cases (unsure)

- `rows.length >= limit` fires even when the true row count is *exactly* the
  limit (a user with exactly 300 transactions). This is the inherent trade-off
  of `.take(N)` — there is no way to distinguish "exactly N" from "more than N"
  without fetching N+1. The log makes the false positive cheap (one line in
  logs); the `splitItems_over_cap` precedent uses the same approach with a
  `take(MAX + 1)` probe because it controls its own query. We kept the existing
  `.take(limit)` values per the task, accepting the rare false positive.
- The shared snapshots are rebuilt **per table** during a pull, so an oversized
  account can emit the same event several times in one pull (e.g. once for each
  `via_grants` table that re-runs `buildAccountSnapshot`). The test asserts
  `>= 1` occurrence; logs will show the repetition. This is benign but could be
  deduped in a future pass (e.g. per-account memoization).

---

## Final Validation

| Check | Result |
| --- | --- |
| `npm run test` (final) | **1435 passed, 11 failed** (1446 total, flake-free run) |
| `npx tsc --noEmit` | 44 errors — identical to baseline, none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | pass |

The 11 failures are the exact pre-existing set from `AGENTS.md`
(`finance.dashboardQueries`, `finance.loans`, `LoanDetailScreen`,
`useRecurringStatus`, `dashboardExclusion`, `transactionTime`,
`finance.loanMath`). The **pre-existing rotating flake** in
`convex/tests/sync.getChangesSince.test.ts` (documented in every prior phase)
fired on one full-suite run (1434 passed / 12 failed) and passed 5/5 in
isolation — same ±1 behavior, unrelated to these fixes.

## Summary

| Fix # | Status | Test result |
| --- | --- | --- |
| 1 — No-op `applyChanges` cases for `finance_monthly_summaries` / `sync_deletions` (Finding #3) | **done** | 5 regression tests (5 fail on pre-fix code); suite stable |
| 2 — Shared-data truncation observability via `.take(N)` warnings (Finding #9) | **done** | 4 regression tests (2 fail on pre-fix code); suite stable |

## Noticed but not fixed

Items found during this task that are **out of scope** and left for future work:

1. **Truncation limits (300 / 500) were deliberately NOT raised.** No codebase
   evidence (comment, product decision, test, or stated expected limit)
   indicates a specific limit is unreasonably low for real usage. Raising them
   is a product decision that should follow the now-visible log evidence — the
   `LOG  [finance] *_{truncated,ownerCascadeTransactions_truncated}` events let
   ops measure actual truncation frequency in production first. Real cursor
   pagination for shared snapshots remains the eventual fix, out of scope here.

2. **Full pagination for shared snapshots (Finding #9's proper fix).** The
   observability change does not restore the missing rows; a grantee still
   receives at most 300 of a larger dataset. If logs show truncation in
   production, implementing multi-page fetching for
   `loadSharedFinanceSnapshots` / `listGrants*` (and their client consumers) is
   the follow-up.

3. **Finding #7 (cursor race), Finding #10 (watermark fan-out for
   grantee-originated writes), Finding #12 case 2 (sync-applied writes not
   updating Convex-side cycle accumulation), and the remaining tables of Finding
   #4 (FK remapping) were explicitly reserved for future phases and were not
   touched.** They surfaced only indirectly (the `sync.getChangesSince` flake is
   the #1/#7 timestamp-derivation hazard, unchanged).

4. **`findGrant` now logs a potential truncation on the `by_owner_resource`
   path.** This is a hot-ish path (`createGrant` calls it), but the warning only
   fires when a single owner+resource has ≥ 500 grants — effectively never. It
   was added for consistency; if it ever appears in logs it indicates a data
   modeling problem worth investigating.
