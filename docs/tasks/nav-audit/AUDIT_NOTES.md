# Navigation audit — notes (Session 2, 2026-09-14)

Read-only navigation + reachability audit of the **responsive web /
mobile-web** build. **This is NOT an audit of native iOS/Android** — only
`expo start --web` behavior in Chrome was observed; native tab/swipe
behavior is explicitly out of scope.

## Environment

- Target: dev web `http://localhost:8081` (Expo `expo start --web`,
  `__DEV__`), dev Convex `joyous-goldfinch-620`. Prod never touched.
- Session: shared Playwright MCP profile (one authenticated session),
  signed in as `e2e-dev@recuerdos.local` (seeded via
  `npm run seed:dev-account`). Storage/profile never cleared; no forms
  submitted, no data mutated, no settings changed (theme left as found:
  Cupcake).
- Viewports: desktop 1280×800 and mobile-width 390×844 per route
  (responsive web classes, per the skill).
- Screenshots: `docs/tasks/nav-audit/screenshots/<route>-<desktop|mobile>.png`
  — 44 files, 22 routes × 2 viewport classes.
- Route universe: every `app/**/*.tsx` except `_layout.tsx`/`+html.tsx`,
  cross-referenced against `routeTitles.ts` and the nav constants
  (`globalTabItems.ts`, `finance/constants/navItems.ts`,
  `workouts/constants/navItems.ts`, `health/constants/navItems.ts`,
  `Header.tsx`, `navigationDestinations.ts`). 24 route files total.

## Per-route catalog

"Reached" = the inbound navigation element actually clicked during the
walk (or the programmatic trigger); `not reachable` = direct URL only.
"Content" = what the seeded account renders on the route.

| Route | Title | Reached via | Content | IA note |
|---|---|---|---|---|
| `/` | Inicio · recuerdos | bottom tab **Inicio**; app root | data (seeded month: 23.500 € in, 7.985 € out; 31 health records; workout today) | — |
| `/finance` | Finanzas · recuerdos | bottom tab **Finanzas** | data | 5 chips + Resumen/Movimientos tab pair; "Ver cuentas" push + "Ver préstamos" (→ Recurrentes) |
| `/finance/budget` | Presupuesto mensual | chip **Presupuesto** | data (6.650 € budget; 34% consumed) | Presupuesto/Configuración tabs + 4 view modes; Task 13 contrast defect known (savings card only) |
| `/finance/wealth` | Patrimonio | chip **Patrimonio** | mostly zeros (seeded accounts all 0 balance) | Resumen/Configuración tabs |
| `/finance/recurrentes` | Pagos recurrentes | chip **Recurrentes** | data (2 seeded recurrings, 14 scheduled movements) | **Categorías/Tiendas buttons live here**; loan rows would push `/finance/loans/[id]` (none exist in this account) |
| `/finance/configuration` | Configuración | chip **Cuentas** | accounts list (5 accounts) | **Duplicated destination**: renders `ConfigurationScreen` = thin alias of `AccountsScreen` (FinanceShell persistent tab); identical content to `/finance/accounts` under a different URL and error-boundary label |
| `/finance/accounts` | Cuentas | **"Ver cuentas"** on Resumen (router.push) | accounts list (same 5 accounts) | see above — same screen, two URLs, two inbound entries |
| `/finance/categories` | Categorías | **"Categorías"** button on Recurrentes | data (seeded categories) | fine; no longer crashes (Batch 3 fix `fa2b5082`) |
| `/finance/stores` | Tiendas | **"Tiendas"** button on Recurrentes | data (2 seeded stores) | fine |
| `/finance/loans/[id]` | Préstamo | loan row on Recurrentes (data-driven; **no loans in this account → not exercisable live**); "Ver préstamos" does NOT go here (lands on Recurrentes) | **"Cargando…" forever for a nonexistent id** (no not-found state) | finding: dead-end loading state on unknown id; route itself renders fine for real ids (not testable here — no loan data) |
| `/finance/summary` | Resumen mensual | **not reachable** (direct URL only) | **EMPTY state** — "Sin datos / Sin aportaciones registradas en este resumen" | **ORPHAN 1/6** (ui-unification Task 07). No monthly summaries exist for the displayed month in this account, so it shows the empty state even though the account has transactions |
| `/finance/spending-by-hour-store` | Gastos por hora y por tienda | **not reachable** (direct URL only) | data — "21 de 33 movimientos tienen hora; 14 de 33 tienen tienda" + hourly/store tables | **ORPHAN 2/6** (Task 12) |
| `/workouts` | Entreno | bottom tab **Entreno** | data | Entreno/Rutinas tab pair |
| `/workouts/timeseries` | Series temporales de entreno | **not reachable** (direct URL only) | data — imported-workout table (e.g. Carrera 08/24, FC 145/156) | **ORPHAN 3/6** (Task 08) |
| `/workouts/plan-vs-actual` | Planificación frente a lo entrenado | **not reachable** (direct URL only) | **EMPTY** — "Sin actividad" ×3 (no planned/actual days in the visible window) | **ORPHAN 4/6** (Task 11) |
| `/health` | Salud | bottom tab **Salud** | data (31 records) | Resumen/Historial/Configuración tab triple |
| `/health/trends` | Tendencias de salud | **not reachable** (direct URL only) | data — steps/weight/calories/measurement/injection series with real values | **ORPHAN 5/6** (Task 09) |
| `/health/goal-history` | Historial de metas de pasos | **not reachable** (direct URL only) | data — 12 step samples (4.760–11.230), 3 goal changes, 02/06–24/08 | **ORPHAN 6/6** (Task 10) |
| `/hogar` | Hogar | bottom tab **Hogar** | placeholder "Próximamente — Mascotas, Quehaceres, Despensa" | intentional placeholder; fine |
| `/social` | Social | header **👥 "Abrir social"** | **error state**: app error alert "Algo salió mal en Social" + 2 console errors | pre-existing known backend bug: `listFriends` "ran multiple paginated queries" (flagged in `dev-account-exploration/STATE.md` Task S; `NAVIGATION_ACCESSIBILITY_PLAN.md` §2.7 says fixed on master `21417f2f` but the **dev deployment still runs the stale code**). Not a navigation issue; the route is reachable and the error surface is the fixed C5 alert |
| `/settings/user` | Usuario | header **avatar "Abrir perfil"** | data | General/Modelos de IA tabs; sign-out button (→ `/auth/signout`) |
| `/auth/signin` | — | route guard when unauthenticated; **authenticated users are bounced straight to `/`** (observed: goto `/auth/signin` redirected to `/`) | not captured (would require signing out the shared session) | guard route, not an orphan; dev-only test-login button exists on it in `__DEV__` builds (used by `scripts/axe-check.mjs`) |
| `/auth/signout` | — | Settings → "Cerrar sesión" (confirm dialog) → `useSignOut` → `router.replace('/auth/signout')`; also `Stack.Screen` registered in `AppShell.tsx:74` | **NOT visited live on purpose**: rendering it calls `signOut()` in a `useEffect` (`lib/auth/components/SignOutScreen.tsx:12-17`) and would log out the shared session | programmatic action route, not a nav destination, not an orphan; code-audited only |
| `/oauth/callback` | recuerdos (app-name fallback; no title entry) | native OAuth deep-link target consumed by the auth session listener | renders `null` (blank) — intentional | not an orphan: programmatic target; missing `routeTitles.ts` entry is cosmetic only (route never shows UI) |

## Orphan routes (confirmed, before any fix)

**6 orphaned routes** — render fine, have `routeTitles.ts` entries, but
have **zero inbound navigation**:

1. `/finance/summary` (Task 07)
2. `/finance/spending-by-hour-store` (Task 12)
3. `/workouts/timeseries` (Task 08)
4. `/workouts/plan-vs-actual` (Task 11)
5. `/health/trends` (Task 09)
6. `/health/goal-history` (Task 10)

**Code-level proof** (required before claiming orphan status): grep of
`app/ components/ domains/ shared/ lib/ hooks/` for each route string
excludes only `routeTitles.ts`, `routeTitles.test.ts`, their own `app/`
files, and docs. The only non-route references to the health-trends
string are module imports of `domains/health/trends` (a data module, not
the route). No `router.push`/`navigate`/`replace`, no `<Link>`, no
`href` points at any of the six. The ui-unification a11y checklists say
verbatim "no tab/nav entry added — GlobalTabBar and … nav items are
untouched".

**Live proof**: navigating to each route only via direct URL; no nav
element on any screen links to them.

### Cross-check vs the 14 ui-unification task files (07–14)

| Task file(s) | Route(s) covered | Orphan status |
|---|---|---|
| 07, 07-a11y | `/finance/summary` | **ORPHAN — confirmed** |
| 08, 08-a11y | `/workouts/timeseries` | **ORPHAN — confirmed** |
| 09, 09-a11y | `/health/trends` | **ORPHAN — confirmed** |
| 10, 10-a11y | `/health/goal-history` | **ORPHAN — confirmed** |
| 11, 11-a11y | `/workouts/plan-vs-actual` | **ORPHAN — confirmed** |
| 12, 12-a11y | `/finance/spending-by-hour-store` | **ORPHAN — confirmed** |
| 13 | `/finance/budget` | **NOT orphan — refuted** (finance chip "Presupuesto") |
| 14 | `/finance/summary`, `/workouts/timeseries`, `/health/trends` | same three orphan routes (fix task, no new route) |

So: 12 of the 14 task files point at the 6 orphan routes; the 2 that
touch non-orphan routes (13 → reachable budget; 14 → the same orphan
views) are fix tasks, not new destinations. **All 6 "potentially
relevant" views ARE orphaned; the non-view tasks are not.**

## IA problems found (finds for the findings doc — no fixes yet)

1. **Six web-only views are unreachable** (orphan list above). They were
   built during the ui-unification phase (copy-pasted Reusables views,
   deliberately web-only) and never wired into any navigation surface.
   They only render for anyone who types the URL.
2. **Duplicated destination: `/finance/configuration` ≡
   `/finance/accounts`.** The "Cuentas" chip and the "Ver cuentas"
   action land on two URLs rendering the same `AccountsScreen`
   (`ConfigurationScreen` is a one-line alias; the `app/finance/
   configuration.tsx` route file itself renders `null` — the FinanceShell
   persistent-tab model renders the screen instead). Same content, two
   inbound entries, two error-boundary labels (`finance.configuration`
   vs `finance.accounts`).
3. **`/finance/loans/[id]` has no not-found state**: an unknown id
   renders "Cargando…" indefinitely (verified with a fake UUID, 10+ s).
   With no loans in the account it is also not exercisable via the
   normal path (no loan rows), so today it is both conditionally
   unreachable AND dead-ends when hit directly.
4. **`/social` renders the app error alert** (2 console errors) because
   the dev Convex deployment still runs the stale `listFriends`
   double-pagination code — pre-existing, flagged, not a nav issue.
5. **`/hogar` is a placeholder** ("Próximamente") — intentional,
   documented; recorded only.
6. **`/auth/signin` bounces authenticated users to `/`** — correct guard
   behavior, recorded so it is not mistaken for a broken route.

## Data caveats

- The seeded account renders **empty states on 4 routes** despite
  having data overall: `/finance/summary` (no monthly summaries for the
  displayed month), `/workouts/plan-vs-actual` (no planned/actual days
  in the window), `/finance/wealth` (all account balances 0), and the
  loan list (no loans). Where a route shows the empty state it is
  recorded as such above — it matters for the axe real-data re-check
  (Task D): an "empty-state pass" on `/finance/summary` is NOT proof
  the with-data path is accessible.
- `/social` errors are the known backend bug (see above), not a data gap.

## Audit completeness

- 24 route files: 22 visually audited (44 screenshots), 1
  code-audited on purpose (`/auth/signout` — rendering it signs the user
  out), 1 visited but self-redirecting by design (`/auth/signin` on a
  valid session).
- No route crashed; no console errors outside `/social`'s known backend
  bug (dev `sync-log` info noise aside).
- Reachability of every non-orphan route was proven by clicking the
  real navigation element (bottom tabs, finance chips, header buttons,
  Recurrentes buttons, "Ver cuentas"), not only by direct URL.
