# Task 11 — Complete `lib/types/finance.ts` with missing types

## Goal
Add domain types for Loan, Recurring, Goal, Saving, Budget, BudgetRule, Store, LoanRatePeriod, LoanAmortizationEvent to `lib/types/finance.ts`.

## Context
- Currently only has Transaction, Account, Category, and their Row variants
- Must mirror the Convex schema fields exactly (from `convex/schema.ts` and `convex/finance/*`)
- Use branded IDs: `LoanId`, `RecurringId`, `GoalId`, `SavingId`, `StoreId`, `BudgetId` (already defined in `lib/types/branded.ts`)
- Also need `LoanRatePeriodId`, `LoanAmortizationEventId`, `BudgetRuleId` — add these to `lib/types/branded.ts` if not present

## Invariants
- Domain types never import from `convex/`
- All ID fields use branded types, never `Id<"table">`

## Steps

**Step 1:** Check `lib/types/branded.ts`. If `LoanRatePeriodId`, `LoanAmortizationEventId`, `BudgetRuleId` are missing, add them.

**Step 2:** Read `convex/schema.ts` to extract field definitions for each table. Read `convex/finance/loans.ts`, `recurring.ts`, `budgets.ts`, `budgetRules.ts`, `financeGoals.ts`, `savings.ts`, `stores.ts` to understand the exact field shapes and optionality.

**Step 3:** Add these types to `lib/types/finance.ts`:

- `Store` — userId (UserId), name, isDeleted (boolean), createdAt, updatedAt (all timestamps are unix ms)
- `Loan` — userId, name, startDate (string 'YYYY-MM-DD'), termMonths (number), paymentDay (number), rateType ('fixed'|'variable'|'mixed'), initialRate (number), currentInstallment (number), firstInstallment (number), firstInstallmentDayKey (string), remainingPrincipal (number), originalPrincipal (number, optional), mixedFixedMonths (number, optional), nextReviewDate (string, optional), lastReviewedAt (string, optional), totalPaid (number, optional), isImport (boolean, optional), importedAsOfDayKey (string, optional), installmentsAlreadyPaid (number, optional), firstInstallmentOverride (number, optional), hasProrating (boolean, optional), accountId (AccountId, optional), recurringId (RecurringId, optional), counterpartyId (UserId, optional), isDeleted (boolean), createdAt, updatedAt
- `LoanRatePeriod` — userId, loanId (LoanId), startDate (string), rate (number), origin ('agreed'|'review'), createdAt
- `LoanAmortizationEvent` — userId, loanId (LoanId), dayKey (string), amount (number), type ('partial'|'full'), strategy ('reduce_installment'|'reduce_term'), fee ({ type: 'fixed'|'percentage'; value: number }), principalTransactionId (string, optional), feeTransactionId (string, optional), createdAt
- `RecurringFrequency` — union type: 'daily'|'weekly'|'semiMonthly'|'monthly'|'intervalMonths'|'yearly'|'intervalYears'
- `Recurring` — userId, accountId (AccountId), categoryId (CategoryId), loanId (LoanId, optional), budgetRuleId (BudgetRuleId, optional), name (string), amount (number), kind ('income'|'expense'|'billing_cycle'), frequency (RecurringFrequency), dayOfMonth (number), dayOfWeek (number, optional), daysOfMonth (number[], optional), interval (number, optional), monthOfYear (number, optional), hour (number), activateFromDayKey (string, optional), isActive (boolean), isDeleted (boolean), cycleStatus ('open'|'pending_payment'|'closed'|'reopened', optional), cycleStartDayKey (string, optional), cycleEndDayKey (string, optional), closingTime (string, optional), timezone (string, optional), cycleLocale ('es'|'en', optional), creditAccountId (AccountId, optional), createdAt, updatedAt
- `Budget` — userId, name, isDeleted (boolean), createdAt, updatedAt
- `BudgetRule` — userId, categoryId (CategoryId), budgetId (BudgetId, optional), pillar (FinancePillar), kind ('fixed'|'goal'|'one_month'), amount (number, optional), frequency (RecurringFrequency, optional), goalId (GoalId, optional), monthKey (string, optional), monthOfYear (number, optional), isActive (boolean), isDeleted (boolean), createdAt, updatedAt
- `FinanceGoal` — userId, name, pillar ('savings'|'investment'), categoryId (CategoryId, optional), targetAmount (number), startDayKey (string), estimatedGoalDayKey (string, optional), userMonthlyPace (number, optional), isActive (boolean), isDeleted (boolean), createdAt, updatedAt
- `Saving` — userId, name, targetAmount (number), targetDate (string, optional), isDeleted (boolean), createdAt, updatedAt, totalSaved (number, optional)

## Files to modify
- `lib/types/finance.ts`
- `lib/types/branded.ts` (if missing ID types)

## Acceptance criteria
- `npx tsc --noEmit` passes
- All types use branded IDs, no Convex imports
- Field names and optionality match the Convex schema
