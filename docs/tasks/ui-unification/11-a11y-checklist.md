# Task 11 — a11y checklist (plan-vs-actual year heatmap)

Completed copy of `a11y-checklist-template.md` for the web-exclusive plan-vs-actual heatmap.
Bar: WCAG 2.1 AA, **zero axe violations** on the new route in **both** themes.

## View record

- Task: 11 — web-exclusive plan-vs-actual year heatmap: planned days
  (`fitness_calendar_assignments` from `routineRepository.list`) rendered against actual
  session days (`fitness_workout_logs` via `workoutRepository.getVolumeForRange`), read
  through the fitness repository read path. No new model; the two streams overlap honestly —
  planned-but-not-done and done-but-not-planned days are both shown, uncovered days are
  VISIBLY EMPTY, and no value is interpolated or smoothed.
- Route(s): `/workouts/plan-vs-actual` (web-only; expo-router file
  `app/workouts/plan-vs-actual.tsx`, no tab/nav entry added — `GlobalTabBar` and the workouts
  nav items are untouched; same pattern as task 10's `/health/goal-history`, task 09's
  `/health/trends`, task 08's `/workouts/timeseries`)
- Reusables primitives copied: `text` (`@rn-primitives/slot`), `card` (none beyond `text`),
  `separator` (`@rn-primitives/separator`)
- Peer pin used: `@rn-primitives/slot@1.5.2` + `@rn-primitives/separator@1.5.2` (already in
  `package.json` from tasks 07/08/09/10; no new package installed for this view — `clsx`,
  `tailwind-merge`, `class-variance-authority` already present)
- Copied-code location: `domains/workouts/views/plan-vs-actual/ui/` (never `shared/ui`; no
  existing screen or primitive touched) — the three `ui/` primitives are copies of task 10's
  `domains/health/views/steps-goal-history/ui/`. The heatmap lives at
  `domains/workouts/views/plan-vs-actual/PlanVsActualHeatmap.tsx`; the view at
  `PlanVsActualView.tsx`; the pure projection at `domains/workouts/planVsActual.ts`; the
  local-first read at `domains/workouts/hooks/usePlanVsActualHeatmap.ts` (exported from
  `domains/workouts/hooks/index.ts`).
- Date / commit: 2026-09-13 / see the task-11 commit on `ui-unification/tasks-10-12`

## Copy protocol (from task 06)

- [x] Reusables stays copy-paste: `react-native-reusables` was **not** added as a dependency.
  This view reuses the task-07/08/09/10 peer set (`clsx`, `tailwind-merge`,
  `class-variance-authority`, `@rn-primitives/slot`, `@rn-primitives/separator`); no new
  package was installed (`package.json` untouched).
- [x] No Reusables `:root` / `.dark:root` block or `@theme` token declaration was pasted into
  `global.css`; tokens still come from `ThemeProvider` + the task-02 `@theme inline` bridge
  (`global.css` untouched).
- [x] Every shadcn semantic class in the copy was remapped to a bridged token per the task-06
  mapping table (identical to tasks 07/08/09/10): `text-foreground`→`text-text`,
  `text-muted-foreground`→`text-subtext`, `bg-muted`→`bg-surface-container-low`, `bg-card`,
  `border-border` keep the same names. Non-interactive components, so `ring-*` / `dark:` focus
  classes were dropped as in 07/08/09/10. Heatmap cell fills use existing bridged tokens only:
  `bg-accent` (planned), `bg-primary` (actual), `bg-success` (both),
  `bg-surface-container-low` (empty) — no hard-coded colours.
- [x] No overlay primitive (dialog/select/popover/dropdown/tooltip) copied, so no `PortalHost`
  mount is required and no `aria-*`/role wiring was rewritten.

## Axe (both themes; filed output)

- [x] `node scripts/axe-check.mjs /workouts/plan-vs-actual cupcake` → exit 0 (0 violations,
  18 passes) — dev-test account, EMPTY state.
- [x] `node scripts/axe-check.mjs /workouts/plan-vs-actual modern` → exit 0 (0 violations,
  18 passes) — dev-test account, EMPTY state.
- [x] WITH DATA: `AXE_AUTH_FILE=/tmp/opencode/mcp-auth.json node scripts/axe-check.mjs
  /workouts/plan-vs-actual cupcake` → exit 0 (0 violations, 23 passes) and the same under
  `modern` (23 passes) — the exported MCP browser session carried a real-data user (518 grid
  cells, months Mar 2025 → Jul 2026, stats "Días planificados: 17 · Entrenados: 5 · Ambos: 5",
  5-row actual-activity table).

Caveat (real-vs-empty, same class as tasks 07/08/09/10): the axe script's default dev test
account (`e2e-dev@recuerdos.local`) has NO fitness data, so its scan exercises the empty state
("Todavía no hay días planificados ni sesiones registradas."). The with-data DOM was exercised
against the exported real-data MCP session (23 passes, both themes) and is further covered by
unit tests (`domains/workouts/planVsActual.test.ts`, 6 tests). A later re-probe of the MCP
session showed it had lost its synced fitness data (empty pulls in the sync log; pre-existing
`/workouts/timeseries` empty for the same account) — a dev-session/sync flake affecting all
fitness views equally, not a defect in this view.

## Checklist

- [x] Shell identity (C4): per-route `<title>` (`Planificación frente a lo entrenado ·
  recuerdos` via `routeTitles.ts` + `RouteTitle`), `lang="es"` (global),
  `main`/`navigation`/`banner` landmarks (`Screen` + `GlobalTabBar` + `Header`), skip link,
  exactly one `h1` (`Text variant="h1"`).
- [x] Controls (C2/C3): the view's only interactive elements are the heatmap cells, each
  `role="cell"` with a full accessible name (date + state + routine/volume); no role-less
  `div[tabindex]`, no icon-only buttons, no progressbars.
- [x] Selection state (B4): N/A — no tabs/toggles/selection controls; cell state is
  communicated by accessible name (never colour alone — the legend is also labelled text).
- [x] Focus (B5): route entry moves focus to the `main` container via `Screen`'s
  `useFocusOnRouteChange`; the heatmap uses roving `tabIndex` (one `tabIndex="0"` cell, the
  rest `-1`) so a single tab stop enters the grid.
- [x] Data views (D1/D2): the heatmap is a D1 grid — `role="grid"` + `aria-label`, a header
  `row` with a `columnheader` corner + 31 day-number `columnheader`s, one `role="row"` per
  month with a `rowheader` month label, and one `role="cell"` per day. `role="cell"` (not
  `gridcell`) is used because RN 0.86's `Role` union types `cell` (ARIA 1.2 canonical name of
  `gridcell`, which axe accepts). Cells carry named `aria-label`s and arrow-key navigation —
  ArrowLeft/Right (day), ArrowUp/Down (month at the same day), Home/End (first/last day of the
  month) — via the in-house web DOM `keydown` listener pattern (RNW exposes no RN keyboard
  events on web), addressing cells by `id=pvac-cell-<dayKey>`. The actual-activity list is a
  static ARIA `table` (`rowgroup`/`row`/`columnheader`/`rowheader`/`cell`) matching the actual
  sessions exactly (date + volume). The planned-vs-actual overlap is rendered honestly: both
  streams are shown, uncovered days stay VISIBLY EMPTY, and `buildPlanVsActualHeatmap` does no
  smoothing, sampling, or interpolation.
- [ ] Pointer parity (D3): N/A — no drag/hover-only interaction.
- [x] Contrast (C1): reuses existing bridged tokens only; cell fills are
  `bg-accent`/`bg-primary`/`bg-success`/`bg-surface-container-low` (graphical content, not
  text). No new text/boundary pair was introduced, so no new `themes.contrast.test.ts` case was
  needed; axe contrast checks pass in both themes.
- [x] i18n: all 23 `workouts.plan_vs_actual_*` keys present and identical in `i18n/es.ts` +
  `i18n/en.ts` (66 keys in the `workouts` namespace each; verified by key-set diff); no
  hardcoded user-facing copy.
- [x] Local-first: reads go `route → PlanVsActualView → usePlanVsActualHeatmap →
  routineRepository.list + workoutRepository.getAssignmentsForRange / getVolumeForRange →
  SQLite`; the hook and the projection import no `convex/` (repositories do not import
  `convex/`); the view renders its empty/loaded state without waiting for auth/network/sync.

## Evidence

- Axe output (cupcake, dev-test / EMPTY): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) —
  Result: PASS`
- Axe output (modern, dev-test / EMPTY): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) —
  Result: PASS`
- Axe output (cupcake, WITH DATA via exported MCP session): `Axe WCAG 2.1 A/AA —
  0 violation(s), 23 pass(es) — Result: PASS`; same under `modern` (23 passes).
- Guarded-route axe re-scan (both themes, 2026-09-13, tied to the final commit): `/` 20
  passes, `/finance` 23, `/workouts` 23, `/health` 23, `/settings/user` 25, `/finance/budget`
  23, `/finance/recurrentes` 19 — all 0 violations in both themes (the 7 guarded routes stay
  at zero). Bonus re-check of task 10's `/health/goal-history`: 0 violations both themes.
- Live-DOM / MCP probe (2026-09-13, cupcake, authenticated MCP browser, WITH DATA before the
  sync flake): 518 `role="cell"` nodes, 17 month `row`s (Mar 2025 → Jul 2026), stats line
  "Días planificados: 17 · Entrenados: 5 · Ambos: 5", and a 5-row actual-activity table —
  consistent with DATA_INVENTORY §6.5. A later re-probe (same profile) rendered the EMPTY
  state because the MCP session had lost its synced fitness data (sync log: empty pull pages;
  pre-existing `/workouts/timeseries` empty for the same account) — a dev-session flake, not a
  defect in this view.
- Gate results (`tsc` / `lint` / `vitest` vs `critical-bugfixes-status.md`), run 2026-09-13:
  `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors / 2 pre-existing `import/no-duplicates`
  warnings in `app/_layout.tsx` + domain-boundary check clean;   `npm test` 16 failed / 1825
  passed (1841 total) — the 16 failures are item-for-item the pre-existing baseline list
  (11 files), zero new failures. New unit coverage: `domains/workouts/planVsActual.test.ts`
  (6 tests) + the `/workouts/plan-vs-actual` route-title case in `routeTitles.test.ts` (all
  passing).
- Flake observation (out of scope, flagged not fixed): `convex/tests/finance.loans.test.ts`
  (the "self-chains via scheduler.runAfter …" test, `expect(notifs).toHaveLength(6)` at
  :423) failed intermittently during this session's verification — 1 of 3 isolated runs, and
  the same failure reproduces at the PARENT commit `c9e86b96` (i.e. without any task-11
  change), so it is pre-existing and not caused by this commit. Both full-suite runs tied to
  the final commit reproduced the 16/11 baseline exactly (the flake did not fire in them).
  Task 11 touches only `app/workouts/plan-vs-actual.tsx`, `domains/workouts/*`,
  `i18n/{es,en}.ts`, and `shared/ui/components/routeTitles.*` — none of which that convex
  finance test imports. Flagged per scope discipline; a fix would need its own task
  (suspected race in `finishAllScheduledFunctions` draining the self-chained continuation).
- MCP browser left on Cupcake (theme was already `cupcake`; no theme change occurred, so no
  restore was needed).
