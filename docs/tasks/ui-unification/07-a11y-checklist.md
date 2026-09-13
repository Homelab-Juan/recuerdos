# Task 07 — a11y checklist (multi-month finance summary)

Completed copy of `a11y-checklist-template.md` for the first Reusables-based web-exclusive view.
Bar: WCAG 2.1 AA, **zero axe violations** on the new route in **both** themes.

## View record

- Task: 07 — web-exclusive multi-month finance summary
- Route(s): `/finance/summary` (web-only; not registered in `GlobalTabBar`, finance chips, or any
  native navigation entry)
- Reusables primitives copied: `text` (`@rn-primitives/slot`), `card` (none beyond `text`),
  `separator` (`@rn-primitives/separator`)
- Peer pin used: `@rn-primitives/slot@1.5.2` + `@rn-primitives/separator@1.5.2`
  (task 06 expected `1.4.0`; the registry line is now `1.5.2` — recorded change)
- Copied-code location: `domains/finance/views/monthly-summary/ui/` (never `shared/ui`; no
  existing screen or primitive touched). Shared `cn` helper at `lib/utils.ts`.
- Date / commit: 2026-09-13 / see the task-07 commit on `ui-unification/overnight-2026-09-13`

## Copy protocol (from task 06)

- [x] Reusables stays copy-paste: `react-native-reusables` was **not** added as a dependency.
  Only the pasted components' stated peers were installed: `clsx`, `tailwind-merge`,
  `class-variance-authority`, `@rn-primitives/slot`, `@rn-primitives/separator`. No
  `tailwindcss-animate`/`@rn-primitives/portal` (no overlay/animated component copied).
- [x] No Reusables `:root` / `.dark:root` block or `@theme` token declaration was pasted into
  `global.css`; tokens still come from `ThemeProvider` + the task-02 `@theme inline` bridge.
- [x] Every shadcn semantic class in the copy was remapped to a bridged token per the task-06
  mapping table: `text-foreground`→`text-text`, `card-foreground`→`text-text`,
  `text-muted-foreground`→`text-subtext`, `bg-muted`→`bg-surface-container-low`,
  `bg-secondary`→`bg-surface-container`, `bg-destructive`→`bg-danger`,
  `text-primary-foreground`→`text-on-primary`, `ring-*`/`dark:` focus classes removed (no
  bridged ring token; components are non-interactive). `bg-card`, `border-border`, `bg-primary`
  keep the same names.
- [x] No overlay primitive (dialog/select/popover/dropdown/tooltip) copied, so no `PortalHost`
  mount is required by this view and no `aria-*`/role wiring was rewritten.

## Axe (both themes; filed output)

- [x] `node scripts/axe-check.mjs /finance/summary modern` → exit 0 (0 violations, 18 passes)
- [x] `node scripts/axe-check.mjs /finance/summary cupcake` → exit 0 (0 violations, 18 passes)

Re-verified 2026-09-13 with the hardened script (commit `1877d9aa`, DOM-stable
settle ≈4s, default flags) against the final task-07 commit `37027419` + the
`Screen` fix `e4e64c9f`. The overnight run's "21 passes" figure came from the
broken fixed-2500ms script; the corrected count is 18 passes, 0 violations in
both themes. Caveat: the dev test account renders this route's EMPTY state
("Todavía no hay resúmenes mensuales."), so the PASS is vacuous for the
overflow defect — the scrollable-region-focusable overflow path is covered
structurally (`Screen` `scrollable` branch now renders `tabindex="0"` on the
`ScrollView` DOM `div`, verified live on this route) and the with-data proof
remains Task A's evidence (which caught the violation pre-fix with real data;
see task 14 doc).

## Checklist

- [x] Shell identity (C4): per-route `<title>` (`Resumen mensual · recuerdos` via
  `routeTitles.ts` + `RouteTitle`), `lang="es"` (global), `main`/`navigation`/`banner`
  landmarks (`Screen` + `GlobalTabBar` + `Header`), skip link, exactly one `h1`
  (`Text variant="h1"` → `role=heading aria-level=1`).
- [x] Controls (C2/C3): this view is read-only — no interactive controls, no role-less
  `div[tabindex]`, no icon-only buttons, no progressbars.
- [ ] Selection state (B4): N/A — no tabs/toggles/selection controls in the view.
- [x] Focus (B5): route entry moves focus to the `main` container via `Screen`'s
  `useFocusOnRouteChange`; no modal, no async error surface added.
- [x] Data views (D1/D2): the month comparison renders a static ARIA table — `role="table"`
  with `aria-label`, `rowgroup`/`row`/`columnheader`/`rowheader`/`cell`, text content gives each
  header/cell its accessible name. No chart. Arrow-key roving is N/A: the table is read-only
  data (no interactive cells); keyboard users read it linearly, matching WCAG for data tables.
- [ ] Pointer parity (D3): N/A — no drag/hover-only interaction.
- [x] Contrast (C1): reuses existing bridged tokens only (`text-text`/`text-subtext` on
  `bg-card`/`bg-background`/`bg-surface-container-low`, all of which resolve to already-covered
  card/background surfaces); no new colour pair was introduced, so no new
  `themes.contrast.test.ts` case was needed. Axe contrast checks pass in both themes.
- [x] i18n: all strings added to `i18n/es.ts` + `i18n/en.ts` (`finance.monthly_summary_*`); no
  hardcoded user-facing copy.
- [x] Local-first: reads go `route → MonthlySummaryView → useMonthlySummaries →
  dashboardRepository.listMonthlySummaries → SQLite`; repositories import no `convex/`; the view
  renders its empty/zero state without waiting for auth/network/sync.

## Evidence

- Axe output (modern): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) — Result: PASS`
- Axe output (cupcake): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) — Result: PASS`
- Re-verification (Task D, 2026-09-13, exits all 0, cupcake last): fixed script
  default flags, DOM-stable settle ≈4s per run, dev test account EMPTY state —
  see the Axe section caveat. Live-DOM probe confirms the route's scroll
  container (same RNW class Task A flagged) now carries `tabindex="0"`.
- Gate results (`tsc` / `lint` / `vitest` vs `critical-bugfixes-status.md`), re-run
  Task D 2026-09-13: `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors /
  2 pre-existing `app/_layout.tsx` warnings + domain-boundary check clean;
  `npx vitest run` 16 failed / 1814 passed — item-for-item the exact pre-existing
  baseline list (verified twice consecutively), zero new failures. Relevant
  files (`FinanceShell.test.ts`, `routeTitles.test.ts`) pass. New finding
  (noted, not fixed — pre-existing, no `convex/` change in either 07/08
  commit): `convex/tests/finance.loans.test.ts` (scheduler self-chain) fails
  3/3 in isolation but passes in both full-suite runs — order-dependent flake.
- Screenshot / MCP spot-check notes: authenticated MCP Chrome at `/finance/summary` rendered all
  4 summary months (2024-12, 2026-07, 2026-08, 2026-09) with income/expense/credit/net that match
  the `finance_monthly_summaries` values in `DATA_INVENTORY.md` §2, resolved category/recurring/
  loan names, and honest empty states for `savingContributions` and `accountMovements`. The AX
  tree showed one `h1`, one `main`, and a named `table` with `rowgroup`/`columnheader`/
  `rowheader`/`cell`. A stale saved session caused an initial `exit 2`; the session was refreshed
  by completing the cached GitHub OAuth in the live MCP browser and re-exporting its storage
  state to `playwright/.auth/user.json` (no auth/app/code change). MCP browser left on Cupcake.
