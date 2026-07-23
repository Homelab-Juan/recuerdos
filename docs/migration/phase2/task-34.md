# Task 34 — Loan forms: `useAmortizationForm`, `useRateReviewForm`

## Hooks

- `useAmortizationForm` (`domains/finance/hooks/useAmortizationForm.ts` —
  143 lines)
- `useRateReviewForm` (`domains/finance/hooks/useRateReviewForm.ts` — 80
  lines)

## Current Convex mutations

- `api["finance/loans"].recordAmortization`
- `api["finance/loans"].applyRateReview`

## Convex backend

- `convex/finance/loans.ts` — 1981 lines (includes both mutation handlers)

## Drizzle tables available

- `finance_loan_amortization_events` — exists
- `finance_loan_rate_periods` — exists

## Plan

1. **Replace `recordAmortization`** with local
   `loanAmortizationRepository.create()` + sync enqueue
2. **Replace `applyRateReview`** with local
   `loanRatePeriodRepository.create()` + sync enqueue

## Complexity

Low. Both forms are thin wrappers around a single mutation call.

## Dependencies

- Depends on: loan repository exists but may need to expose
  amortization event and rate period CRUD methods
