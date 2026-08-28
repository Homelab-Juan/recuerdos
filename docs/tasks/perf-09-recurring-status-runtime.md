# Task perf-09 — Recurring status query runtime migration

## Scope

Migrate only `useRecurringStatus` in
`domains/finance/hooks/useRecurringStatus.ts` to the existing `queryRuntime`
contract. Preserve its `{ recurring, isLoading }` result, anonymous no-read
behavior, and `recurringRepository.listRecurringStatus(userId, monthKey)` as
the data source.

Use a runtime key containing the user, month, and `v1`, plus an anonymous
fallback key. Configure exactly these scopes: `finance_recurring`,
`finance_transactions`, and `share_grants`. Preserve
`useSwipeableTab`'s `refreshKey` and `writeCount` reactivity by invalidating
only the exact runtime key when either changes.

## Out of scope

Do not change consumers, the repository, category APIs, auth/logout, sync, DB,
schema, screens, workers, rendering, preload behavior, or unrelated
documentation. No commit is part of this task.
