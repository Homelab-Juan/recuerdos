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

**Sub-batch A (commit `155ed23f`)**
- `LoanDetailScreen.test.ts` repointed to the new contract (status hero +
  3 tabs, 6-stat grid, schedule block); the baseline "7th conditional stat
  card" pin is gone — the baseline failure it tracked is resolved.
- `useLoanNotifications.ts` deleted (barrel-only consumers);
  `useSetNextReviewDate` export removed (folded into
  `useLoanDetail` as a bound callback). `loanNotificationRepository`
  itself stays — used by `useFinanceDashboard`, `loanCrud`,
  `loanRateReview`.
- `.expo/types/router.d.ts` regenerated for the new static
  `/finance/loans` route (gitignored; `npx expo start --web`).

**Sub-batch B**
- `useWealthManagement.ts` + `useFinanceGoals.ts` deleted; replaced by
  `useWealthGoals` / `useWealthFunds` / `useWealthInvestments` /
  `useWealthSavings` (per-entity query-runtime reads, narrow scopes) +
  `useWealthOverview` (composition, mutations, 4 prewarm jobs) +
  `wealthGoalShared` (`GENERAL_SAVINGS_GOAL_ID`, `isGeneralSavingsGoal`,
  `GoalProgress` — extracted so no runtime require cycle).
- Test repoints forced by the new surface:
  `useWealthOverview.test.ts` (renamed from `useWealthManagement.test.ts`,
  new per-entity contract), `postWriteReloads.test.ts` (file read +
  per-entity scoped-invalidation + loading/refresh assertions),
  `WealthScreen.test.ts` + `RecurrentesScreen.test.ts` (string pin
  `useWealthManagement` → `useWealthOverview`), `FinanceShell.test.ts`
  (pin `createWealthManagementPrewarmJob` → `createWealthPrewarmJobs`),
  `GoalDetailSheet.tsx` type import → `wealthGoalShared`.
- Baseline tightening available: `postWriteReloads`,
  `useFinanceScreenData`, `useTransactions`, `LoanDetailScreen` all pass now
  (gate note only — not a failure).

**Sub-batch C**
- Four `useShare{Account,Budget,Category,Store}Modal.ts` deleted;
  consolidated into `useShareEntityModal({ resourceType, entityId,
  visible })` (identical body, parameterized on the shareable entity type).
  `ShareEntitySheet` now makes ONE unconditional hook call — the old
  conditional 4-hook call (a rules-of-hooks violation that only worked
  because `entityType` is stable per instance) is gone.
- Deprecated wrappers `ShareAccountModal.tsx` / `ShareCategoryModal.tsx` /
  `ShareStoreModal.tsx` keep their thin `ShareEntitySheet` bodies; dead
  modal-hook imports removed.
- `useFinanceSetupStatus` slimmed to the query-runtime pattern: single read
  (`finance.setup-status` key), narrow `finance_accounts` + `share_grants`
  write scope, snapshot-derived `isLoading` / `isRefreshing`;
  `hasAccounts: boolean | undefined` + `isResolved` consumer contract kept.

## Final slice-03 sweep (per-entity invalidation, hand-verified)

Gate green at each sub-batch and at the final sweep: tsc 0; lint 0 errors
(2 pre-existing warnings); vitest 9 failed / 1976 passed (1985) = 6 baseline
files, 0 new (baseline tightening available: `postWriteReloads`,
`useFinanceScreenData`, `useTransactions`, `LoanDetailScreen` now pass);
axe 14/14 runs, 0 violations.

| Hook | Write scope | Single-entity write re-reads |
| --- | --- | --- |
| `useLoanList` | loans, recurring, loan_amortization_events, share_grants | the list only (loans + expected-payment derivation); detail keys stay untouched |
| `useLoanDetail(loanId)` | loans, loan_rate_periods, loan_amortization_events, notifications, recurring, loan_balance_adjustments, categories, share_grants | that loan's detail only (keyed by `loanId`); other loans' details untouched |
| `useWealthGoals` | goals, wealth_allocations, share_grants | goals only; a grant write adds visibility, not math |
| `useWealthFunds` | emergency_funds, emergency_fund_allocations, share_grants | funds + savings (reserve netting); goals/investments untouched |
| `useWealthInvestments` | investment_groups, investment_assets, wealth_allocations, accounts, share_grants | investments only for asset/group writes; allocation write → goals + investments + savings (the three entities that derive from allocations); a transaction write never touches it |
| `useWealthSavings` | accounts, wealth_allocations, emergency_fund_allocations, transactions, share_grants | savings only for a transaction write (general contribution); account write → savings + investments + setup status |
| `useFinanceSetupStatus` | accounts, share_grants | setup + investments + savings on an account write; grant write → setup + the share surfaces |
| `useShareEntityModal` / `useVisibleAccounts` / `useEntityVisibility` | share_grants | the share surfaces + setup status only |

No wealth/loan hook refetches the whole screen on a single-entity write:
each entity keeps its own query-runtime key + narrow scope, and the shared
derived inputs (allocations, account balances, grants) fan out to exactly the
entities that compute from them.
