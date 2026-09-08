# Task perf-07 — Categories query runtime migration

## Scope

Migrate only `useFinanceCategories` in
`domains/finance/hooks/useFinanceCategories.ts` to the existing `queryRuntime`
contract. Preserve its `{ categories, isLoading }` result, including undefined
categories while unauthenticated and during the initial load, and keep
`categoryRepository.listAll()` as the data source.

Use the authenticated key `user:${userId}:finance.categories:v1`, an anonymous
fallback key, and exactly these runtime scopes: `finance_categories` and
`share_grants`. Preserve `useSwipeableTab`'s `refreshKey` and `writeCount`
reactivity by invalidating only the exact runtime key when either changes.

## Out of scope

Do not change consumers, repositories, screens, barrels, auth, sync, DB,
schema, workers, preload behavior, or unrelated documentation. No commit is
part of this task.
