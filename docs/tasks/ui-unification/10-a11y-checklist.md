# Task 10 — a11y checklist (steps goal-over-time view)

Completed copy of `a11y-checklist-template.md` for the web-exclusive steps goal-history view.
Bar: WCAG 2.1 AA, **zero axe violations** on the new route in **both** themes.

## View record

- Task: 10 — web-exclusive steps goal-over-time: the steps tracker's `monthlyGoals` history
  (goal changes with `updatedAt`) charted against actual steps from `health_events`
  (`trackerType: 'steps'`), read through the health repository read path. No new goal model.
- Route(s): `/health/goal-history` (web-only; expo-router file `app/health/goal-history.tsx`,
  no tab/nav entry added — `GlobalTabBar` and the health nav items are untouched; same pattern
  as task 09's `/health/trends`, task 08's `/workouts/timeseries`, task 07's `/finance/summary`)
- Reusables primitives copied: `text` (`@rn-primitives/slot`), `card` (none beyond `text`),
  `separator` (`@rn-primitives/separator`)
- Peer pin used: `@rn-primitives/slot@1.5.2` + `@rn-primitives/separator@1.5.2` (already in
  `package.json` from tasks 07/08/09; no new package installed for this view — `clsx`,
  `tailwind-merge`, `class-variance-authority` already present)
- Copied-code location: `domains/health/views/steps-goal-history/ui/` (never `shared/ui`; no
  existing screen or primitive touched). Shared `cn` helper at `lib/utils.ts` (task 07). The
  combined goal-vs-steps SVG chart lives at `domains/health/views/steps-goal-history/
  GoalHistoryChart.tsx`; the pure projection at `domains/health/stepsGoalHistory.ts`; the
  local-first read at `domains/health/hooks/useStepsGoalHistory.ts`.
- Date / commit: 2026-09-13 / see the task-10 commit on `ui-unification/tasks-10-12`

## Copy protocol (from task 06)

- [x] Reusables stays copy-paste: `react-native-reusables` was **not** added as a dependency.
  This view reuses the task-07/08/09 peer set (`clsx`, `tailwind-merge`,
  `class-variance-authority`, `@rn-primitives/slot`, `@rn-primitives/separator`); no new
  package was installed (`package.json` untouched).
- [x] No Reusables `:root` / `.dark:root` block or `@theme` token declaration was pasted into
  `global.css`; tokens still come from `ThemeProvider` + the task-02 `@theme inline` bridge
  (`global.css` untouched).
- [x] Every shadcn semantic class in the copy was remapped to a bridged token per the task-06
  mapping table (identical to tasks 07/08/09): `text-foreground`→`text-text`,
  `text-muted-foreground`→`text-subtext`, `bg-muted`→`bg-surface-container-low`,
  `bg-card`, `border-border` keep the same names. Non-interactive components, so `ring-*` /
  `dark:` focus classes were dropped as in 07/08/09.
- [x] No overlay primitive (dialog/select/popover/dropdown/tooltip) copied, so no `PortalHost`
  mount is required and no `aria-*`/role wiring was rewritten.

## Axe (both themes; filed output)

- [x] `node scripts/axe-check.mjs /health/goal-history cupcake` → exit 0 (0 violations, 18 passes)
- [x] `node scripts/axe-check.mjs /health/goal-history modern` → exit 0 (0 violations, 18 passes)

Caveat (same class as tasks 07/08/09): the axe script's dev test account (`e2e-dev@…`) renders
this route's EMPTY state — a live-DOM probe (cupcake, 2026-09-13) shows the "No tienes un
registro de pasos configurado." empty card, with zero `svg[role="img"]` and zero `role="table"`
nodes. So the PASS is vacuous for the with-data chart/table: the with-data projection is
covered by unit tests (`domains/health/stepsGoalHistory.test.ts`: exact goal changes month +
value + `updatedAt` in `updatedAt` order, raw step values in `occurredAt` order, malformed /
non-steps drops, legacy default-goal fallback) and the chart `role="img"` + summary plus the
goal-changes ARIA-table roles are code-verified in `GoalHistoryChart.tsx` /
`StepsGoalHistoryView.tsx` but were NOT axe-exercised with data. The seeded steps tracker
(`monthlyGoals` 2026-05/2026-06, DATA_INVENTORY §4/§6.4) belongs to a different dev user that
the available logins (dev test account and the cached GitHub OAuth) do not resolve to.

## Checklist

- [x] Shell identity (C4): per-route `<title>` (`Historial de metas de pasos · recuerdos` via
  `routeTitles.ts` + `RouteTitle`, verified live on the MCP browser), `lang="es"` (global),
  `main`/`navigation`/`banner` landmarks (`Screen` + `GlobalTabBar` + `Header`), skip link,
  exactly one `h1` (`Text variant="h1"`). The chart and goal sections are `h2`.
- [x] Controls (C2/C3): this view is read-only — no interactive controls, no role-less
  `div[tabindex]`, no icon-only buttons, no progressbars. The `tabindex="0"` on the scroll
  container comes from the shared `Screen` fix (task 14), not a control.
- [ ] Selection state (B4): N/A — no tabs/toggles/selection controls in the view.
- [x] Focus (B5): route entry moves focus to the `main` container via `Screen`'s
  `useFocusOnRouteChange`; no modal, no async error surface added.
- [x] Data views (D1/D2): the combined chart is an SVG with `role="img"` and a summary
  accessible name (`health.goal_history_chart_summary` — step sample count + min/max, goal
  change count + min/max, date range). The goal history also renders a static ARIA table —
  `role="table"` with `aria-label`, `rowgroup`/`row`/`columnheader`/`rowheader`/`cell` — whose
  rows match the stored `monthlyGoals` entries exactly (month key + goal value + `updatedAt`
  date). Arrow-key roving is N/A: both are read-only data (no interactive cells). The goal is
  drawn as a step function (each value held from its `updatedAt` until the next change, default
  goal as the pre-first-change baseline) and the steps as their raw values in `occurredAt`
  order — no smoothing, sampling, interpolation, or cross-unit aggregation
  (`buildStepsGoalHistory`). The seeded-steps / thin-outside-April honesty caveat is rendered
  verbatim in the header (`health.goal_history_caveat`, DATA_INVENTORY §4 + §6.4).
- [ ] Pointer parity (D3): N/A — no drag/hover-only interaction.
- [x] Contrast (C1): reuses existing bridged tokens only (`text-text`/`text-subtext` on
  `bg-card`/`bg-background`/`bg-surface-container-low`, all covered surfaces). Chart strokes
  use existing `colors.primary` (steps) and `colors.accent` (goal) theme tokens for graphical
  content (not text); no new colour pair was introduced, so no new `themes.contrast.test.ts`
  case was needed. Axe contrast checks pass in both themes.
- [x] i18n: all 15 `health.goal_history_*` keys present and identical in `i18n/es.ts` +
  `i18n/en.ts` (verified by key-set diff); the reused `health.steps_unit_label` and
  `common.value_not_available` already exist; no hardcoded user-facing copy.
- [x] Local-first: reads go `route → StepsGoalHistoryView → useStepsGoalHistory →
  trackerRepository.list({type:'steps'}) / eventRepository.listByTracker → SQLite`; the hook
  and the projection import no `convex/` (repositories do not import `convex/`); the view
  renders its empty/loaded state without waiting for auth/network/sync.

## Evidence

- Axe output (cupcake): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) — Result: PASS`
- Axe output (modern): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) — Result: PASS`
- Guarded-route axe re-scan (both themes, 2026-09-13): `/` 20, `/finance` 23, `/workouts` 23,
  `/health` 23, `/settings/user` 25, `/finance/budget` 23, `/finance/recurrentes` 19 passes —
  all 0 violations (the 7 guarded routes stay at zero, both themes).
- Live-DOM / MCP probe (2026-09-13, cupcake, authenticated MCP browser, EMPTY state): title
  `Historial de metas de pasos · recuerdos`, one `h1`, the "No tienes un registro de pasos
  configurado." empty card. The two reachable accounts (dev test login and the cached GitHub
  OAuth) both render this empty state — the seeded steps tracker belongs to a different dev
  user — so the with-data chart could not be exercised through an available login.
- Gate results (`tsc` / `lint` / `vitest` vs `critical-bugfixes-status.md`), run 2026-09-13:
  `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors / 2 pre-existing `import/no-duplicates`
  warnings in `app/_layout.tsx` + domain-boundary check clean; `npm test` 16 failed / 1819
  passed — the 16 failures are item-for-item the pre-existing baseline list across the same
  11 files (transactionTime 1, postWriteReloads 2, transactionInvalidationScopes 2,
  useFinanceScreenData 1, useTransactions 2, LoanDetailScreen 1, HomeScreen 1,
  DayStripDatePicker 1, syncLogs.schema 2, syncIdMap 1, Skeleton 2), zero new failures. New
  unit coverage: `domains/health/stepsGoalHistory.test.ts` (5 tests) + the
  `/health/goal-history` route-title case in `routeTitles.test.ts` (all passing).
- Screenshot / MCP spot-check notes: authenticated MCP browser at `/health/goal-history`
  rendered the empty "no steps tracker configured" state in Cupcake (screenshot captured);
  the route title and single `h1` are correct. MCP browser left on Cupcake (theme was already
  `cupcake`; no theme change occurred, so no restore was needed).
