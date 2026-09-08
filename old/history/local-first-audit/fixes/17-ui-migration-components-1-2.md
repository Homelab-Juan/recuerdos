# UI Migration — Components 1+2 (Read-Only Convex Consumers)

**Status: implemented (2026-08-02)**

Implements steps 1 and 2 of the proposed 6-step migration order in
`../findings/11-ui-migration-investigation.md`: `FiltersSheet` (Component 1) and
`CategoryTransactionsModal` (Component 2). Both were the app's last read-only
`useCachedQuery` consumers for the finance domain; after this change the three
Convex queries they read (`finance/accounts.listAccounts`,
`finance/categories.listCategories`, `finance/recurring.listRecurring`) have
zero `api.*` callers anywhere in the app. Steps 3-6 are separate future work
and were not touched.

## Component 1 — `domains/finance/components/transactions/FiltersSheet.tsx`

### What changed

Replaced the two `useCachedQuery` calls:

- `useCachedQuery(api['finance/accounts'].listAccounts, scopeQueryParams)` →
  `const { accounts } = useVisibleAccounts()` (from `useFinanceSharing.ts`,
  wraps `accountRepository.list(userId)`).
- `useCachedQuery(api['finance/categories'].listCategories, scopeQueryParams)` →
  `const { categories } = useFinanceCategories()` (wraps
  `categoryRepository.listAll()`).

Supporting cleanup:

- Removed `useFinanceScope` + `getScopeQueryParams()` / `scopeQueryParams` — they
  existed only to feed the Convex scope params, which no longer exist.
- Removed the `useCachedQuery` import; the `api` import narrowed to a type-only
  `import type { Id } from '@/lib/convex/queries'`.
- **Undefined-while-loading:** the local hooks expose `isLoading`, and
  `useFinanceCategories` returns `categories: Category[] | undefined`. The option
  builders were already tolerant — `(accounts ?? [])` /
  `(categories ?? [])` in `accountOptionBase`, `categoryOptions`, and the
  `if (!categories || …)` guard in `includeDescendantIds` — so the loading
  window renders an empty picker exactly as the `useCachedQuery` version did.
  No behavior change.
- The `categories` cast to the domain `FinanceCategory` type (whose `id` is
  `Id<'finance_categories'>`, matching the `PickerSheet` option shape) is now
  `as unknown as FinanceCategory[]` because the local `Category.id` is the
  branded `CategoryId` and the two branded strings don't overlap directly —
  the same `as unknown as` convention `useFinanceSharing.ts` already uses.
- `flattenCategoryTree` usage and the stores-are-local `useStores()` path are
  untouched.

## Component 2 — `domains/finance/components/transactions/CategoryTransactionsModal.tsx`

### What changed

Replaced the two `useCachedQuery` calls:

- `useCachedQuery((api as any)['finance/categories'].listCategories, scopeQueryParams)` →
  `const { categories } = useFinanceCategories()`.
- `useCachedQuery(api["finance/recurring"].listRecurring, { ...scopeQueryParams, monthKey })` →
  `const { recurring } = useRecurringStatus(monthKey)` — the local hook is
  documented as the drop-in replacement for `listRecurring`; each row carries
  `recurringId`, `name`, `amount`, `actualAmount`, `dayOfMonth`, `frequency`,
  `dayOfWeek`, `daysOfMonth`, `interval`, `monthOfYear`, `kind`, `accountId`,
  `categoryId`, `loanId` — exactly the fields `pendingRecurring` reads.

Supporting cleanup:

- Removed `useFinanceScope` + `scopeQueryParams` (same reason as Component 1).
- Removed `useCachedQuery`; `api` narrowed to a type-only `Id` import.
- **Dropped the `any` casts.** `categories` flows from the hook as
  `Category[] | undefined`; the derivation reads now iterate
  `(categories ?? []) as unknown as FinanceCategory[]` (typed option rows for
  the `useTransactionForm` picker) instead of `as any[]`. `recurring` flows as
  `RecurringStatusRow[] | undefined` and the `pendingRecurring` filter/map run
  directly on it with no `: any` annotations. `categoryMapFull` is now
  `Map<string, FinanceCategory>`.
- `descendantIds` / `pendingRecurring` / `groupedTransactions` derivation logic
  is otherwise unchanged — only the data source swapped. Transactions
  (`useTransactions`), accounts (`useVisibleAccounts`), and stores
  (`useStores`) were already local and are untouched.
- `isLoading` stays `txLoading || categories === undefined || recurring === undefined`.

## Shared verification — the three Convex functions are now unreferenced

`rg` for each function across the app (excluding `docs/`, `convex/_generated/`,
`usage/`, `node_modules/`, and the function's own file):

| Function | Remaining `api.*` callers in app code |
| --- | --- |
| `finance/accounts.listAccounts` | **none.** Only hits: the barrel re-export `convex/finance/index.ts:2`, and the negative assertion in the new `FiltersSheet.test.ts`. |
| `finance/categories.listCategories` | **none.** Only hits: barrel `convex/finance/index.ts:5`, doc-comment mentions in `useFinanceCategories.ts`, Convex integration tests (`convex/tests/systemCategory.test.ts`, `convex/tests/finance.shareContract.test.ts`), and the new negative assertions. |
| `finance/recurring.listRecurring` | **none.** Only hits: barrel `convex/finance/index.ts:8`, comments in `useRecurringStatus.ts` / `recurringRepository.ts`, Convex integration tests (`convex/tests/finance.loans.test.ts`), and the new negative assertions. |

`CategoryTransactionsModal` was the second-and-final caller of `listCategories`
and the only caller of `listRecurring`; `FiltersSheet` was the only caller of
`listAccounts`. All three Convex functions are **not deleted** here — the
dead-functions cleanup pass (doc 12) is a separate follow-up. They are
reclassified from **keep** to **safe-to-remove** in
`../findings/12-dead-functions-inventory.md` (see below).

## Test evidence (fail-before / pass-after)

Both new test files are source-contract tests (read the `.tsx` with `fs`,
asserting structure), mirroring `domains/workouts/WorkoutsScreen.test.ts` and
`domains/finance/hooks/useFinanceCategories.test.ts`. No component-rendering
tests exist for either file (none existed before).

| Test | Fail-before | Pass-after |
| --- | --- | --- |
| `domains/finance/components/transactions/FiltersSheet.test.ts` (9 tests) | 7/9 failed — the file still imported `useCachedQuery`, still read `api['finance/accounts'].listAccounts` / `api['finance/categories'].listCategories`, still imported `useFinanceScope`, still imported the `api` object, and did not import/use `useVisibleAccounts` / `useFinanceCategories`. | 9/9 passed: no `useCachedQuery`, no `api['finance/...']` reads, no `useFinanceScope`, no `api` object import; imports and uses `useVisibleAccounts` + `useFinanceCategories`; keeps `useStores` and `flattenCategoryTree`. |
| `domains/finance/components/transactions/CategoryTransactionsModal.test.ts` (8 tests) | 7/8 failed — still imported `useCachedQuery`, still read `api['finance/categories'].listCategories` / `api["finance/recurring"].listRecurring`, still cast `api as any`, still imported `useFinanceScope`, and did not import/use `useFinanceCategories` / `useRecurringStatus`. | 8/8 passed: no `useCachedQuery`, no Convex category/recurring reads, no `api as any`, no `useFinanceScope`; imports and uses `useFinanceCategories()` and `useRecurringStatus(monthKey)`; `pendingRecurring` reads `if (!recurring) return []`. |

The two "keep" assertions that passed both ways (`useStores` /
`flattenCategoryTree` in FiltersSheet) confirm the untouched paths stayed intact.

## Validation results

| Check | Result |
| --- | --- |
| `npm run check-domains` | Passed — no cross-domain violations. |
| `npm run test` (full) | **1495 passed, 11 failed — the same 11 documented pre-existing failures** (`finance.dashboardQueries` ×2, `finance.loans` ×2, `finance.loanMath`, `transactionTime`, `dashboardExclusion`, `useRecurringStatus` ×3, `LoanDetailScreen`). No new stable failures. Test count rose 1489 → 1506 exactly by the 17 new tests. |
| `npx tsc --noEmit` | 44 errors — **identical to the pre-change baseline** (44), none in the two migrated files (verified against the baseline after editing). |
| `npm run lint` | Passed (expo lint + domain-boundary check). |
| `npm run check-sync` | Passed (no `_creationTime` timeField tables). |

## Files changed

- `domains/finance/components/transactions/FiltersSheet.tsx`
- `domains/finance/components/transactions/CategoryTransactionsModal.tsx`
- `domains/finance/components/transactions/FiltersSheet.test.ts` (new)
- `domains/finance/components/transactions/CategoryTransactionsModal.test.ts` (new)

Out of scope (noted for follow-up): migration steps 3-6
(`useCycleBoundaries`, `EditableBudgetCell`, `BudgetSwitcher`,
`WorkoutDetailModal` — the last already closed by plan 17), and the deletion
of the now-unreferenced Convex functions (doc 12 cleanup pass).
