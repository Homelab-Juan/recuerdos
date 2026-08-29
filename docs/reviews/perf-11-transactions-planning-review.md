# perf-11 transaction/planning slice review

Verdict: `PASS_WITH_COMMENTS`

## Scope

Reviewed the uncommitted transaction/planning implementation against:

- [perf-11 task contract](../tasks/perf-11-local-first-instant-navigation.md)
- [ADR-02: Local-first instant navigation](../decisions/ADR-02-local-first-instant-navigation.md)
- `domains/finance/hooks/useTransactions.ts`
- `domains/finance/hooks/useFinanceScreenData.ts`
- their co-located tests
- the complete current diff for the slice

No application code was changed by this review. The pre-existing dirty
`docs/refactor-state.md` change was preserved.

## Verified

- `useTransactions` retains its public return shape and CRUD methods.
- Its SQLite result key includes the user, month, and account—the parameters
  currently passed to `transactionRepository.list`.
- Transaction reads use `useQueryRuntime`, so concurrent consumers of the same
  key share the in-flight promise and a resolved snapshot is available before a
  subsequent mount performs another read.
- Transaction refresh and write-counter changes invalidate only the specific
  transaction key. The configured scopes are limited to transactions, split
  items, and share grants.
- Existing transaction data remains available while a refresh is pending or
  fails. Empty arrays are retained as valid loaded data rather than being
  treated as a failed read.
- `useFinancePlanningData` uses separate user-scoped runtime snapshots for
  categories, loan status, and recurring rows. The loaders preserve the prior
  row-shaping behavior, including `recurringId`.
- Planning invalidation is separated by category, loan, and recurring write
  counters and scopes; it does not use a global invalidation.
- Anonymous/sessionless loaders resolve to empty data and do not reuse a
  user-scoped key.
- The changes preserve repository ownership and introduce no Convex imports or
  cross-domain imports.

## Comments / follow-ups

### 1. Duplicate-read coverage is incomplete (P1 follow-up)

The migrated planning category query uses
`user:{userId}:finance.categories:v2:planning`, but the same module still has
independent `useState`/`useEffect` category readers in
`useFinanceTransactionsData`, `usePaginatedTransactionsData`, and
`useFinanceAccountsData` (currently around lines 131, 278, and 403). Those
paths call `categoryRepository.list(userId)` directly and therefore do not
share the planning snapshot or provide the same stale-data semantics.

This does not invalidate the migrated `useTransactions` or
`useFinancePlanningData` implementation, but it means the task-level claim of
no duplicate SQLite reads across transaction/planning composition is not yet
established. Migrate those readers to a shared key only after confirming their
visibility/result semantics match the planning query; otherwise use distinct,
explicitly documented keys.

### 2. Tests are source-contract tests only (P2 follow-up)

The two new hook tests verify imports, key fragments, invalidation calls, and
the absence of the old state declaration. They do not execute the hooks or
prove cache reuse, concurrent-read deduplication, stale data during refresh,
failed-refresh retention, empty-result behavior, or write-scope isolation for
these hooks. `lib/queryRuntime.test.ts` covers the runtime primitives and
passed, but a future slice should add mocked repository/hook tests for the
adapter behavior itself.

### 3. Existing lint errors remain in the touched module (P2 baseline)

Direct ESLint reports three `react-hooks/set-state-in-effect` errors in the
unchanged category-loading branches at lines 138, 282, and 410, plus import
ordering warnings. These are outside the migrated planning function and were
present in the surrounding implementation, so they are not classified as a
regression from this slice. They should be removed when the remaining category
readers are migrated.

## Evidence

- Focused tests:
  `npm run test -- --run lib/queryRuntime.test.ts domains/finance/hooks/useTransactions.test.ts domains/finance/hooks/useFinanceScreenData.test.ts`
  — **12 tests passed** across 3 files.
- Domain boundaries: `npm run check-domains` — **passed**.
- Sync validation: `npm run check-sync` — **passed**.
- Diff validation: `git diff --check` — **passed**.
- Focused ESLint: **failed with the three pre-existing state-in-effect errors
  and seven import-order warnings** described above.
- No Convex files or repository files were changed by this slice.

## Conclusion

The migrated transaction and planning runtime adapters are directionally
correct and satisfy the snapshot/stale-while-revalidate contract for their
implemented paths. Accepting this bounded slice with comments is appropriate,
provided the remaining local category readers and behavior-level tests are
tracked as required follow-ups before declaring perf-11 complete or claiming
app-wide duplicate-read elimination.
