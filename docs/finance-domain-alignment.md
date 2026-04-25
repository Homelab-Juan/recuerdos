# Finance Domain Alignment Checklist

Enforce architecture rules before merging finance changes.

---

## Architecture Boundary

- [ ] No business logic in `app/finance/*`
- [ ] Route files thin: auth guards, error boundaries, screen composition only
- [ ] No Convex queries called directly in routes
- [ ] No domain state defined in routes

---

## Data Model

- [ ] Transactions use `trackerEvents` (type: `finance_transaction`)
- [ ] Accounts use `trackerItems` (type: `finance_account`)
- [ ] Categories use `trackerItems` (type: `finance_category`)
- [ ] Goals use `trackerGoals` for target-based goals only
- [ ] Budgets modeled as goal definition + derived computation (NOT stored state)
- [ ] Plans remain as `trackerItems` (NOT forced into `trackerGoals`)
- [ ] No duplicate scope tables; reuse `finance_groups` for scope + auth

---

## Data Access

- [ ] All reads use `useCachedQuery`
- [ ] No per-item subscriptions
- [ ] Query orchestration centralized in domain hooks
- [ ] Screens call single orchestration hook, not multiple queries
- [ ] Cache keys include: domain, entity, filters (monthKey, scope, etc.)
- [ ] Mutations invalidate affected entity + dependents only
- [ ] No global cache clear; use scoped invalidation only
- [ ] No direct multi-query logic in screens

---

## UI Components

- [ ] Shared UI reused: `Section`, `StatCard`, `Input`, `Chip`, `ThemedCard`, `ThemedFrame`
- [ ] Domain components created only if encode finance-specific semantics
- [ ] No component duplication; extend/refactor existing, not duplicate
- [ ] All UI components call `useTheme()`
- [ ] No hardcoded colors, fonts, or strings
- [ ] No victorian tokens outside `ui/theme/*` and `ui/victorian/*`
- [ ] Borders: modern = 1px, victorian = 2px
- [ ] Use `ThemedCard`, `ThemedFrame` (not `OrnateCard`, `OrnateFrame`)

---

## Types

- [ ] No `any` types
- [ ] No `@ts-ignore` comments
- [ ] Strict models for all domain types
- [ ] Finance types in `domains/finance/types/*`

---

## Internationalization

- [ ] All user-facing strings use i18n
- [ ] No hardcoded strings in components
- [ ] Formatting strings centralized (not in screens)
- [ ] Currency, date, number formatting via utils

---

## Backend Rules

- [ ] Auth enforced in all mutations
- [ ] Ownership verified server-side
- [ ] No trust of client-provided ownership
- [ ] Index-based queries with bounds
- [ ] Safe defaults for unauthenticated reads
- [ ] Canonical formats preserved (e.g., `YYYY-MM-DD`)

---

## Goal Cleanup

- [x] No old goal paths or migration scripts remain
- [x] Goal reads use `trackerGoals` only
- [x] Goal writes use `trackerGoals` only
- [x] Plans continue to use `trackerItems`

---

## Verification

Before merge:

1. **Type check**: `npm run type-check` passes (no `any`, no ignores)
2. **Tests**: All finance tests pass
3. **Manual**: 
   - Scope switching works (personal/group/all)
   - Transactions CRUD correct
   - Dashboard totals accurate
   - Account balances correct
4. **UI**: Works in both themes, no hardcoded styles
