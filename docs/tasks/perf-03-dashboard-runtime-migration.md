# Task perf-03 — Dashboard query runtime migration

## Scope

Migrate only `domains/finance/hooks/useDashboardData.ts` from its bounded local
cache/load implementation to the existing `queryRuntime` contract. Preserve its
signature and return shape, skip behavior, stale data on refresh errors, the
`getFullDashboard`/`getDashboardAsOf` repository selection, invalidation scopes,
and `refreshKey` invalidation semantics.

Use versioned keys that distinguish the user, dashboard method, and input:
`user:${userId}:finance.dashboard.full:${monthKey}:v1` and
`user:${userId}:finance.dashboard.as-of:${dayKey}:v1`.

## Out of scope

Do not change consumer hooks, repositories, database, sync, auth/logout,
screens/rendering, workers, preload behavior, or runtime tests. No commit is
part of this task.
