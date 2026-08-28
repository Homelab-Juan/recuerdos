# Task perf-02 — Budget screen query runtime migration

## Scope

Migrate only `domains/finance/hooks/useBudgetScreenData.ts` to the existing
`useQueryRuntime` contract. Keep the public return shape, archive/restore
callbacks, error and empty states, and the exact read order: the active budget
and category list run in `Promise.all`, followed by the budget- or user-scoped
rule list.

The runtime entry uses the user-scoped key
`user:${userId}:finance.budget-screen-data:v1` and exactly these invalidation
scopes: `finance_budgets`, `finance_budget_rules`, `finance_categories`, and
`share_grants`. `refreshKey` invalidates that entry; `writeCount` remains
compatibility-only so the existing tab contract is unchanged.

## Out of scope

Do not change repositories, auth/logout, sync/db/schema, screens, rendering,
workers, preload behavior, or broad concurrency. No commit is part of this
task.
