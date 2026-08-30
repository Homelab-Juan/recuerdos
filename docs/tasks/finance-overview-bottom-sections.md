# finance-overview-bottom-sections

Status: to-do
Owner: Orchestrator → Builder → Reviewer
Dependencies: `OverviewScreen` TOTAL/MES/PRÉSTAMOS/RECURRENTES stat grids already exist (commit history); `useActivityOverview` aggregator already exists (`domains/activity`); `DataCardSection` + `DataCard` + `StatCard` + `StatIcon` + `Sheet` already exported by `shared/ui/components`.

## Goal

The `/finance` Resumen tab (rendered by `ResumenMovimientosScreen` via `FinanceShell`'s persistent tab; see `domains/finance/FinanceShell.tsx` lines 43-49 — `ResumenMovimientosScreen` is mounted for `/finance`) currently shows the four stat-card sections (TOTAL, MES, PRÉSTAMOS, RECURRENTES) but stops there. The user wants the bottom of the dashboard to also show cross-domain Activity tiles (Entreno, Salud) and Quick-Action cards (Añadir transacción, Abrir finanzas) — matching the screenshots they sent. `OverviewScreen.tsx` already owns the four stat sections; the new bottom sections should live alongside it so the design stays cohesive but responsibilities stay clear.

`ResumenMovimientosScreen` is the right home for the new sections: it already owns the `SwipeableTabs` container, the FAB → `transactionsRef` surface for "Añadir transacción", and the `useFinanceSetupStatus` empty-state branch. Adding the new sections inside the Resumen tab content (above the SwipeableTabs closing tag, below `<OverviewScreen />`) keeps `OverviewScreen` finance-only and lets the parent shell own cross-domain additions. Use the same StatCard / DataCard / Sheet primitives that `OverviewScreen` already uses.

## Approved interaction

- The new ACTIVIDAD and ACCIONES RÁPIDAS sections render inside the Resumen tab content of `ResumenMovimientosScreen.tsx`, AFTER `<OverviewScreen />` and BEFORE the `</SwipeableTabs.Screen>` closing tag (currently at line 38). They use `DataCardSection` (the same section wrapper OverviewScreen uses) with a `<Body>` section label uppercased, then a 2-column grid of `DataCard` tiles that deep-link via `router.push`.
- ACTIVIDAD section: a `DataCardSection` with two `DataCard` tiles side by side (or stacked on `singleColumn`), driven by the existing `useActivityOverview(todayKey)` hook from `@/domains/activity`. Each tile: `title={card.title}`, `subtitle={card.subtitle}`, `meta={card.metrics.map(m => ({ label: m.label, value: scopeIsCurrent ? m.value : '—' }))}`, `onPress={() => router.push(card.href as any)}`, `accessibilityLabel={card.title}`, `density="compact"`. Today this hook returns 2 cards (workouts + health). Mask values to `'—'` while `scopeIsCurrent === false`, mirroring the existing home-tab scope-isolation pattern. The `todayKey` is `getTodayKey()` from `@/shared/utils/dateUtils`.
- ACCIONES RÁPIDAS section: a `DataCardSection` with two `DataCard` tiles, both deep-linking via `router.push`:
  1. "Añadir transacción" → calls `transactionsRef.current?.openNewTransaction()` if available (the ref is already in scope at `ResumenMovimientosScreen.tsx:15`); falls back to `router.push('/finance/transactions')` if the ref is null. Add new i18n keys `finance.quick_actions.add_transaction_help` for the help body (Spanish + English).
  2. "Abrir finanzas" → `router.push('/finance/budget')` or `router.push('/finance')` (the user already IS on `/finance`; pick `/finance/budget` for variety, or add a small `router.push('/finance/wealth')` for "Patrimonio" instead — your call, document the choice in the code comment).
- New i18n keys (added to BOTH `i18n/es.ts` and `i18n/en.ts` under the existing `finance.*` namespace):
  - `finance.activity_title` — "Actividad" / "Activity"
  - `finance.activity_help` — short body explaining "Tu entrenamiento de hoy y tu último registro de salud." / "Your workout for today and your latest health entry."
  - `finance.quick_actions_title` — "Acciones rápidas" / "Quick actions"
  - `finance.quick_actions.add_transaction` — "Añadir transacción" / "Add transaction"
  - `finance.quick_actions.add_transaction_help` — "Registra un nuevo ingreso o gasto desde la pantalla de transacciones." / "Record a new income or expense from the transactions screen."
  - `finance.quick_actions.open_finance` — "Abrir finanzas" / "Open finance"
  - `finance.quick_actions.open_finance_help` — "Ve al resumen del mes con todas tus cuentas y planificación." / "Go to the monthly summary with all your accounts and planning."
  Add inside the `finance` namespace, NOT a new top-level key. Keep keys ordered near the `finance.recurring_*` block.
- Theming via `useTheme()`. Responsive via `useResponsiveLayout().singleColumn` — 2-column grid on wide, 1-column on narrow. Reuse the same `screenStyles` `marginHorizontal: 12, marginBottom: 12, borderRadius: 16` and section `gap` from OverviewScreen's styles. Add a small `StyleSheet.create({})` block at the bottom of `ResumenMovimientosScreen.tsx` with: `activitySection`, `activityGrid`, `quickActionsGrid` (each with `flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 4, paddingBottom: 4`) and `sectionTitle` (`letterSpacing: 1`).
- Accessibility: every tile gets `accessibilityLabel` (DataCard's `onPress` already wraps in `Pressable` with `accessibilityRole="button"` per `shared/ui/components/DataCard.tsx` lines 411-415). The section labels use uppercase `letterSpacing: 1` styling matching OverviewScreen. No new shared UI primitives.
- No repository imports from `convex/`. `useActivityOverview` (already used by `domains/home/hooks/useHomeData.ts`) is the only cross-domain consumption; `domains/activity` is the single allowlisted aggregator (per `AGENTS.md`), so this is the canonical pattern, not a new boundary violation.
- Add a focused source-contract test at `domains/finance/screens/ResumenMovimientosScreen.test.ts` that asserts:
  1. The source imports `useActivityOverview` from `@/domains/activity`.
  2. The source renders `<OverviewScreen />`.
  3. The source renders the new ACCIONES RÁPIDAS section header (via `finance.quick_actions_title`).
  4. The source renders the new ACTIVIDAD section header (via `finance.activity_title`).
  5. The source uses `transactionsRef` to open the FAB transaction modal (string contains both `transactionsRef.current?.openNewTransaction` and `router.push`).
- Do NOT touch `OverviewScreen.tsx` in this task — it already has the four stat sections, leave it alone. The new content lives in `ResumenMovimientosScreen.tsx`.

## Acceptance criteria

- `/finance` Resumen tab now shows, in order from top to bottom: the existing TOTAL / MES / PRÉSTAMOS / RECURRENTES stat sections (owned by `OverviewScreen`), then the new ACTIVIDAD section with two `DataCard` tiles (Entreno, Salud) deep-linking to `/workouts` and `/health`, then the new ACCIONES RÁPIDAS section with two tiles ("Añadir transacción" → FAB transaction modal, "Abrir finanzas" → `/finance/budget` or `/finance/wealth`).
- Tapping "Añadir transacción" opens the same `TransactionsScreen` modal that the existing FAB triggers (via `transactionsRef.current?.openNewTransaction()`). If the ref is null, it falls back to `router.push('/finance/transactions')`.
- The ACTIVIDAD tiles reuse `useActivityOverview(todayKey)` — the same data path the home tab uses. While the user scope is stale (between logout and identity switch), metric values show `'—'` placeholders, not stale data.
- New i18n keys appear in BOTH `i18n/es.ts` and `i18n/en.ts` under the `finance.*` namespace (Spanish source-of-truth + English translation). No hardcoded display text.
- The four scope-isolation substrings in `domains/home/hooks/useHomeData.ts` are NOT touched by this task (they belong to the home tab contract; out of scope here). `useHomeData.test.ts` is NOT modified.
- Tests: new `ResumenMovimientosScreen.test.ts` source-contract test passes; full test suite retains the 5 documented pre-existing baseline failures (`finance.transactionTime`, `LoanDetailScreen`, `useRecurringStatus` ×3) and adds no new ones; `npm run check-domains` passes; typecheck shows no new errors in the touched files.
- Diff stays inside `domains/finance/screens/ResumenMovimientosScreen.tsx` (+ optional styles), `domains/finance/screens/ResumenMovimientosScreen.test.ts` (new), `i18n/es.ts`, `i18n/en.ts`, plus the task doc + review. NO changes to `domains/finance/screens/OverviewScreen.tsx`, `domains/finance/hooks/**`, `domains/finance/components/**`, `domains/finance/utils/**`, `lib/repositories/**`, `convex/`, `lib/sync/**`, `app/**`, `shared/**`, `domains/home/**`, or other domains.

One task = one commit. Do NOT batch with `home-tab-redesign` (Contract B). The Orchestrator will commit after review.