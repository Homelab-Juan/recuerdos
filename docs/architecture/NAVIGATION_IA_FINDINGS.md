# Navigation & IA findings — decision options

Read-only synthesis of the completed Phase A navigation audit
(`docs/tasks/nav-audit/AUDIT_NOTES.md`, commit `018d999b`). No decision made
here, nothing implemented. Sources: `AUDIT_NOTES.md` (per-route catalog,
single source of truth for reachability), `docs/tasks/nav-audit/STATE.md`
(initiative state), `docs/tasks/ui-unification/README.md` +
`docs/decisions/0004-ui-unification.md` (the 14 web-only views),
`docs/architecture/SCHEMA_UI_GAPS.md` (30 schema-UI gaps).

**Scope:** responsive **web / mobile-web** only — `expo start --web` in
Chrome, desktop 1280×800 and mobile-width 390×844, dev target
`joyous-goldfinch-620`. **Not native iOS/Android**: native tab/swipe behavior
was never observed and is explicitly out of scope (AUDIT_NOTES.md header).

## 1. Current navigation map

Nav surfaces, verified against current code on this branch (2026-09-14);
all facts match AUDIT_NOTES.md — no drift found.

| Surface | Source file | Destinations |
|---|---|---|
| Global bottom tabs (5) | `components/layout/globalTabItems.ts` | `/` (Inicio), `/finance` (Finanzas), `/workouts` (Entreno), `/health` (Salud), `/hogar` (Hogar) |
| Finance section chips (5) | `domains/finance/constants/navItems.ts` | `/finance` (Resumen), `/finance/budget` (Presupuesto), `/finance/wealth` (Patrimonio), `/finance/recurrentes` (Recurrentes), `/finance/configuration` (Cuentas) |
| Workouts chips (1) | `domains/workouts/constants/navItems.ts` | `/workouts` only |
| Health chips (1) | `domains/health/constants/navItems.ts` | `/health` only |
| Header right actions | `components/layout/Header.tsx` | social button → `/social`; avatar → `/settings/user` |
| `navigationDestinations.ts` | — | `/settings/user` only |

In-screen (non-nav-surface) actions, from the audit walk:

- `/finance` Resumen: "Ver cuentas" (`router.push`) → `/finance/accounts`.
- `/finance/recurrentes`: "Categorías" → `/finance/categories`;
  "Tiendas" → `/finance/stores`; loan rows → `/finance/loans/[id]`
  (data-driven — none exist in the seeded account, so not exercisable live).
- `/settings/user`: "Cerrar sesión" (confirm) → `useSignOut` →
  `/auth/signout` (programmatic action route, `SignOutScreen.tsx:12-17`).

Route reachability — all 24 route files ("Reached via" per AUDIT_NOTES.md):

| Route | Reached via | Status |
|---|---|---|
| `/` | bottom tab Inicio | reachable |
| `/finance` | bottom tab Finanzas + finance chip | reachable |
| `/finance/budget` | chip Presupuesto | reachable |
| `/finance/wealth` | chip Patrimonio | reachable |
| `/finance/recurrentes` | chip Recurrentes | reachable |
| `/finance/configuration` | chip Cuentas | reachable — **duplicate of `/finance/accounts`** (IA problem 2) |
| `/finance/accounts` | "Ver cuentas" on Resumen | reachable — same screen as above |
| `/finance/categories` | "Categorías" on Recurrentes | reachable |
| `/finance/stores` | "Tiendas" on Recurrentes | reachable |
| `/finance/loans/[id]` | loan rows on Recurrentes (data-driven, none seeded) | conditionally reachable — **no not-found state** (IA problem 3) |
| `/finance/summary` | — | **ORPHAN 1/6** |
| `/finance/spending-by-hour-store` | — | **ORPHAN 2/6** |
| `/workouts` | bottom tab Entreno | reachable |
| `/workouts/timeseries` | — | **ORPHAN 3/6** |
| `/workouts/plan-vs-actual` | — | **ORPHAN 4/6** |
| `/health` | bottom tab Salud | reachable |
| `/health/trends` | — | **ORPHAN 5/6** |
| `/health/goal-history` | — | **ORPHAN 6/6** |
| `/hogar` | bottom tab Hogar | reachable (intentional placeholder, IA problem 5) |
| `/social` | header social button | reachable (renders the fixed C5 error alert — dev deployment runs stale `listFriends` code; IA problem 4, not a nav issue) |
| `/settings/user` | header avatar | reachable |
| `/auth/signin` | route guard when unauthenticated | guard — authenticated users bounce to `/` (IA problem 6, correct behavior) |
| `/auth/signout` | Settings → "Cerrar sesión" | programmatic action route, code-audited on purpose (rendering it signs out) |
| `/oauth/callback` | native OAuth deep-link target | programmatic target, renders `null` by design; missing `routeTitles.ts` entry is cosmetic |

## 2. Orphan routes (6 confirmed)

All six render fine, have `routeTitles.ts` entries, but have **zero inbound
navigation** — reachable only by typing the URL. They are the six
web-only Reusables views built during the ui-unification phase
(ADR 0004, `DATA_INVENTORY.md` §6 candidates), deliberately never wired into
any nav surface.

| # | Route | What it shows (seeded account) | ui-unification task |
|---|---|---|---|
| 1 | `/finance/summary` | **EMPTY state** — "Sin datos / Sin aportaciones registradas en este resumen" (no monthly summaries for the displayed month, although the account has transactions) | 07 |
| 2 | `/finance/spending-by-hour-store` | data — "21 de 33 movimientos tienen hora; 14 de 33 tienen tienda" + hourly/store tables | 12 |
| 3 | `/workouts/timeseries` | data — imported-workout table (e.g. Carrera 08/24, FC 145/156) | 08 |
| 4 | `/workouts/plan-vs-actual` | **EMPTY** — "Sin actividad" ×3 (no planned/actual days in the visible window) | 11 |
| 5 | `/health/trends` | data — steps/weight/calories/measurement/injection series with real values | 09 |
| 6 | `/health/goal-history` | data — 12 step samples (4.760–11.230), 3 goal changes, 02/06–24/08 | 10 |

**Code-level proof** (AUDIT_NOTES.md "Orphan routes"): grep of
`app/ components/ domains/ shared/ lib/ hooks/` for each route string —
excluding `routeTitles.ts`, `routeTitles.test.ts`, the routes' own `app/`
files, and docs — finds zero `router.push`/`navigate`/`replace`, zero
`<Link>`, zero `href` to any of the six. The only non-route reference to the
health-trends string is a module import of `domains/health/trends` (a data
module, not the route). The ui-unification a11y checklists state verbatim
"no tab/nav entry added — GlobalTabBar and … nav items are untouched".

**Live proof**: during the Phase A walk, no nav element on any screen led to
any of the six; each was visited only via direct URL, at both viewport
classes (44 screenshots in `docs/tasks/nav-audit/screenshots/`).

## 3. Cross-check vs the 14 ui-unification task files (07–14)

Per the audit's cross-check section:

| Task file(s) | Route(s) covered | Orphan status |
|---|---|---|
| 07, 07-a11y | `/finance/summary` | **ORPHAN — confirmed** |
| 08, 08-a11y | `/workouts/timeseries` | **ORPHAN — confirmed** |
| 09, 09-a11y | `/health/trends` | **ORPHAN — confirmed** |
| 10, 10-a11y | `/health/goal-history` | **ORPHAN — confirmed** |
| 11, 11-a11y | `/workouts/plan-vs-actual` | **ORPHAN — confirmed** |
| 12, 12-a11y | `/finance/spending-by-hour-store` | **ORPHAN — confirmed** |
| 13 | `/finance/budget` | **REFUTED — not an orphan** (reachable via the existing "Presupuesto" chip) |
| 14 | `/finance/summary`, `/workouts/timeseries`, `/health/trends` | same three orphan routes (a fix task, no new route) |

So **12 of the 14 task files point at the 6 orphan routes**; the two that
touch non-orphan routes are fix tasks, not new destinations: task 13
(`13-fix-finance-budget-contrast.md`) targets the already-reachable
`/finance/budget` (refuted as orphan), and task 14
(`14-fix-screen-scrollable-region-focusable.md`) fixes accessibility on the
three orphan routes above. All 6 "potentially relevant" views are orphaned;
the non-view tasks are not orphans.

## 4. IA problems found

Tags: **[bounded]** = in scope for the Phase C minimal reachability fix
("6 orphans only", `STATE.md`); **[decision]** = needs a future decision;
**[recorded]** = intentional/pre-existing, noted so it is not mistaken for a
defect.

1. **[bounded] Six web-only views are unreachable** (Section 2). Built during
   ui-unification, never wired into any navigation surface; they only render
   for anyone who types the URL.
2. **[decision] Duplicated destination: `/finance/configuration` ≡
   `/finance/accounts`.** `ConfigurationScreen`
   (`domains/finance/screens/ConfigurationScreen.tsx`) is a one-line alias
   rendering `<AccountsScreen />`; the `app/finance/configuration.tsx` route
   file itself renders `null` — the FinanceShell persistent-tab model
   (`FinanceShell.tsx` `persistentTabs`) renders the screen instead. The
   "Cuentas" chip and the "Ver cuentas" action land on two URLs with
   identical content, two inbound entries, and two error-boundary labels
   (`finance.configuration` vs `finance.accounts`). Which URL/label survives
   is an IA choice, not a mechanical fix.
3. **[decision] `/finance/loans/[id]` has no not-found state**: an unknown id
   renders "Cargando…" indefinitely (verified with a fake UUID, 10+ s). While
   the account has no loans it is also conditionally unreachable via the
   normal path, so today it is both not exercisable and a dead end when hit
   directly. A not-found state is a bounded bug fix, but it is outside
   Phase C's "6 orphans only" scope — needs its own tracking.
4. **[recorded] `/social` renders the app error alert** (2 console errors)
   because the dev Convex deployment still runs the stale `listFriends`
   double-pagination code (fixed on master `21417f2f`; dev runs the stale
   build). Pre-existing, flagged in `dev-account-exploration/STATE.md` Task S;
   not a navigation issue.
5. **[recorded] `/hogar` is a placeholder** ("Próximamente — Mascotas,
   Quehaceres, Despensa") — intentional.
6. **[recorded] `/auth/signin` bounces authenticated users to `/`** — correct
   guard behavior.

## 5. Cross-reference: `SCHEMA_UI_GAPS.md` (30 gaps)

Of the 30 catalogued schema-UI gaps (3 finance, 9 fitness, 18 health),
**exactly two** have a navigation/reachability dimension:

- `fitness_workouts.healthKitData.heartRateData`
- `fitness_workouts.healthKitData.activeEnergyData`

The orphaned `/workouts/timeseries` view (Section 2, #3) is the **only UI
that renders these fields**: `domains/workouts/views/workout-timeseries/
WorkoutTimeSeriesView.tsx` renders the avg/max heart-rate columns from
`heartRateData` and the energy columns (kcal + sample counts) from
`activeEnergyData` (verified in current code). Orphaning the route means
these two gaps have **no reachable view path at all** — they are not just
"field with no UI", they are "field whose only UI is unreachable". These two
gap lines are cross-referenced here, not re-catalogued as separate schema
gaps.

The **other 28 gaps are refuted as navigation problems**: each is a pure
missing-field / missing-form-control problem inside already-reachable
screens (e.g. `finance_transactions.tags` — the transaction forms are
reachable; there is simply no control for the field). No further
navigation-side work is implied by them.

## 6. Options — what web vs mobile-web could show differently

Trade-offs only. No recommendation; the human picks (AGENTS.md rule 6).
All four options keep the 6 routes as the unit; they differ in nav surface
and per-viewport rendition.

**Option W1 — Full parity: every view reachable at both widths, same content.**
Each orphan view gets a real nav entry (chip / in-screen tab / link) present
in both the desktop and mobile-width classes; the view renders the same
content at 1280px and 390px.
- Trade-off: smallest diff (nav entries only, no new renditions) and no data
  is hidden anywhere; but the mobile chip rows grow (finance already carries
  5 chips — adding e.g. Resumen-mensual and Gastos makes 7 in a narrow
  row), and the dense table views (timeseries 7-column comparison table,
  plan-vs-actual heatmap, hourly/store tables) at 390px rely on horizontal
  scroll; every new nav entry adds WCAG-floor surface to keep at zero axe
  violations.

**Option W2 — Desktop-advanced / mobile-summary split.**
Advanced analysis views are reachable only at desktop width; the mobile
width offers a summary or an explicit "best on desktop" entry point from the
domain tab.
- Trade-off: keeps mobile nav compact and shields small screens from the
  dense tables; but the same user in the same session sees different
  capabilities by viewport — a parity guarantee the app does not currently
  have — and breakpoint-conditional nav is new behavior with no precedent in
  the current surfaces; the split itself is a new IA rule that must be
  decided before any view is built.

**Option W3 — Single entry, progressive renditions (density adapts to viewport).**
One nav entry per view at both widths; each view renders the full rendition
on desktop (tables, heatmap) and a summary rendition on mobile (the
Reusables views already carry `flex-wrap` card grids and per-workout
`SeriesChart` cards usable as the mobile rendition).
- Trade-off: single source of truth per route and both widths genuinely
  usable; but highest build cost — two renditions per view, each its own
  axe check — and a drift risk between renditions; the mobile summary must
  still expose the same fields (heart-rate/energy series, hourly/store
  breakdowns) or it recreates the Section 5 gap.

**Option W4 — Fold into existing domain screens (no new routes or nav entries).**
Move the six views' content into existing screens as tabs/sections instead of
surfacing new routes: `/finance` (Resumen/Movimientos pair) gains the
summary and hourly/store views, `/workouts` (Entreno/Rutinas pair) gains
timeseries and plan-vs-actual, `/health` (Resumen/Historial/Configuración
triple) gains trends and goal-history; the 6 route files become thin
redirects/aliases.
- Trade-off: zero new routes and zero new nav entries (chip/tab rows
  unchanged), reusing in-screen tab patterns that already pass the a11y
  floor; but it changes what existing floor routes render
  (`/finance`, `/workouts`, `/health` are all on the WCAG floor list —
  bigger regression surface), it changes URL semantics (deep links to the
  six routes would 301/redirect), and placement of the less obvious views
  (e.g. spending-by-hour-store) is itself an undecided IA choice.

## 7. Status and next steps

- **This document describes state and options only. Nothing is implemented
  here.** Implementing any Section 6 option requires human sign-off per
  AGENTS.md rule 6 (decision picked, then small independently-shippable
  batches with their own regression gates).
- The **bounded orphan-route reachability fix** (adding minimal nav entries
  for the 6 orphans only, Phase C of the nav-audit initiative) is a separate,
  mechanical, non-redesign change tracked in `docs/tasks/nav-audit/STATE.md`.
  It is distinct from any Section 6 option and from IA problems 2–3, which
  are out of Phase C scope.
- Verification performed for this document: nav constants re-checked against
  current code on `ui-unification/nav-audit-2026-09-14` — `globalTabItems.ts`
  (5 tabs), `finance/constants/navItems.ts` (5 chips), `workouts/constants/
  navItems.ts` (1), `health/constants/navItems.ts` (1), `Header.tsx` (social +
  avatar), `app/finance/configuration.tsx` (renders `null`),
  `ConfigurationScreen` (one-line `AccountsScreen` alias),
   `WorkoutTimeSeriesView.tsx` (heart-rate/energy rendering). **No
   discrepancies found** between AUDIT_NOTES.md and current code.

## 8. Rebuilt-map re-derivation (frontend rebuild, hogar-shell batch B)

Re-derived 2026-09-19 on `frontend-rebuild-fitness` after all rebuild
batches (Foundation, Fitness, Health, Finance slices 01–03,
Home/Activity, Social/Settings). Method: route files under `app/` +
nav constants + rendered chip rows + in-screen `router.push` targets.
Result: **zero orphan routes**. All 6 §2 orphans resolved:

| # | Route | Outcome | Reachable via |
|---|---|---|---|
| 1 | `/finance/summary` | WIRED (finance slice 1) | finance chip (`FINANCE_NAV_ITEMS`, rendered by `FinanceSectionChips` in `FinanceShell`) |
| 2 | `/finance/spending-by-hour-store` | RETIRED per Q3 (finance slice 2 D) | route file deleted; zero references incl. `routeTitles.ts`; spend-per-store folded into `useStoresView` + `StoreDetailSection` |
| 3 | `/workouts/timeseries` | WIRED (fitness batch) | chip (`WORKOUT_NAV_ITEMS`, rendered by `WorkoutSectionChips` in `app/workouts/_layout.tsx`) |
| 4 | `/workouts/plan-vs-actual` | WIRED (fitness batch) | same chip row |
| 5 | `/health/trends` | WIRED (health batch) | chip (`HEALTH_NAV_ITEMS`, rendered by `HealthSectionChips` in `app/health/_layout.tsx`) |
| 6 | `/health/goal-history` | WIRED (health batch) | same chip row |

Further resolutions found while re-deriving:

- IA problem 2 (duplicate `/finance/configuration` ≡ `/finance/accounts`)
  is retired: `app/finance/configuration.tsx` is now a `Redirect` alias
  to canonical `/finance/accounts`; `FINANCE_NAV_ITEMS` lists
  `/finance/accounts` only.
- IA problem 3 (`/finance/loans/[id]` no not-found state) is fixed:
  `LoanDetailScreen` renders a not-found state (`finance.loan_not_found_title`);
  the route is reachable via loan rows (`RecurrentesScreen`,
  `LoansScreen`, `PlanningTabContent`) and via the new `/finance/loans`
  list route (slice 03, own finance chip).
- `/finance/categories` + `/finance/stores` remain reachable via
  `CategoriesStoresBar` on Recurrentes; `/finance/accounts` additionally
  via the TOTAL card on `OverviewScreen`.

`docs/architecture/cross-cutting/navigation.md` already describes this
rebuilt map — no change needed there.
