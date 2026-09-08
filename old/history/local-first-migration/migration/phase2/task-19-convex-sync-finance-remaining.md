# Task 19 — Expand Convex sync endpoints for remaining finance tables

## Goal
Add remaining finance table names to `convex/sync/index.ts`: `finance_stores`, `finance_recurring`, `finance_loans`, `finance_loan_rate_periods`, `finance_loan_amortization_events`, `finance_budgets`, `finance_budget_rules`, `finance_goals`, `finance_savings`, `finance_monthly_summaries`.

## Context
- Several of these tables already exist in `finance.ts` Drizzle schema but were never added to the Convex sync endpoints
- Same pattern as Tasks 03 and 08

## Steps

**Step 1:** Add to `TABLE_MAP`:
```typescript
finance_stores: "finance_stores",
finance_recurring: "finance_recurring",
finance_loans: "finance_loans",
finance_loan_rate_periods: "finance_loan_rate_periods",
finance_loan_amortization_events: "finance_loan_amortization_events",
finance_budgets: "finance_budgets",
finance_budget_rules: "finance_budget_rules",
finance_goals: "finance_goals",
finance_savings: "finance_savings",
finance_monthly_summaries: "finance_monthly_summaries",
```

**Step 2:** Add to `TABLES` array.

**Step 3:** Add case blocks in `applyChanges` switch for each table. Follow the same pattern.

Note: `finance_monthly_summaries` is a denormalized table computed from transactions. For the sync push path, the client should NOT push monthly summaries to Convex (they are computed server-side). Add `finance_monthly_summaries` only to `getChangesSince` (pull path), not to `applyChanges`. Leave a comment explaining this.

## Files to modify
- `convex/sync/index.ts`

## Acceptance criteria
- `npx convex codegen` passes
- All finance tables (except monthly_summaries) appear in `applyChanges` handling
- Monthly summaries appear only in `getChangesSince`
