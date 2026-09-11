# Task 07 — Web-exclusive view: multi-month finance summary

## Scope

- Grounded in `DATA_INVENTORY.md` **§6.2**: `finance_monthly_summaries` is already a monthly
  dataset (4 months: income/expense/net + `categoryTotals` + `loanPayments` +
  `recurringTransactions` + `savingContributions`) — render it **directly with no new
  aggregation**.
- New web-exclusive route (wide-screen multi-month layout that has no native counterpart),
  built with Reusables primitives per task 06, reading through the existing finance repository
  read path (`screen -> hook -> repository -> SQLite`).
- `savingContributions` and `accountMovements` are always empty in dev (§2, `finance_monthly_summaries`):
  render honest empty states for them, not fabricated content.

## Acceptance criteria

- Renders all populated months/fields from `finance_monthly_summaries`; numbers match repository
  reads exactly (no recomputation drift).
- Completed `a11y-checklist-template.md` copy filed; axe zero violations on the new route in both
  themes; full suite green vs `critical-bugfixes-status.md` baseline.
- Strings in `i18n/es.ts` + `i18n/en.ts`; both themes; web-only (no native navigation entry).

## Must not contradict

- ADR §2 (Reusables for new web-exclusive views only; no retrofit of existing finance screens).
- `DATA_INVENTORY.md` §§1–2 + §6.2 (dev-only shapes; §7 honesty notes — no prod queries without
  sign-off; seeded-data caveat where relevant).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` (checklist items trace to B/C/D); `AGENTS.md` boundaries
  (repositories never import `convex/`), rules 4 (no schema/migration side effects — read-only).

## Done means

Done means the first Reusables-based web view is live, audited and green, so task **08** is
unblocked (procedure proven; remaining views are disjoint routes).
