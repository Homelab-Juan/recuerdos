# Task 09 — Web-exclusive view: combined health trend dashboard

## Scope

- Grounded in `DATA_INVENTORY.md` **§6.6**: `health_events` is a typed union of 13 payload shapes
  (weight, steps, calories, measurements, injections, legacy BP/glucose) — a combined health
  trend dashboard is data-supported.
- New web-exclusive route combining the populated trackers (steps, weight, measurements,
  medication) into one trend dashboard via the health repository read path. Steps values in dev
  are seeded/repeated (§4) — render them as-is with no smoothing that implies precision the data
  lacks. `health_tracker_items` is empty in dev: measurements come from events, not items.

## Acceptance criteria

- One trend per populated tracker type; union payloads rendered without conflating units;
  empty tracker types get honest empty states.
- Completed `a11y-checklist-template.md` copy filed (chart `role="img"` + summaries per D2);
  axe zero violations on the new route in both themes.
- Full suite green vs `critical-bugfixes-status.md` baseline; strings in both i18n files; web-only.

## Must not contradict

- ADR §2 (new web-exclusive views only).
- `DATA_INVENTORY.md` §4 + §6.6 + §7 (seeded steps caveat; 32/34 events in 2026-04 — trends are
  thin outside April, say so in empty/edge states rather than interpolating).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` D2 (`HealthDashboardSection` weight-trend precedent) and
  checklist; `AGENTS.md` boundaries and rule 4.

## Done means

Done means the health trend dashboard is live, audited and green, so task **10** is unblocked
(remaining views are disjoint routes on the same proven procedure).
