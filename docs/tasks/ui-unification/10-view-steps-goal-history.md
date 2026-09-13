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

## Implementation record (2026-09-13, done)

- Route `/health/goal-history` (web-only, `app/health/goal-history.tsx`), title
  `health.goal_history_title` registered in `routeTitles.ts`.
- `screen → hook → repository → SQLite`: `StepsGoalHistoryView` →
  `useStepsGoalHistory` → `trackerRepository.list({type:'steps'})` /
  `eventRepository.listByTracker` (no `convex/` import). Pure projection in
  `domains/health/stepsGoalHistory.ts` (goal changes = stored `monthlyGoals` month+value+
  `updatedAt`; steps = raw `trackerType:'steps'` values in `occurredAt` order; goal drawn as a
  step function, no interpolation).
- View: combined goal-vs-steps SVG chart (`role="img"` + summary) + goal-changes ARIA table
  (month + goal + set date, matches stored entries exactly); honest empty states. Reusables
  `text`/`card`/`separator` copies under `views/steps-goal-history/ui/`.
- 15 `health.goal_history_*` keys in `i18n/es.ts` + `en.ts`; a11y record in `10-a11y-checklist.md`.
- Gates: tsc 0, lint 0 errors/2 pre-existing warnings, vitest 16 baseline failures (no new),
  axe 0 violations on `/health/goal-history` (cupcake+modern) and all 7 guarded routes (both
  themes). Caveat: the axe/MCP check ran against the EMPTY "no steps tracker configured" state
  — the dev test and the reachable GitHub account own no steps tracker (the seeded one belongs
  to a different dev user); the with-data chart is unit- + code-verified, not axe-exercised.
