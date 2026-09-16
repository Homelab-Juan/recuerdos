# Route inventory — full-visual-audit-2026-09-16

Produced by route-discovery subagent (research only, no Playwright), 2026-09-15,
from `app/` file structure + nav-surface constants. 24 route files total.

Architecture note: `app/finance/_layout.tsx` wraps the finance group in
`FinanceShell` + `ProtectedRoute`; the 4 "persistent tab" routes (`/finance`,
`budget`, `wealth`, `recurrentes`) have route files that render
`null` — the shell mounts their screens (`persistentTabs`, `tabRoutes.ts`). The
secondary finance routes render inside the shell's `<Slot />`, including
`/finance/accounts` (the surviving "Cuentas" destination) and
`/finance/configuration` (retired alias — `<Redirect>` to `/finance/accounts`,
finding #6 closed).

## Visitable routes (screenshots + observations)

| # | Path | Purpose | Seeded dev data | Screenshot name |
|---|------|---------|-----------------|-----------------|
| 1 | `/` | Home dashboard (finance month, health, workout cards) | Data | `root` |
| 2 | `/finance` | Finance dashboard: Resumen/Movimientos tab pair | Data | `finance` |
| 3 | `/finance/budget` | Monthly budget: Presupuesto/Config tabs + 4 view modes | Data (~34% consumed) | `finance-budget` |
| 4 | `/finance/wealth` | Net-worth / wealth management | Mostly empty (balances 0) | `finance-wealth` |
| 5 | `/finance/recurrentes` | Recurring payments + loan list | Data (2 recurrings, 14 scheduled) | `finance-recurrentes` |
| 6 | `/finance/configuration` | Retired alias — redirects to `/finance/accounts` (finding #6 closed) | — (redirect) | n/a |
| 7 | `/finance/accounts` | Accounts list ("Cuentas" chip + "Ver cuentas") | Data (5 accounts) | `finance-accounts` |
| 8 | `/finance/categories` | Category management | Data | `finance-categories` |
| 9 | `/finance/stores` | Store management | Data (2 stores) | `finance-stores` |
| 10 | `/finance/summary` | Monthly summary view | **Empty state** | `finance-summary` |
| 11 | `/finance/spending-by-hour-store` | Spending by hour & store breakdown | Data (21/33 hour, 14/33 store) | `finance-spending-by-hour-store` |
| 12 | `/finance/loans/sample` | Loan detail (`[id]`); **no real id exists** — seed creates no loans; unknown id → "Cargando…" forever (no not-found) — capture that state as a finding | N/A (fabricated id) | `finance-loans-sample` |
| 13 | `/workouts` | Entreno/Rutinas tab pair | Data | `workouts` |
| 14 | `/workouts/timeseries` | Imported-workout time series table | Data | `workouts-timeseries` |
| 15 | `/workouts/plan-vs-actual` | Planned vs actual heatmap | **Empty** ("Sin actividad" ×3) | `workouts-plan-vs-actual` |
| 16 | `/health` | Health dashboard: Resumen/Historial/Configuración | Data (31 records) | `health` |
| 17 | `/health/trends` | Steps/weight/calories/measurement/injection series | Data | `health-trends` |
| 18 | `/health/goal-history` | Steps goal history | Data (12 samples, 3 goal changes) | `health-goal-history` |
| 19 | `/hogar` | Intentional placeholder ("Próximamente") | Placeholder | `hogar` |
| 20 | `/social` | Social hub | **Error state on dev** (stale `listFriends` build, pre-existing) | `social` |
| 21 | `/settings/user` | User settings (General / Modelos de IA) | Data | `settings-user` |
| 22 | `/auth/signin` | Sign-in; `PublicOnlyRoute` bounces authenticated users to `/`; dev test-login button | Guard | `auth-signin` |

Log-only routes (no screenshots):

- `/auth/signout` — action route: signs out on render, `replace('/auth/signin')`. **Orphan: zero inbound links** (settings sign-out now goes directly to `/auth/signin`). Exercised at the very end of the walk (it signs the session out).
- `/oauth/callback` — programmatic native OAuth deep-link target, renders `null`. By design, no UI.

Screenshot naming: `<route>-<desktop|mobile>.png`, flat in
`docs/tasks/full-visual-audit-2026-09-16/screenshots/` (route names as
"Screenshot name" column; `desktop` = 1280x800, `mobile` = 390x844).

Expected total: 21 screens × 2 viewports = 42 PNGs (`/finance/configuration`
is a redirect, not a screen).

## Inbound link map (route ← sources)

Nav surfaces (current code):
- `GLOBAL_TAB_ITEMS` (GlobalTabBar, `router.replace`): `/`, `/finance`, `/workouts`, `/health`, `/hogar`
- `FINANCE_NAV_ITEMS` (FinanceSectionChips, 7 chips): `/finance`, `/finance/budget`, `/finance/wealth`, `/finance/recurrentes`, `/finance/accounts`, `/finance/summary`, `/finance/spending-by-hour-store`
- `WORKOUT_NAV_ITEMS` (3): `/workouts`, `/workouts/timeseries`, `/workouts/plan-vs-actual`
- `HEALTH_NAV_ITEMS` (3): `/health`, `/health/trends`, `/health/goal-history`
- `Header.tsx`: avatar → `/settings/user`; social button → `/social`; `HeaderHomeTitle` → `/`
- `navigationDestinations.ts`: `USER_SETTINGS_ROUTE='/settings/user'` (ReceiptCaptureButton, FinanceTransactionEditorModal ×3)
- `Sidebar.tsx` (components/ui): no links at all

- `/` ← GlobalTabBar; HeaderHomeTitle; `PublicOnlyRoute` redirect
- `/finance` ← GlobalTabBar; finance chip; HomeScreen quick actions ×2
- `/finance/budget` ← finance chip; `useBudgetViewMode` (tab/view query push)
- `/finance/wealth` ← finance chip
- `/finance/recurrentes` ← finance chip; OverviewScreen "Ver préstamos" ×2
- `/finance/configuration` ← **NONE — retired alias**, `<Redirect>` to `/finance/accounts` (no chip, no UI entry)
- `/finance/accounts` ← finance chip "Cuentas"; OverviewScreen "Ver cuentas"
- `/finance/categories` ← CategoriesStoresBar
- `/finance/stores` ← CategoriesStoresBar
- `/finance/summary` ← finance chip (added by `44312537`)
- `/finance/spending-by-hour-store` ← finance chip (added by `44312537`)
- `/finance/loans/[id]` ← RecurrentesScreen loan row; PlanningTabContent (budget) loan row — both data-driven (not exercisable: no loans seeded)
- `/workouts` ← GlobalTabBar; HomeScreen activity card
- `/workouts/timeseries` ← workout chip (`44312537`)
- `/workouts/plan-vs-actual` ← workout chip (`44312537`)
- `/health` ← GlobalTabBar; HomeScreen activity card; HealthHistory/Dashboard fallback `replace('/health')`
- `/health/trends` ← health chip (`44312537`)
- `/health/goal-history` ← health chip (`44312537`)
- `/hogar` ← GlobalTabBar
- `/social` ← Header social button
- `/settings/user` ← Header avatar; `USER_SETTINGS_ROUTE` (5 call sites)
- `/auth/signin` ← `ProtectedRoute` redirect; `useUserSettings.handleSignOut`; `SignOutScreen`
- `/auth/signout` ← **NONE — orphan in current code** (only registered in AppShell Stack + routeTitles)
- `/oauth/callback` ← **NONE — by design** (programmatic target, renders null)

Ghost constants: **none** — every href in the 3 nav constants resolves to an
existing `app/` file. Orphans: `/auth/signout` (zero inbound — new vs prior
audit) and `/oauth/callback` (zero, intentional).

## Reference doc shape (for FULL_UI_AUDIT_FINDINGS.md)

File: `docs/architecture/NAVIGATION_IA_FINDINGS.md` (NOT in `cross-cutting/`).
Verbatim headers, in order:

1. `# Navigation & IA findings — decision options`
2. `## 1. Current navigation map`
3. `## 2. Orphan routes (6 confirmed)`
4. `## 3. Cross-check vs the 14 ui-unification task files (07–14)`
5. `## 4. IA problems found`
6. `## 5. Cross-reference: SCHEMA_UI_GAPS.md (30 gaps)`
7. `## 6. Options — what web vs mobile-web could show differently`
8. `## 7. Status and next steps`

Options presentation: bold "Option W1 — Name — one-line description" block +
single "Trade-off:" bullet listing pros/cons inline; states "Trade-offs only.
No recommendation; the human picks (AGENTS.md rule 6)". Section 4 tags findings
`[bounded]` / `[decision]` / `[recorded]`. Caveat: its sections 1–3 predate
`44312537` (7/3/3 chips, zero orphans now).

## Theming summary (docs/architecture/cross-cutting/theming.md)

- In-house two-theme token system, no framework: `victorianTokens.ts` (V/VFont/VDepth/VAction), `modernTokens.ts` (M), theme-independent `tokens.ts` (spacing/radius/fontSizes/lineHeights/shadows); `themes.ts` maps `ThemeName = 'cupcake' | 'modern'` to ~30-key `ThemeColors`; `DEFAULT_THEME = 'cupcake'`.
- Two named variants (cupcake = Victorian default, modern = Material-ish), not light/dark; cupcake can overlay a wallpaper (background → transparent via `useWallpaper`).
- `useTheme()` from `ThemeProvider` (mounted once in `app/_layout.tsx`); persists `themeName` to kvStore `ui.theme.name`; exposes `{themeName, colors, fonts, setTheme, toggleTheme, availableThemes, useWallpaper}`; injects ~20 tokens as NativeWind CSS vars; ~25 shared primitives branch on `themeName === 'modern'`.
- Invariants are convention-only (no lint gate); finance is the long tail with hardcoded chart/bubble/pillar/shadow literals (BubbleCanvas, YearGrid zebra, `#fff` instead of `onPrimary`) that never respond to theme switching.
- Key risks: CSS-var bridge omits keys (`accent`, `inputBg`, `navbar`, `cardAlt`; `warning` missing entirely) so className code can't reach them; a third theme requires editing all ~25 `isModern` branches; chrome vs data-color split (bubble/pillar) is an open decision.

## Prior audit status

- `docs/tasks/ui-unification/AUDIT_NOTES.md` does **not exist**; the prior audit
  is `docs/tasks/nav-audit/AUDIT_NOTES.md` (2026-09-14).
- Claims 24 route files (22 visually walked with 44 screenshots, 1 code-audited
  — `/auth/signout`, 1 self-redirecting — `/auth/signin`).
- **Partially stale**: reachability/orphan sections predate `44312537` (Phase C
  wired 6 orphans into chip bars; documented 5/1/1 chips are now 7/3/3, zero
  orphans); settings sign-out no longer routes through `/auth/signout` (that
  route is now itself orphaned). Per-route data/empty-state observations
  likely still valid (seed script unchanged since 2026-09-14).

## Modal flows (from source enumeration, subagent 2, 2026-09-15)

All sheets render via `Sheet`/`SharedEditorModal` (`shared/ui/components/sheets/Sheet.tsx`): centered modal, width `min(560, vw-2·pad)`, maxH `vh-24` → on a phone viewport it's effectively a near-full-screen centered card; `sheetPosition="bottom"` variants are full-width bottom sheets. Confirmations everywhere go through `ConfirmDialog` (2 buttons, no form — excluded).

| Modal (file, short) | Screen(s) | Trigger | Purpose | Key fields | Responsive | Slug |
|---|---|---|---|---|---|---|
| `FinanceTransactionEditorModal` | /finance (FAB + Movimientos), /finance/budget (bubble sheet) | FAB; tap any row; "Create" in upcoming; tap row in bubble TransactionsSheet; empty-state CTA | Create/edit transaction (incl. split-parent read-only) | kind, amount, name, date(+time), account, toAccount, category, store, receipt, split, allocations | Center | `finance-transaction-editor` |
| `FiltersSheet` | /finance (Movimientos) | Filter chip | Filter transaction list | category, account, store, date/amount ranges | Center | `finance-filters` |
| `SplitTransactionSheet` | /finance, /finance/budget | "Split" in editor; split badge on row | Split into children | parent name/amount/account, per-child amount, category, account | Center, tall | `finance-split-transaction` |
| `SplitTransactionConflictModal` | /finance | Auto on conflicting split save | Resolve mismatch | mismatch amount, accept/adjust | Center | `finance-split-conflict` (conditional — skip) |
| `AccountFormModal` | /finance (setup empty), /finance/accounts | FAB "add account"; tap card/pencil; empty CTA | Add/edit account | name, type chips, +credit: parent/limit/paymentDay/resetDay/closingTime/timezone/months/rate/initialBalance, currency | Center | `finance-accounts-account-form` |
| `ShareAccountModal` | /finance/accounts | Share icon | Manage sharing | friend select, grants | Center | (secondary) |
| `CategoryFormModal` | /finance/categories | "+ Añadir categoría"; tap row; "+ subcategoría" | Add/edit category | name, color, parent (PickerSheet), subcategory list | Center, maxH 82% | `finance-categories-category-form` |
| `ShareCategoryModal` | /finance/categories | Share icon | Manage sharing | friend select, grants | Center | (secondary) |
| `StoreFormModal` | /finance/stores | "+ Añadir tienda"; tap row | Add/edit store | name + delete | Center | `finance-stores-store-form` |
| `ShareEntitySheet` (store/budget) | /finance/stores, /finance/budget | Share icon | Manage sharing | friend select, grants, revoke | Center | (secondary) |
| `RecurringFormModal` | /finance/recurrentes | FAB → "recurring payment"; tap row/pencil | Add/edit recurring | name, kind, amount, frequency, day fields, weekendRule, account, category | Center | `finance-recurrentes-recurring-form` |
| `LoanFormModal` | /finance/recurrentes, /finance/loans/[id] | FAB → "loan"; pencil | Add/edit loan | type, name, principal, rate, termMonths, startDate, paymentDay, account, category | Center, tall | `finance-recurrentes-loan-form` |
| `AmortizationFormModal` | /finance/recurrentes, /finance/loans/[id] | Piggy icon; "Add amortization" | Record extra amortization | date, amount, type, strategy, fee, account | Center | (secondary) |
| `RateReviewSheet` | /finance/loans/[id] | "Rate review" (variable/mixed) | Update rate | day, new rate, nextReviewDate | Center | (needs loan — not exercisable) |
| `LoanBalanceAdjustmentModal` | /finance/loans/[id] | Refresh icon on detail | Bank balance adjustment | date, bankBalance, reason | Center | (not exercisable — no loans) |
| `GlobalCreateFab`: `PillarPickerModal` → `RuleTypePickerModal` → `BudgetRuleFormModal`/`GoalFormModal` | /finance/budget (Burbujas) | FAB → pillar card → type card | Create rule or goal | pillar (4 cards); type (fixed/goal); rule: category+amount+kind+frequency+month; goal: name+target+deadline+pace | Center ≤560 | `finance-budget-create-pillar` / `finance-budget-create-type` / `finance-budget-rule-form` / `finance-budget-goal-form` |
| `CreateBudgetModal` | /finance/budget (Plantillas + BudgetSwitcher) | "+ Crear presupuesto"; switcher | Create named budget | name | Center | `finance-budget-create-budget` |
| `BudgetSettingsModal` | /finance/budget (Plantillas) | Pencil on budget row | Rename/archive | name, archive | Center | `finance-budget-settings` |
| `FundingSourcePreferencesModal` | /finance/budget (Financiamiento) | "Customize funding sources" | Reorder/toggle funding accounts | category priority, per-account order+toggles, reset | Center, scroll, maxH 750 | `finance-budget-funding-sources` |
| `BudgetRuleFormModal` (edit) | /finance/budget (Burbujas/Lista/YearGrid) | Pencil in TransactionsSheet header / row / YearGrid cell | Edit rule for month | category (ro), amount, kind, frequency | Center | (secondary — same form as create) |
| YearGrid "+" create | /finance/budget (Tabla) | "+" in section header | Create rule/goal for cell | same as global create | Center | (secondary — same forms) |
| `TransactionsSheet` (bubble) | /finance/budget (Burbujas) | Tap bubble leaf/aggregate | Category tx list + realized/planned | SectionList, pending recurrings, progress; pencil/trash/row actions | Center, list, maxBody 480 | `finance-budget-bubble-transactions` |
| `GoalDetailSheet` | /finance/wealth | Tap goal card | View goal progress | progress, edit/delete/contribute | Center | `finance-wealth-goal-detail` (secondary) |
| `GoalContributionSheet` | /finance/wealth | "Contribute" | Deposit into goal | amount + allocation + preview | Center | (secondary) |
| `EmergencyFundDetailSheet` | /finance/wealth | Tap reserve card | View/edit reserve | name, target, per-account, ledger; top-up/withdraw/delete | Center, scroll | `finance-wealth-emergency-detail` (secondary) |
| `EmergencyFundTopUpSheet` | /finance/wealth | Piggy icon; shortfall button | Fund reserve | amount + allocation, "Max" | Center | `finance-wealth-emergency-topup` |
| `EmergencyWithdrawalSheet` | /finance/wealth | "Withdraw" | Withdraw | amount, account, reason, impact preview | Center | (secondary) |
| `GoalFormModal` via type Sheet | /finance/wealth | "+ Añadir objetivo" → type card | Create goal/emergency fund | name, target, deadline, pace (emergency: target only) | Center | `finance-wealth-goal-create` |
| Inline add-asset Sheet | /finance/wealth (Inversiones) | "+ Añadir activo" | Create investment asset | name, type chips, symbol, provider, group | Center | `finance-wealth-add-asset` |
| Inline add-group Sheet | /finance/wealth (Config) | "+ Añadir grupo" | Create investment group | name, parent | Center | `finance-wealth-add-group` |
| Inline goal-priority PickerSheet | /finance/wealth (Config) | "+ Añadir objetivo de prioridad" | Add goal to priority | goal select | Bottom picker | (secondary) |
| Inline month-calendar Sheet + help Sheet | /finance (Resumen) | Tap "Mes" card; "?" on stat | View calendar / help text | — (no form) | Center | (skip — no form) |
| `DayPlannerModal` | /workouts (Workouts tab) | Tap routine context card; "Assign routine" | Assign routine/rest to day | routine list, "mark rest day" | **Bottom sheet**, ≥768px check | `workouts-day-planner` |
| `WorkoutDetailModal` | /workouts | Tap workout card | View/edit workout, delete | sets log, video URL, location, delete | Center | `workouts-workout-detail` |
| `CreateRoutineModal` | /workouts (Routines tab) | "+" in routine rail | Create routine | name | Center | `workouts-create-routine` |
| `EditExerciseModal` | /workouts (Routines tab) | Pencil on exercise row | Edit exercise | name, sets, reps, trackSides, notes | Center | `workouts-edit-exercise` |
| `HealthActionPickerModal` | /health (all tabs) | FAB (plus) | Pick quick action | grid: weight, measurements, blood pressure, glucose (+injection, side-effects) | Center | `health-action-picker` |
| `EntryEditModal` ×6 | /health (FAB chain; History row tap) | Picker tile; History tap; cycle day tap | Log/edit entry | date, value(s), note; injection: med/dose/site; effects: checkboxes+note | Center | `health-log-weight`, `health-log-measurements`, `health-log-injection` (+ `-history-edit-*` secondary) |
| `InjectionDayEditor` | /health (History, injections) | Tap cycle day | Log effects for day | date, side-effects, notes | Center | `health-injection-day` |
| `HomeScreen` help Sheet | / (root) | "?" on Total/Month stat cards | Stat help text | — (no form) | Center | `root-help-stat` (secondary) |

Excluded (dead/no-form/programmatic): `ConfirmDialog` (2-button confirm), `RestoreScreen`, `ScreenSkeleton`/`Alert`/toasts, `BudgetDetailModal` + `CategoryTransactionsModal` (exported but not mounted — dead code), `ShareStoreModal` (unused), `HealthQuickActionsCard` (unused), inline non-overlay cards (ExerciseForm "new exercise", steps-goal edit, date pickers, `LoanReviewBanner`, `TransferAllocator`/`FundsSourceSelector` sections), shared field sub-pickers.

No create-workout modal exists (logging is inline `ExerciseCard`/`SetRow`); dev-test sign-in is a button on `/auth/signin`, not a modal; settings has no modals (only ConfirmDialog).

Modal-free routes confirmed: `/health/trends`, `/health/goal-history`, `/workouts/plan-vs-actual`, `/workouts/timeseries`, `/finance/spending-by-hour-store`, `/finance/summary`, `/hogar`, `/social`, `/settings/user`, `/oauth/callback`.

## Screenshot pass plan

- **Pass A** — routes: `root`, `finance`, `finance-budget`, `finance-wealth`, `finance-recurrentes`, `finance-accounts`, `finance-categories`, `finance-stores` (+ `root-help-stat` modal). Modals: `finance-transaction-editor`, `finance-filters`, `finance-split-transaction`, `finance-accounts-account-form`, `finance-categories-category-form`, `finance-stores-store-form`, `finance-recurrentes-recurring-form`, `finance-recurrentes-loan-form`. → 8 screens + 8 modals = 32 PNG.
- **Pass B** — routes: `finance-summary`, `finance-spending-by-hour-store`, `finance-loans-sample`. Modals: `finance-budget-create-budget`, `finance-budget-settings`, `finance-budget-create-pillar`, `finance-budget-create-type`, `finance-budget-rule-form`, `finance-budget-goal-form`, `finance-budget-funding-sources`, `finance-budget-bubble-transactions`, `finance-wealth-goal-create`, `finance-wealth-add-asset`, `finance-wealth-add-group`, `finance-wealth-emergency-topup`. → 3 screens + 12 modals = 30 PNG.
- **Pass C** — routes: `workouts`, `workouts-timeseries`, `workouts-plan-vs-actual`, `health`, `health-trends`, `health-goal-history`, `hogar`, `social`, `settings-user`, then sign out via `/auth/signout` and screenshot `auth-signin` LAST. Modals: `workouts-day-planner`, `workouts-workout-detail`, `workouts-create-routine`, `workouts-edit-exercise`, `health-action-picker`, `health-log-weight`, `health-log-measurements`, `health-log-injection`, `health-injection-day`. → 10 screens + 9 modals = 38 PNG.

Total expected: 42 screen PNG + 60 modal PNG = 102 PNG.
