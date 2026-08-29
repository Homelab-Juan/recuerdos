# perf-11 Wealth runtime review

## Verdict

**PASS_WITH_COMMENTS**

The Wealth slice correctly moves the aggregate local read to the shared query
runtime and preserves the existing hook contract. The comments are limited to
test coverage and follow-up validation; no blocking correctness defect was
found in the reviewed implementation.

## Scope reviewed

- `domains/finance/hooks/useWealthManagement.ts`
- `domains/finance/hooks/useWealthManagement.test.ts`
- Supporting runtime behavior in `lib/queryRuntime.ts`
- The `perf-11` task contract and ADR

No application files were edited by this review.

## Findings

### Shared aggregate read: pass

`loadWealthManagementSnapshot` owns the complete aggregate read and retains
the original two-stage parallelism:

- goals, progress, assets, groups, transactions, and emergency funds in the
  first `Promise.all`;
- active-fund allocations, savings balances, and accounts in the second
  `Promise.all`;
- allocation-map loading after transaction IDs are available.

The hook uses one deterministic user-scoped key,
`user:{userId}:finance.wealth-management:v1`, and passes the same stable
loader/options to `useQueryRuntime`. `queryRuntime.fetch` coalesces concurrent
requests for that key, so mounted consumers and explicit reloads share one
in-flight SQLite read rather than starting independent aggregate loads.

The anonymous key returns the immutable empty snapshot and does not expose
another user's data. User IDs are also carried in the runtime options, while
the runtime's user-prefixed key prevents cross-user snapshot reuse.

### Scope and invalidation: pass

The runtime entry covers wealth allocations, investment groups/assets, goals,
transactions, sharing grants, emergency funds/allocations, and accounts. The
repository write path calls `bumpWriteCount`, which both notifies scoped hook
consumers and invalidates runtime entries matching those scopes. The hook's
write-count effect additionally invalidates its exact key, preserving the
previous post-write refresh behavior.

The aggregate includes account balances in `wealthTotals`, and
`finance_accounts` is included in the runtime scopes, so account-triggered
runtime invalidation refreshes those totals as well. Wealth, goal, transaction,
and emergency-fund mutations remain repository writes and are not replaced by
direct UI or Convex access.

### Public API and calculations: pass

The returned fields remain present with the same meanings:

- `goals`
- `assets`
- `groups`
- `assetContributions`
- `emergencyFund`
- `savingsAccounts`
- `wealthTotals`
- `isLoading`, `isRefreshing`, and `reload`
- all existing group, asset, goal, and emergency-fund mutation callbacks

The goal progress calculation, contribution accumulation, active-fund
selection, available-to-allocate calculation, savings total, investment total,
and emergency-fund total match the prior implementation. Empty SQLite results
are represented as resolved arrays/objects in the aggregate rather than being
confused with an unread snapshot.

### Stale/error behavior: pass

The hook derives `data` from the runtime snapshot. Once data exists,
`isRefreshing` is true without clearing any returned fields. `queryRuntime`
publishes a failed refresh as an error while retaining the prior `data`, so a
transient local read failure cannot blank the Wealth screen. Before the first
successful read, `data` is undefined and `isLoading` remains true, which is the
truthful first-read state required by the task contract.

### Scope discipline: pass

The slice changes only the Wealth hook and its co-located contract test. It
does not alter repositories, navigation, Convex, schema, or unrelated domain
loading behavior.

## Comments / follow-ups

1. `useWealthManagement.test.ts` is source-contract coverage. Add a behavioral
   hook/runtime test in a later validation slice that proves two Wealth
   consumers invoke the aggregate loader once, preserves the prior snapshot on
   a rejected refresh, and treats an empty aggregate as loaded. The runtime
   unit tests currently cover the generic deduplication and stale snapshot
   contracts, but not this loader's repository-call fan-out specifically.
2. The explicit `reload` path invalidates and then calls `fetch`; this is safe
   because `invalidate` starts the subscriber refresh and `fetch` returns the
   same in-flight promise. Keep that behavior covered if the runtime API is
   later refactored.

## Validation evidence

- `domains/finance/hooks/useWealthManagement.test.ts`: **6 passed**.
- `lib/queryRuntime.test.ts`: **8 passed**.
- Combined focused run including both suites: **14 passed**.
- Targeted ESLint: passed with exit code 0.
- `npm run check-domains`: passed.
- `npm run check-sync`: passed.
- `git diff --check` for the reviewed files: passed.

### Out-of-scope/pre-existing failures

`domains/finance/hooks/postWriteReloads.test.ts` currently fails two source
contract assertions because it still requires the removed `requestId` and
`useState` loading implementation. This is stale test coverage for the old
implementation and is not evidence of a Wealth runtime defect; it should be
updated in the task's test-maintenance follow-up.

`npx tsc --noEmit` also fails on existing errors in unrelated files including
route tests, repositories, AI drivers, fitness code, and sync code. No error
reported by that run was in `useWealthManagement.ts` or its test.
