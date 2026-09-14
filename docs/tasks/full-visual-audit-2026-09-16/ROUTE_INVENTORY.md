# Route inventory — full-visual-audit-2026-09-16

Produced by route-discovery subagent (research only, no Playwright), 2026-09-15,
from `app/` file structure + nav-surface constants. 24 route files total.

Architecture note: `app/finance/_layout.tsx` wraps the finance group in
`FinanceShell` + `ProtectedRoute`; the 5 "persistent tab" routes (`/finance`,
`budget`, `wealth`, `recurrentes`, `configuration`) have route files that render
`null` — the shell mounts their screens (`persistentTabs`, `tabRoutes.ts`). The
6 secondary finance routes render inside the shell's `<Slot />`.

## Visitable routes (screenshots + observations)

| # | Path | Purpose | Seeded dev data | Screenshot name |
|---|------|---------|-----------------|-----------------|
| 1 | `/` | Home dashboard (finance month, health, workout cards) | Data | `root` |
| 2 | `/finance` | Finance dashboard: Resumen/Movimientos tab pair | Data | `finance` |
| 3 | `/finance/budget` | Monthly budget: Presupuesto/Config tabs + 4 view modes | Data (~34% consumed) | `finance-budget` |
| 4 | `/finance/wealth` | Net-worth / wealth management | Mostly empty (balances 0) | `finance-wealth` |
| 5 | `/finance/recurrentes` | Recurring payments + loan list | Data (2 recurrings, 14 scheduled) | `finance-recurrentes` |
| 6 | `/finance/configuration` | "Cuentas" — alias of accounts screen (duplicate URL) | Data (5 accounts) | `finance-configuration` |
| 7 | `/finance/accounts` | Accounts list | Data (5 accounts) | `finance-accounts` |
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

Expected total: 22 screens × 2 viewports = 44 PNGs.

## Inbound link map (route ← sources)

Nav surfaces (current code):
- `GLOBAL_TAB_ITEMS` (GlobalTabBar, `router.replace`): `/`, `/finance`, `/workouts`, `/health`, `/hogar`
- `FINANCE_NAV_ITEMS` (FinanceSectionChips, 7 chips): `/finance`, `/finance/budget`, `/finance/wealth`, `/finance/recurrentes`, `/finance/configuration`, `/finance/summary`, `/finance/spending-by-hour-store`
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
- `/finance/configuration` ← finance chip (sole entry)
- `/finance/accounts` ← OverviewScreen "Ver cuentas"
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
