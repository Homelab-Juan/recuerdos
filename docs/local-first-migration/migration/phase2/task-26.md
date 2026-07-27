# Task 26 — Paginated transactions: `usePaginatedTransactions`

## Hook

- `usePaginatedTransactions` (`domains/finance/hooks/usePaginatedTransactions.ts`
  — 145 lines)

## Current Convex backend

- `convex/finance/listTransactions.ts` — 512 lines
  - `listTransactionsPage`: cursor-based pagination with running balance
    computation, split expansion, scope-based filtering (personal/group/
    all/shared), ordered by `occurredAt` desc.

## Drizzle tables available

- `finance_transactions` — exists

## Plan

1. **Extend `transactionRepository.ts`** with:
   - `listPage(userId, { limit, cursor?, scope?, balanceBeforeMap? })`:
     implement offset-based or cursor-based pagination over
     `finance_transactions` ordered by `occurredAt` desc, with running
     balance per account
   - Note: local SQLite supports `LIMIT`/`OFFSET` — use that instead of
     cursor tokens for simplicity

2. **Rewrite `usePaginatedTransactions`**:
   - Replace `useQuery(api['finance/transactions'].listTransactionsPage, ...)`
     with `useState` + `useEffect` calling local repository
   - Keep the existing pagination state machine (cursor, loadMore,
     isLoadingFirst, isLoadingMore, hasMore)
   - Add `useSwipeableTab` — paginated transactions is used in
     TransactionsScreen (ResumenMovimientos tab 2)

3. **Scope filtering**: port the personal/group/all/shared filter logic from
   Convex. Shared transactions require knowledge of grants — may need to
   join with a local grants table if sharing is already migrated (task 35).

## Complexity

Medium. Pagination logic is straightforward with SQL LIMIT/OFFSET. Running
balance computation is the trickiest part (need to sum all prior transactions
per account up to the cursor point). Scope filtering complexity depends on
sharing migration status.

## Dependencies

- If shared scope is needed, depends on Task 35 (grants migration)
- Otherwise independent
