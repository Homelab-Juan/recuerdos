# finance-weekly-installment-agenda — Weekly BNPL, Loan & Installment Payment Agenda

workstream: core
complexity: medium
design: done
build: not-started
review: pending
verification: pending
next: implement weekly grouping engine, installment countdowns, and weekly agenda view in Recurrentes
auto-continue: no

Status: to-do
Owner: Orchestrator → Planner → Designer → Builder → Reviewer
Dependencies: recurring payment and loan repositories, installment metadata, calendar/date utilities, `RecurrentesScreen`, and `OverviewScreen`.

## Goal

Make near-term installment cash needs visible by grouping every scheduled
payment into Monday–Sunday weeks and showing both the weekly total and the
remaining installment obligations.

## Scope

- Group scheduled payments, loans, and BNPL installments into calendar weeks
  running Monday through Sunday.
- Include PayPal Pay in 3/4, Klarna, dental plans, vet installments, credit
  settlements, and other supported installment-backed recurring payments.
- Show weekly cash-required subtotals and an agenda of dated payments.
- Add countdown badges such as `Cuota 2 de 4 · Fin en Noviembre`.
- Show payment-method indicators and preserve account/payment-method context.
- Integrate the agenda as a view mode or sub-section in `RecurrentesScreen`.
- Add an upcoming-payments widget to `OverviewScreen`.

## Decisions required from Planner/Designer

- Which source is canonical when a loan has both a recurring payment and a
  direct projection, and how duplicate occurrences are suppressed.
- Whether weeks use the device locale timezone while retaining Monday as the
  first day, and how month/year boundaries are rendered.
- How unknown installment totals, overdue installments, paused items, and
  manually entered payments are labeled.
- The maximum number of weeks and payments shown in the Overview widget.
- Payment-method iconography and fallback behavior for missing methods.

## Acceptance criteria

- A user can open Recurrentes and switch to a weekly agenda showing all eligible
  upcoming payments grouped into Monday–Sunday weeks.
- Each week shows a deterministic cash-required subtotal and each item shows
  date, amount, title, category/loan context, and payment method when known.
- Installment items display current installment, total installments, and a
  localized end-month countdown; overdue and completed items are not silently
  presented as upcoming.
- Loan-linked recurring entries and direct projections are deduplicated under
  the documented source precedence rules.
- Overview exposes a compact upcoming-week widget that links to the full
  agenda and remains useful with empty, offline, or partially populated data.
- The view is themed, localized in Spanish and English, keyboard/screen-reader
  accessible, and does not wait on network or sync to render local data.
- Focused tests cover Monday/Sunday boundaries, timezone/month transitions,
  empty weeks, duplicate sources, installment countdowns, overdue items, and
  weekly subtotal arithmetic.

## Technical breakdown

- Create a pure weekly grouping engine that normalizes source records,
  computes week keys/bounds, sorts payments, totals cash required, and derives
  installment countdown state.
- Reuse canonical recurring, loan, BNPL, and payment-method readers through a
  local-first hook; keep source normalization separate from screen rendering.
- Add a Recurrentes agenda component/view mode and an Overview widget using
  existing navigation and list patterns, with loading, empty, and error states.
- Add locale strings, theme tokens, accessible roles/labels, and compact
  responsive layouts for both screens.
- Add calculation and source-contract tests, then run relevant lint,
  typecheck, and test validation before review.
