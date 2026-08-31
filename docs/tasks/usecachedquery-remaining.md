# Remaining `useCachedQuery` inventory

Status: `needs-triage` (inventory, not yet a scoped task contract)
GitHub: #12

Inventory from the requested non-test, non-generated search. The 27 matches
include actual invocations as well as imports, implementation, and comments;
non-invocation matches are marked explicitly so they are not mistaken for
migration work.

| File | Line | Domain/category | Match type | Complexity | Target deadline |
| --- | ---: | --- | --- | --- | --- |
| `domains/social/hooks/useSocialHub.ts` | 4 | Social (unmigrated) | Import | Medium | 2026-09-30 |
| `domains/social/hooks/useSocialHub.ts` | 46 | Social (unmigrated) | Invocation: friends | High | 2026-09-30 |
| `domains/social/hooks/useSocialHub.ts` | 47 | Social (unmigrated) | Invocation: pending incoming requests | High | 2026-09-30 |
| `domains/social/hooks/useSocialHub.ts` | 48 | Social (unmigrated) | Invocation: pending outgoing requests | High | 2026-09-30 |
| `domains/social/hooks/useSocialHub.ts` | 49 | Social (unmigrated) | Invocation: normalized target user | High | 2026-09-30 |
| `domains/social/hooks/useSocialHub.ts` | 64 | Social (unmigrated) | Invocation: friend profiles | High | 2026-09-30 |
| `domains/finance/hooks/useShareAccountModal.ts` | 9 | Share modal (needs friends list) | Import | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareAccountModal.ts` | 61 | Share modal (needs friends list) | Invocation: friends | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareAccountModal.ts` | 68 | Share modal (needs friends list) | Invocation: friend profiles | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareAccountModal.ts` | 104 | Share modal (needs friends list) | Invocation: grantee profiles | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareBudgetModal.ts` | 9 | Share modal (needs friends list) | Import | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareBudgetModal.ts` | 55 | Share modal (needs friends list) | Invocation: friends | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareBudgetModal.ts` | 62 | Share modal (needs friends list) | Invocation: friend profiles | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareBudgetModal.ts` | 98 | Share modal (needs friends list) | Invocation: grantee profiles | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareCategoryModal.ts` | 9 | Share modal (needs friends list) | Import | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareCategoryModal.ts` | 62 | Share modal (needs friends list) | Invocation: friends | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareCategoryModal.ts` | 94 | Share modal (needs friends list) | Invocation: friend profiles | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareCategoryModal.ts` | 110 | Share modal (needs friends list) | Invocation: grantee profiles | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareStoreModal.ts` | 9 | Share modal (needs friends list) | Import | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareStoreModal.ts` | 62 | Share modal (needs friends list) | Invocation: friends | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareStoreModal.ts` | 94 | Share modal (needs friends list) | Invocation: friend profiles | Medium | 2026-10-31 |
| `domains/finance/hooks/useShareStoreModal.ts` | 110 | Share modal (needs friends list) | Invocation: grantee profiles | Medium | 2026-10-31 |
| `domains/finance/hooks/useRecurringStatus.ts` | 12 | Other (finance documentation) | Comment/reference | Low | N/A — documentation only |
| `domains/finance/hooks/useFinanceCategories.ts` | 14 | Other (finance documentation) | Comment/reference | Low | N/A — documentation only |
| `shared/hooks/useViewer.ts` | 2 | Other (shared/auth) | Import | Low | 2026-11-30 |
| `shared/hooks/useViewer.ts` | 5 | Other (shared/auth) | Invocation: viewer | Medium | 2026-11-30 |
| `shared/hooks/useCachedQuery.ts` | 69 | Other (shared infrastructure) | Implementation | High | 2026-11-30 |

## Migration grouping

- **Social:** `useSocialHub` has five live Convex reads and remains unmigrated.
- **Share modals:** account, budget, category, and store sharing still use
  Convex-backed friend and grantee profile reads. These depend on the social
  friend-list path and are tracked together.
- **Other:** `useViewer` and the shared hook implementation are infrastructure;
  the two finance references are comments, not runtime calls.
