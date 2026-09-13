# Task 09 — a11y checklist (combined health trend dashboard)

Completed copy of `a11y-checklist-template.md` for the web-exclusive health trends view.
Bar: WCAG 2.1 AA, **zero axe violations** on the new route in **both** themes.

## View record

- Task: 09 — web-exclusive combined health trend dashboard (steps, weight, calories,
  measurements, injections) projected from `health_events`
- Route(s): `/health/trends` (web-only; expo-router file `app/health/trends.tsx`, no tab/nav
  entry added — `BottomNav` items untouched; same pattern as task 08's `/workouts/timeseries`)
- Reusables primitives copied: `text` (`@rn-primitives/slot`), `card` (none beyond `text`),
  `separator` (`@rn-primitives/separator`, vendored but currently unused — only `card`+`text`
  are imported by the view)
- Peer pin used: `@rn-primitives/slot@1.5.2` + `@rn-primitives/separator@1.5.2` (already in
  `package.json` from tasks 07/08; no new package installed for this view)
- Copied-code location: `domains/health/views/health-trends/ui/` (never `shared/ui`; no
  existing screen or primitive touched). Shared `cn` helper at `lib/utils.ts` (task 07).
  The custom SVG chart lives at `domains/health/views/health-trends/TrendChart.tsx`; the
  pure event projection at `domains/health/trends.ts`; the local-first read at
  `domains/health/hooks/useHealthTrends.ts`.
- Date / commit: 2026-09-13 / see the task-09 commit on `ui-unification/overnight-2026-09-13`

## Copy protocol (from task 06)

- [x] Reusables stays copy-paste: `react-native-reusables` was **not** added as a dependency.
  This view reuses the task-07/08 peer set (`clsx`, `tailwind-merge`,
  `class-variance-authority`, `@rn-primitives/slot`, `@rn-primitives/separator`); no new
  package was installed (`package.json` untouched).
- [x] No Reusables `:root` / `.dark:root` block or `@theme` token declaration was pasted into
  `global.css`; tokens still come from `ThemeProvider` + the task-02 `@theme inline` bridge
  (`global.css` untouched).
- [x] Every shadcn semantic class in the copy was remapped to a bridged token per the task-06
  mapping table (identical to tasks 07/08): `text-foreground`→`text-text`,
  `text-muted-foreground`→`text-subtext`, `bg-muted`→`bg-surface-container-low`;
  `bg-card`, `border-border` keep the same names. Non-interactive components, so `ring-*` /
  `dark:` focus classes were dropped as in 07/08.
- [x] No overlay primitive (dialog/select/popover/dropdown/tooltip) copied, so no `PortalHost`
  mount is required and no `aria-*`/role wiring was rewritten.

## Axe (both themes; filed output)

- [x] `node scripts/axe-check.mjs /health/trends modern` → exit 0 (0 violations, 19 passes)
- [x] `node scripts/axe-check.mjs /health/trends cupcake` → exit 0 (0 violations, 19 passes,
  run last)

Caveat (same class as tasks C/D): the dev test account renders this route's EMPTY state —
a live-DOM probe (cupcake, 2026-09-13) shows all five sections reading "Este tipo de registro
no está configurado.", with zero `svg[role="img"]` and zero `role="table"` nodes — so the
PASS is vacuous for the with-data charts/table. The with-data projection is covered by unit
tests (`domains/health/trends.test.ts`: per-tracker series, unit-scoped measurement series,
injection parsing, BP payload units, malformed-sample drops, empty input). The chart
`role="img"` + summary wiring and the injections-table roles are code-verified in
`TrendChart.tsx` / `HealthTrendsView.tsx` but were NOT axe-exercised with data: the dev test
account owns no health trackers (the seeded 32/34 April-2026 events in DATA_INVENTORY §4/§6.6
belong to a different dev user). The scrollable-region-focusable path IS covered on this
route: the probe confirms the scroll container (same RNW class Task A flagged:
`r-WebkitOverflowScrolling-150rngu`) now carries `tabindex="0"` via the task-14 `Screen`
fix — and this view needed no workaround (it already uses `<Screen scrollable>`).

## Checklist

- [x] Shell identity (C4): per-route `<title>` (`Tendencias de salud · recuerdos` via
  `routeTitles.ts` + `RouteTitle`, verified live), `lang="es"` (global),
  `main`/`navigation`/`banner` landmarks (`Screen` + nav + `Header`), skip link, exactly one
  `h1` (`Text variant="h1"`, verified live). The five tracker sections are `h2`, each
  measurement card title is `h3` (CardTitle `aria-level={3}`).
- [x] Controls (C2/C3): this view is read-only — no interactive controls. The `tabindex="0"`
  on the scroll container comes from the shared `Screen` fix (keyboard-reachable overflowing
  region per WCAG 2.1.1, axe `scrollable-region-focusable` exception), not a role-less
  `div[tabindex]` control; axe passes with it in both themes.
- [ ] Selection state (B4): N/A — no tabs/toggles/selection controls in the view.
- [x] Focus (B5): route entry moves focus to the `main` container via `Screen`'s
  `useFocusOnRouteChange`; no modal, no async error surface added.
- [x] Data views (D1/D2): each curve is an SVG with `role="img"` and a per-series summary
  accessible name (`health.trends_chart_summary`, e.g. min/max/unit/date-range); the
  injections history renders a static ARIA table — `role="table"` with `aria-label`,
  `rowgroup`/`row`/`columnheader`/`rowheader`/`cell`. Arrow-key roving is N/A: both are
  read-only data (no interactive cells). Curves are generated point-for-point from stored
  event values with no smoothing, sampling, interpolation, or cross-unit aggregation
  (`buildHealthTrends` sorts by `occurredAt`; measurement fields keep their own unit);
  the seeded-steps / thin-outside-April caveat is rendered verbatim in the header
  (`health.trends_caveat`, DATA_INVENTORY §4 + §6.6 honesty — no interpolation).
  Empty tracker types get honest empty states (`trends_empty_named` vs `trends_not_configured`
  by configured-trackers set). Live-probe note: charts/table render only with data, which the
  dev test account lacks — see Axe caveat.
- [ ] Pointer parity (D3): N/A — no drag/hover-only interaction.
- [x] Contrast (C1): reuses existing bridged tokens only (`text-text`/`text-subtext` on
  `bg-card`/`bg-background`/`bg-surface-container-low`, all covered surfaces). Chart strokes
  use existing `colors.primary` / `colors.success` / `colors.accent` theme tokens for
  graphical content (not text); no new colour pair was introduced, so no new
  `themes.contrast.test.ts` case was needed. Axe contrast checks pass in both themes.
- [x] i18n: all 27 `health.trends_*` key sets identical in `i18n/es.ts` + `i18n/en.ts`
  (verified by key-set diff); no hardcoded user-facing copy.
- [x] Local-first: reads go `route → HealthTrendsView → useHealthTrends →
  trackerRepository.list / eventRepository.listByTracker → SQLite`; no `convex/` import in
  the new code; the view renders its empty/loaded state without waiting for
  auth/network/sync.

## Evidence

- Axe output (modern): `Axe WCAG 2.1 A/AA — 0 violation(s), 19 pass(es) — Result: PASS`
- Axe output (cupcake): `Axe WCAG 2.1 A/AA — 0 violation(s), 19 pass(es) — Result: PASS`
- Live-DOM probe (2026-09-13, cupcake, dev test account, EMPTY state): title
  `Tendencias de salud · recuerdos`, one `h1`, five `h2` sections each with the
  not-configured empty state, `imgs: []`, `tables: []`, scroll container `tabindex: ["0"]`.
- Gate results (`tsc` / `lint` / `vitest` vs `critical-bugfixes-status.md`), run 2026-09-13:
  `npx tsc --noEmit` 0 errors; eslint on all touched files 0 errors / 1 pre-existing
  `routeTitles.ts` `ReadonlyArray` style warning (not introduced by this task);
  `npx vitest run` 16 failed / 1814 passed — the 16 failures are item-for-item the
  pre-existing baseline list across the same 11 files (transactionTime 1, postWriteReloads 2,
  transactionInvalidationScopes 2, useFinanceScreenData 1, useTransactions 2, LoanDetailScreen
  1, HomeScreen 1, DayStripDatePicker 1, syncLogs.schema 2, syncIdMap 1, Skeleton 2), zero new
  failures. New unit coverage: `domains/health/trends.test.ts` (7 tests) + the
  `/health/trends` route-title case in `routeTitles.test.ts` (all passing).
- Screenshot / MCP spot-check notes: not taken — MCP browser was not driven (the dump used an
  isolated headless Chromium + the axe script's saved-session pattern, leaving the single MCP
  profile untouched). MCP profile theme was never changed by this task (no successful MCP
  navigation occurred), so no Cupcake restore was needed.
