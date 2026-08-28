# Task perf-05 — Visible accounts query runtime migration

## Scope

Migrate only `useVisibleAccounts` in
`domains/finance/hooks/useFinanceSharing.ts` to the existing `queryRuntime`
contract. Preserve its return shape (`accounts`, `isLoading`, `isRefreshing`,
and `error`), `accountRepository.list(userId)`, stale data on refresh errors,
anonymous behavior, and the unchanged alias and other hooks.

Use the authenticated key
`user:${userId}:finance.visible-accounts:v1`, an anonymous fallback key, and
exactly these invalidation scopes: `finance_accounts` and `share_grants`.
Remove only the redundant local loading, request, and write-count machinery for
this function.

## Out of scope

Do not change repositories, auth, sync, screens, Convex/social hooks, schema,
workers, preload behavior, or unrelated documentation. No commit is part of
this task.
