# Task 10 — Web-exclusive view: steps goal-over-time

## Scope

- Grounded in `DATA_INVENTORY.md` **§6.4**: `health_trackers.config.monthlyGoals` (steps) holds
  per-month goal changes with timestamps — a "goal over time" chart is feasible.
- New web-exclusive route charting the steps tracker's `monthlyGoals` history (goal changes with
  `updatedAt`) against actual steps from `health_events` (`trackerType: steps`), via the health
  repository read path. No new goal model; read the stored history only.

## Acceptance criteria

- Goal-change markers match stored `monthlyGoals` entries exactly (month + value + timestamp).
- Completed `a11y-checklist-template.md` copy filed (chart alternative per D2); axe zero
  violations on the new route in both themes.
- Full suite green vs `critical-bugfixes-status.md` baseline; strings in both i18n files; web-only.

## Must not contradict

- ADR §2 (new web-exclusive views only).
- `DATA_INVENTORY.md` §4 (`monthlyGoals` is a history of goal changes — trendable; steps events
  seeded) + §6.4 + §7 honesty notes.
- `NAVIGATION_ACCESSIBILITY_PLAN.md` D2 and checklist; `AGENTS.md` boundaries and rule 4.

## Done means

Done means the goal-history view is live, audited and green, so task **11** is unblocked
(remaining views are disjoint routes on the same proven procedure).
