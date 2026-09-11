# Task 04 — `useTheme()` → `className` migration: fitness (workouts + routines + activity shell)

## Scope

- Migrate the 8 workouts + 4 routines `useTheme()` consumers (`WorkoutsScreen`, `ExerciseForm`,
  `DayCard`, `DayStripDatePicker`, `DayPlannerModal`, `SetRow`, `WorkoutsCard`,
  `WorkoutDetailModal`, `RoutinesScreen`, `RoutineRail`, `ExerciseRow`, `CreateRoutineModal`) plus
  the activity shell (`domains/activity/screens/WorkoutsRoutinesScreen.tsx`, currently a plain
  unthemed container) to `className` on the task-02 var bridge.
- Leaf cells are snap-stride-sensitive custom components (`DayCard.tsx:142-179` bespoke
  54×58 pressable card; `SetRow.tsx` Georgia overlays; `DayStripDatePicker.tsx:203`): migrate
  styling only, preserving exact geometry, snap points and gesture behaviour.
- Raw-`Text` font stacks (`DayCard.tsx:166-179`, `SetRow.tsx:119,152` hard-coded Georgia) map to
  theme fonts via the bridge; type scale follows `Typography.tsx:21-61`.

## Acceptance criteria

- Pixel-equivalent rendering in both themes on `/workouts`, including the day strip, planner
  modal and routine rail; swipe/pager behaviour unchanged.
- Axe zero violations on `/workouts`; full suite green vs `critical-bugfixes-status.md` baseline.
- No geometry or snap-stride regressions (MCP scroll/snap walk on the day strip before/after).
- `aria-selected`/roving-tabindex/inert-pane behaviour of the workouts tab family
  (`?tab=routines` URL state per ADR 0001) unchanged.

## Must not contradict

- ADR (Mode 1; no typography/card/pressable consolidation — `ui-components.md` §4 fitness note
  explicitly warns the custom cells are rework-sensitive).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` Batches 1–2 (workouts tab semantics, D1 calendar grid roles
  in `DayStripDatePicker`/`DayCard`).
- `theming.md` §4 (fitness: light coupling — changes must flow through shared primitives, no
  domain-level token inventions).

## Done means

Done means fitness renders identically from `className` on both themes with a green gate, so
task **05** is unblocked (no shared in-flight styling work remains outside health).
