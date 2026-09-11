# Task 05 — `useTheme()` → `className` migration: health

## Scope

- Migrate the 7 health `useTheme()` consumers (`HealthDashboardScreen`,
  `HealthDashboardSection`, `HealthQuickActionsCard`, `HealthActionPickerModal`, `EntryEditModal`,
  `InjectionDayEditor`, `InjectionCycleCard`) to `className` on the task-02 var bridge.
- Includes the dashboard chart/progress literals (`HealthDashboardSection.tsx:141-142,145-266,300-304`
  teal family `#5BB8AD`/`#4CB3A7`/`#B9E3DD`): per `theming.md` §5 Option D these are **data
  colours** — move them to named chart data tokens (stable across themes), not `ThemeColors`,
  and do not redesign the chart.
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
