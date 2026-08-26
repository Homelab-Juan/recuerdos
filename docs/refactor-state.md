# Refactor state

Last updated: 2026-08-27
Baseline test result (before any task): 3 failed files / 5 failed tests (pre-existing) at commit `6ced676`

## Pre-existing failures (not regressions)
- `convex/tests/transactionTime.test.ts` — 1 failure (closePendingCycle edge case)
- `domains/finance/screens/LoanDetailScreen.test.ts` — 1 failure (stat card count assertion)
- `domains/finance/hooks/useRecurringStatus.test.ts` — 3 failures (missing useRecurringStatus import in source)

## Priority 3 — extract math utilities out of convex/
- [ ] p3-01-move-budgetmath — pending
- [ ] p3-02-fix-loanform-imports — pending

## Priority 1 — sync/index.ts split (strangler fig)
- [ ] p1-01-extract-fkremap — pending
- [ ] p1-02-extract-watermarks — pending
- [ ] p1-03-extract-grants — pending
- [ ] p1-04-extract-strategies — pending
- [ ] p1-05-extract-applychanges — pending
- [ ] p1-06-extract-getchanges — pending
- [ ] p1-07-delete-dead-code — pending

## Priority 2 — FinanceTransactionEditorModal split
- [ ] p2-01-extract-receipt-section — pending
- [ ] p2-02-extract-account-picker — pending
- [ ] p2-03-extract-category-picker — pending
- [ ] p2-04-extract-form-fields — pending

## Priority 4 — loanRepository split
- [ ] p4-01-split-loan-crud — pending
- [ ] p4-02-extract-amortization — pending
- [ ] p4-03-extract-rate-review — pending

## Risk mitigation
- [ ] risk-01-eslint-rule-lib-convex — pending
- [ ] risk-02-usecachedquery-deadline-doc — pending
- [ ] risk-03-loanrepository-tests — pending
- [ ] risk-04-budgetengine-tests — pending

## Blockers / open questions
(none yet)

## Deviations from plan
(none yet)
