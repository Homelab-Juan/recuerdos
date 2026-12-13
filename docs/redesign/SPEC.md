# Spec

Copied verbatim from the "Spec" section of `docs/redesign/PROMPT.md` (Session 0, 2026-12-13). Amendments below the copied text are binding and override the spec where they conflict.

### Principles
1. One always-visible topbar. Domains live there.
2. Each domain owns a navbar of its sections. The domain's Settings tab holds only that domain's settings.
3. Global settings is a separate page and is not mixed with any domain.
4. Create and edit forms open in sheets and are never inline on overview pages.
5. Show real states, including empty states. Never invent data.
6. The same IA across web and native. Drive routes and nav from one registry.

### Routes and registry
Create one typed registry (domain key, label, accent token, ordered sections with label, icon and route). Shell and tab bar render from it, so a future domain is one registry entry.
- `/finance/summary`, `/finance/transactions`, `/finance/accounts`, `/finance/settings`
- `/health/summary`, `/health/trends`, `/health/measurements`, `/health/settings`
- `/settings` (global) with sections Household, Appearance, This device, Account
- `/finance` and `/health` redirect to their summary. Map every legacy route to its nearest new route with a redirect and list the map in FINDINGS.md. Legacy deep links must not break.

### Tokens (dark theme; derive a light theme with equivalent roles at 4.5:1 text contrast, keep Auto)
- bg #121416, topbar/nav #15181B, surface #1A1D20, surface-2 #22262A, border #2C3136
- text #ECEAE4, text-muted #9AA1A8, text-soft #B3B9BF
- accent per domain: Finance #5FD4B8 (text on it #0B1F1A), Health #F29B8B (text on it #2A1511). Global pages use a neutral primary: bg #ECEAE4, text #121416.
- status: ok #3DDC97; chip info bg #16314A fg #8CC4F5; chip ok bg #123D2B fg #5EE0A0; chip purple bg #2A2540 fg #C4B5F5; danger bg #3A1616 fg #FFB4B4 border #5A2A2A
- Inter. h1 28/700 (24 on mobile), h2 16/600, body 14, label 13 muted, chip 11 uppercase 600 with 0.04em tracking. Tabular numerals for all money and metrics.
- radius: card 14, control 10, chip pill. Page padding 32 desktop and 16 mobile. Gaps 16 and 24. Touch targets at least 44px on touch layouts.
- Map these onto the project's existing theme mechanism as tokens. No hardcoded hex in components.

### Shell
- Topbar, 56px, sticky:
  - wordmark "Recuerdos"
  - domain links, with the active one on surface-2 and each preceded by an 8px dot in its accent
  - right side: "API OK" status pill, then a user menu button (initial avatar, username, chevron)
  - the user menu contains Settings (global, `/settings`) and Log out
  - the old standalone gear and Log out buttons are removed
- Domain navbar, 48px, sticky under the topbar:
  - small uppercase domain label, then tabs with icon and label
  - the active tab uses full-contrast text and a 2px underline in the domain accent, plus `aria-current="page"`
  - the last tab is the domain's settings, right-aligned and labeled "<Domain> settings"
- Mobile (below 768px):
  - topbar shows the wordmark, the current domain (dot and name) and a 44px kebab button (`aria-label="Open menu"`)
  - the kebab opens a panel under the topbar with a scrim, containing DOMAINS (Finance, Health; the active one has a check), then ACCOUNT ("Signed in as <user>", API status, Global settings, Log out); rows are 52px
  - the domain navbar becomes a fixed bottom tab bar, 68px plus safe-area inset, four items with icon above a 11px label, active in the domain accent
  - a 56px round primary-action button sits above the tab bar for Finance (Add transaction)
- Native apps use native header and tabs fed by the same registry.

### Screens
- **Finance / Summary**: title and period (presets This month, Last 30 days, Custom); primary "Add transaction"; four stat cards (Total balance with Shared and Private split, Income, Expenses, Net); Accounts card (name, Shared and Savings chips, balance, Manage link, dashed "New account"); Recent transactions card with empty state; footer "Server totals for <period> · last synchronized <time>".
- **Finance / Transactions**: filters row (period, account, category, store); table with Date, Store, Category, Account, Amount (right-aligned); empty state. "Add transaction" opens a right side sheet (440px) on desktop and a bottom sheet on mobile, with a scrim. Sheet fields: Expense/Income toggle, Amount (large), Account, Date, Category (optional), Store (optional); Cancel and Save in a footer.
- **Finance / Accounts**: account list with rename and archive actions; "New account" opens a sheet (name, type, visibility, opening balance).
- **Finance / Settings**: only finance-specific configuration.
- **Health / Summary**: "Scale paired · active <time>" pill and Refresh; Latest weight hero card (value, recorded time and timezone, "Measured by the scale" chip, "No earlier comparable weigh-in yet" when true, "View this measurement"); Body composition as five cards (Body fat, Water, Muscle, Lean body mass, Protein) each with a Trend link; More metrics as a list (impedance, bone mass, BMR, visceral fat index, metabolic age); a compact weight chart with an "Open Trends" link.
- **Health / Trends**: metric chips (Weight, Body fat, Water, Muscle, Lean body mass, Protein); range switch (30 days, 90 days, 1 year, All); a large chart; the "recorded measurements only, line breaks across gaps over 90 days" note; the single-measurement state; three small stats (Latest, Change over range, Measurements in range).
- **Health / Measurements**: history list; "View this measurement" opens one.
- **Health / Settings**: Paired scale card (status chip, paired time, app last active, latest measurement); "Pair a new scale" card with Generate pairing token (explain: generating alone revokes nothing; completing a new pairing replaces and revokes the old device); a separate Danger zone card with Revoke paired device, behind a confirmation.
- **Global Settings** (`/settings`): left section list and cards. Household (name, "you are Owner", members, Create invitation, invitations with status chips and expiry), Appearance (Light, Dark, Auto), This device (Online, queued count), Account (signed in as, Log out).

### Behaviour and accessibility
- Sheets: Esc closes, focus is trapped and returned to the trigger, `aria-label` on the dialog.
- Use real buttons, links, inputs and labels; icon-only buttons need `aria-label`; visible focus ring; contrast at least 4.5:1.
- Locale-aware number, currency and date formatting through the existing i18n. Do not hardcode formats or copy; add translation keys.
- Respect `prefers-reduced-motion`.

## Amendments (binding, override the spec where they conflict)

From `docs/redesign/DECISIONS.md` (D1–D4; full text there is authoritative):

- **D1 Router.** Hand-rolled History-API router over the static registry, no new dependency (`web/src/shell/router.ts`: `useRoute()`, `navigate()`, `AppLink`, unit tests; popstate, scroll reset, focus to page `<h1>` with `tabIndex={-1}` plus aria-live announcement). `/invite/:token` is matched before the registry. `/` redirects to the last-used domain summary via the existing offline last-mode hints, else `/finance/summary`; unknown paths redirect to the default summary. Routes stay param-free — detail views open as sheets. Revisit react-router only if a future route needs params.
- **D2 Fonts.** System font stack per DESIGN.md §3; no webfont, no new dependency. Defined once as `--font-sans` so self-hosted Inter can be swapped in later with a one-line change. `font-variant-numeric: tabular-nums` for money and metrics. The spec's "Inter" is superseded.
- **D3 Copy and i18n.** No i18n framework exists or is added. All new UI strings go through a typed `t(key)` helper over one English dictionary (`web/src/copy/en.ts`); registry labels live there. The float-free es-ES money formatter (`web/src/finance/money.ts`) stays unchanged. Recorded as a deviation in FINDINGS.md.
- **D4 Spec-silent finance features.** Transfers become a third segment in the Add sheet (Expense | Income | Transfer, with From and To accounts) and appear in the Transactions list with a distinct treatment. Categories, groups and stores CRUD (edit, archive, delete) moves to Finance Settings. Nothing from the current `TransferSection` or taxonomy UI may be dropped.

Also binding while implementing the spec above: D5 (docs reconciliation first, task 00), D6 (behavior-preserving providers before page splits), D7 (e2e green at every commit; full gates at tasks 03, 11, 15, 19, 20), D8 (Mantine `createTheme`/CSS variables, `data-domain` accent switch, AppShell header/footer, Drawer sheets, Menu user menu, anchors with `aria-current="page"` — no Mantine Tabs for navigation, no new UI library), D9 (branch `redesign/shell-2.0`, mockup zips never committed).

**A5. ADR, not a note (task 00).** The supersession of DESIGN.md §2 and §3 is recorded as a new ADR (0015) in `docs/decisions/` using the repo's ADR template, and added to the root `DECISIONS.md` index. Follow AGENTS.md's ADR rules. `make docs-check` must stay green.

**A6. Offline truthfulness (tasks 11, 12, 13, 14).** The repo's contract: transaction create, edit, void and transfers queue durably offline and sync with idempotent replay; account, category and payee administration is online-only.
- Task 12: the new Add sheet and Transactions list must keep full parity with today's inline form: create, edit, void and transfer, each with the existing offline queue behavior. Show queued, pending and failed-sync states using the existing runtime status. Never invent a status. Void must remain reachable (row action and detail sheet).
- Tasks 13 and 14: when offline, administration actions (new, rename, archive, delete, taxonomy CRUD) are disabled with an inline explanation that a connection is required. Never queue them silently.
- Task 11: keep the "server totals ... last synchronized" footer truthful, and show a stale indicator when offline.

**A7. Privacy invariant (tasks 11, 12).** Read `SECURITY_AND_PRIVACY.md` (transfer projection) before task 12. The UI renders exactly what the API returns for the signed-in viewer and never infers hidden data client-side. Account pickers list only accounts the viewer can access. A shared-to-private transfer viewed by the other member shows only the shared-side leg. Task 12 acceptance includes a test of this using existing fixtures where possible. Keep the current copy semantics for balances: "Shared" and "Your private accounts" (private means private to the viewer).

**A8. Real-device validation (tasks 05 to 09, 20).** The PWA has prior real-iPhone validation (M5, `docs/poc/ios-validation-report.md`). Task 09 (sheet primitive) must also produce `docs/redesign/owner-iphone-checklist.md`: bottom-sheet focus and keyboard behavior with the on-screen keyboard, safe-area insets on the bottom tab bar and kebab panel in standalone PWA mode, scroll lock, and back-gesture behavior. The agent cannot run it. It does not block progress, but task 20 and final sign-off record it as pending until Juan runs it.

**A9. Health scope restraint (tasks 15 to 18).** The native iOS payload is not frozen and the Health backend defines what exists. Build UI only from fields the current API returns. A metric the API does not return is absent, not placeholdered. "Show trend" links appear only for metrics with a series. No new Health endpoints.
