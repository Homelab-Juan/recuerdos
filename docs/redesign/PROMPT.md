# Recuerdos 2.0: shell and domain-navigation redesign (OpenCode prompt)

Save this file as `docs/redesign/PROMPT.md`. Paste "Session 0" below into a strong model first.

## Context and authority

Juan approved a UI redesign of Recuerdos. The IA and visual direction below are DECIDED. Do not re-open them. If the repo's AGENTS.md requires a decision document before any redesign, this spec plus Juan's approval is that authorization for the shell and navigation. Propose changes only where the codebase makes something impossible, and record each as a short note in `docs/redesign/FINDINGS.md`.

Scope: UI only (shell, navigation, screens, theming). Do not change the data schema, sync, API contracts or auth. Never touch prod. Work on branch `redesign/shell-2.0`, one commit per task, no push, no merge.

You cannot see the mockups, so the spec below is the source of truth. Discover the real stack (framework, router, styling and theming system, component folder, i18n, test and a11y gates) from AGENTS.md and the repo. Do not introduce a new UI framework or library without a note in FINDINGS.md and Juan's approval.

## Working method (mandatory)

**Session 0 (strong model). Plan only, no feature code.**
1. Read AGENTS.md and explore the repo ONCE. Write `docs/redesign/FINDINGS.md`: stack, route list, existing shell and nav components, theme and token system, i18n setup, and gate commands with their baseline results (measure the baseline once; never again).
2. Copy the "Spec" section below verbatim into `docs/redesign/SPEC.md`.
3. Write `docs/redesign/README.md`: goal, rules, and the exact procedure for "do the next task".
4. Write `docs/redesign/PROGRESS.md`: a table of tasks (id, title, depends-on, status todo/doing/done/blocked, commit hash).
5. Write `docs/redesign/tasks/NN-name.md`. Each task is small (one reviewable commit) and self-contained: goal, files likely touched, steps, acceptance criteria, gates to run, out-of-scope, and "update PROGRESS.md then commit". Start from the suggested breakdown at the end and split or merge it to fit what you found.
6. Stop. Do not implement anything.

**Sessions 1..n (cheaper model). Trigger: "do the next task".**
Read README.md and PROGRESS.md. Take the first task with status todo whose dependencies are done. Read only that task file and the SPEC sections it references. Implement it, run its gates, update PROGRESS.md (status, commit hash, 2-line note), commit, stop. Do not re-explore the repo, re-measure the baseline, or touch other tasks. If blocked, mark it `blocked` with the reason and stop.

**Final session (strong model). Verification.**
Check every acceptance criterion against the running app at 1280px and 390px widths in both themes (use Playwright MCP if available). Run a11y and gates, review the full diff against SPEC.md, and write `docs/redesign/VERIFICATION.md` listing passes, deviations and follow-ups.

## Spec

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

## Suggested task breakdown (refine in Session 0)
01 tokens and theme mapping, 02 route and domain registry plus legacy redirects, 03 desktop topbar and user menu, 04 mobile topbar and kebab panel, 05 domain navbar, 06 bottom tab bar and primary action button, 07 sheet primitive (side and bottom), 08 global Settings page split out of the old mixed settings, 09 Finance Summary, 10 Finance Transactions and Add sheet, 11 Finance Accounts and account sheet, 12 Finance Settings, 13 Health Summary, 14 Health Trends, 15 Health Measurements, 16 Health Settings (pairing and danger zone), 17 remove the old domain switcher, gear and inline forms, 18 e2e and a11y sweep.
