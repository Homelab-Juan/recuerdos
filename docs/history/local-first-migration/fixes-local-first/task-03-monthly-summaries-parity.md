# Task 03 — Harden `finance_monthly_summaries` trigger parity

**Spec section:** Local-First Architecture Spec §5  
**Files modified:** `lib/repositories/finance/triggers.ts`  
**Files created:** none  
**Done when:** Local monthly-summary calculations match the Convex backend's behavior for credit expense, transfers, and excluded transactions.

## Problem

`lib/repositories/finance/triggers.ts` computes `finance_monthly_summaries` locally, but several fields are incomplete or diverge from the Convex backend:

1. `creditExpense` is tracked in `MonthDelta` but never populated in `accumulateDelta`.
2. The Convex backend may treat `excludeFromBudget` differently for credit expenses.
3. `rebuildFinanceAccountBalances` rebuilds balances from all transactions but does not rebuild monthly summaries after a full restore.

## Invariants

- Local monthly summaries must match Convex's computed values for the same transaction set.
- `excludeFromBudget` transactions must not affect category totals or account movements.
- Credit expenses must be tracked separately from regular expenses.

## Steps

### Step 1 — Populate `creditExpense`

In `accumulateDelta`, add logic to populate `creditExpense`:

```ts
if (source.kind === 'expense' && isCreditAccount(source.accountId)) {
  target.creditExpense += amount
}
```

Where `isCreditAccount` checks the account type or a flag. If the local schema does not expose account type in the transaction, look it up from `financeAccounts` or pass it as context.

### Step 2 — Verify `excludeFromBudget` handling

Ensure `accumulateDelta` returns early for `excludeFromBudget` transactions for all delta types (category totals, account movements, loan payments, saving contributions, recurring transactions). Currently most checks exist; verify completeness.

### Step 3 — Rebuild monthly summaries after full restore

In `SyncEngine.pull`, after pulling finance transactions, call a new `rebuildFinanceMonthlySummaries(db)` function in addition to `rebuildFinanceAccountBalances`.

### Step 4 — Add parity tests

Add tests in `lib/repositories/finance/triggers.test.ts` for:

1. Credit expense increases `creditExpense`.
2. `excludeFromBudget` transaction does not affect category totals.
3. Transfer updates account movements for both source and destination.
4. Monthly summary income/expense/netBalance match expected values for a known transaction set.

## Acceptance criteria

1. `creditExpense` is populated correctly.
2. `npx tsc --noEmit` passes.
3. New trigger tests pass.
4. Existing finance tests still pass.

## Notes for agent

- The account type is stored in `financeAccounts.type`. A credit account is typically `type === 'credit'`.
- If rebuilding monthly summaries after every pull is too expensive, consider doing it only when `pulledFinanceTransactions` is true (same guard as `rebuildFinanceAccountBalances`).
- Keep the rebuild idempotent so repeated restores do not create duplicate rows.
