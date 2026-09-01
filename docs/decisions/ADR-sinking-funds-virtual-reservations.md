# ADR: Sinking Funds Use Virtual Reservations

- Status: Accepted
- Date: 2026-09-01
- Scope: Finance / Wealth

## Context

Annual provisions are planning commitments, not necessarily bank movements.
Automatically creating transactions would inflate expenses and alter balances.

## Decision

Persist targets in `finance_sinking_funds` and month-level progress in
`finance_sinking_fund_funding`. Funding writes do not create transactions,
change account balances, or participate in balance triggers. Actual outflows
remain ordinary finance transactions. Version one uses one savings account per
fund, cadence plus next due date, and covered/partial/uncovered/not-required
coverage states.

## Consequences

Planning remains SQLite-first and deterministic, while users must understand
that tracker progress is not proof of a physical transfer. Coverage must net
other virtual reservations and avoid subtracting the current fund twice.
