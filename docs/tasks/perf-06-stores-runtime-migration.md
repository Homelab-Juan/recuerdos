# Task perf-06 — Stores query runtime migration

## Scope

Migrate only `useStores` in `domains/finance/hooks/useStores.ts` to the
existing `queryRuntime` contract. Preserve its `{ stores, isLoading }` result,
`storeRepository.list(userId)`, empty anonymous and error behavior, and
`useSwipeableTab(['finance_stores'])` reactivity.

Use the authenticated key `user:${userId}:finance.stores:v1`, an anonymous
fallback key, and exactly these runtime scopes: `finance_stores` and
`share_grants`. Invalidate the exact runtime key when `refreshKey` or
`writeCount` changes, without duplicate reads.

## Out of scope

Do not change callers, screen-data or sharing hooks, repositories, auth, sync,
DB, schema, workers, preload behavior, or unrelated documentation. No commit
is part of this task.
