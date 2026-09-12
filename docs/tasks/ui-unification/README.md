# UI unification — task order (Phase 1 breakdown, documents only)

Decision record: `docs/decisions/0004-ui-unification.md` — read it first. Do not
re-litigate the framework choice.

## Canonical order

| # | File | Depends on | Parallel-safe with |
| --- | --- | --- | --- |
| 01 | `01-nativewind-preview-to-stable.md` | nothing | — |
| 02 | `02-usetheme-to-classname-shared.md` | 01 | 03a, 06 |
| 03a | `03a-fix-finance-categories-crash.md` | 01 | 02, 04, 05, 06 |
| 03b | `03b-usetheme-to-classname-finance.md` | 02, 03a | 04, 05, 06 |
| 04 | `04-usetheme-to-classname-fitness.md` | 02 | 03a, 03b, 05, 06 |
| 05 | `05-usetheme-to-classname-health.md` | 02 | 03a, 03b, 04, 06 |
| 06 | `06-rnr-setup-and-a11y-checklist.md` | 01 | 02, 03a, 03b, 04, 05 |
| 07 | `07-view-monthly-finance-summary.md` | 01, 06 | 08–12 (disjoint routes) |
| 08 | `08-view-workout-timeseries.md` | 01, 06 | 07, 09–12 |
| 09 | `09-view-health-trends.md` | 01, 06 | 07–08, 10–12 |
| 10 | `10-view-steps-goal-history.md` | 01, 06 | 07–09, 11–12 |
| 11 | `11-view-plan-vs-actual-heatmap.md` | 01, 06 | 07–10, 12 |
| 12 | `12-view-spending-by-hour-store.md` | 01, 06 | 07–11 |

Task 13 (`13-fix-finance-budget-contrast.md`) is **unordered, low priority**: a pre-existing
`/finance/budget` "Ahorros" pillar-card contrast defect (both themes, only with savings data).
It depends on whichever domain migration lands on that screen — 03b once merged.

Supporting doc (not a task): `a11y-checklist-template.md` — created by task 06, referenced by
every view task (07–12). Browser verification is serialized: the Playwright MCP profile is a
single authenticated session (`AGENTS.md` rule 8).

## Standing rules for every task file below

- Regression gate: full suite before/after, compared against
  `docs/tasks/critical-bugfixes-status.md` (16 pre-existing failures). Any new failure stops the
  task — fix or revert, never build on top.
- A11y floor: WCAG 2.1 AA, zero axe violations. Existing screens must stay at zero on `/`,
  `/finance`, `/workouts`, `/health`, `/settings/user`, `/finance/budget`, `/finance/recurrentes`;
  every new view must reach zero on its own route before it is done.
- Local-first: `screen -> hook -> repository -> SQLite`. Repositories never import from `convex/`.
  Read views go through the repository read path, never Convex directly.
- User-facing strings in both `i18n/es.ts` and `i18n/en.ts`.
- One branch per initiative, one commit per concern; agents never merge or push unless told to.
