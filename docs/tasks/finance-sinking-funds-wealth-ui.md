# ABANDONED — finance-sinking-funds-wealth-ui — functional Wealth integration

workstream: wealth
complexity: high
design: not-started
build: not-started
review: pending
verification: pending
auto-continue: no

Status: abandoned
Abandoned during sinking-funds cleanup; replacement: `finance-sinking-funds-replacement-investigation`.

Owner: Planner → Designer (if required) → Builder → independent Reviewer
Dependencies: `finance-sinking-funds-persistence-integrity` and
`finance-sinking-funds-math-timeline` committed and independently reviewed;
existing uncommitted Wealth baseline reconciled before editing.

## Goal

Deliver a usable, localized, accessible `Gastos Anuales` experience in
Patrimonio that performs real local CRUD and monthly funding through the
reviewed repository and math layers.

## Ownership

- `domains/finance/screens/WealthScreen.tsx`
- `domains/finance/components/wealth/SinkingFundFormSheet.tsx`
- `domains/finance/components/wealth/SinkingFundTimeline.tsx`
- `domains/finance/components/wealth/SinkingFundTracker.tsx`
- `domains/finance/hooks/useSinkingFunds.ts`
- `domains/finance/components/wealth/SinkingFundFormSheet.test.tsx`
- `domains/finance/components/wealth/SinkingFundTracker.test.tsx`
- `domains/finance/hooks/useSinkingFunds.test.ts`
- `i18n/en.ts`
- `i18n/es.ts`

## Acceptance criteria

- Wealth renders `Gastos Anuales` from local snapshots immediately and supports
  create, edit, archive, and delete with real repository mutations.
- Form supports schedule/cadence, amount, due date, account, category, and
  validation; no hardcoded savings account remains.
- Timeline and tracker use the selected month and reviewed math: required,
  funded, remaining, rollover/catch-up, and annual totals are accurate; edits
  persist without per-keystroke corruption or aggregate/month confusion.
- Individual and aggregate covered/partial/uncovered indicators use savings
  balances and net reservations supplied by the hooks.
- UI follows `useTheme()`, existing bottom-sheet and keyboard-safe patterns,
  accessible labels/focus behavior, and complete Spanish/English localization.
- Tests cover render states, CRUD wiring, month selection, tracker persistence,
  account/category selection, archive/delete, coverage labels, and source
  contracts for SQLite-first behavior.

## Validation

- Run focused UI/hook tests, typecheck, lint, domain checks, and sync checks.
- Run `git diff --check`; verify no application file outside Ownership changed.
- Manually inspect the Wealth flow for offline create/edit/funding and
  accessibility/localization regressions.

This task is exactly one commit and requires independent review. Builder never
stages or commits; unrelated dirty files and the partial baseline are preserved
or explicitly reconciled, never silently removed.
