# Task 08 — Web-exclusive view: per-workout HR/energy time series

## Scope

- Grounded in `DATA_INVENTORY.md` **§6.1**: `fitness_workouts.healthKitData` stores 20–58 HR
  points and 21–59 energy points per workout (7 workouts, 4 activity types) — enough for
  multi-workout HR/energy curves and cross-type trends on a wide screen. Unused by any view
  today.
- New web-exclusive route rendering per-workout time-series curves (HR + active energy) with
  cross-type comparison, via the fitness repository read path. No new data collection, no schema
  change; chart series derive from stored `healthKitData` samples only.

## Acceptance criteria

- Curves match stored samples exactly (spot-check counts per workout against repository reads).
- Chart accessibility per D2: `role="img"` + summary name or hidden data table; completed
  `a11y-checklist-template.md` copy filed; axe zero violations on the new route in both themes.
- Full suite green vs `critical-bugfixes-status.md` baseline; strings in `i18n/es.ts` +
  `i18n/en.ts`; web-only.

## Must not contradict

- ADR §2 (new web-exclusive views only).
- `DATA_INVENTORY.md` §3 + §6.1 (7 seeded Apple Watch imports via `public_ingestion`; §7 sample
  caveat — present as personal history, never as representative statistics).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` D2 (`FH-P2` chart alternatives) and B/C checklist items;
  `AGENTS.md` boundaries and rule 4 (read-only, no schema change).

## Done means

Done means the workout time-series view is live, audited and green, so task **09** is unblocked
(remaining views are disjoint routes on the same proven procedure).
