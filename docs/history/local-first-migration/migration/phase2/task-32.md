# Task 32 — Transaction form: `useTransactionForm` → local repos

## Hook

- `useTransactionForm` (`domains/finance/hooks/useTransactionForm.ts`
  — 422 lines)

## Current Convex mutations

- `api["finance/transactions"].createTransaction`
- `api["finance/transactions"].updateTransaction`

## Convex backend

- `convex/finance/transactions.ts` — (substantial, handles splits,
  recurring linkage, category/account validation)

## Drizzle tables available

- `finance_transactions` — exists
- `finance_accounts`, `finance_categories`, `finance_stores` — exist

## Plan

1. **Replace mutation calls** with local `transactionRepository.create/
   update`
2. **Enqueue sync push** after each write
3. **Port business logic**:
   - HH:mm time validation (already client-side in form)
   - Kind-based field toggling (already client-side)
   - Split-child parent resolution
   - Category/account existence checks

## Complexity

Medium. Similar to account form — the form state is the bulk of the code,
submit handler changes are small.

## Dependencies

- None (transaction repo already exists)
