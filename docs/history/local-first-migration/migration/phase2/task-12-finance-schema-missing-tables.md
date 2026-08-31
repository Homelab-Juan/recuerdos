# Task 12 — Add missing Drizzle finance tables + migration

## Goal
Add Drizzle table definitions for `finance_budgets`, `finance_budget_rules`, `finance_goals`, `finance_savings`, `finance_loan_rate_periods`, `finance_loan_amortization_events` in `lib/db/schema/finance.ts`. Also expand the existing `finance_loans` and `finance_recurring` tables to include missing fields from the Convex schema.

## Context
- Existing finance tables: accounts, transactions, categories, account_balances, monthly_summaries, stores, loans (minimal), recurring (minimal)
- The existing loans/recurring tables were created with a subset of Convex fields. For sync to work correctly, the Drizzle tables must have all Convex fields.
- New tables use `text('id').primaryKey()` (client UUID). Existing tables keep their `integer('id').primaryKey({ autoIncrement: true })` and use `convexId` for sync mapping.
- Drizzle Kit generates ALTER TABLE for column additions on existing tables. This is safe for SQLite (supports ADD COLUMN).

## Steps

**Step 1:** Expand `financeLoans` — add these columns (use `integer('col')` for numbers, `text('col')` for strings, `integer('col', { mode: 'boolean' })` for booleans):
- `originalPrincipal` (real, nullable)
- `totalPaid` (real, nullable)
- `isImport` (integer, boolean mode)
- `importedAsOfDayKey` (text, nullable)
- `installmentsAlreadyPaid` (integer, nullable)
- `firstInstallmentOverride` (real, nullable)
- `hasProrating` (integer, boolean mode)
- `recurringId` (text, nullable)
- `counterpartyId` (text, nullable)
- `lastReviewedAt` (text, nullable)
- `mixedFixedMonths` (integer, nullable)
- `nextReviewDate` (text, nullable)
- `completedAt` (integer, nullable)
- `accountId` (text, nullable) — if not already present
- `categoryId` (text, nullable) — if not already present

**Step 2:** Expand `financeRecurring` — add:
- `dayOfWeek` (integer, nullable)
- `daysOfMonth` (text JSON mode, nullable)
- `interval` (integer, nullable)
- `monthOfYear` (integer, nullable)
- `cycleStatus` (text, nullable)
- `cycleStartDayKey` (text, nullable)
- `cycleEndDayKey` (text, nullable)
- `closingTime` (text, nullable)
- `timezone` (text, nullable)
- `cycleLocale` (text, nullable)
- `creditAccountId` (text, nullable)
- `budgetRuleId` (text, nullable)
- `loanId` (text, nullable)
- `activateFromDayKey` (text, nullable)

**Step 3:** Add these new tables (all use `text('id').primaryKey()`):
- `financeBudgets` — id (text pk), userId, name, isDeleted (boolean), createdAt, updatedAt, syncedAt, convexId
- `financeBudgetRules` — id, userId, categoryId, budgetId (nullable), pillar (text), kind (text), amount (real, nullable), frequency (text, nullable), goalId (text, nullable), monthKey (text, nullable), monthOfYear (integer, nullable), isActive (boolean), isDeleted (boolean), createdAt, updatedAt, syncedAt, convexId
- `financeGoals` — id, userId, name, pillar (text), categoryId (text, nullable), targetAmount (real), startDayKey (text), estimatedGoalDayKey (text, nullable), userMonthlyPace (real, nullable), isActive (boolean), isDeleted (boolean), createdAt, updatedAt, syncedAt, convexId
- `financeSavings` — id, userId, name, targetAmount (real), targetDate (text, nullable), totalSaved (real, nullable), isDeleted (boolean), createdAt, updatedAt, syncedAt, convexId
- `financeLoanRatePeriods` — id, userId, loanId (text), startDate (text), rate (real), origin (text), createdAt, syncedAt, convexId
- `financeLoanAmortizationEvents` — id, userId, loanId (text), dayKey (text), amount (real), type (text), strategy (text), fee (text JSON mode), principalTransactionId (text, nullable), feeTransactionId (text, nullable), createdAt, syncedAt, convexId

**Step 4:** Run `npx drizzle-kit generate` — verify the migration file contains:
- `ALTER TABLE` for finance_loans (adding new columns)
- `ALTER TABLE` for finance_recurring (adding new columns)
- `CREATE TABLE` for the 6 new tables

## Files to modify
- `lib/db/schema/finance.ts`

## Acceptance criteria
- Migration file contains ALTER TABLE for loans and recurring + CREATE TABLE for 6 new tables
- `npx tsc --noEmit` passes
