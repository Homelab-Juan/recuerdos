# Task 12 — a11y checklist (spending by hour / by store)

Completed copy of `a11y-checklist-template.md` for the web-exclusive spending-by-hour /
spending-by-store view. Bar: WCAG 2.1 AA, **zero axe violations** on the new route in **both** themes.

## View record

- Task: 12 — web-exclusive spending-by-hour / spending-by-store breakdown: real
  `finance_transactions` fields only (`transactionTime`, `storeId`) read through the finance
  repository read path (`transactionRepository.list` + `storeRepository.list`). Per
  `DATA_INVENTORY.md` §6.3 those fields are barely populated in dev (`transactionTime` 3/20,
  `storeId` 1/20), so the view reports real coverage counts and shows ONLY the buckets that
  actually carry data — no mock distributions, no extrapolated bars, no invented empty hours.
  The sparse "not enough data" state (with the real "X of N carry a …" counts) and the
  "becomes useful as real usage populates the fields" caveat are first-class, not footnotes.
- Route(s): `/finance/spending-by-hour-store` (web-only; expo-router file
  `app/finance/spending-by-hour-store.tsx`, no tab/nav entry added — `GlobalTabBar` and the
  finance nav items are untouched; same pattern as task 07's `/finance/summary`, task 10's
  `/health/goal-history`, task 11's `/workouts/plan-vs-actual`)
- Reusables primitives copied: `text` (`@rn-primitives/slot`), `card` (none beyond `text`),
  `separator` (`@rn-primitives/separator`)
- Peer pin used: `@rn-primitives/slot` + `@rn-primitives/separator` (already in `package.json`
  from tasks 07/08/09/10/11; no new package installed for this view — `clsx`, `tailwind-merge`,
  `class-variance-authority` already present; `package.json` untouched)
- Copied-code location: `domains/finance/views/spending-by-hour-store/ui/` (never `shared/ui`;
  no existing screen or primitive touched) — the three `ui/` primitives are copies of task 07's
  `domains/finance/views/monthly-summary/ui/`. The view lives at `SpendingByHourStoreView.tsx`;
  the pure projection at `domains/finance/spendingByHourStore.ts`; the local-first read at
  `domains/finance/hooks/useSpendingByHourStore.ts` (exported from
  `domains/finance/hooks/index.ts`).
- Date / commit: 2026-09-13 / see the task-12 commit on `ui-unification/tasks-10-12`

## Copy protocol (from task 06)

- [x] Reusables stays copy-paste: `react-native-reusables` was **not** added as a dependency.
  This view reuses the task-07/08/09/10/11 peer set (`clsx`, `tailwind-merge`,
  `class-variance-authority`, `@rn-primitives/slot`, `@rn-primitives/separator`); no new package
  was installed (`package.json` untouched).
- [x] No Reusables `:root` / `.dark:root` block or `@theme` token declaration was pasted into
  `global.css`; tokens still come from `ThemeProvider` + the task-02 `@theme inline` bridge
  (`global.css` untouched).
- [x] Every shadcn semantic class in the copy was remapped to a bridged token per the task-06
  mapping table (identical to tasks 07/08/09/10/11): `text-foreground`→`text-text`,
  `text-muted-foreground`→`text-subtext`, `bg-muted`→`bg-surface-container-low`, `bg-card`,
  `border-border` keep the same names. Non-interactive components, so `ring-*` / `dark:` focus
  classes were dropped as in 07/08/09/10/11. No colour is introduced beyond existing bridged
  tokens (`text-text`, `text-subtext`, `bg-card`, `bg-surface-container-low`, `border-border`);
  no hard-coded colours.
- [x] No overlay primitive (dialog/select/popover/dropdown/tooltip) copied, so no `PortalHost`
  mount is required and no `aria-*`/role wiring was rewritten.

## Axe (both themes; filed output)

- [x] `node scripts/axe-check.mjs /finance/spending-by-hour-store cupcake` → exit 0 (0 violations,
  18 passes) — dev-test account, EMPTY state.
- [x] `node scripts/axe-check.mjs /finance/spending-by-hour-store modern` → exit 0 (0 violations,
  18 passes) — dev-test account, EMPTY state.

Caveat (real-vs-empty, same class as tasks 07/08/09/10/11): the axe script's default dev test
account (`e2e-dev@recuerdos.local`, saved in `playwright/.auth/user.json`) owns NO
`finance_transactions` in dev — the 20 dev finance rows belong to a different user
(`k17ed9…`, `DATA_INVENTORY.md` §0/§2) — so the scan exercised the EMPTY "no transactions"
state ("Todavía no hay movimientos que leer.", 0 tables). The sparse with-data state (3 of 20
with a time, 1 of 20 with a store; the hour/store tables) could NOT be exercised through the
real Convex/app pipeline: there is no way yet to seed those fields on the test account, and the
authenticated MCP browser profile also rendered the empty state. The with-data projection is
instead code-verified by unit tests (`domains/finance/spendingByHourStore.test.ts`, 6 tests) and
the empty/loaded branching by the view logic; exercising the populated tables would need a
finance-populated account, which is a dev-data limitation, not a defect in this view.

## Checklist

- [x] Shell identity (C4): per-route `<title>` (`Gastos por hora y por tienda · recuerdos` via
  `routeTitles.ts` + `RouteTitle`), `lang="es"` (global), `main`/`navigation`/`banner` landmarks
  (`Screen` + `GlobalTabBar` + `Header`), skip link, exactly one `h1` (`Text variant="h1"`).
- [x] Controls (C2/C3): the view has NO interactive elements (no buttons, tabs, or inputs); no
  role-less `div[tabindex]`, no icon-only buttons, no progressbars. The only `role`s are the
  table/row/cell structure.
- [x] Selection state (B4): N/A — no tabs/toggles/selection controls.
- [x] Focus (B5): route entry moves focus to the `main` container via `Screen`'s
  `useFocusOnRouteChange`; the scrollable content region is keyboard-reachable (the `Screen`
  `tabIndex={0}` pattern, task 14).
- [x] Data views (D1/D2): the hour and store breakdowns are D1 tables — `role="table"` +
  `aria-label`, a `rowgroup` header `row` with three `columnheader`s, one `role="row"` per
  populated bucket with a `rowheader` (hour / store name) + two `cell`s (count, amount). Only
  buckets that carry real data are rendered (no zero/empty hour rows, no invented bars), so
  nothing is fabricated or extrapolated. When a dimension has no data, an explicit "not enough
  data" line with the real coverage counts ("X of N carry a …") is shown instead.
- [x] Pointer parity (D3): N/A — no drag/hover-only interaction.
- [x] Contrast (C1): reuses existing bridged tokens only (`text-text`, `text-subtext`,
  `bg-card`, `bg-surface-container-low`, `border-border`); no new text/boundary pair was
  introduced, so no new `themes.contrast.test.ts` case was needed; axe contrast checks pass in
  both themes.
- [x] i18n: all 17 `finance.spending_by_hour_store_*` keys present and identical in `i18n/es.ts` +
  `i18n/en.ts` (verified by key-set diff); no hardcoded user-facing copy.
- [x] Local-first: reads go `route → SpendingByHourStoreView → useSpendingByHourStore →
  transactionRepository.list + storeRepository.list → SQLite`; the hook and the projection
  import no `convex/` (repositories do not import `convex/`); the view renders its
  empty/loaded state without waiting for auth/network/sync.

## Evidence

- Axe output (cupcake, dev-test / EMPTY): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) —
  Result: PASS`
- Axe output (modern, dev-test / EMPTY): `Axe WCAG 2.1 A/AA — 0 violation(s), 18 pass(es) —
  Result: PASS`
- Guarded-route axe re-scan (both themes, 2026-09-13, tied to the final commit): `/` 20 passes,
  `/finance` 23, `/workouts` 23, `/health` 23, `/settings/user` 25, `/finance/budget` 23,
  `/finance/recurrentes` 19 — all 0 violations in both themes (the 7 guarded routes stay at
  zero).
- Live-DOM / MCP probe (2026-09-13, cupcake, authenticated MCP browser): `/finance/
  spending-by-hour-store` rendered the EMPTY state — "Todavía no hay movimientos que leer.",
  0 `role="table"` nodes — consistent with the dev-test account owning no finance transactions
  (`DATA_INVENTORY.md` §0/§2). A second probe using the exact axe saved session
  (`playwright/.auth/user.json`) reproduced the same empty state.
- Gate results (`tsc` / `lint` / `vitest` vs `critical-bugfixes-status.md`), run 2026-09-13:
  `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors / 2 pre-existing `import/no-duplicates`
  warnings in `app/_layout.tsx` + domain-boundary check clean; `npm test` 16 failed / 1831
  passed (1847 total) — the 16 failures are item-for-item the pre-existing baseline list
  (11 files), zero new failures. New unit coverage: `domains/finance/spendingByHourStore.test.ts`
  (6 tests) + the `/finance/spending-by-hour-store` route-title case in `routeTitles.test.ts`
  (all passing).
- Flake observation (out of scope, flagged not fixed): `convex/tests/finance.loans.test.ts` did
  NOT fail in the full-suite runs tied to this commit. It is a known pre-existing flaky test,
  not in task 12's code path — task 12 touches only `app/finance/*`, `domains/finance/*`,
  `i18n/{es,en}.ts`, and `shared/ui/components/routeTitles.*` (none of which that convex
  finance test imports).
- MCP browser left on Cupcake (theme was already `cupcake`; no theme change occurred, so no
  restore was needed).
