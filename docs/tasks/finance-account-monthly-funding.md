# finance-account-monthly-funding

Status: completed
Owner: Orchestrator → Planner → Designer → Builder → Reviewer
Dependencies: share the normalized planning projection with `finance-budget-month-calendar`; calendar modal may be implemented independently after the shared model exists.

## Goal

Add a Budget view that answers, per account, how much is needed for the month and how much should be transferred now given the account's current balance. The summary must expose the total monthly requirement (for example €1,425) and a separate current transfer-needed amount for each account.

## Scope

- Aggregate planned monthly outgoings assigned to each account, including recurring payments, loan installments, and intentionally budgeted items according to agreed semantics.
- Show per-account: account name, monthly required total, current balance, and recommended transfer amount.
- Define and document the transfer formula, at minimum `max(0, monthlyRequired - currentBalance)`, with explicit treatment of negative balances, savings/credit accounts, and income/transfers.
- Include an overall monthly total and total amount still to transfer.
- Use SQLite repositories/hooks as the source of truth; no direct Convex access from screens or repositories.
- Add responsive UI, theming, i18n, accessibility, and focused calculation tests.

## Decisions required from Planner/Designer

- Whether this is a second Budget view button or a subview of the calendar/planning view.
- Whether “current balance” means available balance today or balance after already-planned items; show the chosen meaning in the UI.
- Handling of shared accounts and accounts with no assigned planned costs.
- Treatment of budget rules without account assignment; they must be visible as unallocated rather than silently omitted.
- Whether recommendations can be negative (never recommend withdrawing in the first version) and how credit accounts are displayed.

## Approved product decisions (2026-08-29)

- Transfer-needed amount uses current balance only: `max(0, monthly planned expenses - current balance)`.
- Upcoming planned expenses are displayed as requirements but are not subtracted from current balance a second time.
- Loan-linked recurring entries are canonical; direct loan projection is only the fallback for legacy loans without a recurring record.
- Unassigned budget rules remain visible as unallocated and are counted once in the overall total.
- Calendar and account funding must consume one shared normalized planned-item calculation.

## Planner findings (2026-08-29)

- Add a pure normalized calculation module and a separate `useBudgetMonthlyFunding(monthKey)` hook; keep `BudgetScreen` orchestration-only.
- `accountRepository.list(userId)` already returns current locally derived balances; these are current balances, not projected month-end balances.
- Reuse recurring month-occurrence logic and treat linked loan recurrings as the canonical cash-flow source, with direct-loan fallback only for orphan legacy loans.
- Rules without account assignment must be surfaced as unallocated and counted once in the overall total.
- Coordinate the shared `useBudgetViewMode` union and normalized planned-item model with `finance-budget-month-calendar` before implementation.

## Blocker (2026-08-29)

Builder delegation hit the platform usage limit after creating only partial
shared planning files. No funding UI, Budget integration, tests, or review
exists. Resume with a fresh builder when delegation is available; first audit
the partial shared planning implementation and preserve the approved formula.

## Review failure (2026-08-29)

Review: [`finance-month-planning-review`](../reviews/finance-month-planning-review.md).
The shared implementation failed due to planning-source correctness, scope
contamination, and missing UI/error/accessibility/test coverage.

Final review remains failed because the shared projection bypasses canonical
budget-rule frequency semantics and the implementation still has scope and
theme/i18n/accessibility blockers. Review: [`finance-month-planning-final-review`](../reviews/finance-month-planning-final-review.md).

## Acceptance criteria

- User can select a month and see an overall monthly requirement.
- Each visible account has a deterministic monthly requirement and transfer-needed value based on the documented formula.
- Current balances refresh from local account/balance data and do not mutate account balances.
- Unallocated planned costs are surfaced separately and included in the overall total only once.
- Focused tests cover zero/low/sufficient/negative balances, month-end schedules, duplicate loan/recurring links, and unallocated costs.

## Completion evidence

- Commit: `baddb1c8`
- Final review: [`finance-month-planning-final-review-5`](../reviews/finance-month-planning-final-review-5.md) — PASS.

## Expected files

Planner must confirm exact paths. Likely areas: `domains/finance/screens/BudgetScreen.tsx`, new budget components/hooks/utils, `lib/repositories/finance/` planning/account/recurring/loan readers, locale files, and co-located tests.
