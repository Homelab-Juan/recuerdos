# finance-actuarial-emergency-runway — Actuarial Emergency Runway Calculus & Net Savings Capacity

workstream: wealth
complexity: medium
design: done
build: not-started
review: pending
verification: pending
next: implement runway engine, capacity calculator, and interactive runway card in Wealth
auto-continue: no

Status: to-do
Owner: Orchestrator → Planner → Designer → Builder → Reviewer
Dependencies: local recurring expense and income repositories, sinking-fund quota model, account balances, and existing Wealth emergency-fund allocation UI.

## Goal

Turn essential monthly spending and existing savings into an actionable
emergency-runway view: users should know the cash required for several survival
horizons, the combined reserve target, and how much they can save each month
after essential obligations.

## Scope

- Calculate a dynamic baseline monthly burn rate from essential fixed recurring
  expenses, with explicit inclusion/exclusion semantics for variable,
  discretionary, income, transfer, and debt items.
- Calculate multi-tier survival targets for 3, 6, and 12 months, exposing both
  raw and user-friendly rounded values.
- Calculate the combined resilience target as emergency runway reserve plus the
  annual sinking-fund reserve.
- Calculate net monthly discretionary savings capacity as `Net Income -
  Essential Living Burn - Sinking Fund Monthly Quota`, with safe handling for
  negative or unavailable capacity.
- Add an interactive runway calculator card/sheet in the Wealth tab.
- Connect runway targets and coverage to emergency-fund account allocations
  without duplicating or mutating account balances.

## Decisions required from Planner/Designer

- Which recurring categories are authoritative for “essential” and how users
  can override classification.
- Whether debt minimums are included in essential burn and how irregular
  expenses are represented when no sinking-fund record exists.
- Rounding policy and currency precision for raw targets, display targets, and
  progress calculations.
- Whether emergency-fund allocations can be assigned to a specific runway
  tier or only to the aggregate reserve.
- Treatment of negative income, missing income, shared accounts, and credit
  balances in the capacity and coverage cards.

## Acceptance criteria

- The engine deterministically calculates essential burn from local recurring
  data and documents every inclusion/exclusion rule.
- The UI displays raw and rounded targets for 3, 6, and 12 months, plus the
  combined resilience target including active sinking-fund reserves.
- Net savings capacity uses the specified formula and clearly distinguishes
  positive capacity, zero capacity, and a monthly shortfall.
- Emergency-fund account allocations contribute to coverage using current
  local balances and remain compatible with existing allocation behavior.
- The calculator card/sheet supports changing horizon and relevant inputs,
  updates immediately from local snapshots, and provides Spanish/English
  copy, theme support, and accessible labels.
- Focused tests cover no expenses, mixed essential/discretionary expenses,
  negative capacity, all horizons, rounding, sinking-fund reserve inclusion,
  and account allocation coverage.

## Technical breakdown

- Add pure actuarial/calculation modules for burn-rate classification,
  horizon targets, rounding, combined reserve, capacity, and coverage.
- Reuse canonical recurring, income, account, emergency-fund, and sinking-fund
  repositories through a Wealth hook; do not import Convex from repositories or
  screens and do not make rendering wait for sync.
- Define the hook result contract with input assumptions, raw values, display
  values, account allocation totals, and error/empty states.
- Build the Wealth runway card and calculator sheet with existing components,
  `useTheme()`, and locale keys in `i18n/es.ts` and `i18n/en.ts`.
- Add focused unit/source-contract coverage and run the relevant validation
  commands before review.
