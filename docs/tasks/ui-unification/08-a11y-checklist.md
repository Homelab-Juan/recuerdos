# Task 08 — a11y checklist (per-workout HR/active-energy time series)

Completed copy of `a11y-checklist-template.md` for the web-exclusive workout time-series view.
Bar: WCAG 2.1 AA, **zero axe violations** on the new route in **both** themes.

## View record

- Task: 08 — web-exclusive per-workout HR + active-energy time series with cross-type comparison
- Route(s): `/workouts/timeseries` (web-only; not registered in `GlobalTabBar`, the workout nav
  items, or any native navigation entry)
- Reusables primitives copied: `text` (`@rn-primitives/slot`), `card` (none beyond `text`),
  `separator` (`@rn-primitives/separator`)
- Peer pin used: `@rn-primitives/slot@1.5.2` + `@rn-primitives/separator@1.5.2` (same peers task
  07 recorded; no new dependency installed for this view — `clsx`, `tailwind-merge`,
  `class-variance-authority` already present)
- Copied-code location: `domains/workouts/views/workout-timeseries/ui/` (never `shared/ui`; no
  existing screen or primitive touched). Shared `cn` helper at `lib/utils.ts` (created by task 07).
  The custom SVG chart lives at `domains/workouts/views/workout-timeseries/SeriesChart.tsx`; the
  pure sample projection at `domains/workouts/series.ts`.
- Date / commit: 2026-09-13 / see the task-08 commit on `ui-unification/overnight-2026-09-13`

## Copy protocol (from task 06)

- [x] Reusables stays copy-paste: `react-native-reusables` was **not** added as a dependency.
  This view reuses the task-07 peer set (`clsx`, `tailwind-merge`, `class-variance-authority`,
  `@rn-primitives/slot`, `@rn-primitives/separator`); no new package was installed.
- [x] No Reusables `:root` / `.dark:root` block or `@theme` token declaration was pasted into
  `global.css`; tokens still come from `ThemeProvider` + the task-02 `@theme inline` bridge.
- [x] Every shadcn semantic class in the copy was remapped to a bridged token per the task-06
  mapping table (identical to task 07): `text-foreground`→`text-text`,
  `text-muted-foreground`→`text-subtext`, `bg-muted`→`bg-surface-container-low`,
  `bg-secondary`→`bg-surface-container`, `bg-destructive`→`bg-danger`,
  `text-primary-foreground`→`text-on-primary`, `ring-*`/`dark:` focus classes removed (components
  are non-interactive). `bg-card`, `border-border` keep the same names.
- [x] No overlay primitive (dialog/select/popover/dropdown/tooltip) copied, so no `PortalHost`
  mount is required and no `aria-*`/role wiring was rewritten.

## Axe (both themes; filed output)

- [x] `node scripts/axe-check.mjs /workouts/timeseries modern` → exit 0 (0 violations, 18 passes)
- [x] `node scripts/axe-check.mjs /workouts/timeseries cupcake` → exit 0 (0 violations, 18 passes)

Re-verified 2026-09-13 with the hardened script (commit `1877d9aa`, DOM-stable
settle ≈4s, default flags) against the final task-08 commit `af66c23d` + the
`Screen` fix `e4e64c9f`. The overnight run's "21 passes" figure came from the
broken fixed-2500ms script; the corrected count is 18 passes, 0 violations in
both themes. Caveat: the dev test account renders this route's EMPTY state
("Todavía no hay entrenamientos con datos de series."), so the PASS is vacuous
for the overflow defect — the scrollable-region-focusable overflow path is
covered structurally (`Screen` `scrollable` branch now renders `tabindex="0"`
on the `ScrollView` DOM `div`, verified live on this route) and the with-data
proof remains Task A's evidence (which caught the violation pre-fix with real
data; see task 14 doc).

## Checklist

- [x] Shell identity (C4): per-route `<title>` (`Series temporales de entreno · recuerdos` via
  `routeTitles.ts` + `RouteTitle`), `lang="es"` (global), `main`/`navigation`/`banner` landmarks
  (`Screen` + `GlobalTabBar` + `Header`), skip link, exactly one `h1` (`Text variant="h1"`). The
  comparison section is `h2`, each workout card title is `h3`, each chart subsection is `h4`.
- [x] Controls (C2/C3): this view is read-only — no interactive controls, no role-less
  `div[tabindex]`, no icon-only buttons, no progressbars.
- [ ] Selection state (B4): N/A — no tabs/toggles/selection controls in the view.
- [x] Focus (B5): route entry moves focus to the `main` container via `Screen`'s
  `useFocusOnRouteChange`; no modal, no async error surface added.
- [x] Data views (D1/D2): the cross-type comparison renders a static ARIA table — `role="table"`
  with `aria-label`, `rowgroup`/`row`/`columnheader`/`rowheader`/`cell`, text content gives each
  header/cell its accessible name. Each HR/energy curve is an SVG with `role="img"` and a summary
  accessible name (`workouts.timeseries_hr_summary` / `_energy_summary`, e.g. "Frecuencia
  cardiaca: 58 muestras, de 90 a 144 lpm."). Arrow-key roving is N/A: both are read-only data
  (no interactive cells), matching WCAG for data tables/charts. Curves are generated point-for-
  point from the stored `healthKitData` samples with no smoothing or resampling; x is sample order
  and y is the raw value scaled to the series' own min/max. Cross-type comparison is the
  per-workout table sorted by activity type, so Yoga/Pilates/Fuerza/Juegos are comparable without
  introducing derived statistics (DATA_INVENTORY §7 honesty caveat rendered in the header).
- [ ] Pointer parity (D3): N/A — no drag/hover-only interaction.
- [x] Contrast (C1): reuses existing bridged tokens only (`text-text`/`text-subtext` on
  `bg-card`/`bg-background`/`bg-surface-container-low`, all covered card/background surfaces). The
  chart strokes use existing `colors.primary` / `colors.success` theme tokens for graphical
  content (not text); no new colour pair was introduced, so no new `themes.contrast.test.ts` case
  was needed. Axe contrast checks pass in both themes.
- [x] i18n: all strings added to `i18n/es.ts` + `i18n/en.ts` (`workouts.timeseries_*`); no
  hardcoded user-facing copy.
- [x] Local-first: reads go `route → WorkoutTimeSeriesView → useWorkoutTimeSeries →
  workoutRepository.listWorkouts → SQLite`; repositories import no `convex/`; the view renders its
  empty/loaded state without waiting for auth/network/sync.

## Evidence

- Axe output (modern): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) — Result: PASS`
- Axe output (cupcake): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) — Result: PASS`
- Re-verification (Task D, 2026-09-13, exits all 0, cupcake last): fixed script
  default flags, DOM-stable settle ≈4s per run, dev test account EMPTY state —
  see the Axe section caveat. Live-DOM probe confirms the route's scroll
  container (same RNW class Task A flagged: `r-WebkitOverflowScrolling-150rngu`)
  now carries `tabindex="0"`.
- Gate results (`tsc` / `lint` / `vitest` vs `critical-bugfixes-status.md`), re-run
  Task D 2026-09-13: `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors /
  2 pre-existing `app/_layout.tsx` warnings + domain-boundary check clean;
  `npx vitest run` 16 failed / 1814 passed — item-for-item the exact pre-existing
  baseline list (verified twice consecutively), zero new failures. New unit
  coverage: `domains/workouts/series.test.ts` (sample-for-sample
  projection, malformed-sample drops, empty curves, 5 tests passing) and the
  `/workouts/timeseries` route-title case (in `routeTitles.test.ts`, passing).
- Screenshot / MCP spot-check notes: authenticated MCP Chrome at `/workouts/timeseries` rendered
  all 7 imported Apple Watch workouts (Juegos de Fitness, 2× Pilates, 2× Fuerza Tradicional,
  2× Yoga) with per-workout HR and active-energy curves. HR/energy sample counts matched the
  stored source exactly (58/59, 53/54, 54/54, 43/43, 26/26, 20/21, 37/37) and the displayed
  avg/max HR and total energy matched `activeEnergyBurned`/`activeHeartRate` exactly
  (2313/1076/1157/893/411/320/1018 kJ). The AX tree showed one `h1`, one `main`, named `img`
  nodes with useful summaries, and a named `table` with rowgroup/columnheader/rowheader/cell.
  Session refresh: the saved Playwright session had a consumed refresh token (exit 2 on all
  guarded routes); it was refreshed by re-completing the cached GitHub OAuth in the live MCP
  browser and re-exporting its storage state to `playwright/.auth/user.json` (no auth/app/code
  change). MCP browser left on Cupcake.
