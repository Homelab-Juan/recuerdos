# home-tab-redesign

Status: to-do
Owner: Orchestrator → Builder → Reviewer
Dependencies: `OverviewScreen` TOTAL/MES/PRÉSTAMOS/RECURRENTES pattern already locked (commit history); `useActivityOverview` aggregator already exists (`domains/activity`); `DataCardSection` + `DataCard` + `StatCard` + `StatIcon` + `Sheet` already exported by `shared/ui/components`. The home tab's existing `useHomeData` already loads `dashboardRepository.getDashboardAsOf` and `useActivityOverview` together (precedent for cross-domain composition).

## Goal

The `/` home tab (`domains/home/HomeScreen.tsx`) is currently a flat grid of four `DataCard` tiles (Entreno, Salud, Finanzas, Hogar) — see the screenshot the user sent. It gives the user almost nothing actionable and looks visually weak compared to the new Finance Overview density (TOTAL/MES/PRÉSTAMOS/RECURRENTES stat grids with emojis + help Sheet modals). The user wants the home tab redesigned into a real cross-domain dashboard that aggregates the three primary domains (finance, health, workouts/activity) into one cohesive surface.

Redesign `HomeScreen.tsx` so it stops being a flat launcher and becomes a real dashboard: a top TOTAL bar showing net worth, a TOTAL stat-card grid (the same `balance_checking` / `balance_checking_net` / `balance_savings` / `balance_investments` tiles OverviewScreen uses), a MES stat-card grid (income / expense / credit / fixed-costs), an ACTIVIDAD row with two `DataCard` tiles driven by `useActivityOverview(todayKey)` (workouts + health), and a Quick-Action row with "Añadir transacción" and "Abrir finanzas" tiles deep-linking via `router.push`. Each stat tile's `?` icon opens the same `Sheet` help-modal pattern OverviewScreen already uses. Layout must remain responsive (`useResponsiveLayout().singleColumn`).

This is the SAME visual contract that `OverviewScreen` already locks — the only difference is the data source composes `useHomeData()` (which already wraps `dashboardRepository.getDashboardAsOf`) and reuses `useActivityOverview(todayKey)` for the activity tiles.

## Approved interaction

- The new `HomeScreen.tsx` uses `DataCardSection`, `StatCard`, `StatIcon`, `Sheet`, `Screen`, `Body`, `useTheme`, `useResponsiveLayout` from `shared/ui/components`, `shared/ui/components/sheets`, `shared/ui/layout`, `shared/ui/theme`, `shared/hooks` — the same primitives `OverviewScreen` uses. NO new shared UI primitives.
- TOTAL bar (above the first `DataCardSection`): `<Body>` section label uppercased (`home.stats.title` — "Resumen" / "Summary") + a `<Text>` showing the signed formatted `netWorth` value (use a small inline `Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', signDisplay: 'exceptZero' })` helper inside the screen, OR re-use the existing `formatCurrency` that `useHomeData.ts` already exposes; expose it as `formatAmount` from `useHomeData`). Same `numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}` + `colors.danger` when negative, mirroring OverviewScreen lines 78-90.
- TOTAL `DataCardSection` (4 StatCards, identical to OverviewScreen lines 92-139): `balance_checking` 🏦, `balance_checking_net` 💵, `balance_savings` 🐷, `balance_investments` 📈. Each `infoAction` opens `setHelpStat('xxx')` + `t('finance.balance_xxx_help')`. Values from `financeDashboard.accounts.checkingBalance`, `accounts.checkingMinusCreditBalance`, `accounts.savingsBalance`, `accounts.investmentBalance`. Render `'—'` placeholders while `financeDashboard === undefined` (loading) or `financeDashboard === null` (error) or `scopeIsCurrent === false` (stale user).
- MES `DataCardSection` (4 StatCards, identical to OverviewScreen lines 149-196): `income` 📥, `expense` 📤, `credit_expense` 💳, `fixed_costs` 🔥. Values from `financeDashboard.summary.effectiveIncome`, `summary.effectiveExpense`, `summary.creditExpense`, `summary.effectiveFijos`.
- ACTIVIDAD row: a `DataCardSection` with two `DataCard` tiles driven by the existing `useActivityOverview(todayKey)` from `@/domains/activity` (the public barrel — already used by the current `useHomeData`). Each tile: `title`, `subtitle`, `meta={card.metrics.map(m => ({ label: m.label, value: scopeIsCurrent ? m.value : '—' }))}`, `onPress={() => router.push(card.href as any)}`, `accessibilityLabel={card.title}`, `density="compact"`. Section label: `home.activity.title` — "Actividad" / "Activity".
- ACCIONES RÁPIDAS row: a `DataCardSection` with two `DataCard` tiles, both deep-linking via `router.push`:
  1. "Añadir transacción" → `router.push('/finance/transactions')`. Add new i18n key `home.quick_actions.add_transaction` + `add_transaction_help`.
  2. "Abrir finanzas" → `router.push('/finance')` (deep-link to the finance Resumen tab; a different path than `/finance/budget` so the user can navigate freely).
- Sheet help modal (one modal, 8 stat keys for the home tab's stat cards only): `<Sheet visible={helpStat !== null} onClose={() => setHelpStat(null)} title={activeHelp?.title ?? ''} mode="single" footerActions={{ action: { label: t('common.close'), onPress: () => setHelpStat(null) } }}><Body color="subtext">{activeHelp?.body ?? ''}</Body></Sheet>`. The `activeHelp` lookup map covers only the 8 stats the home tab renders: `{ checking, available, savings, investments, income, expense, credit, fijos }`. Title + body re-use the existing `finance.*_help` i18n keys (already exist; no new keys for the help body).
- New i18n keys (added to BOTH `i18n/es.ts` and `i18n/en.ts` under the existing `home.*` namespace, around line 1337 in es / line 1336 in en):
  - `home.stats.title` — "Resumen" / "Summary"
  - `home.activity.title` — "Actividad" / "Activity"
  - `home.quick_actions.title` — "Acciones rápidas" / "Quick actions"
  - `home.quick_actions.add_transaction` — "Añadir transacción" / "Add transaction"
  - `home.quick_actions.add_transaction_help` — "Registra un nuevo ingreso o gasto desde la pantalla de transacciones." / "Record a new income or expense from the transactions screen."
  - `home.quick_actions.open_finance` — "Abrir finanzas" / "Open finance"
  - `home.quick_actions.open_finance_help` — "Ve al resumen del mes con todas tus cuentas y planificación." / "Go to the monthly summary with all your accounts and planning."
  Do NOT remove any existing `home.*` keys (some may become unused — removal is out of scope).
- Theming via `useTheme()`. Density must respect `singleColumn` (full-width) vs wide (48% columns). Reuse the OverviewScreen stylesheet shape (`statCard` width 48% / `singleColumn` 100%; section `marginHorizontal: 12, marginBottom: 12, borderRadius: 16`; stat grid `gap: 6`).
- Accessibility: every StatCard `infoAction` gets `accessibilityLabel`; every pressable `DataCard` automatically gets `accessibilityRole="button"` via `DataCard`'s `onPress` wrapper; emojis rendered through `StatIcon` so size doesn't vary with label text scaling (this is what `StatIcon.tsx` exists for — already used by OverviewScreen).
- The existing scope-isolation contract in `domains/home/hooks/useHomeData.ts` MUST remain intact. The five scope-isolation substrings (`setActiveScopeUserId(userId)`, `setFinanceDashboard(undefined)`, `const scopeIsCurrent = userId !== null && activeScopeUserId === userId`, `metrics: scopeIsCurrent ? card.metrics : card.metrics.map(`, `!scopeIsCurrent || financeDashboard === undefined`) must survive verbatim — `useHomeData.test.ts` asserts on them.
- Extend `useHomeData`'s return shape so the new screen can compose its sections directly. **Required return values** (in addition to the existing `activityCards`):
  - `financeDashboard: FinanceDashboard | null | undefined` (the typed payload — `undefined` while loading, `null` on error, the typed object when loaded).
  - `hasFinanceData: boolean` — true when `scopeIsCurrent && financeDashboard !== undefined && financeDashboard !== null`.
  - `isFinanceLoading: boolean` — true when `scopeIsCurrent && financeDashboard === undefined`.
  - `scopeIsCurrent: boolean` — so the screen can mask Activity metric values while stale.
  - `formatAmount: (n: number) => string` — the existing `formatCurrency` helper, renamed for the new screen. Keep the existing `formatCurrency` body intact.
  Drop the now-unused `DomainCard` type export AND the `cards.push({ id: 'home', ... })` block AND the `cards.push({ id: 'finance', ... })` block (the screen reads `financeDashboard` directly, no more generic DataCard shaping). Do NOT touch the existing test `useHomeData.test.ts` — it asserts on the five scope-isolation substrings, which must still be present as exact substrings.
- All data flows through repositories (no new repository imports from `convex/`; repositories never import from `convex/`). Finance data comes from `dashboardRepository` (already called by `useHomeData`). Activity data comes from `useActivityOverview` (already in `@/domains/activity`). No new repository methods, no new Convex functions.
- Add a focused source-contract test at `domains/home/HomeScreen.test.ts` that asserts (mirroring the `useHomeData.test.ts` style — read the file with `fs.readFileSync` and use `expect(source).toMatch(...)`):
  1. Source imports from `./hooks/useHomeData`.
  2. Source imports `StatCard`, `StatIcon`, `DataCardSection`, `Sheet` from `@/shared/ui/components` / `shared/ui/components/sheets`.
  3. Source uses `useResponsiveLayout` and `useTheme`.
  4. Source uses `router.push` to deep-link (string contains `'router.push'` and `'/finance'` and `'/finance/transactions'`).
  5. Source localizes every section header (string contains `t('home.activity.title')` and `t('home.quick_actions.title')` and `t('home.stats.title')`).
  6. Source does NOT import from `@/lib/repositories/**` directly (string does NOT match `from\s+['"]@\/lib\/repositories\/`).
  7. Source does NOT import from `@/domains/finance/**` internals (string does NOT match `from\s+['"]@\/domains\/finance\/`).
  Plus a `useHomeData` continuity check: after the Builder's edits, `domains/home/hooks/useHomeData.ts` still contains all five scope-isolation substrings (verify with `rg -F '<substring>'` returning ≥ 1 line each, exactly like the existing test would have done).

## Acceptance criteria

- `HomeScreen.tsx` is no longer a flat DataCard grid. It has: a TOTAL bar, a TOTAL `DataCardSection` (4 stat tiles), a MES `DataCardSection` (4 stat tiles), an ACTIVIDAD row with 2 `DataCard` tiles deep-linking to `/workouts` and `/health`, and an ACCIONES RÁPIDAS row with 2 `DataCard` tiles deep-linking to `/finance/transactions` and `/finance`. Built with the same StatCard + Sheet + DataCard pattern `OverviewScreen` uses.
- Tapping the `?` icon on any of the 8 home stat tiles opens a `Sheet` with the title + body from the existing `finance.*_help` i18n keys.
- The ACTIVIDAD tiles deep-link via `router.push(card.href)` to `/workouts` and `/health`. Quick-Action tiles deep-link to `/finance/transactions` and `/finance`.
- Activity composition reuses `useActivityOverview(todayKey)` (the same hook the previous home implementation used). Finance totals come from `dashboardRepository` via `useHomeData` (same call `OverviewScreen` uses). NO direct repository imports in the screen.
- `useHomeData.ts` keeps the scope-isolation contract — the five substrings (`setActiveScopeUserId(userId)`, `setFinanceDashboard(undefined)`, `const scopeIsCurrent = userId !== null && activeScopeUserId === userId`, `metrics: scopeIsCurrent ? card.metrics : card.metrics.map(`, `!scopeIsCurrent || financeDashboard === undefined`) all survive verbatim. The existing `useHomeData.test.ts` continues to pass without modification.
- New i18n keys appear in BOTH `i18n/es.ts` and `i18n/en.ts` under the `home.*` namespace. No display text hardcoded in components.
- Tests: focused source-contract test in `domains/home/HomeScreen.test.ts` passes; existing `useHomeData.test.ts` continues to pass; full test suite retains the 5 documented pre-existing baseline failures and adds no new ones; `npm run check-domains` passes; typecheck shows no new errors in the touched files.
- Diff stays inside `domains/home/HomeScreen.tsx` (rewrite), `domains/home/hooks/useHomeData.ts` (extend return shape, drop `DomainCard` export, drop `cards.push({ id: 'home', ... })` + `cards.push({ id: 'finance', ... })` blocks), `domains/home/HomeScreen.test.ts` (new), `i18n/es.ts`, `i18n/en.ts`, plus the task doc + review. NO changes to `domains/home/hooks/useHomeData.test.ts`, `domains/home/index.ts`, `app/index.tsx`, `convex/`, `lib/sync/`, `lib/repositories/**`, `lib/auth/**`, `shared/**`, `app/**`, or other domains.

One task = one commit. Do NOT batch with `finance-overview-bottom-sections` (Contract A). The Orchestrator will commit after review.