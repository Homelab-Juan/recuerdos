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

## Implementation record (2026-09-13, done)

- Route `/finance/spending-by-hour-store` (web-only, `app/finance/spending-by-hour-store.tsx`),
  title `finance.spending_by_hour_store_title` registered in `routeTitles.ts`.
- `screen → hook → repository → SQLite`: `SpendingByHourStoreView` →
  `useSpendingByHourStore` → `transactionRepository.list` + `storeRepository.list` (no
  `convex/` import). Pure projection in `domains/finance/spendingByHourStore.ts` — for each read
  transaction it reports the REAL coverage counts (`total`, `withTime` = rows carrying
  `transactionTime`, `withStore` = rows carrying `storeId`) and, for expenses only, one bucket
  per populated hour (parsed `HH` of `transactionTime`, sum of absolute amounts, count) and one
  per populated store (`storeId` resolved to its `finance_stores` name). Only buckets that carry
  real data are produced — no zero/empty hours, no extrapolated bars, no invented values.
- View: title + subtitle + the "becomes genuinely useful only as real usage records the hour and
  store" caveat; two coverage lines with the real "X of N carry a …" counts; a D1 `role="table"`
  for the hour breakdown and one for the store breakdown (each `columnheader`/`rowheader`/`cell`,
  real values only), with explicit "not enough data" lines per sparse dimension and a
  "no transactions yet" state when nothing is read. Reusables `text`/`card`/`separator` copies
  under `views/spending-by-hour-store/ui/` (copies of task 07's `monthly-summary/ui/`).
- 17 `finance.spending_by_hour_store_*` keys in `i18n/es.ts` + `en.ts` (identical key sets);
  a11y record in `12-a11y-checklist.md`; 6 unit tests in `spendingByHourStore.test.ts` + the
  route-title case in `routeTitles.test.ts`.
- Gates: tsc 0 errors, lint 0 errors / 2 pre-existing `import/no-duplicates` warnings, vitest
  16 failed / 1831 passed (the 16 failures are item-for-item the pre-existing baseline, no new;
  the known flaky `convex/tests/finance.loans.test.ts` did not fire), axe 0 violations on
  `/finance/spending-by-hour-store` (cupcake+modern) and all 7 guarded routes (both themes).
  Caveat: the axe/MCP check ran against the EMPTY "no transactions" state — the dev test account
  (`e2e-dev@recuerdos.local`) owns no `finance_transactions` (the 20 dev rows belong to a
  different user, `DATA_INVENTORY.md` §0/§2) and there is no way yet to seed those fields on it
  through the real pipeline; the sparse with-data projection is unit- + code-verified, not
  axe-exercised (same class of real-vs-empty caveat as tasks 07/08/09/10/11).
