# Task 05 — `useTheme()` → `className` migration: health

## Scope

- Migrate the 7 health `useTheme()` consumers (`HealthDashboardScreen`,
  `HealthDashboardSection`, `HealthQuickActionsCard`, `HealthActionPickerModal`, `EntryEditModal`,
  `InjectionDayEditor`, `InjectionCycleCard`) to `className` on the task-02 var bridge.
- Includes the dashboard chart/progress literals (`HealthDashboardSection.tsx:141-142,145-266,300-304`
  teal family `#5BB8AD`/`#4CB3A7`/`#B9E3DD`): per `theming.md` §5 Option D these are **data
  colours** — move them to named chart data tokens (stable across themes), not `ThemeColors`,
  and do not redesign the chart.
  - **Obsolete** (per `0cae3192`, `arch(batch-1/T-C)`): those teal literals were already
    replaced by `colors.success`/`colors.successSoft`; there is nothing to tokenise. They
    are kept as the documented `useTheme`/SVG chart fills remainder (task 04 pattern).
- Styling only: the editor flows (`EntryEditModal` raw inputs) and the action picker keep their
  component structure (`ui-components.md` §3.1/§3.5 consolidation stays out of scope).

## Acceptance criteria

- Pixel-equivalent rendering in both themes on `/health` (dashboard, history, settings tabs).
- Axe zero violations on `/health`; full suite green vs `critical-bugfixes-status.md` baseline.
- Chart keeps `role="img"` + text alternative (D2, `NAVIGATION_ACCESSIBILITY_PLAN.md`); no
  contrast regression on chart/progress fills in either theme.
- Health `?tab=` URL state (Resumen/Historial/Configuración) and focus behaviour unchanged.

## Must not contradict

- ADR (Mode 1; input/modal consolidation explicitly out of scope).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` Batches 1–2 + D2 (chart alternatives in
  `HealthDashboardSection.tsx:77-147`).
- `theming.md` §3.1 (chart literals) and §5 Option D (data vs chrome palette split).

## Done means

Done means every domain renders from `className` on the stable engine with a green gate, so
task **06** (and the view tasks 07–12, which assume the hardened bridge) can build new
web-exclusive views without touching migration work.

## Outcome (executed on `ui-unification/overnight-2026-09-13`, 2026-09-13)

Migrated the 7 health `useTheme()` consumers. Colors now ride the task-02 var bridge via
`className`; `useTheme` remains only for genuine JS-prop remainders, each commented inline:

- `InjectionCycleCard` — **drops `useTheme()` entirely**: day-pill tone/border/text moved to
  conditional bridged classes (`bg-action-edit`/`bg-background`/`bg-danger-soft`/`bg-success-soft`,
  `border-primary`/`border-danger`/`border-success`/`border-border`, `Caption color=…`);
  `rounded-xl` replaces `tokens.radius.xl`.
- `HealthActionPickerModal` — Pressable colors → `border-border bg-action-edit`; `useTheme`
  kept only for the lucide icon `color`.
- `HealthDashboardSection` — redundant `Card`/`StatCard` `backgroundColor`/`borderColor` removed
  (the primitives already render `bg-card border-border`); delta `Caption color="success"`;
  progress bar → `bg-success-soft`/`bg-success`. Remainders: SVG `stroke`/`fill` (chart
  `success`/`successSoft` data fills) and StatCard `progressColor`/`progressBackgroundColor`.
- `EntryEditModal` — `shared.label`/`shared.input`/`shared.cardSubtitle` and the local
  `fieldContainerStyle` color keys moved to className (`mt-2.5 mb-1 text-[13px] font-semibold
  text-text`, `rounded-[10px] border-border bg-card px-3 py-2.5 text-sm text-text`,
  `text-subtext`); border widths stay inline (numeric geometry, `CreateBudgetModal` convention).
  `useTheme` kept only for `placeholderTextColor`.
- `HealthDashboardScreen`, `HealthQuickActionsCard`, `InjectionDayEditor` — colors were already
  fully inside JS props (ActivityIndicator `color`, lucide `color` + `QuickActionCard.cardStyle`,
  `placeholderTextColor`), so these are documented remainders with no className change.

Findings (documented, not fixed): `domains/health/styles/health.styles.ts`
(`makeHealthSharedStyles`) is now unused (its only consumer was `EntryEditModal`) — left in
place, out of scope. The task-09 view files (`views/health-trends/HealthTrendsView.tsx`,
`TrendChart.tsx`) post-date this task's 7-consumer list and are not migrated here.

Gate (executed): `tsc --noEmit` 0 errors; `npm run lint` 0 errors (2 pre-existing
`app/_layout.tsx` warnings) + domain boundaries clean; `npm test` **16 failed / 1814 passed**
matching `critical-bugfixes-status.md` exactly; axe on `/health`, `/health?tab=history`,
`/health?tab=settings` × both themes (cupcake last) — **6/6 PASS, 0 violations** (22–26 passes).
Class-resolution probe (web, both themes): every newly-used bridged utility resolves to the same
`--color-*` value `ThemeProvider` injects — 0 mismatches (the one apparent `bg-background`
diff was `transparent` vs `rgba(0,0,0,0)`, i.e. equal). With-data pixel walk was not exercised:
the dev test account renders `/health` empty states (same limitation recorded for tasks
07/08/09 and 14).
