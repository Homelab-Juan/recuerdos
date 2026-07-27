# Task 18 — Complete `triggers.ts` parity (JSON fields in monthly summaries)

## Goal
Extend `finance_monthly_summaries` trigger to populate `categoryTotals`, `accountMovements`, `loanPayments`, `savingContributions`, `recurringTransactions` JSON fields — matching Convex server-side trigger behavior exactly.

## Context
- Current `triggers.ts` only updates `income`, `expense`, `creditExpense`, `netBalance` in monthly summaries
- The `financeMonthlySummaries` table already has the JSON columns defined in `lib/db/schema/finance.ts` (lines 282-286) but they are never populated
- Study `convex/finance/summaryTrigger.ts` and `convex/finance/dashboard.ts` for the exact aggregation logic
- The `transactionRepository.update` already fetches the previous transaction state before calling `applyTransactionTriggers`. The trigger receives both the old and new transaction (via the `previousTransaction` parameter). When extending `updateMonthlySummary` for JSON fields, **apply the inverse delta of the previous transaction first, then apply the delta of the new transaction**. Do not skip this step — omitting the reverse causes compounding errors on edits.

## Invariants
- **Critical:** Update must reverse the old contribution before applying the new one (prevents double-counting on edits)
- Transfer transactions affect accountMovements (source goes out, destination goes in) but NOT categoryTotals
- Split transactions: each split contributes to its own categoryId
- Deleted/excluded transactions (deletedAt set, excludeFromBudget=true): do not contribute

## Steps

**Step 1:** Read `convex/finance/summaryTrigger.ts` and `convex/finance/dashboard.ts` fully to understand the exact aggregation logic for each JSON field.

**Step 2:** Update `updateMonthlySummary` in `lib/repositories/finance/triggers.ts`.

For each JSON field, implement a read-modify-write pattern using the existing `onConflictDoUpdate` approach:

```typescript
// Pattern for categoryTotals delta:
function applyCategoryTotalsDelta(
  db: DrizzleDb,
  monthKey: string,
  userId: string,
  categoryId: string | null | undefined,
  delta: number,
): void {
  if (!categoryId || delta === 0) return
  // Read current, modify, write back
  // This is a simplified approach — the actual implementation
  // should batch all changes into one upsert per month
}
```

Fields to implement:
- `categoryTotals` — `Record<string, number>` mapping categoryId → monthly total. Income = positive, expense = negative. Only for expense/income transactions (not transfers).
- `accountMovements` — `Record<string, { totalIn: number; totalOut: number }>` mapping accountId → movement totals. Income/initial_balance = totalIn, expense = totalOut, transfer = totalOut on source + totalIn on destination.
- `loanPayments` — `Array<{ loanId: string; amount: number }>`. Populated when a transaction has a `loanId`.
- `savingContributions` — `Array<{ savingId: string; amount: number }>`. Populated when a transaction has a `savingId`.
- `recurringTransactions` — `Array<{ recurringId: string; amount: number }>`. Populated when a transaction has a `recurringId`.

**Step 3:** Handle the reverse operation for updates:
```typescript
// Inside updateMonthlySummary, the `changes` array already has the
// pattern: push reverse of previous, push forward of new.
// Extend it for JSON fields:
function getCategoryDelta(tx: Transaction, sign: 1 | -1): Record<string, number> {
  if (tx.deletedAt || tx.excludeFromBudget) return {}
  if (tx.kind === 'expense' && tx.categoryId) return { [tx.categoryId]: sign * tx.amount }
  if (tx.kind === 'income' && tx.categoryId) return { [tx.categoryId]: sign * tx.amount }
  return {}
}

// For updates: first pass with sign=-1 (previous), second pass with sign=1 (new)
```

**Step 4:** After bulk-applying all deltas for a month, issue a single upsert to `financeMonthlySummaries` that includes all JSON field updates (not separate upserts per field).

## Files to modify
- `lib/repositories/finance/triggers.ts`

## Acceptance criteria
- After creating an expense with a categoryId, `financeMonthlySummaries` has that category in `categoryTotals`
- After editing a transaction to change its category, the old category total decreases and the new one increases
- After creating a transaction with loanId, `loanPayments` array includes the entry
- Transfer transactions appear in `accountMovements` but not `categoryTotals`
- Deleted transactions are reversed from all JSON fields
- `npx tsc --noEmit` passes
