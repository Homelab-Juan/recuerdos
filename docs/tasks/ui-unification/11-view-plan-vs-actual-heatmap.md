# Task 11 — Web-exclusive view: training plan-vs-actual year heatmap

## Scope

- Grounded in `DATA_INVENTORY.md` **§6.5**: two independent activity streams — planned
  `fitness_calendar_assignments` (2025-03 → 2026-07, 17 rows across 3 routines) and actual
  `fitness_workout_logs` (2026-02 → 2026-03, 16 rows) — suit a plan-vs-actual year heatmap that
  fits a wide web screen.
- New web-exclusive route rendering the heatmap via the fitness repository read path. The dev
  overlap is thin (logged sets stop 2026-03, plans run to 2026-07, §3): render both streams
  honestly with uncovered ranges visibly empty — never synthesize overlap.

## Acceptance criteria

- Planned vs actual day states match repository reads exactly; thin-overlap ranges render as
  empty, not interpolated.
- Heatmap grid meets D1: grid roles + headers + named cells with arrow-key navigation;
  completed `a11y-checklist-template.md` copy filed; axe zero violations in both themes.
- Full suite green vs `critical-bugfixes-status.md` baseline; strings in both i18n files; web-only.

## Must not contradict

- ADR §2 (new web-exclusive views only).
- `DATA_INVENTORY.md` §3 + §6.5 + §7 (thin-overlap honesty; seeded-data caveat).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` D1 (grid/calendar precedent: `YearGrid`,
  `DayStripDatePicker`) and checklist; `AGENTS.md` boundaries and rule 4.

## Done means

Done means the plan-vs-actual heatmap is live, audited and green, so task **12** is unblocked
(last view; same proven procedure on a disjoint route).
