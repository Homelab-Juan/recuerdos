# Full UI audit findings — decision options

Read-only synthesis of the completed full visual & navigation audit
(`docs/tasks/full-visual-audit-2026-09-16/`, branch
`ui-unification/full-visual-audit-2026-09-16`). No decision made here,
nothing implemented. Sources: the four observation files
(`observations/pass-a.md`, `pass-b.md`, `pass-c1.md`, `pass-c2.md`),
`ROUTE_INVENTORY.md` (route list, inbound-link map, modal inventory, theming
summary), `STATE.md` (scope/constraints) and
`docs/architecture/cross-cutting/theming.md` (cross-check).

**Scope:** responsive **web / mobile-web** only — `expo start --web` in
Chrome, desktop 1280×800 and mobile-width 390×844, dev target
`joyous-goldfinch-620` (never prod). Seeded dev account
`e2e-dev@recuerdos.local` (real Convex-verified session), **cupcake theme
only** (the default; `modern` was not walked — Section 7).

## 1. Scope and method

- **102 screenshots** — 22 screens + 29 modals, each at both viewports
  (1280×800 / 390×844), flat in
  `docs/tasks/full-visual-audit-2026-09-16/screenshots/`, named
  `<route>[-<modal>]-<desktop|mobile>.png` (`root` for `/`, slashes →
  dashes). Of the 24 route files, 22 are screens; 2 are **log-only, no
  screenshots**: `/auth/signout` (action route — signs out on render, then
  redirects to `/auth/signin`; exercised at the very end of the walk, which
  is why the shared Playwright session ended signed out) and
  `/oauth/callback` (programmatic native OAuth deep-link target, renders
  `null` by design).
- **2 workout modals not captured** — `workouts-day-planner` and
  `workouts-workout-detail` are **unreachable on web**: their triggers only
  exist on days with a routine assignment / logged workout, and the only
  such month (August 2026) cannot be reached from the day strip on web
  (Section 4, item 18). Both are documented with the actual on-screen state
  of the closest reachable days instead.
- **3 capture passes** — Pass A: finance, 18 targets / 36 PNGs (10 screens
  + 8 modals + `root-help-stat`). Pass B: finance secondary + budget/wealth,
  15 targets / 32 PNGs on disk (incl. the bonus `finance-wealth-goal-type`
  pair). Pass C split into C1 (7 desktop re-captures + 10 workout PNGs) and
  C2 (12 targets / 24 PNGs: health, hogar, social, settings-user,
  auth-signin).
- **Console** — 0 errors session-wide except `/social` (2 errors, both
  viewports — pre-existing stale dev build, Section 4 item 28); otherwise
  only benign require-cycle warnings.
- **Capture anomalies (not product bugs)** — 6 pass-B desktop PNGs are
  mid-transition composites (two surfaces overlapping in one image; each
  was re-verified live clean at 1280×800 and, per plan, not rewritten);
  `finance-summary-mobile.png` was 0 bytes on disk and was re-captured;
  `finance-spending-by-hour-store-desktop.png` shows "Cargando…" (captured
  before local data settled; the route renders fully after ~4 s).

## 2. Complete navigation map

Nav surfaces (verified in code by the route-discovery subagent, confirmed
by the walk):

| Surface | Destinations |
|---|---|
| Global bottom tabs (5) | `/` (Inicio), `/finance` (Finanzas), `/workouts` (Entreno), `/health` (Salud), `/hogar` (Hogar) |
| Finance section chips (7) | `/finance` (Resumen), `/finance/budget` (Presupuesto), `/finance/wealth` (Patrimonio), `/finance/recurrentes` (Recurrentes), `/finance/configuration` (Cuentas), `/finance/summary`, `/finance/spending-by-hour-store` |
| Workout chips (3) | `/workouts`, `/workouts/timeseries`, `/workouts/plan-vs-actual` |
| Health chips (3) | `/health`, `/health/trends`, `/health/goal-history` |
| Header | social button → `/social`; avatar → `/settings/user`; title → `/` |
| `navigationDestinations.ts` | `/settings/user` (5 call sites: ReceiptCaptureButton, FinanceTransactionEditorModal ×3) |
| `Sidebar.tsx` | no links at all |

In-context (non-nav-surface) entries, confirmed in the walk:

- `/finance/accounts` ← OverviewScreen "Ver cuentas" **only** — the "Cuentas"
  chip goes to `/finance/configuration` and the chip bar shows no pressed
  state on `/finance/accounts` (not in `FINANCE_NAV_ITEMS`).
- `/finance/categories`, `/finance/stores` ← CategoriesStoresBar on
  `/finance/recurrentes` and `/finance/budget` Configuración (used via
  recurrentes in the walk).
- `/finance/loans/[id]` ← Recurrentes/Planning loan rows — data-driven; no
  loans are seeded, so not exercisable live (deep-interaction-only, like the
  two un-capturable workout modals and the budget pencil modal, Section 4
  item 7).
- `/auth/signin` ← `ProtectedRoute` redirect and settings "Cerrar sesión"
  (which now goes **directly** to `/auth/signin`, bypassing
  `/auth/signout` — Section 3). Reached in the walk via the `/auth/signout`
  redirect at the end.

Route ← sources (22 screens + 2 log-only):

| Route | Reached via (walk-confirmed) | Status |
|---|---|---|
| `/` | GlobalTabBar Inicio; header title; home quick actions | reachable |
| `/finance` | GlobalTabBar Finanzas; finance chip; home quick actions ×2 | reachable |
| `/finance/budget` | finance chip Presupuesto | reachable |
| `/finance/wealth` | finance chip Patrimonio | reachable |
| `/finance/recurrentes` | finance chip Recurrentes; "Ver préstamos" ×2 | reachable |
| `/finance/configuration` | finance chip "Cuentas" (sole entry) | reachable — duplicate of `/finance/accounts` (4.6) |
| `/finance/accounts` | "Ver cuentas" on Resumen only | reachable — same screen, no chip state |
| `/finance/categories` | CategoriesStoresBar | reachable |
| `/finance/stores` | CategoriesStoresBar | reachable |
| `/finance/summary` | finance chip | reachable — **has data, not empty** (4.2) |
| `/finance/spending-by-hour-store` | finance chip | reachable |
| `/finance/loans/[id]` | loan rows (data-driven, none seeded) | data-dead — "Cargando…" forever (4.9) |
| `/workouts` | GlobalTabBar Entreno; home activity card | reachable |
| `/workouts/timeseries` | workout chip | reachable |
| `/workouts/plan-vs-actual` | workout chip | reachable |
| `/health` | GlobalTabBar Salud; home activity card | reachable |
| `/health/trends` | health chip | reachable |
| `/health/goal-history` | health chip | reachable |
| `/hogar` | GlobalTabBar Hogar | reachable — intentional placeholder (4.29) |
| `/social` | header social button | reachable — hard error on dev (4.28) |
| `/settings/user` | header avatar; `USER_SETTINGS_ROUTE` ×5 | reachable |
| `/auth/signin` | sign-out redirect; `ProtectedRoute` | guard — bounces authenticated users to `/` (correct) |
| `/auth/signout` | **NONE** | **orphan** — action route, exercised at end of walk |
| `/oauth/callback` | **NONE** — by design | programmatic target, renders `null` |

**Walk confirmation:** every chip route was reached via its chip; all 5
global tabs work; no ghost constants (every href in the 3 nav constants
resolves to an existing `app/` file); every reachable route has at least
one UI path. The only routes not reachable by UI are the 3
deep-interaction-only ones above (data-gated, not nav-broken) plus the 2
orphan log-only routes (Section 3).

## 3. Orphan routes (2)

- **`/auth/signout` — zero inbound links (orphan).** Registered in the
  AppShell Stack + `routeTitles` but nothing links to it: settings
  "Cerrar sesión" now goes directly to `/auth/signin`. It is an action
  route (signs out on render, redirects), so it was exercised at the very
  end of the walk precisely because it signs the shared session out.
- **`/oauth/callback` — zero inbound links by design.** Programmatic
  native OAuth deep-link target; renders `null`; no UI. Not a problem.

Contrast with the prior nav-audit (6 orphans): all six web-only views
(`/finance/summary`, `/finance/spending-by-hour-store`,
`/workouts/timeseries`, `/workouts/plan-vs-actual`, `/health/trends`,
`/health/goal-history`) are now wired into chip bars (commit `44312537`)
and were reached via their chips in this walk. These two are the only
orphans left; both are log-only routes, not screens.

## 4. Cross-view inconsistencies and data findings

Tags: **[bounded]** = bounded, mechanical fix (no redesign implied);
**[decision]** = needs a human decision (redesign or platform choice);
**[recorded]** = intentional / pre-existing / seed artifact or platform
limitation, noted so it is not mistaken for a defect. Screenshot citations
are short names in `docs/tasks/full-visual-audit-2026-09-16/screenshots/`.

1. **[bounded] Two different "this month" numbers, one screen apart.**
   Root MES row: Gastos 7.585,00 / Crédito 399,99; `/finance` MES row:
   Gastos 7.984,99 / Crédito 0,00 — while root's RESUMEN row is four zero
   cards (`root-desktop.png`, `finance-desktop.png`).
2. **[bounded] `/finance/summary` September contradicts `/finance` MES.**
   Ingresos 1.800,00 vs 23.500,00; Gastos 1.334,99 vs 7.984,99 (diff
   exactly the 6.650,00 planned recurrings); Crédito 399,99 vs 0,00; and
   "Recurrentes: Sin datos" for the current month despite 6.650,00 of
   planned recurring spend (`finance-summary-mobile.png`). Note: the screen
   is **not** empty — 4 saved monthly summaries (contradicts the
   `ROUTE_INVENTORY.md` "Empty state" claim, see Section 7).
3. **[bounded] Each recurring rule is rendered 7 times.** `/finance/recurrentes`
   lists 14 rows: "DevSeed · Nómina mensual" ×7 (+3.100,00) and "DevSeed ·
   Alquiler mensual" ×7 (−950,00) — 14 "Editar" affordances for 2 real
   entities; PREVISIÓN ANUAL is all 0,00 on the same screen that totals
   21.700,00 income; the bubble transactions sheet repeats the same rule 7×
   with no month label (`finance-recurrentes-desktop.png`,
   `finance-budget-bubble-transactions-mobile.png`). The drill-in level
   says "1 categorías" while showing 2 sub-bubbles.
4. **[bounded] Store list is not deduplicated.** 11 rows including "DevSeed
   · Farmacia Centro" ×4 and "DevSeed · Mercadona" ×4 plus Zara, Spotify and
   a plain "Mercadona" — the 2 seeded stores each appear 4 times, with no
   per-store metadata to tell duplicates apart; "DevSeed · Mercadona" and
   "Mercadona" also appear as two separate rows in the por-tienda table
   (`finance-stores-mobile.png`, `finance-spending-by-hour-store-mobile.png`).
5. **[bounded] Spending-by-hour-store counts don't reconcile.** "21 de 33
   movimientos tienen hora" while the hour table lists 17 rows; 21+14=35 >
   33 total, so the two header stats count overlapping sets
   (`finance-spending-by-hour-store-desktop.png`).
6. **[decision] `/finance/configuration` ≡ `/finance/accounts` at two URLs,
   no chip state.** Byte-identical content (same 5 account cards); the
   "Cuentas" chip lands on `/finance/configuration` (page title
   "Configuración" over an accounts list — label/content mismatch) and
   `/finance/accounts` is only reachable via "Ver cuentas", with the chip
   bar showing no pressed state there
   (`finance-configuration-desktop.png`, `finance-accounts-desktop.png`).
7. **[decision] Two "budget" concepts never connected.** An implicit monthly
   plan is active (6.650,00 planned / 34% consumed on the Presupuesto tab)
   while Configuración says "Aún no tienes presupuestos. Crea el primero.";
   the rename/archive pencil modal is **unreachable in the seeded state**
   (pencil exists only on budget rows; no rows exist), and the empty-state
   CTA invites creating a budget that would duplicate the implicit plan
   (`finance-budget-desktop.png`, `finance-budget-settings-mobile.png`).
8. **[bounded] Funding math unexplained until the warning is read.** "Necesario
   este mes 6660,00 € / Necesitas enviar 6650,00 €" only reconciles after
   reading the "Planificado sin cuenta 10,00 €" warning; the plan asks
   DevSeed · Nómina (balance 0,00) to send 6650,00 €
   (`finance-budget-funding-sources-mobile.png`).
9. **[bounded] `/finance/loans/[id]` is data-dead.** An unknown id renders
   "Cargando…" indefinitely — no not-found, no error, no back affordance
   beyond the chip bar — and no loan exists to give it a real id
   (`finance-loans-sample-desktop.png`).
10. **[bounded] Wealth reads as broken-empty.** All-zero balances; the single
    seeded asset is named "TaskF asset" (type Otro, 0,00) — a test artifact
    on an otherwise empty screen; the top-up sheet contradicts itself:
    "Máx" enabled while "Capacidad disponible: 0,00 €" and Aportar is
    disabled, and "1,00 € restante" references a goal while the card shows
    OBJETIVO "—" (`finance-wealth-desktop.png`,
    `finance-wealth-emergency-topup-mobile.png`).
11. **[bounded] Raw i18n key `common.empty` rendered in the UI** — in the
    funding-sources modal, Inversiones group (0 accounts), on **both**
    viewports (`finance-budget-funding-sources-desktop.png`,
    `finance-budget-funding-sources-mobile.png`).
12. **[bounded] Untranslated English values in health.** The Medicación table
    shows raw zone values "stomach" / "abdomen" while the injection form
    uses Spanish chips (Estómago/Brazo/Muslo/Otro); lowercase "mounjaro";
    an injection cycle card leaks the raw key prefix
    `medication.DevSeed · TestMed` (`health-trends-desktop.png`,
    `health-injection-day-mobile.png`, `health-desktop.png`).
13. **[bounded] Stale "abril de 2026" header notes contradict the own
    charts.** Trends header claims "32 de 34 registros son de abril de
    2026" while the steps series below shows 12 records spanning
    02/06–24/08; the goal-history note again claims most records are
    April while its chart range is June–August
    (`health-trends-desktop.png`, `health-goal-history-desktop.png`).
14. **[recorded] First-paint transient "no está configurado".** On first
    paint all five trends sections briefly show "Este tipo de registro no
    está configurado" before local data settles (~2 s) — a transient that
    could be mistaken for a real empty state (health-trends console note).
15. **[recorded] Goal-history seed artifact.** Three monthly goal changes
    (06 → 7.000, 07 → 8.000, 08 → 9.000) all share one "Establecida
    09/14/2026" date — three months established in one seed second
    (`health-goal-history-desktop.png`).
16. **[bounded] Settings shows the ingestion secret in full plaintext**
    (`rcd_4c148309…` rendered in full, one-click Copiar beside it, "No
    compartas este secreto" warning); the second theme is labeled
    **"Serene Pulse"** in the UI while `theming.md` calls it `modern`
    (label drift) (`settings-user-desktop.png`).
17. **[bounded] Dev test-login button visually indistinguishable from
    OAuth.** "Entrar como cuenta de prueba" (a `__DEV__`-only button) is
    styled identically to the GitHub/Google buttons — no "dev" marker
    (`auth-signin-desktop.png`).
18. **[recorded] The workout day strip cannot reach August on web —
    accepted as a known platform limitation.** The window is fixed at 1–22 sep; prepending
    older dates requires `userScrolledRef`, set only by
    `onScrollBeginDrag` — which react-native-web **never fires** (no call
    site in `dist`) — while the "Día anterior / Día siguiente" arrows only
    scroll the window and never change the selected day (verified: 19
    clicks → no selection change). Consequence: the only month with
    plan/workout data is unreachable, and `workouts-day-planner` +
    `workouts-workout-detail` are not capturable on web
    (`workouts-desktop.png`, pass-c1 root-cause note).
19. **[bounded] Empty per-day area on all 22 September days.** The dashed
    "Día sin rutina asignada" card can never render: `getAssignmentForDay`
    returns `null` on unassigned days, which the day-key check maps to
    `undefined`, and the empty state renders only for `null` (the i18n keys
    exist; a test encodes the `undefined` behavior). Meanwhile Home claims
    "Sin rutina asignada" for the same day while `/workouts` shows neither
    a routine card nor the empty state (`workouts-desktop.png`,
    `root-desktop.png`).
20. **[bounded] Workout numbers contradict each other on screen.** Monthly
    goal 8.000 vs "Necesarios/día 15.000" (Restante 240.000 = 16 days ×
    15.000) (`workouts-desktop.png`).
21. **[recorded] The "annual" plan-vs-actual map renders only the one
    populated month.** A single August-2026 row; the rest of the year is
    absent rather than shown empty; the 31 day cells are the tightest fit
    at 390px (still legible) (`workouts-plan-vs-actual-mobile.png`).
22. **[bounded] Inconsistent budget-creation step count.** The type-picker
    ("Fijo mensual" / "Meta de ahorro") appears **only** after the Ahorros
    pillar; Gastos/Ingresos skip it and go straight to the rule form — and
    the Gastos rule pre-fills the category "DevSeed · Nómina", an
    income-named category, so the first impression is a rule for the wrong
    pillar (`finance-budget-create-type-mobile.png`,
    `finance-budget-rule-form-mobile.png`,
    `finance-budget-create-pillar-desktop.png`).
23. **[recorded] Create-routine trigger is the sheet footer, not a "+".**
    The actual affordance is the "Nueva rutina" footer action inside the
    "Selecciona una rutina" sheet; no visible "+" exists in the rail
    (`workouts-create-routine-desktop.png`; corrects the ROUTE_INVENTORY
    trigger description).
24. **[bounded] Movimientos: dense header zone + unlabeled third column.**
    Credit-card rows carry a third unlabeled amount column (running balance
    350,00 → 470,00 → 481,99 → 731,99) that never gets a label in the
    accessibility tree; two stacked tab pairs (7 finance chips +
    Resumen/Movimientos) make the header zone dense; everything renders the
    same on mobile (`finance-desktop.png`, `finance-mobile.png`).
25. **[bounded] Misleading empty-form placeholders.** Account form name
    placeholder "Banco principal" (suggests an existing account);
    recurring form "Alquiler" + Importe 500; loan form 10.000,00 € /
    5 % / 60 meses (reads as a pre-computed loan, not defaults); budget
    create pre-filled "Mi presupuesto" (reads as an existing budget)
    (`finance-accounts-account-form-desktop.png`,
    `finance-recurrentes-recurring-form-desktop.png`,
    `finance-recurrentes-loan-form-desktop.png`,
    `finance-budget-create-budget-mobile.png`).
26. **[bounded] Forms accept empty values.** The weight form's Guardar is
    enabled with the weight field empty (0 placeholder); the measurements
    form has all 8 fields "--" with Guardar enabled — no visible validation
    gate (`health-log-weight-desktop.png`, `health-log-measurements-desktop.png`).
27. **[bounded] Empty-sheet affordances confusing.** Filters sheet: with no
    filters active, "Limpiar todo" is disabled while "Aplicar" is enabled;
    split-transaction sheet: the two pre-created zero lines look like an
    error state — nothing signals they are ready-to-fill templates
    (`finance-filters-desktop.png`, `finance-split-transaction-desktop.png`).
28. **[recorded] `/social` renders a hard error on dev.** The
    RouteErrorBoundary alert ("Algo salió mal en Social") is the entire
    page plus a dev-only badge `! [CONVEX Q(social/friendships:listFriends`
    — 2 console errors, `listFriends` "ran multiple paginated queries"
    (`convex/social/friendships.ts:62`): a pre-existing stale dev build,
    not fixed in this pass (`social-desktop.png`, `social-mobile.png`).
29. **[recorded] `/hogar` is the intentional placeholder.** "Próximamente —
    Mascotas, Quehaceres, Despensa" centered on an otherwise empty page
    (`hogar-desktop.png`).

## 5. Cross-view inconsistencies vs `theming.md`

Honest coverage note first: **the audit ran on the default cupcake theme
only** — `modern` was never walked, so no cross-theme comparison is
possible from this audit; everything below is single-theme observation
plus the documented `theming.md` state.

What the walk actually found:

1. **Mostly "—"** — the Theming line in the observation files is "—" for
   nearly every target: no live token violation was *observed* on cupcake.
2. **The category form's 16 fixed hex swatches** (`#EF4444`…`#10B981` +
   "Auto", `finance-categories-category-form-desktop.png`) are hardcoded
   Tailwind values that never change between cupcake/modern — a fixed
   **data-color** palette, the documented carve-out in `theming.md`
   (`ColorPickerField` / `pillarColors`: user-content colors, not chrome).
   The only non-token color surface observed in the walk.
3. **"Serene Pulse" naming mismatch** — settings labels the second theme
   "Serene Pulse" (`settings-user-desktop.png`) while `theming.md` calls
   it `modern`. Label drift between UI and docs.
4. **Known long-tail not re-verified visually** — `theming.md` §3's
   documented issues (finance hardcoded chart/bubble/pillar/shadow
   literals: BubbleCanvas, YearGrid zebra, `#fff` instead of `onPrimary`;
   health chart teal literals; CSS-var bridge gaps — `accent`/`inputBg`/
   `navbar`/`cardAlt` omitted, `warning` missing entirely; ~25 `isModern`
   branches) were **not** re-checked in this walk because they only
   manifest when switching to `modern`. They remain as documented in
   `theming.md` until a modern-theme re-run (Section 7).

## 6. Options — desktop shows full detail, mobile shows only the useful summary

Trade-offs only. No recommendation; the human picks (AGENTS.md rule 6).

**Baseline (what the walk found on mobile today):** all 29 modals render as
near-full-screen centered cards (Sheet is width `min(560, vw−2·pad)`,
max-height `vh−24` — at 390×844 effectively a full-screen card) or
full-width bottom sheets; all 22 screens render the **identical content
stacked vertically** as desktop — no sections hidden, **nothing clipped
anywhere** in the 102 screenshots; the 7-chip finance bar becomes a
horizontal scroll row; dense tables fit (5-column summary table, 9-row
hour table; the 31-cell month row is the tightest fit, still legible).
"Mobile shows only the useful summary" is therefore a **new** behavior —
today mobile is a compressed copy of desktop, not a summary.

Options per view type, each grounded in an observed example:

### 6.1 Dashboards (`/`, `/finance`, `/finance/wealth`, `/finance/recurrentes`)

**Option DA1 — Full parity (status quo): same content at both widths, stacked.**
Today's behavior: e.g. `root-mobile.png` — all cards fit above the bottom
nav, identical to desktop.
- Trade-off: smallest diff (no new renditions, zero new a11y surface) and
  no data hidden anywhere; but on mobile the top of `/` reads "nothing"
  (four zero RESUMEN cards) while the populated MES row is below, and
  `/finance`'s header zone (7 chips + tab pair) takes a bigger share of a
  small screen.

**Option DA2 — Mobile summary cards with drill-in: KPI cards first, full dashboard behind a tap.**
Mobile shows only the populated, useful numbers (root: MES
Ingresos/Gastos + "Abrir finanzas"; `/finance`: SALDO TOTAL + budget burn +
last 3 movements; wealth: only non-zero cards or the single asset) with
tap-through to the current full view.
- Trade-off: fixes the "top reads as nothing" on `root-mobile.png` /
  `finance-wealth-mobile.png`; but two renditions per dashboard to build
  and keep in sync (drift risk), each its own axe check, and the summary
  must still expose the same fields or it recreates a data gap.

**Option DA3 — Demote zero/low-signal sections on mobile: keep full content, collapse empty blocks.**
Collapsing (not hiding) zero-state sections (root RESUMEN zeros, wealth
empty goals, the all-0 PREVISIÓN ANUAL card) behind a "Ver todo" toggle on
mobile only.
- Trade-off: no new screen, just reordering, and zero states stay
  discoverable; but "what counts as low-signal" is a content heuristic —
  applied today it would hide exactly the sections that are all-zero
  because the seed is mostly empty, and the same rule would hide real data
  later — so it is a per-section judgment, not a mechanical rule.

### 6.2 Lists (Movimientos, recurrentes, stores, categories, sync logs)

**Option LA1 — Full parity (status quo): every row, every column, both widths.**
Movimientos rows render the running-balance column and cycle badges
identically at 390px (`finance-mobile.png`: nothing clipped).
- Trade-off: nothing hidden anywhere; but `/finance/recurrentes` becomes a
  very long scroll with 14 identical pairs and 14 "Editar" affordances for
  2 real entities, and the densest rows (3 amounts + 2 badges) render the
  same at 390px.

**Option LA2 — Hide low-frequency columns on mobile: drop running balance + cycle badges.**
Mobile rows keep name/amount/category; the third (unlabeled running-balance)
column and the "No vinculada a un ciclo de pago" badges go.
- Trade-off: rows become compact and both density findings disappear; but
  the running balance is the only per-row running context — hiding it
  means the same data has different availability by viewport, and the
  column would need a real label first (it has none in the a11y tree
  today).

**Option LA3 — Dedup first, then summarize: entity-level list on mobile, raw rows behind a tap.**
Mobile shows 2 recurring rules (with total/count) and 2 stores instead of
14/11 rows; the raw list stays on desktop.
- Trade-off: directly attacks the ×7/×4 duplication findings
  (`finance-recurrentes-mobile.png`, `finance-stores-mobile.png`); but the
  duplication is a data-layer problem (also visible on desktop — the 7
  identical planned rows in the bubble sheet), so a mobile-only treatment
  hides the symptom on one viewport while the underlying bug remains; this
  option only makes sense together with the dedup fix.

### 6.3 Detail views (loans/[id], bubble transactions sheet, injection cycle, goal detail)

**Option XA1 — Full parity (status quo).**
Detail sheets render identically at both widths
(`finance-budget-bubble-transactions-desktop.png` / `-mobile.png`).
- Trade-off: zero work; but the 7-identical-rows planned list and the
  "Cargando…" dead state of `/finance/loans/[id]` are then equally
  confusing on mobile — and both are data/state fixes, not renditions.

**Option XA2 — Mobile summary card with drill-in: key numbers + 1 action, full detail behind a tap.**
E.g. the bubble sheet opens as a compact "DevSeed · Hogar — 6.650,00 €
planned / 6.650,00 € real" card on mobile; a loan detail would open as
amount + balance + next-payment.
- Trade-off: small screens skip the 7-row scroll and long tables; but two
  renditions per detail view (drift + axe cost), and the summary must
  include the context lines that make the numbers meaningful — the
  funding sheet's "Planificado sin cuenta 10,00 €" warning, or the
  6660 vs 6650 math is unexplained without it.

### 6.4 Forms / modals (transaction editor, recurring/loan forms, filters, health log forms)

**Option FA1 — Forms stay full-screen (status quo): no field hiding, near-full-screen sheets.**
All 29 modals are already near-full-screen cards on mobile; nothing clipped
in any of them.
- Trade-off: safest — hiding a form field risks hiding what gets saved —
  and the walk found no clipping; but the loan form (12+ controls) scrolls
  its header out of reach while editing the lower fields on mobile
  (`finance-recurrentes-loan-form-mobile.png`), and the 16-swatch category
  grid wraps to small tap targets.

**Option FA2 — Progressive disclosure: long forms grouped into sections, basic section open.**
Loan: Básico / Interés / Fechas; recurring: Básico / Programación — only
the first section expanded on mobile (optionally on desktop).
- Trade-off: fixes the header-overflow without hiding any field; but every
  long form needs manual sectioning, the sections must survive the desktop
  ≤560 centered layout unchanged, and the validation gap (weight/injection
  forms with Guardar enabled on empty values — `health-log-weight-desktop.png`)
  exists in either layout.

**Option FA3 — Quick-edit from the list: inline amount/frequency edits on rows; full form only for full create/edit.**
- Trade-off: fewer full-form opens on mobile (the 14 "Editar" affordances
  become 2 quick edits); but two editing paths to keep consistent, and the
  empty-value validation gap remains in both paths.

### 6.5 Heatmap / grid (plan-vs-actual, YearGrid, hour/store tables, summary table)

**Option GA1 — Full parity: same grid at both widths.**
31-cell month row cramped but legible at 390px
(`workouts-plan-vs-actual-mobile.png`); the 5-column summary table fits.
- Trade-off: zero new work; but the 31-cell row is the tightest fit found
  in the whole walk, and the "annual" map renders only the one populated
  month on both widths (Section 4 item 21).

**Option GA2 — Mobile shows the current month + totals; the year strip is desktop-only.**
Mobile: single-month grid + "Días planificados 8 · Entrenados 5 · Ambos 5"
summary; desktop keeps the year map.
- Trade-off: the cramped 31-cell row goes away and the summary numbers
  survive on mobile; but the year map is the whole point of the view —
  this makes it two different views by width, a new IA rule the app does
  not currently have.

**Option GA3 — Keep the grid, demote the secondary table on mobile.**
Mobile keeps heatmap + legend; the "Actividad real por día" table moves
behind a toggle.
- Trade-off: the screen stays short; but that table is the only place the
  per-day volumen (2.588) is visible, so demoting it hides the only detail
  the plan-vs-actual data has.

### 6.6 Placeholder (`/hogar`)

**Option PA1 — Keep the placeholder as-is (two lines centered), both widths.**
- Trade-off: zero work, stable tab landing; but a dead end inside the
  5-tab global nav on both widths (`hogar-mobile.png`: nothing else on the
  screen).

**Option PA2 — Viewport-conditional tab: hide the placeholder tab on mobile until content exists.**
- Trade-off: removes a dead tab on small screens; but a
  viewport-conditional global tab is new behavior with no precedent in the
  app's nav surfaces, and it changes the tab count between widths.

### 6.7 Error / auth states (`/social`, `/auth/signin`, `/finance/loans/[id]`)

**Option EA1 — Status quo: same alert and same buttons at both widths.**
`/social` shows the RouteErrorBoundary alert as the entire page
(`social-mobile.png`: full-width); `/auth/signin` shows 3 visually
identical buttons.
- Trade-off: zero work; but the two most confusing states found in the walk
  (a hard error on a 1/5 tab; a dev test-login indistinguishable from real
  OAuth) are then equally confusing on mobile.

**Option EA2 — Make non-production and dead-end states explicit (both widths): a "dev" marker on the test-login button; a not-found card with a back action for unknown loan ids.**
- Trade-off: both are bounded fixes (`auth-signin-desktop.png`,
  `finance-loans-sample-desktop.png`) that remove the most confusing
  states found; but the test-login marker is a branding/UX decision (a
  visible "dev" badge on an auth screen is unusual), and the loans
  not-found is a data-flow fix, not a rendition choice.

**Option EA3 — Mobile: retry-only card; desktop: full dev error badge.**
- Trade-off: small screens stay clean (the alert is already full-width on
  mobile); but the dev badge is diagnostic information that is arguably
  more needed on mobile, where the alert takes the whole page.

All options above keep the existing route set and the a11y floor (WCAG
2.1 AA, zero axe violations on the 8 floor routes) intact; any picked
option ships in small, independently-shippable batches with their own
regression gates (AGENTS.md rule 6).

## 7. Status and next steps

- **This document describes state and options only. Nothing is implemented
  here.** Implementing any Section 6 option or fixing any Section 4
  [bounded] item requires human sign-off per AGENTS.md rule 6 (decision
  picked, then small independently-shippable batches with their own
  regression gates).
- **What the human would need to pick:**
  1. Section 6 options — one per view type (they are independent per type,
     so mixes are fine).
  2. The 3 Section 4 **[decision]** items: #6 (which URL/label survives for
     configuration≡accounts), #7 (the two budget concepts + pencil-modal
     reachability), #18 (web day-strip platform limitation — native/web
     split, a web affordance such as a month picker, or accept it).
  3. The 21 Section 4 [bounded] findings — which enter a fix batch and
     which stay recorded.
- **Follow-ups (in no particular order):**
  - Re-run the audit on the **modern** theme — this walk was cupcake only;
    `theming.md`'s cross-theme claims are not re-verified visually (Section 5).
  - **`/social` fix** — stale dev build (`listFriends` double pagination;
    fixed on master, dev deployment stale). Pre-existing, [recorded] (4.28).
  - **Dedup question** — recurrentes ×7 and stores ×4: seed-script artifact
    or repository bug? A data-layer check is needed before any UI dedup
    option (4.3, 4.4).
  - **Web-platform day-strip limitation** — `onScrollBeginDrag` never fires
    in react-native-web; the two un-capturable workout modals stay
    unreachable on web until a web affordance exists (4.18).
  - **Stale inventory claim** — `/finance/summary` is no longer empty (4
    saved summaries); `ROUTE_INVENTORY.md` still says "Empty state".
  - **Screenshot baseline** — 6 pass-B desktop PNGs are mid-transition
    composites (re-verified live, not rewritten per plan); re-capture them
    before the screenshots are used as a visual baseline.
- **Verification performed for this document:** read-only synthesis — every
  finding above traces to `observations/pass-{a,b,c1,c2}.md` or
  `ROUTE_INVENTORY.md` (screenshot filenames cited inline); no Playwright
  run, no code changes, no new observations.
