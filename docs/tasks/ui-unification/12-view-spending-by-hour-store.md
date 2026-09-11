# Task 12 — Web-exclusive view: spending by hour / by store

## Scope

- Grounded in `DATA_INVENTORY.md` **§6.3**: `transactionTime` (3/20 rows) and `storeId` (1/20)
  exist in schema but are barely populated — a spending-by-hour/store view is *possible* but the
  dev data **cannot demonstrate it**.
- New web-exclusive route rendering hour/store breakdowns from real `finance_transactions`
  fields only, via the finance repository read path. Sparse dimensions get explicit
  "not enough data" states (with the counts shown, e.g. "3 of 20 transactions carry a time");
  no mock distributions, no extrapolated bars. This view becomes genuinely useful only as real
  usage populates the fields — say that in the UI copy.

## Acceptance criteria

- Breakdowns match repository reads exactly; sparse states show real coverage counts, never
  fabricated or extrapolated data.
- Completed `a11y-checklist-template.md` copy filed; axe zero violations on the new route in
  both themes.
- Full suite green vs `critical-bugfixes-status.md` baseline; strings in both i18n files; web-only.

## Must not contradict

- ADR §2 (new web-exclusive views only).
- `DATA_INVENTORY.md` §2 (`finance_transactions` optional-field usage) + §6.3 + §7 (the
  cannot-demonstrate caveat is a requirement here, not a footnote).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` D1/D2 (whichever presentation is chosen) and checklist;
  `AGENTS.md` boundaries and rule 4.

## Done means

Done means the last web-exclusive view is live, audited and green — the UI-unification
initiative's task list is complete; remaining work is follow-up product decisions explicitly out
of scope (dialog/badge/card consolidation, `isModern` fan-out, third theme).
