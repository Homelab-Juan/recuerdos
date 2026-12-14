# FINDINGS — Session 0 exploration (2026-12-13)

One exploration pass over the tree at `2.0` @ `69a5b8d6` (branch `redesign/shell-2.0` created from it),
plus the mockup archives (extracted outside the repo; zips excluded via `.git/info/exclude` per D9),
plus one measured gate baseline (below). Later sessions must not re-explore or re-measure; if reality
contradicts this file, state the discrepancy in the task note instead of re-running the baseline.

## 1. Stack (verified pins, `web/package.json`, all exact)

- React 19.3.1 + ReactDOM 19.3.1, Vite 8.4.2 (`@vitejs/plugin-react` 6.3.1), TypeScript 5.9.3.
- Mantine 9.9.1 (`@mantine/core`, `@mantine/hooks`) — the mandated component system (AGENTS.md §4,
  DESIGN.md §1). `@phosphor-icons/react` 2.1.10 — the icon set (product-owner standard since
  `sha-c44ce12`); new icons come from Phosphor only.
- TanStack DB family RC (`@tanstack/db`, `@tanstack/react-db`, browser-db-sqlite-persistence
  1.0.0-rc.1.8), `@tanstack/query-db-collection` 1.5.4, `@tanstack/offline-transactions` 1.2.1.
  Out of scope for the redesign: schema, sync and API contracts do not change.
- Go server embeds the web build (`server/internal/static/dist`, synced via `make static-sync`);
  single-origin prod (`https://recuerdos.juancasa.party`, LAN-only). Vite dev proxies `/api`
  (`web/vite.config.ts`, `API_PROXY_TARGET`).
- Tests: Vitest 5.1.2 (63 unit tests, 11 files), Playwright 1.66.0 e2e (5 specs/scripts; see §7).
  CI is image-only since `8bdd114` (owner decision): the Docker build typechecks/compiles, but all
  test gates run locally. No a11y gate exists yet (task 20 adds the sweep; axe is *not* installed —
  adding it would be a new dependency needing approval; prefer manual/Playwright checks).

## 2. Mockups consulted

- `Recuerdos 2.0 — App shell redesign-png.zip`: 8 PNGs (Desktop Finance Summary, Finance
  Transactions + add sheet, Global settings, Health Settings, Health Summary, Health Trends;
  Mobile Menu open, Mobile Summary). Viewed in Session 0.
- `Recuerdos 2.0 — App shell redesign-project.zip`: 8 `.dc.html` prototype pages + `README.md` +
  `canvas.json`. Read `Main.dc.html` fully; grepped the rest.
- The prototype palette is exactly the SPEC token palette, plus two one-offs: `#4A5158` (2×) and
  `#2A1C1A` (1×, health-active chip wash). The prototype loads Inter from Google Fonts — superseded
  by D2 (system stack). Prototype figures/accounts ("Revolut A Conjunta", balances) are fake demo
  data and must never be copied as data (SPEC principle 5). The spec text remains source of truth;
  mockups only corroborate layout details the spec already states (sheet 440px, FAB, kebab panel,
  trends single-point state copy matches the shipped UI copy).

## 3. Current shell and navigation (what tasks 05–09, 19 replace)

- `web/src/main.tsx`: `MantineProvider defaultColorScheme="auto"` with **no theme prop** — all
  colors today are Mantine defaults / named colors (`blue`, `green`, `red`, `gray`, `orange` badges
  in `web/src/App.tsx`). No CSS custom properties, no webfont; `web/index.html` hardcodes
  `theme-color #1a1b1e`. Token work (task 01) starts from zero mapping, per D8.
- `web/src/App.tsx` (authenticated shell): Mantine `AppShell` header 56px; wordmark; `HealthBadge`
  (own `useHealth()` poll of `/api/v1/healthz` with online/visibility refetch — reusable for the
  "API OK" pill, task 05); username text; standalone Log out button gated by the
  logout-with-pending modal (`onLogoutClick` → `refreshPending()` → block/discard flow, ADR 0011
  D8 — this gate must survive into the user menu, task 05); gear `ActionIcon` (Phosphor `Gear`,
  `data-testid="settings-btn"`, toggles settings view); `SegmentedControl` Finance|Health
  (`data-testid="app-nav"`); body `Container size="lg"`.
- Views are `useState<'finance'|'health'|'settings'>` (`App.tsx:267`). **There is no client router.**
  The only URL parsing is `inviteTokenFromUrl()` (`/invite/:token`, `?invite=`).
- Mixed Settings view today (`App.tsx:574-583`): `HouseholdPanel` + `SettingsCard` (theme switch +
  This-device sync status from `FinanceSyncStatus`) + `HealthDeviceSettings`. SPEC/D4 split this:
  global `/settings` keeps Household/Appearance/This device/Account (task 10); health device moves
  to `/health/settings` (task 18 — interim: it remains in the global page until task 18 lands).
- `FinancePanel` **stays mounted (hidden)** while Health/Settings show (`App.tsx:556-565`): its
  offline runtime, sync-status reporting (`onSyncStatus`) and the logout gate depend on that
  lifetime. This is why D6a (app-level finance provider, task 03) precedes every page split.

## 4. Finance panel inventory (what tasks 11–14 extract; nothing may be dropped)

`web/src/finance/FinancePanel.tsx` is one stacked scroll:

- Summary card (`finance-summary`): `summary-total/shared/private`, unavailable state, meta line
  (period + last-synced + stale). Period state `from/to` lives in the panel (defaults: month start
  → today local). Spec presets (This month / Last 30 days / Custom) are new UI over the same
  `from/to` fetch.
- `AccountsSection`: list (`account-list`, `accounts-empty`), inline create form
  (name/type/visibility/opening balance, `account-visibility`, `create-account-btn`), rename +
  archive actions. → Accounts page + sheet (task 13).
- `TransactionsSection`: inline create form (kind toggle, account select, amount, date, category,
  store; `txn-account-select`, `txn-amount`, `create-transaction-btn`), inline edit form
  (`txn-edit-form`, `txn-edit-save`), filters/list (`txn-item`, `txn-pending-badge`,
  `transactions-empty`, working-set note). → Transactions page + Add/edit sheet (task 12).
- `TransferSection` (from/to/amount, `create-transfer-btn`): becomes the Transfer segment of the
  Add sheet (D4, task 12). Transfer rows must keep ADR 0010 privacy projections: a shared-side
  cross-visibility leg renders as a plain inflow/outflow with **no** "Transfer" badge or counterpart
  text for single-leg viewers (DESIGN.md §4); the distinct visual treatment applies only where the
  viewer sees both legs.
- `TaxonomySection`: categories (edit name, edit kind expense/income/both, archive/unarchive,
  hard-delete archived+unused — `category-item`, `edit-category-name`, `edit-category-kind`,
  `delete-category-btn`), stores/payees CRUD (`Payee` UI label is "Store"; API/DB identifiers stay
  `payee`). Groups are in the API (`/category-groups`); the current section renders categories and
  payees — task 14 must verify groups coverage against the API and not silently drop group CRUD if
  it surfaces. → Finance Settings (task 14).
- Conflict cards, pending/failed ops, diagnostics and storage warnings are rendered by the panel
  (`finance-conflict`, `conflict-reapply`, alerts). Pages are pure views after task 03, but these
  first-class states must remain reachable (conflicts on Transactions/Summary surfaces; queued
  count in global This device). Do not bury them.
- Summary API already backs every SPEC stat card: `FinanceSummary` (`web/src/finance/api.ts:164-174`)
  has `totalBalanceMinor`, `sharedBalanceMinor`, `privateBalanceMinor`, `incomeMinor`,
  `expenseMinor`, `netMinor`, `byCategory`, `recentTransactions`. No API change needed.

## 5. Health panel inventory (what tasks 15–18 extract)

`web/src/health/HealthPanel.tsx` holds one monolithic `load()` (device + events + weight series +
composition series) with an abort-guard; state: `device`, `events`, `weightSeries`, `compSeries`,
`trendKind` (default `'weight'`), `trendRange` (default `'90d'`), `selectedId`/`detail`.

- Latest hero (`health-latest`, `health-latest-weight/date`, `health-weight-diff`,
  `health-latest-view-btn`, null-UTC note) → Health Summary (task 15).
- Composition cards for `PROMINENT_COMPOSITION` = body_fat_percent, water_percent, muscle_percent,
  lean_body_mass, protein_percent (`web/src/health/metrics.ts:87`) + secondary list
  (`health-composition-secondary-*`: kinds with points outside that set, e.g. impedance, bone mass,
  BMR, visceral fat, metabolic age from `METRIC_REGISTRY`) → SPEC "More metrics" (task 15).
- Trend card (`health-trend-card`, `health-trend-select`, `health-trend-range`, `TrendChart`,
  `trend-empty`, `health-trend-sparse` single-point state, null-UTC note) → Trends page (task 16).
  `RangeKey = '30d' | '90d' | '1y' | 'all'` with labels "30 days/90 days/1 year/All"
  (`web/src/health/series.ts:14-21`) already matches SPEC; gap line-breaks exist (`MAX_GAP_MS` =
  90 days, `segmentByGap`). Metric *chips* replace the current select (task 16).
- `MeasurementRow` + `MeasurementDetail` (`health-detail`, back button) exist but the Recent/All
  lists were removed from the render in an earlier owner-requested change; detail is reached from
  the latest hero. SPEC reintroduces a Measurements history list (task 17) — intentional
  supersession, detail opens as sheet per D1. Data: `fetchMeasurementEvents({limit, cursor})`.
- `HealthDeviceSettings` (`web/src/health/HealthDevicePanel.tsx`): device summary + pairing panel
  (generate token, revoke). Today in global Settings; → Health Settings (task 18), split into
  paired-scale card / pair-new-scale card / Danger zone with confirmation. The summary also feeds
  the Health Summary "Scale paired · active \<time\>" pill (task 15) via `deviceSummary()`.

## 6. Routing, legacy map, and coexistence with non-registry flows

Legacy routes today: **only** `/invite/:token` and `/?invite=…`. There are no deep links to views,
so the legacy map is trivial; views were state, not URLs.

| Legacy | New target |
|---|---|
| `/` | last-used domain summary (D1 hint, task 02), else `/finance/summary` |
| `/finance`, `/health` | redirect to their `/summary` (SPEC) |
| any unknown path | redirect to `/finance/summary` (D1) |
| `/invite/:token`, `?invite=` | unchanged; matched **before** the registry (D1), never registered |
| in-app state views (finance/health/settings) | `/finance/summary`, `/health/summary`, `/settings` |

Coexistence rules (binding for tasks 02/03/05):

- **Login/invite are not registry routes.** `Mode` state (`loading|poc|login|invite|authenticated`)
  stays in `App.tsx` above the router outlet; unauthenticated deep links to registry paths render
  the login screen (session check decides), and after login the router resolves the path normally.
- **PoC panel stays dev-only.** It renders only when the session endpoint reports `pocDevMode`
  (`APP_ENV=development|test` + `POC_DEV_MODE=1`; production refuses to start otherwise) — it is not
  a route and must never enter the registry or the prod bundle behavior. Note `App.tsx:35-39`: the
  PoC is deliberately not lazy-split because the SW precache scans `index.html` assets.
- **Offline hints stay non-secret UI hints.** `recuerdos-last-mode` and `recuerdos-last-scope`
  (user/household IDs + login name only) restore the shell offline; the server session remains
  sole authority. Task 02 extends the hint with last domain for the `/` redirect, cleared on
  server-confirmed unauthenticated (same places `clearScope()` runs today). Never store tokens.
- **Service worker navigation:** verified OK, no task needed. `web/public/sw.js:75-93` is
  network-first for navigations and falls back to the cached `/index.html` shell, so an offline
  launch on `/finance/transactions` serves the precached shell and the client router then resolves
  the path. Online, the Go server's SPA fallback (`server/internal/api/server.go:120`) serves
  `index.html` for client routes (covered by `TestStaticAndSPAFallback`). Caveat for task 02: keep
  the bundle single-entry as today (no lazy route chunks); the precache BFS would find referenced
  chunks, but single-bundle avoids offline-launch regressions entirely.

## 7. i18n, formatting, theme today — and the recorded deviation

- **No i18n system exists** (no library, no dictionary, no locale state): copy is hardcoded English
  strings in components. SPEC's "through the existing i18n" assumption is false for this repo.
  **Deviation (D3, recorded here as required):** no i18n framework is added; new strings go through
  a typed `t(key)` helper over one English dictionary (`web/src/copy/en.ts`, task 01) so a locale
  later is mechanical. Module boundaries unchanged.
- Money: `formatMinor` (`web/src/finance/money.ts:22`) is float-free manual es-ES grouping
  (`1.234,56 €`) — kept unchanged per D3; do **not** swap to `Intl.NumberFormat` (2^53-safety
  rationale in the file header). Parsing stays string-arithmetic. Tabular numerals are a CSS
  concern (task 01), not a formatter change.
- Dates: health times use `Intl.DateTimeFormat` in the viewer zone with recorded-local context
  preserved (`web/src/health/time.ts:48,61`, heavily unit-tested incl. DST edge cases — do not
  regress). Finance dates are `YYYY-MM-DD` local strings (`todayLocalDate`).
- Theme: Mantine `useMantineColorScheme` Light/Dark/Auto already shipped (persisted, task 10 keeps
  it as Appearance). Breakpoints are Mantine's (`sm` = 48em = 768px — matches SPEC's mobile cut).
  `prefers-reduced-motion`: Mantine handles transitions internally; custom motion must respect it
  (SPEC) — no custom animation is planned beyond Drawer/Menu defaults.

## 8. Gate baseline (measured once, 2026-12-13, at `69a5b8d6` on branch `redesign/shell-2.0`)

Exact commands and outcomes. **Never re-measured later** — tasks run their own fast gates and
compare against this table; a failure is a regression only if it was green here.

| Gate | Command | Outcome |
|---|---|---|
| typecheck | `npm run typecheck --prefix web` | PASS (exit 0, silent) |
| lint | `npm run lint --prefix web` | PASS (silent) |
| unit | `npm test --prefix web` | PASS — 11 files, **63/63 tests** |
| build | `npm run build --prefix web` | PASS — `index` JS 1,105.40 kB (gzip 316.76 kB); pre-existing chunk-size warning |
| go vet | `go vet ./...` (in `server/`) | PASS (silent) |
| go test | `CGO_ENABLED=0 go test ./...` (in `server/`) | PASS — cmd, api, finance, health, identity, platform, pocnotes ok (`internal/static`: no test files) |
| docs | `make docs-check` | PASS — 200 internal links / 43 md files / 19 required docs (counts grow when redesign docs land; that is expected, not a failure) |
| e2e auth | `bash web/e2e/run-auth-e2e.sh` | PASS — 3/3 |
| e2e finance | `bash web/e2e/run-finance-e2e.sh` | PASS — 1/1 |
| e2e health | `bash web/e2e/run-health-e2e.sh` | PASS — 1/1 |
| e2e offline | `bash web/e2e/run-offline-finance-e2e.sh` | PASS — 7/7 (51.8s) |

Not run, explicitly: `web/e2e/run-e2e.sh` (PoC spec) — excluded from the four-script baseline set;
its default port 18080 was occupied on this machine by a leftover dev server. It remains a
dev-only demonstrator, not a redesign gate.

How e2e runs locally (each `run-*-e2e.sh`): production web build → `make static-sync` (copies
`web/dist` into the Go embed dir) → `go build` → CLI bootstrap with piped stdin into a fresh
`mktemp` `DATA_DIR` → server with `APP_ENV=test` on its port (auth 18081, finance 18082, health
18083, offline 18083 — scripts are sequential-safe; override via `AUTH_PORT`/`FINANCE_PORT`/
`HEALTH_PORT`/`OFFLINE_FINANCE_PORT`) → Playwright against `POC_BASE_URL=http://127.0.0.1:$PORT`.
Equivalent make targets exist for auth/finance/offline (`make auth-e2e` etc.); health has only the
script. Each script rebuilds the web app, so a stale `web/dist` is never silently tested.

## 9. Conflicts with existing docs (task 00 owns reconciliation, per D5)

- `DESIGN.md` §2 prescribes `AppShell.Navbar` + Burger, "no separate bottom bar in v1", and six
  destinations (Home · Finance · Training · Health · Assistant · Settings). SPEC supersedes the
  shell mechanics (topbar + domain navbar + mobile bottom tab bar + registry, Finance/Health only
  today; future domains are registry entries, not placeholders). §2's remaining principles
  (Mantine-first, server authority, no leaked private markers) stand.
- `DESIGN.md` §3 prescribes the system font stack — D2 confirms it; SPEC's Inter is superseded.
  §2/§3 patches + a short ADR are task 00 (docs only, before any code).
- `DESIGN.md` §4/§5/§6 (privacy markers are text, truthful states, confirmation for destructive
  actions, conflict UX) are **not** superseded and bind every page task.
- Owner changes superseded by this redesign, intentionally: header gear button + standalone Log out
  (shipped in `sha-c44ce12`), segmented Finance|Health switcher, health Recent/All lists removal
  (history returns as the Measurements page), "sync status in Household card header" (moves to
  global This device, SPEC). E2E selectors referencing them are updated task-by-task (D7).

## 10. Open risks carried into the tasks

- Finance runtime lifetime (task 03) is the critical path: pages must mount/unmount freely while
  principal switching, logout-with-pending, conflict handling and sync reporting keep working.
  Any behavior change here fails the offline e2e — by design.
- Health `load()` abort/stale-response handling must survive the provider extraction (task 04);
  a prior bug class lived here (stale error after abort).
- Mantine `Drawer` bottom-on-mobile + focus return to trigger on iOS Safari needs verification in
  tasks 09/12 (focus trap, Esc, scrim).
- Route-change focus management (D1: focus `<h1 tabindex={-1}>` + aria-live) must not fight panel
  remounts or the offline shell restore.
- E2E selector churn is the main regression vector; D7 (specs updated in the same commit) is the
  mitigation. `data-testid`s are a de-facto contract — preserve names unless the task says why.
- Bundle is already >1 MB uncompressed with a chunk warning; the redesign must not add libraries
  (D1/D2/D8) and should not lazy-split (SW precache, §6).

## 11. Addendum 2026-12-13 (task 13 Step 0) — admin actions are online-only

Determined from `web/src/finance/store.ts`, `web/src/finance/outbox.ts` and
`web/e2e/offline-finance.spec.ts` (tasks 13/14 Step 0):

- `FinanceOpKind` is `'create' | 'update' | 'void' | 'transfer-create'` — transaction
  operations only. The runtime exposes exactly four queue functions
  (`queueCreateTransaction`, `queueUpdateTransaction`, `queueVoidTransaction`,
  `queueCreateTransfer`); there is no queue path for accounts, categories, groups or stores.
- Every administration mutation in the UI (`createAccount`, `updateAccount` rename,
  `archiveAccount`, category create/update/archive/delete, store create/update/archive)
  is a direct API call via `run()` in `panelActions.tsx`. Offline, these fail with a
  network error surfaced to the user; nothing is queued, nothing is claimed saved.
- The offline e2e exercises account creation only while online (before `setOffline(true)`).

**Consequence for tasks 13/14:** administration actions stay online-only — when offline
they are disabled with an inline explanation that a connection is required (never queued
silently). This resolves the A6 contradiction in those task files with evidence; task 14's
Step 0 is satisfied by this finding and applies the same treatment to taxonomy CRUD.
