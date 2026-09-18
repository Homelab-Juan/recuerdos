# Finance slice 3 of 3 — loans (list new + detail) + wealth + configuration

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.2 (rows: Loan detail,
Wealth, Configuration, loans list), §3 (finance sub-nav: loans list new),
§7 Q2 (loans list = UI-only, no approval needed, stated for the record).
Index + binding conditions (1–4): `finance/00-index.md`. Module map:
`docs/architecture/finance.md`.
Branch: current branch `frontend-rebuild-fitness` (cumulative rebuild line;
never merged/pushed).

Scope rule: same below-the-line as slice 01 — the loan tables
(`finance_loans`, `finance_loan_rate_periods`, `finance_loan_amortization_events`,
`finance_loan_balance_adjustments`, `finance_notifications`) + wealth tables
(`finance_wealth_allocations`, `finance_goals`, `finance_emergency_funds` +
allocations, `finance_investment_groups`/`assets`, `finance_savings`),
`user_preferences`, `share_grants`, repositories, sync engine, `lib/finance/*`
pure modules (`annualProvisioning.ts`, `goalPace.ts`, `wealthAccounting.ts`,
`wealthAllocationPriority.ts`, `reserveLedger.ts` are reference
implementations). No Convex / sync changes. Depends on slices 01 + 02 (scope
plumbing, `useFinanceSharing`/`useVisibleAccounts` scope).

## Current hooks in this slice (17 files, 00-index.md §slice-03)

`useLoanDetail` (+ `useSetNextReviewDate`), `useLoanForm`,
`useLoanBalanceAdjustment`, `useRateReviewForm`, `useAmortizationForm`,
`useLoanNotifications`, `useFinanceSharing` (+ `useVisibleAccounts`),
`useShareAccountModal`, `useShareBudgetModal`, `useShareCategoryModal`,
`useShareStoreModal`, `useFinanceSetupStatus`, `useWealthManagement`,
`useFinanceGoals`, `useGoalForm`, `useWealthAllocationPriority`,
`useAnnualProvisioning`, `useEmergencyWithdrawal`, `useFundsSource`.

Consumers today: `LoanDetailScreen` (`/finance/loans/[id]`),
`FinanceShell` (unread loan notifications), `WealthScreen`,
`RecurrentesScreen` (pulls `useLoanForm`/`useAmortizationForm` for
installment chains — keep working through the slice), annual-provisioning +
wealth sheets (`AnnualProvisioningCard`, `GoalDetailSheet`,
`EmergencyWithdrawalSheet`, `EmergencyFundDetailSheet`,
`EmergencyFundTopUpSheet`, `GoalContributionSheet`).

## Hook verdicts (binding, plan §2.2/§3) + resolution

- **Loans** `useLoanDetail` + `useLoanNotifications` + `useSetNextReviewDate`
  → **REWRITE** into `useLoanDetail(loanId)` (schedule, rate periods,
  amortization events, balance adjustments, notifications, linked
  transactions — compute-in-hook over the six reads, Q6) + focused mutation
  hooks `useLoanBalanceAdjustment` / `useRateReviewForm` /
  `useAmortizationForm` (KEEP pattern, narrow scopes). **NEW**: a loans
  **list** screen over existing `finance_loans` (Q2 — UI-only, no approval
  needed; today only `loans/[id]` detail exists) — the finance sub-nav gains a
  loans entry; list rows deep-link to detail.
- **Wealth** `useWealthManagement` + `useFinanceGoals` + `useAnnualProvisioning`
  + `useWealthAllocationPriority` + `useEmergencyWithdrawal` + `useFundsSource`
  → **REWRITE** into `useWealthOverview()` + per-entity hooks (goals,
  emergency/sinking funds + allocations, investments, savings pots);
  `useGoalForm` KEEP pattern. Pace tracking adapts `goalPace.ts`; allocation
  priority adapts `wealthAllocationPriority.ts`; provisioning ledger adapts
  `annualProvisioning.ts` + `reserveLedger.ts` (all pure, untouched).
- **Configuration** `useFinanceSetupStatus` + `useFinanceSharing` + the FOUR
  share-modal hooks → **REWRITE slim**: setup status read + ONE consolidated
  `useFinanceSharing` hook (grants over `share_grants` + visible-accounts
  scope + the Convex `useFriends`/`useUserPublicProfiles` friend reads, shared
  with social — server-authoritative, unchanged) replacing
  `useShareAccountModal`/`useShareBudgetModal`/`useShareCategoryModal`/
  `useShareStoreModal`. Same both form factors.

## Tests that gate this (must not become NEW failures)

Baseline-failing finance files: `LoanDetailScreen.test.ts` (re-point at the
new `useLoanDetail(loanId)` contract; never more failures),
`postWriteReloads.test.ts` (source-grep — re-point reads if it names deleted
files; record under Deviations); `useFinanceScreenData.test.ts`,
`useTransactions.test.ts`, `convex/tests/transactionTime.test.ts`
(untouched here).

- `useLoanForm.test.ts`, `useLoanBalanceAdjustment.test.ts`,
  `useWealthManagement.test.ts`, `useEmergencyWithdrawal.integration.test.tsx`,
  `useAnnualProvisioning.test.ts`, `useSavingsGoalRecurrings.test.ts`
  (re-point / keep green).
- `financeSharing.test.ts` — the consolidation must keep it green (it pins the
  grant semantics the consolidated hook must preserve).
- `useLoanDetail`-adjacent: `LoanDetailScreen.test.ts` is the screen contract.
- Pure `lib/finance/*` tests untouched (condition 1).

## Sub-batches (each independently shippable, gate after each)

### A — loans: list screen (new) + `useLoanDetail(loanId)` collapse
1. NEW loans list route (`/finance/loans` index) over `loanRepository`
   status list (Q2); finance sub-nav entry; rows deep-link to
   `/finance/loans/[id]`; add a not-found state for unknown ids
   (NAVIGATION_IA_FINDINGS IA problem 3).
2. Collapse `useLoanDetail` + `useLoanNotifications` + `useSetNextReviewDate`
   into `useLoanDetail(loanId)`; focused mutation hooks stay.
   Desktop: full ledger (schedule + events + adjustments side by side).
   Mobile: status hero + tabs.

### B — wealth `useWealthOverview()` + per-entity hooks
Pillars, goals w/ pace, emergency/sinking funds + allocations, investments,
savings pots; withdrawal/top-up/contribution sheets keep their mutation
callbacks. Desktop: pillar dashboard. Mobile: goals-first, funds second.

### C — configuration slim + share-modal consolidation
Setup status + one consolidated share hook; the share modals (accounts/budget/
categories/stores) all consume it; delete the 4 modal hook files; update
`finance/hooks/index.ts`. Same both form factors.

## Gates (after EACH sub-batch)
`node scripts/rebuild-gate.mjs finance --axe`: tsc 0; lint 0 errors (2
pre-existing warnings OK); vitest — no new failure vs `finance/baseline.txt`;
axe 7 routes × modern/modern-dark = 14 runs, 0 violations.

## Deviations from plan (recorded here as they arise)

(none yet)
