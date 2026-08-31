# Review: Global navigation redesign

## Status
PASS_WITH_COMMENTS

## Behavior Match
- [x] Code matches pre-refactor behavior (per spec's 8 locked decisions — verified via git diff origin/master..HEAD)
- [x] Tests pass (with pre-existing failures explicitly documented; no new regressions)
- [x] No unintended side effects (navigation behavior matches spec)

### Locked decisions — detailed verification

| # | Decision | Verdict | Evidence |
|---|----------|---------|----------|
| 1 | Fixed 56pt tab content, safe-area as paddingBottom, identical in both themes | PASS | `GlobalTabBar.tsx`: `tabRow { height: 56 }` + `tab { height: 56 }`, `paddingBottom: safeBottom` via `useSafeAreaInsets()`. No `topRail`/`baseMolding`. Victorian decoration does not add height. |
| 2 | lucide-react-native icons, distinct Home vs Hogar | PASS | `globalTabItems.ts`: `House` (Home), `Wallet` (Finanzas), `Footprints` (Entreno), `Heart` (Salud), `DoorOpen` (Hogar). No Landmark reuse. Footprints is running-family icon per spec. |
| 3 | New components, NOT BottomNav rework | PASS | New: `GlobalTabBar.tsx` + `globalTabItems.ts` + `FinanceSectionChips.tsx`. `BottomNav.tsx` untouched (still exists). Separate components for different data shapes/visual treatments. `GlobalTabBar` uses flex `space-around` (non-scrolling); `FinanceSectionChips` uses `ScrollableNav` (may scroll on narrow phones). |
| 4 | Distinct i18n keys not reusing tabs.home, both locales, leave tabs.home alone | PASS | `i18n/es.ts` + `i18n/en.ts`: added `tabs.nav_home` (es: Inicio / en: Home) and `tabs.hogar` (es: Hogar / en: Household). Existing `tabs.home` unchanged (es: Hogar / en: Home). Also added `hogar.title`/`empty_title`/`empty_description` in both locales. |
| 5 | Hogar minimal destination: auth-gated Slot + EmptyState | PASS | `app/hogar/_layout.tsx`: `ProtectedRoute` + `RouteErrorBoundary` + `Slot` (same pattern as `app/social/_layout.tsx`). `app/hogar/index.tsx`: thin shell `HogarScreen`. `domains/hogar/HogarScreen.tsx`: `Screen` + `EmptyState` with `t('hogar.empty_title')`/`empty_description` ("Próximamente: Mascotas, Quehaceres, Despensa" / "Coming soon: Pets, Chores, Pantry"). No feature content beyond empty-state shell. |
| 6 | Sidebar / HeaderMenuButton: unwired not deleted | PASS | `AppShell.tsx`: removed `Sidebar` import + mount, removed `HeaderMenuButton` import + `headerLeft` prop, removed `isSidebarOpen` state + `sidebarItems` memo. `components/ui/Sidebar.tsx` still exists on disk (3889 bytes). `components/layout/Header.tsx` still exports `HeaderMenuButton` (unwired but not deleted). |
| 7 | Visibility predicate inverted | PASS | Before: `if (pathname === '/' || startsWith('/auth') || startsWith('/settings') || startsWith('/social') || startsWith('/workouts') || startsWith('/health')) return null` plus `FINANCE_NAV_ITEMS` only path. After: `if (startsWith('/auth') || startsWith('/settings') || startsWith('/social')) return null` — shown by default on every primary route (`/`, `/finance/*`, `/workouts/*`, `/health/*`, `/hogar/*`), hidden only on `/auth/*`, `/settings/*`, `/social` per spec. `isAuthenticated` guard retained. |
| 8 | FINANCE_NAV_ITEMS unchanged | PASS | `domains/finance/constants/navItems.ts` unmodified (same 5 items, same hrefs/labels). `domains/finance/constants/tabRoutes.test.ts` passes unmodified — see explicit confirmation below. |

### Header wiring (spec subtask)
- `HeaderRightActions` verified: `HeaderSocialButton` → `router.push('/social')` (people-icon circle), `HeaderUserButton` → `router.push('/settings/user')` (avatar press). Both present and correctly wired in `components/layout/Header.tsx`.

## Scope Creep
- [x] Changes limited to task scope (with noted infra exception)
- [x] No unrelated navigation/business-logic modifications

### Files changed (git diff origin/master..HEAD --stat)

```
app/hogar/_layout.tsx                              |  14 +++  (new, allowed)
app/hogar/index.tsx                                |   5 +++  (new, allowed)
components/layout/AppShell.tsx                     |  95 +--   (modified, allowed)
components/layout/GlobalTabBar.test.ts             |  64 +++  (new, allowed)
components/layout/GlobalTabBar.tsx                 | 112 ++++  (new, allowed)
components/layout/globalTabItems.ts                |  15 +++  (new, allowed)
domains/finance/FinanceShell.tsx                   |   8 +-   (modified, allowed)
domains/finance/components/FinanceSectionChips.test.ts | 36 +++ (new, allowed)
domains/finance/components/FinanceSectionChips.tsx |  57 ++++  (new, allowed)
domains/hogar/HogarScreen.tsx                      |  14 +++  (new, allowed)
i18n/en.ts                                         |   7 +++  (modified, allowed)
i18n/es.ts                                         |   7 +++  (modified, allowed)
.opencode/agents/designer.md                       |  10 ++  (infra, see note)
.opencode/agents/orchestrator.md                   |  27 +--  (infra, see note)
.opencode/agents/planner.md                        |  10 ++  (infra, see note)
.opencode/agents/reviewer.md                       | 107 +---  (infra, see note)
```

**Infrastructure note:** The 4 `.opencode/agents/*.md` files are permission-scope fixes from the follow-up commits `f0de7129..0cea75ac` (10 commits opening bash permissions for reviewer/orchestrator). They contain no application navigation logic and were called out explicitly in the review request as "follow-up permission-file commits up to 0cea75ac". Not counted as navigation scope creep, but noted for one-commit-rule discussion below.

**NOT allowed & NOT touched (verified):**
- `SwipeableTabs.tsx` — untouched; 4 call sites still present (`BudgetScreen`, `ResumenMovimientosScreen`, plus tests). No second-bottom-bar logic reintroduced.
- `shared/ui/components/ScrollableNavContainer.tsx` — untouched (older unused duplicate, left alone per spec).
- `Sidebar.tsx` deletion — NOT deleted (still on disk, per decision 6).
- `BottomNav.tsx` rewrite — NOT rewritten (still exists, now unused by `AppShell` but preserved).
- `budget/calendar/payroll` logic — no changes to `budgetEngine`, `recurringRepository`, `loanMath`, or calendar-month view.

## Rule Violations
- [x] One task = one commit — **COMMENT** (see findings)
- [x] Strangler-fig irrelevant — **N/A** (not a P1 sync/index split)
- [x] English only (code/comments/docs/commit messages)
- [x] i18n both locales
- [x] Theming mandatory
- [x] Barrel boundaries

### English-only
All new file names and identifiers are English (`GlobalTabBar`, `globalTabItems`, `FinanceSectionChips`, `HogarScreen`). User-facing copy is Spanish via i18n keys (correct). No Spanish identifiers. `grep -P "[^\x00-\x7F]"` on 4 new source files returned empty (only i18n locale files contain Spanish copy, as intended).

### i18n both locales
Both `i18n/es.ts` and `i18n/en.ts` received identical key sets: `tabs.nav_home`, `tabs.hogar`, `hogar.title`, `hogar.empty_title`, `hogar.empty_description`. No hardcoded literals in components — all labels via `t()`.

### Theming
`GlobalTabBar.tsx` calls `useTheme()`, gates Victorian visuals behind `themeName !== 'modern'`: `backgroundColor` is `colors.navbar` (modern) vs `V.creamLight` (victorian), `borderTopColor` is `colors.border` vs `V.gold`, icon/label colors switch on `isModern`. No hardcoded colors/fonts. `FinanceSectionChips.tsx` also uses `useTheme()` with `fadeColor` gated by `isModern`. `HogarScreen.tsx` uses `Screen` + `EmptyState` (themed primitives).

### Barrel boundaries
- `domains/hogar/HogarScreen.tsx` imports only from `shared/ui/components/EmptyState` and `shared/ui/layout` — no cross-domain. No `domains/*` imports at all.
- `domains/finance/components/FinanceSectionChips.tsx` imports `FINANCE_NAV_ITEMS` from `@/domains/finance/constants/navItems` — **within same domain**, allowed (not cross-domain).
- `components/layout/GlobalTabBar.tsx` and `AppShell.tsx` are app-shell, not domain — allowed to import anything.
- Domain-to-domain deep import check (`grep domains/*/ → @/domains/<other>/<internal>`) found only allowlisted aggregator (`domains/activity` → health/workouts via barrel) and `domains/routines` → `domains/workouts` via barrel. No violations introduced.

## Import Boundaries
- [x] No lib/ → convex/ violations introduced by this diff
- [x] No domains/ → convex/ internal imports introduced by this diff

### Detailed grep results

**lib/ → convex/**:
- Existing pre-existing `lib/repositories/finance/dashboardRepository.ts: import type { Id } from '@/lib/convex/queries'` is **pre-existing** (not introduced by this diff). New files introduce zero `convex` imports.
- New files grep: `GlobalTabBar.tsx`, `globalTabItems.ts`, `FinanceSectionChips.tsx`, `HogarScreen.tsx`, `app/hogar/*` — zero `from.*convex` matches.
- `lib/sync/*`, `lib/convex/*`, `lib/auth/*` are allowlisted infra (Convex client/adapter layer) — not `lib/repositories`.

**domains/ → convex/**:
- Existing `domains/social/*`, `domains/settings/hooks/useUserSettings`, `domains/finance/components/forms/*` import from `@/lib/convex/queries` or `@/convex/_generated/dataModel` — **pre-existing**, not introduced.
- New files `FinanceSectionChips.tsx` and `HogarScreen.tsx` have zero convex imports.

**npm run check-domains**:
```
✅ No cross-domain violations found!
```

## Test & Typecheck Results (house rule 7)

### Full suite (single run, not retried)

```
npm run test — vitest v2.1.9, edge-runtime

Test Files  9 failed | 172 passed (181)
     Tests  17 failed | 1568 passed (1585)
   Duration  4.89s
```

### Targeted contract tests (must-pass, all green)

```
npm run test -- --run domains/finance/constants/tabRoutes.test.ts \
  components/layout/GlobalTabBar.test.ts \
  domains/finance/components/FinanceSectionChips.test.ts

✓ domains/finance/components/FinanceSectionChips.test.ts (4 tests)
✓ components/layout/GlobalTabBar.test.ts (5 tests)
✓ domains/finance/constants/tabRoutes.test.ts (14 tests)

Test Files  3 passed (3)
     Tests  23 passed (23)
```

### Explicit confirmation: domains/finance/constants/tabRoutes.test.ts still passes unmodified

**CONFIRMED.** The file `domains/finance/constants/tabRoutes.test.ts` was **not modified** in this diff (git diff shows zero changes to `tabRoutes.ts` or its test). It was run in isolation:

```
✓ domains/finance/constants/tabRoutes.test.ts (14 tests) 3ms
```

Covers: 6 persistent-tab recognition tests (5 tabs + trailing slash), 4 secondary-path tests, 1 resolve+normalize test, 3 history-model tests. All 14 pass. Locked decision 8 satisfied.

### Pre-existing vs. new failures — accurate reporting

The 17 failures in the full suite are **not new regressions**. Breakdown against `docs/refactor-state.md` baseline + prior `finance-overview-visual-upgrade` drift log (`review: 19 failed / 15 new drift + 2 baseline + 2 flaky-green`):

| File | Failures | Baseline? | Prior drift (finance-overview report 2026-08-29)? | New? |
|------|----------|-----------|---------------------------------------------------|------|
| `convex/tests/transactionTime.test.ts` (closePendingCycle) | 1 | YES — documented baseline (3-file baseline at `6ced676`) | — | NO |
| `domains/finance/screens/LoanDetailScreen.test.ts` (6 cards) | 1 | YES — baseline | — | NO |
| `domains/finance/screens/WealthScreen.test.ts` (4 tests) | 4 | NO | YES — listed in 2026-08-29 drift (11 NEW failures across `WealthScreen`) | NO |
| `domains/finance/hooks/postWriteReloads.test.ts` | 2 | NO | YES — listed | NO |
| `domains/finance/hooks/transactionInvalidationScopes.test.ts` | 2 | NO | YES — listed | NO |
| `domains/finance/hooks/useTransactions.test.ts` | 2 | NO | YES — listed | NO |
| `domains/workouts/components/DayStripDatePicker.test.ts` | 1 | NO | YES — listed | NO |
| `lib/db/schema/syncLogs.schema.test.ts` | 2 | NO | YES — listed | NO |
| `shared/ui/components/Skeleton.test.tsx` | 2 | NO | YES — listed | NO |
| **Total** | **17** | **2** | **15** | **0** |

Two baseline entries are now green this run (`useRecurringStatus` 3 tests, `sync.getChangesSince` ~1 test) — flaky/green fluctuation, not a regression. No new stable failure was introduced by the navigation diff.

### Typecheck

```
npx tsc --noEmit — reports ~24 pre-existing errors in:
  domains/finance/components/budget/*, WealthScreen, HomeScreen, lib/ai, lib/repositories/finance/accountRepository, domains/finance/constants/tabRoutes.test.ts (trailing slash arg), etc.
  — all outside this task's diff scope (no errors in GlobalTabBar, globalTabItems, FinanceSectionChips, HogarScreen, AppShell, Header).
```

Targeted lint: `npm run check-domains` = PASS. `expo lint` + boundaries = PASS.

### Visual correctness (house rule 6)

**UNVERIFIED pending screenshot.** No `WebFetch` conclusion drawn (house rule 6 prohibits concluding screen correctness from raw HTML). Per the task's visual contract, the bar must be 56pt in both themes and non-scrolling, and the finance chip row must use `Chip` pill active state. Source-contract tests assert the 56pt height and non-scrolling flex, but real-device rendering (safe-area inset, Victorian rail/molding fitting inside 56pt, 5-label narrow-phone overflow for chip row) requires a screenshot on iOS/Android. Request Juan provide a screenshot of `/` and `/finance` on both themes before closing as visually verified.

## Findings

### Issues requiring attention (non-blocking)

1. **[ONE-TASK-ONE-COMMIT — informational]** `origin/master..HEAD` is 13 commits ahead: 1 navigation feat (`dfc36c42`) + 12 permission-file fixups (`7595f9b5..0cea75ac`). Strictly, this violates "one task = one commit." However, only `dfc36c42` touches application code; the remaining 12 touch only `.opencode/agents/*.md` (reviewer/orchestrator permission scaffolding). No navigation logic is split across commits. Recommend squashing or documenting the permission commits as infra, or landing them separately — not a navigation blocker.

2. **[Chip-active helper — informational]** `FinanceSectionChips.tsx: isChipActive` uses `pathname.startsWith(trailingSlash) && item.href.split('/').length > 2` to avoid `/finance` matching `/finance/budget` as active. This correctly leaves `/finance` chips un-highlighted on sub-routes except exact `/finance` — matches the 5-section persistent-tab model. No fix needed, but note for future deep-link review.

3. **[i18n key naming — informational]** `tabs.nav_home` (en: Home) vs `tabs.home` (en: Home) now coexist. The spec explicitly required leaving `tabs.home` alone and adding a distinct key for the Home dashboard tab — this is correct. The duplication is intentional and documented; future cleanup task may deprecate `tabs.home` once Sidebar is deleted.

### What went well
- All 8 locked decisions implemented exactly as spec'd, with clear file mapping and no re-litigation.
- Source-contract tests follow the existing `fs.readFileSync` + string-matcher pattern (not invented new harness) and cover the 5-item, 56pt, icon, ScrollableNav/Chill assertions.
- `FINANCE_NAV_ITEMS` truly untouched — data-shape reuse via `FinanceSectionChips` reading the existing constant, no duplication.
- Import boundaries and theming both clean; no hard-coded colors or deep cross-domain imports introduced.

## Recommendation
**PASS_WITH_COMMENTS** — approve `dfc36c42` navigation behavior. The 17 full-suite failures are pre-existing drift (matching the 2026-08-29 `finance-overview-visual-upgrade` housekeeping log), not regressions. `tabRoutes.test.ts` is explicitly confirmed passing unmodified. Visual rendering is marked unverified pending a real screenshot (house rule 6). The single non-blocking comment is the 13-commit infra noise; application diff itself is one cohesive navigation commit.

