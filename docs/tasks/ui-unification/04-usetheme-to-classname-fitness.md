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

## Outcome (executed on `ui-unification/task-04-usetheme-to-classname-fitness`, 2026-09-12)

- Migrated all 12 fitness `useTheme()` consumers + the activity shell
  (`WorkoutsScreen`, `ExerciseForm`, `DayCard`, `DayStripDatePicker`, `DayPlannerModal`,
  `SetRow`, `WorkoutsCard`, `WorkoutDetailModal`, `RoutinesScreen`, `RoutineRail`,
  `ExerciseRow`, `CreateRoutineModal`, `WorkoutsRoutinesScreen`) to `className` on the
  task-02 var bridge. Branch base: `master` — task 03b was already merged to master
  (`a679abe6`) with a clean tree, so no cherry-pick was needed (the 03b cherry-pick
  pattern was checked first and found unnecessary).
- Bespoke cells preserved exactly: `DayCard` 54×58 geometry, `borderWidth` ladder,
  snap-stride (`CARD_STRIDE`/`snapToInterval` untouched in `DayStripDatePicker`),
  `SetRow` reanimated flash overlays, and the `V.*` victorian tokens (corner dots,
  `textMuted` ghost overlays) which are outside the CSS-var bridge stay JS styles with
  documented `useTheme remainder` comments (same convention as 03b).
- Raw `Text` `fontFamily: 'Georgia'` (DayCard day labels, SetRow ghost values) mapped to
  the bridge's `font-serif` (`--font-serif`: Georgia on iOS, default sans on Android —
  same cross-platform resolution as before); sizes stay inline (12/16).
- `WorkoutsScreen` and `RoutinesScreen` drop `useTheme()` entirely (no JS-color
  remainders); the other 10 keep it only for string-typed props (lucide `color`,
  `placeholderTextColor`, `Switch` track/thumb, reanimated `Animated.Text`).
- The "Ahorros" pillar-card contrast defect found while gating 03b was filed as
  **task 13** (`13-fix-finance-budget-contrast.md`, README entry: unordered/low priority).
