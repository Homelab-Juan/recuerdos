# Navigation + Accessibility Remediation Plan (N4 + WCAG 2.1 AA)

- **Status:** in progress (2026-09-10) — Q1–Q6 confirmed with option A; Batch 1, Batch 2, Batch 3 and lanes C1/C2/C3/C4/C5/D2 implemented and verified. Batch 4/5 pending (see "Implementation status" at the end). `docs/decisions/0001-tab-state-model.md` records Q1/Q2.
- **Date:** 2026-09-10
- **Source evidence:** audit run at commit `51ca1d42`; this plan verified current `master` (`b22d8891`).
- **Acceptance bar:** WCAG 2.1 AA. Target sizes (S6) are advisory in 2.1 AA (2.5.5 is AAA, 2.5.8 is 2.2); they are still in scope as bounded fixes.
- **Goal (Juan):** deep-linkable, back/forward-correct navigation that is accessible to everyone, without redesigning the app.

**Finding-code legend.** `S1`–`S6` = systemic patterns in [ACCESSIBILITY_SUMMARY.md](./ACCESSIBILITY_SUMMARY.md); `H-`/`F-`/`FH-`/`HS-` = finding IDs in the home / finance / fitness-health / hogar-social audits; `NM` = observations in [NAVIGATION_STRUCTURE_MAP.md](./NAVIGATION_STRUCTURE_MAP.md). Findings from the DECISION_OPTIONS catalog use their exact option IDs (`N4`, `N3`, `U-B`, `T-C`, …).

---

## 1. Problem statement

The audit established 69 findings (4 Critical / 39 Serious / 18 Moderate / 8 Minor) and one shared navigation/accessibility root cause that the plan must fix once, not twice:

- Six tab families are state-only (`NM` rows `/finance` inner, `/finance/budget` inner, `/finance/wealth` inner, `/workouts`, `/health`, `/settings/user`; `NM:96-99`): no URL, no history entry, reset on reload, and `aria-selected=null` because the same local `useState` drives both the pager and the tab styling (`S3`; `F-O2`; `FH-O1`, `FH-R3`; `H-R4`).
- Bottom tabs and finance chips use history **replace**, so Back does not walk the tab chain (`NM:89-90`, `NM:100`), and the current tab is exposed only as `disabled`/`tabindex=-1` (`H-R3`).
- Route changes do not move focus or announce the new screen (`H-O4`, `HS-O5`), and modal close does not restore focus to its trigger (`FH-O2`).
- Three systemic component gaps reproduce in every domain: theme-token contrast (`S1`; `H-P1/P2`, `F-P1`, `FH-P1`, `HS-P1`), role-less `div[tabindex=0]` controls whose `aria-label` is ignored (`S2`; `H-R2`, `F-R1`, `FH-R1`, `HS-R3`), and unnamed icon-only controls including the shell avatar (`S4`; `H-R1`, `F-R4`, `FH-R2`).
- Shell identity is missing on every route: empty `<title>`, `lang="en"` over Spanish, zero headings/landmarks/skip link (`S5`; `H-O1/O2/U1`, `F-O1/P4/U1`, `FH-O3/O4/U1`, `HS-O2/O3/U1`).
- Data views are div-built: annual budget and recurring grids (`F-P2/P3/P5/O6`, `NM:57`), workouts calendar (`FH` calendar lead), charts without programmatic alternatives (`FH-P2`; finance bubble lead), and drag-only reorder with no keyboard alternative (`F` & `FH` drag leads).
- The error surface is the weakest subsystem (`H-R6/R7/R8/O3`, `HS-R1/R2/R5/O1`), but the audited `#error-toast` is the **dev-only** Expo LogBox overlay (see §2), so the plan fixes the app-owned error UI instead of patching tooling.

**Dependency check (done):** batch 1 (`N3`, `S-A`, `U-B`, `C3`, `T-C`) **is merged** into `master` (merge `ac2bf602`; `git merge-base --is-ancestor feat/architecture-unify-batch-1 master` is true; `git log master..feat/architecture-unify-batch-1` is empty). No dependency blocker. Explicitly out of scope stays as stated in §8.

**Not fixed by batch 1:** `T-C` was worst-offenders-only on cited hardcoded literals (health chart, pending chip, zebra stripe, `#fff` → `onPrimary`). It did not change the failing palette tokens, and the audited literals no longer appear in `shared/ui/theme/`. `S1` therefore still reproduces in source: cupcake `V.textMuted #7A6F65` on `#F5F2EB` = 4.37 (`victorianTokens.ts:10`, `themes.ts:75`), cupcake `success #6B8E6B` = 3.29 (`themes.ts:76`), cupcake `goldDark #A89880` used as `primary`/active badge = 2.51 (`victorianTokens.ts:8`, `themes.ts:64`), modern `M.outline #5F7A76` on `#F5F4F1`/`#F5F0E8` = 4.21/4.08 (`modernTokens.ts:18`, `themes.ts:103`).

---

## 2. Verified current-state facts used by this plan

These were confirmed against source during planning (read-only); implementers should treat them as established.

1. **`accessibilityState` is dropped by react-native-web 0.21.2.** `SwipeableTabs.tsx:262` sets `accessibilityState={{ selected: isActive }}`, but RNW's `createDOMProps` no longer maps `accessibilityState`; it maps `aria-selected`/`accessibilitySelected` (`node_modules/react-native-web/dist/modules/createDOMProps/index.js:126,669-675`). That is exactly why the audit saw `role=tab` with `aria-selected=null` (`S3`, `FH-R3`, `H-R4`) despite the source. React Native 0.86 supports the `aria-*` props cross-platform (`react-native/Libraries/Components/View/ViewAccessibility.d.ts:59`), so `aria-selected` is the correct fix for web **and** native.
2. **RNW 0.21.2 does not map `inert`.** Inactive panes kept mounted for swipe retention must have their DOM `inert` set through a web-only ref effect (or be unmounted). Acceptance is that Tab never enters an invisible pane (`FH-O1`) and axe `aria-hidden-focus` stays clean.
3. **The `#error-toast` is dev-only.** It is rendered by `@expo/log-box` only when `process.env.NODE_ENV === 'development' && process.env.EXPO_OS === 'web'` (`node_modules/@expo/log-box/src/index.tsx:5,22`). Findings `H-R6`, `H-R7`, `H-O3`, `HS-R1`, `HS-R2`, `HS-O1` on that overlay are **not app defects**; do not patch `node_modules`. The app-owned gaps are `RouteErrorBoundary.tsx:38-45` (raw `error.message`, no `role`/live region/retry/focus) and unannounced async errors (`HS-R5`, `H-R8`, `H-U3`).
4. **`expo-router/head` works client-side** (`expo-router/entry` → `qualified-entry.js` mounts `Head.Provider`), and there is no `app/+html.tsx` today. `<title>`/`lang` fixes have an existing E2E hook: `tests/app.spec.ts:6` asserts `toHaveTitle(/Recuerdos/i)`.
5. **RN 0.86 supports landmark roles** `main`, `navigation`, `banner`, `contentinfo` as `role` values (`ViewAccessibility.d.ts:359-389`), so `S5` landmarks need no web-only hack.
6. **`router.navigate` = NAVIGATE event, `router.push` = PUSH event** (`node_modules/expo-router/build/global-state/router.js:58-70`). The observed replace behavior comes from NAVIGATE collapsing sibling routes under the root stack; PUSH is what adds history entries (`NM:90` confirmed this for `push`).
7. **Social `listFriends` pagination is already fixed on `master`** (`convex/social/friendships.ts:7,55` use `collectAllPaginated`; fix `21417f2f` is an ancestor). The audit error was a stale dev deployment; re-verify the dev Convex deployment before treating `/social` as blocked.
8. **`/finance/categories` crash is still unexplained** (`NM` "Observed problems"; `F-R5` reproduced it from `/finance/accounts` → Cuentas chip; direct load did not crash). It is a functional bug that blocks finance deep-link verification; it is a prerequisite of workstream A-finance (see Batch 3), not an a11y item.

---

## 3. Workstreams

Every item below cites a finding or nav-map observation. No uncited changes.

### A. Deep-linkable tab state (N4 proper)

**Size: L.** Target model (pending Q1): every state-only tab family gets a URL-visible, restorable tab state. The recommended minimal model is a **query param** (`?tab=<slug>`, `?view=<slug>`) on the existing routes with **one history entry per tab change** (`router.push`), invalid/legacy values falling back to the default. This keeps all current route files and the finance persistent-tab special case intact (`N4` scope is large either way; see Q1 for the nested-segment alternative).

| Item | Evidence | Files / symbols | Risk | Test approach |
| --- | --- | --- | --- | --- |
| A0. Shared tab-state helper + param contract (`?tab=`, `?view=`, slug allowlists, invalid-value fallback) | `NM:74-81`, `NM:93`, `S3` | New `shared/navigation/` helper (pure functions); consumed by all families below | Low; pure logic | vitest unit tests for parse/validate/build-href |
| A1. Health `Resumen / Historial / Configuración` become URL state, restore on reload/deep link; wire `onChangeTab` fallbacks | `NM:80`, `NM:93`; `FH-O1`, `FH-R3`, `S3` | `domains/health/HealthScreen.tsx:10-28`; `domains/health/HealthDashboardScreen.tsx:31`; `domains/health/HealthHistoryScreen.tsx:172`; `app/health/index.tsx` | Medium: pager desync + focus (fixed in Batch 1) | vitest helper; MCP: deep link `/health?tab=history`, reload, Back/Forward; AX tree shows `aria-selected` on the right tab |
| A2. Workouts `Entreno / Rutinas` become URL state | `NM:79`; `FH-O1`, `FH-R3`, `S3` | `domains/activity/screens/WorkoutsRoutinesScreen.tsx:8-22`; `app/workouts/index.tsx` | Medium: swipe vs press history dedupe | MCP: `/workouts?tab=routines`, swipe, Back; no double history entries |
| A3. Settings `General / Modelos de IA` become URL state | `NM:81`; `H-R4` | `domains/settings/SettingsScreen.tsx:16-77`; `app/settings/user.tsx` | Low-medium | MCP: `/settings/user?tab=models`, reload, keyboard arrow selection |
| A4. Finance inner tabs (`/finance` Resumen/Movimientos; `/finance/budget` Presupuesto/Configuración; `/finance/wealth` Resumen/Configuración) and budget view modes (`bubble\|list\|table\|funding`) become URL state | `NM:74-78`, `NM:99`; `F-O2`, `F-R3`, `F-P6` | `domains/finance/screens/ResumenMovimientosScreen.tsx`, `BudgetScreen.tsx`, `WealthScreen.tsx`; `domains/finance/hooks/useBudgetViewMode.ts:27-44`; `domains/finance/FinanceShell.tsx:92-100`; `domains/finance/constants/tabRoutes.ts:16-68` | High: persistent-tab `display:none` model, prewarm keyed on pathname (`FinanceShell.tsx:107-116`), categories crash (`F-R5`) | MCP: deep links `/finance?tab=movements`, `/finance/budget?view=list`, reload, Back/Forward; verify prewarm still fires on pathname change only; fix/isolate the categories crash first |
| A5. Verb + active-state rules *only where N4 needs them*: one `push` per tab change for bottom bar, finance chips, categories/stores bar; active state derived from URL (query included) | `NM:89-90`, `NM:100`; `H-R3`, `F-R3`; `navigation.md` §3.2/§3.3 | `components/layout/GlobalTabBar.tsx:23-25`, `domains/finance/components/FinanceSectionChips.tsx:9-13,31-33`, `domains/finance/components/CategoriesStoresBar.tsx:14,33` | Medium: changing Back behavior deliberately | Playwright/MCP history assertions; vitest for the active matcher |

Out of scope here: `N1`/`N2` (framework-first tabs, full verb convention), duplicated deep-link strings, `as any` cleanup — they were explicitly excluded. The N4 change must not regress `S3`: a tab that becomes a route must still carry `aria-selected`/`aria-current` and a `tabpanel` relationship (Batch 1 delivers the component support).

### B. Programmatic state + ARIA tabs + focus

**Size: M.** This is the component-level fix that makes A's route state announceable and fixes the pager desync.

| Item | Evidence | Files / symbols | Risk | Test approach |
| --- | --- | --- | --- | --- |
| B1. `SwipeableTabs`: `aria-selected` (replaces dropped `accessibilityState`), `id` + `aria-controls`, `role=tabpanel` + `aria-labelledby`, roving `tabindex` + ArrowLeft/Right/Home/End, inactive panes `inert` (web-only ref), optional controlled `activeIndex`/`onChangeTab` for URL-driven mode | `S3`; `H-R4`; `F-O2`, `F-R3`; `FH-O1`, `FH-R3`; verified facts §2.1–2.2 | `shared/ui/components/SwipeableTabs.tsx:107-338`; contract test `shared/ui/components/SwipeableTabs.test.tsx:16-25` | High: shared by finance/health/workouts/settings; swipe retention must survive | vitest source-contract + helper tests (update `accessibilityState` assertion); MCP keyboard walk (arrow keys, Tab never enters hidden pane); axe `aria-hidden-focus`/`aria-prohibited-attr` clean |
| B2. `GlobalTabBar`: active tab gets `aria-current="page"`, is not `disabled`/`tabindex=-1`; verb per A5 | `H-R3`; `NM:89-90` | `components/layout/GlobalTabBar.tsx:15-80` | Medium: current-tab activation | vitest active-matcher; MCP AX snapshot per tab |
| B3. Finance chips: active chip exposes `aria-current` (not color only) | `F-R3`, `F-P6`; `NM:72` | `domains/finance/components/FinanceSectionChips.tsx`; `shared/ui/components/Chip.tsx` | Low | MCP AX snapshot |
| B4. Selection controls expose pressed/checked/selected: budget view modes, recurring filters, health config chips, settings theme rows (also keyboard-operable) | `F-P6`, `F-R3`; `FH-R3`; `H-R5` | `domains/finance/screens/BudgetScreen.tsx`, `RecurrentesScreen.tsx`; `domains/health/HealthSettingsScreen.tsx`; `domains/settings/components/ThemeSelector.tsx` | Medium: settings rows are pointer-only today | MCP: keyboard changes selection; `aria-pressed`/`aria-checked` present |
| B5. Focus placement on route change + modal focus restore | `H-O4`, `HS-O5`, `FH-O2` | `shared/ui/layout/Screen.tsx`, `shared/ui/components/ScreenHeader.tsx`, new `shared/hooks/useFocusOnRouteChange.ts`; `shared/ui/components/SharedEditorModal.tsx` / `sheets/Sheet.tsx` | Medium: native uses `AccessibilityInfo`, web focuses `main`/heading | MCP: activeElement after navigation/close is the heading or trigger, not `body` |

### C. Systemic a11y foundations

**Size: M** split into C1 (S), C2+C3 (M), C4 (M), C5 (M). Decision Q3 sets token values; decision Q6 sets C5 timing.

| Item | Evidence | Files / symbols | Risk | Test approach |
| --- | --- | --- | --- | --- |
| C1. Contrast tokens pass 4.5:1 (normal text) / 3:1 (large text, graphical) in **both** themes | `S1`; `H-P1/P2`, `F-P1`, `FH-P1`, `HS-P1`; §1 "Not fixed by batch 1" | `shared/ui/theme/victorianTokens.ts:8,10`; `shared/ui/theme/modernTokens.ts:18`; `shared/ui/theme/themes.ts:64,76,103` | Medium: app-wide visual shift; some usages are large/bold (3:1) | New `themes.contrast.test.ts` computes WCAG ratios for the cited pairs; axe spot scans on Home/Finance/Health in both themes |
| C2. Role-less `Pressable`/`TouchableOpacity` used as controls get a semantic role (`accessibilityRole="button"` on native, `role=button` on web) and real names | `S2`; `H-R2`, `F-R1`, `FH-R1`, `HS-R3` | `components/layout/Header.tsx:15` (avatar); cited finance controls in `domains/finance/screens/OverviewScreen.tsx`, `AccountsScreen.tsx`, `WealthScreen.tsx`; settings action rows in `domains/settings/components/*`; `domains/workouts/components/ExerciseCard.tsx`, `DayStripDatePicker.tsx:203`; `domains/health/...` goal edit | Medium: many call sites; avoid new abstraction unless ≥3 identical patterns | axe: `aria-prohibited-attr` cleared on cited screens; MCP AX tree shows `button` with names |
| C3. Accessible names for icon-only controls and progressbars; verbose names tightened; decorative images hidden | `S4`; `H-R1`, `F-R4`, `FH-R2`, `F-R2`, `HS-R4`, `H-P3`, `H-U4` | `components/layout/Header.tsx:9-33`; `domains/workouts/components/*` (edit/delete/arrows/collapse), `domains/health/HealthDashboardScreen` goal edit; `domains/finance/screens/WealthScreen.tsx`/`RecurrentesScreen.tsx` progressbars | Low-medium | axe `button-name`/`aria-progressbar-name` clean; MCP AX snapshot |
| C4. Shell identity: `<title>` per route, `lang="es"`, landmarks (`main`/`navigation`/`banner`), skip link | `S5`; `H-O1/O2/U1`, `F-O1/P4/U1`, `FH-O3/O4/U1`, `HS-O2/O3/U1`; facts §2.4–2.5 | New `app/+html.tsx`; `expo-router/head` usage (shared screen wrapper); `shared/ui/layout/Screen.tsx` (`role="main"`), `components/layout/Header.tsx`/`GlobalTabBar.tsx` (`banner`/`navigation`); `tests/app.spec.ts:6` must pass | Medium: static-web HTML file is global | `npm run test:e2e` (title), MCP checks `document.title`, `lang`, landmark/heading counts, skip link focus |
| C5. App-owned error surface: `RouteErrorBoundary` uses `resolveErrorMessage`, `role="alert"`/live region, focus, retry; async failures announced | `HS-R5`, `H-R8`, `H-U3`; `RouteErrorBoundary.tsx:38-45`; dev-overlay findings closed per facts §2.3 | `shared/ui/components/RouteErrorBoundary.tsx`; `app/*/_layout.tsx`; `shared/utils/resolveErrorMessage.ts`; `domains/social/*` inline errors | Medium: error paths are hard to reproduce deterministically | vitest for message localization; MCP forced-error check on `/social` with a retry; production build sanity check that `#error-toast` is absent |
| C6. Bounded target-size normalization (advisory): header back/home/social/avatar, month nav, settings chips | `S6`; `H-O5`, `F-O5`, `FH-O6`, `HS-O4` | `components/layout/Header.tsx`; workouts month nav; finance month nav | Low | MCP bounding-box check; not an AA gate |

**Explicit component-vs-screen rule (required by the job):** fix **once at component level** when the control is a shared primitive (`Button`, `Chip`, `IconButton`, `SwipeableTabs`, `Screen`, `ScreenHeader`, `Sheet`, `RouteErrorBoundary`, `Header`); fix **per screen** only for one-off raw `Pressable`/`TouchableOpacity` call sites listed in C2/C3, and only those that the audits cite. No new abstraction unless the same pattern repeats in ≥3 cited sites (then prefer extending the existing kit per `U-B`, not a new system).

### D. Data-view accessibility

**Size: M** (D1 M, D2 S, D3 M). Q4 and Q5 set the grid and reorder approaches.

| Item | Evidence | Files / symbols | Risk | Test approach |
| --- | --- | --- | --- | --- |
| D1. Grids/calendars: roles + headers + cell names (category included) + roving arrow-key cell navigation + horizontal scroll at 200%; no visual redesign under Q4-A | `F-P2`, `F-P3`, `F-P5`, `F-O6`; `NM:57`; `FH` calendar lead; summary cross-ref row 4 | `domains/finance/components/budget/YearGrid.tsx`, `yearGridPrimitives.tsx`, `PlanningTabContent.tsx`, `EditableBudgetCell.tsx`; `domains/finance/screens/RecurrentesScreen.tsx:1025` (`RecurringYearGridView`); `domains/workouts/components/DayStripDatePicker.tsx:203`, `DayCard.tsx` | High: 108-cell DOM, focus order, zoom overflow | MCP: axe `td-headers-attr`-style checks (grid roles/names), arrow keys move cells, 200% zoom reachability; vitest for layout/name helpers |
| D2. Chart text alternatives: bubble chart gets `role="img"` + summary name (it already has text inside); weight trend gets `role="img"` + name/summary or a hidden table | `FH-P2`; finance bubble lead (`F`); `HealthDashboardSection.tsx:77-147` (`WeightTrendBars`) | `domains/finance/components/budget/PillarBubbleView.tsx`, `domains/finance/components/bubble/BubbleCanvas.tsx`, `Bubble.tsx`; `domains/health/components/dashboard/HealthDashboardSection.tsx` | Low-medium | axe `svg-img-alt`/name checks; MCP AX snapshot sees an `img` with a useful name |
| D3. Drag-reorder alternatives for the lists that really drag (`SortableList` = Pan-only today, no keyboard path) | `F` drag lead (refuted alternative); `FH` drag lead (refuted); `SortableList.tsx:47-103` | `shared/ui/components/SortableList.tsx`; call sites `domains/finance/screens/WealthScreen.tsx:251,859,867`, `RecurrentesScreen.tsx:910`, `domains/routines/RoutinesScreen.tsx:137`, `domains/finance/components/transactions/TransferAllocator.tsx:42` | Medium: shared component, 4 call sites, native gesture must not regress | vitest for order helpers; MCP: keyboard move up/down changes order and persists |

---

## 4. Sequencing

Decisions Q1–Q6 gate implementation. The critical path is **1 → 2 → 3 → 4 → 5**. Parallel lanes touch disjoint files and may start alongside the active critical-path batch; **browser verification is serialized** because the Playwright MCP profile is a single authenticated session (handoff rule).

| Batch | Workstream | Size | Depends on | Parallel-safe with | Primary files |
| --- | --- | --- | --- | --- | --- |
| **1** | B — tab semantics + focus foundation (incl. A5 verbs if Q1 confirms) | M | Q1, Q2 | Lane C1 | `shared/ui/components/SwipeableTabs.tsx` (+test), `components/layout/GlobalTabBar.tsx`, `FinanceSectionChips.tsx`, `Screen.tsx`/`ScreenHeader.tsx`, selection controls, `SharedEditorModal.tsx` |
| **2** | A-light — deep-link health + workouts + settings tabs | L | Batch 1 | Lane C1, Lane C2 (non-overlapping files only), Lane C4 | `HealthScreen.tsx`, `WorkoutsRoutinesScreen.tsx`, `SettingsScreen.tsx`, `app/health|workouts|settings` routes, shared `shared/navigation/` helper |
| **3** | A-finance — finance inner tabs + budget view modes + verbs; **prerequisite: reproduce/fix or isolate the `/finance/categories` crash (`F-R5`, `NM` observed problems)** | L | Batch 1; Q1; crash triage | Lane C5, Lane D2 | `FinanceShell.tsx`, `constants/tabRoutes.ts`, `ResumenMovimientosScreen.tsx`, `BudgetScreen.tsx`, `WealthScreen.tsx`, `useBudgetViewMode.ts`, `CategoriesStoresBar.tsx` |
| **4** | D1 — annual/recurring grids + workouts calendar | M | Batch 3 (recurrences); workouts calendar slice may run earlier | Lane C5, Lane D2 | `YearGrid.tsx`, `yearGridPrimitives.tsx`, `PlanningTabContent.tsx`, `EditableBudgetCell.tsx`, `RecurrentesScreen.tsx`, `DayStripDatePicker.tsx`, `DayCard.tsx` |
| **5** | D3 — keyboard reorder alternative in `SortableList` | M | Batch 3 (Wealth/Recurrentes call sites) | — | `SortableList.tsx`, `WealthScreen.tsx`, `RecurrentesScreen.tsx`, `RoutinesScreen.tsx`, `TransferAllocator.tsx` |
| **Lane C1** | C1 — contrast tokens + contrast test | S | Q3 | Batches 1–5 (themes only) | `victorianTokens.ts`, `modernTokens.ts`, `themes.ts`, new `themes.contrast.test.ts` |
| **Lane C2** | C2+C3 — role-less controls + accessible names (domain call sites) | M | Q? none | Batches 1–2; **must finish before Batch 3** (finance screens overlap) | `Header.tsx`, `domains/settings/components/*`, `domains/workouts/components/*`, `domains/health/*`, finance screens cited in C2/C3 |
| **Lane C4** | C4 — shell identity (`+html.tsx`, title, landmarks, skip link) | M | Q? none | Batches 1–5 (screen/header files only; coordinate `Screen.tsx` with Batch 1) | `app/+html.tsx` (new), `ScreenHeader.tsx`, `Header.tsx`, route title wiring |
| **Lane C5** | C5 — app-owned error surface (Q6) | M | Q6 | Batches 2–5 | `RouteErrorBoundary.tsx`, `app/*/_layout.tsx`, social error UI |
| **Lane D2** | D2 — chart alternatives | S | none | Batches 1–5 | `PillarBubbleView.tsx`, `BubbleCanvas.tsx`, `Bubble.tsx`, `HealthDashboardSection.tsx` |
| **Final** | Verification sweep: re-run axe on changed screens (both themes), nav deep-link/Back/Forward keyboard walk, full suite, update audit docs with fixed-finding status | S | All | — | docs only + MCP read-only |

Parallelism limits: only edit-disjoint batches may run concurrently; MCP checks must be queued (single session). `Lane C2` and Batch 3 both touch finance screens → serialize (C2 first). Batch 1 and Lane C4 both touch the screen shell → Batch 1 owns `Screen.tsx`; C4 uses `ScreenHeader.tsx`/`+html.tsx`.

After Juan confirms Q1/Q2, record an ADR: `docs/decisions/0001-tab-state-model.md` (URL shape + history semantics) and update the Decisions section of `docs/INDEX.md`.

---

## 5. Definition of done per batch + regression gate

A batch is done only when all of the following hold; the regression gate is identical for every batch.

**Definition of done**

1. Every changed line maps to an item in §3 with a finding/nav-map citation; no "while we're here" changes.
2. Architecture intact: routes thin, behavior in `domains/`, reusable UI in `shared/`, repositories untouched by UI, no new dependency.
3. New user-facing strings exist in both `i18n/es.ts` and `i18n/en.ts`.
4. Tests updated/added at the right layer: vitest for pure helpers, URL/state parsing and source contracts; Playwright E2E for web behavior that can run unauthenticated (e.g. title/lang); MCP read-only walk for authenticated nav/ARIA behavior.
5. axe spot scan of every touched screen shows no new violations and the targeted finding is cleared (or explicitly downgraded with reason).
6. The batch doc note (plan checkbox + affected audit doc) is updated: finding → fixed in batch N.
7. `git status`/`git diff` reviewed; intentional changes only. Implementation sessions: focused branch, one commit per concern, never merge/push (planning session: docs only).

**Regression gate (hard stop)**

1. Before any code change, capture the live baseline: `npm test` full output and `npm run lint`. The handoff asserts a baseline of **16 pre-existing failures** (`docs/tasks/critical-bugfixes-status.md`), but that file does not currently enumerate them; if the live count differs, record the real list in the batch note and update `critical-bugfixes-status.md` — do not assume 16.
2. Run `npm test` (vitest), `npm run lint` (`expo lint` + `scripts/check-domain-boundaries.js`), and `npx tsc --noEmit` (known pre-existing: `tests/app.spec.ts` playwright-types error). Any **new** failure stops the batch; fix or revert before continuing.
3. Run `npm run test:e2e` when web-visible behavior changed (the title assertion in `tests/app.spec.ts` must pass after C4).
4. For Convex changes only: `npx convex codegen`. This plan does not change Convex.
5. No completion claim without the command output listed in the batch note.

---

## 6. Decisions for Juan (confirm before implementation)

Each question lists options, recommendation, and consequence. Q1–Q6 were requested by the handoff; no new option names are invented (`N4`, `U-B`, `T-C` wording preserved).

**Q1 — URL shape and history semantics for state-only tabs (N4).**
- **A (recommended): query params on existing routes (`?tab=`, `?view=`) + `push` per tab change.** Back/Forward walk the tab chain; reload and deep link restore the tab; invalid values fall back to the default. No new route files, no `Stack` changes, finance persistent-tab model untouched. Consequence: URLs like `/health?tab=history`; tab identity is not a path segment.
- **B: nested segments (`/health/history`, `/workouts/routines`, `/settings/user/models`, `/finance/movimientos`, …) + `push`.** More idiomatic URLs, but new route files, `Stack.Screen` registrations, and a rework of the finance persistent-tab special case (`FinanceShell`, `tabRoutes.ts`). Consequence: larger diff and higher regression surface.
- **C: keep tabs state-only and only add ARIA.** Consequence: fails Juan's deep-link goal and leaves N4 open; rejected unless the goal changes.
- *Sub-choice included in A/B: should a tab change create a history entry (`push`, Back walks tabs) or replace within the family (`replace`, Back leaves the family)? Recommended: `push`, because "back/forward-correct" is the stated goal.*

**Q2 — Keep hand-rolled `GlobalTabBar`/`SwipeableTabs` or adopt expo-router `Tabs`?**
- **A (recommended): keep hand-rolled; make `SwipeableTabs` URL-controlled and fix its semantics (U-B in-house path).** Preserves themes, swipe UX, and prewarm; no new dependency; smallest diff. Consequence: we own the ARIA/focus code (Batch 1) and must test it.
- **B: adopt expo-router `Tabs` (N1 direction).** Consequence: framework migration, loses the hand-rolled pager/themed visuals, and `N1` explicitly does not fix verb/active-state/dead-router issues — more work without meeting the N4 goal by itself.
- **C: keep bottom bar, replace inner tabs with routes rendered as a single pane (drop swipe).** Consequence: simpler ARIA, but a UX regression for swipe users.

**Q3 — Scope of contrast-token changes, given T-C just landed.**
- **A (recommended): correct the failing palette tokens app-wide (`V.textMuted`, cupcake `success`, `V.goldDark` where used as text/primary, `M.outline`) to AA values, plus a contrast unit test.** Consequence: intentional visual shift in both themes; recovers S1 across all 69-finding domains in one change; T-C's migrated surfaces inherit the corrected token (they were failing anyway).
- **B: leave tokens and override failing text per component.** Consequence: many scattered edits, S1 persists as a systemic pattern, recurrence.
- **C: usage audit first — keep tokens where usage is non-text/large (3:1) and change only normal-text tokens.** Consequence: fewer visual changes, more analysis, risk of missing 11–13 px usages that the audit counted (up to 93 nodes/screen).

**Q4 — Grids: real table semantics vs stacked mobile layout.**
- **A (recommended): keep the visual grid; add `role=grid/row/gridcell` + header association + full cell names (category included) + arrow-key roving + horizontal scroll at 200% (F-P2/P3/P5/O6).** Consequence: no redesign; screen-reader users get one coherent grid instead of 108 anonymous buttons.
- **B: semantic table on web + stacked card list on narrow screens.** Consequence: best semantics/reflow, but duplicate rendering and a visible redesign.
- **C: names + horizontal scroll only, no roles.** Consequence: fails 1.3.1 for the annual/recurring grids; not AA.

**Q5 — How far to take drag-reorder alternatives.**
- **A (recommended): add a keyboard-accessible move up/down affordance to the shared `SortableList`, so every real drag list (wealth goals/priority, recurring items, routine exercises, transfer allocator) gains a keyboard path (2.1.1).** Consequence: small per-row controls on 4 call sites; native drag behavior unchanged.
- **B: explicit "reorder mode" toggle with up/down buttons.** More discoverable, more UI and state.
- **C: document drag-only as a known gap and defer.** Consequence: reorder flows remain WCAG 2.1 AA failures.

**Q6 — Error-surface fix: here or separate bugfix?**
- **A (recommended): ship it here as Lane C5 (small, independent), and verify a production build no longer renders `#error-toast`.** Fix `RouteErrorBoundary` (localized message via `resolveErrorMessage`, live-region/alert, focus, retry) and announce async failures; do not patch `@expo/log-box` (verified dev-only, §2.3). Consequence: closes the user-facing error gaps (`HS-R5`, `H-R8`, `H-U3`) without touching tooling.
- **B: defer to a separate bugfix cycle.** Keeps this plan strictly nav/a11y but leaves error UX broken meanwhile.
- **C: do nothing because the toast is dev-only.** Ignores the real `RouteErrorBoundary`/unannounced-error findings.

---

## 7. Batch 1 implementation prompt (ready to copy)

```text
You are implementing Batch 1 of docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md
for Recuerdos. Workstream B: programmatic tab state, ARIA tabs, and focus placement.
Decisions Q1–Q6 from the plan are confirmed (use the confirmed choices; do not re-litigate).

READ FIRST (only these): docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md
(§2 verified facts, §3 B, §5 gate, §6 decisions), docs/architecture/cross-cutting/
ACCESSIBILITY_SUMMARY.md, docs/tasks/navigation-accessibility-handoff.md.

SCOPE (do not touch anything else):
- shared/ui/components/SwipeableTabs.tsx: replace accessibilityState={{ selected }} with
  aria-selected (RNW 0.21 drops accessibilityState; verified in plan §2.1); add id +
  aria-controls with role="tabpanel"/aria-labelledby on panes; roving tabindex and
  ArrowLeft/ArrowRight/Home/End; keep inactive panes mounted for swipe retention but set
  DOM inert via a web-only ref effect (RNW 0.21 does not map the inert prop); add optional
  controlled activeIndex/onChangeTab props (uncontrolled behavior unchanged).
- shared/ui/components/SwipeableTabs.test.tsx: update the source-contract assertion that
  currently requires accessibilityState, and add contracts for aria-selected, tabpanel
  wiring and roving tabindex.
- components/layout/GlobalTabBar.tsx: active tab exposes aria-current="page" and is not
  disabled/tabindex=-1; apply the confirmed Q1 verb rule for tab changes.
- domains/finance/components/FinanceSectionChips.tsx: active chip exposes aria-current
  (not color only).
- Selection controls: budget view modes and recurring filters (aria-pressed), health
  config chips (aria-checked/pressed), settings theme rows (pressed + keyboard operable).
- Focus placement: new shared/hooks/useFocusOnRouteChange.ts wired in shared/ui/layout/
  Screen.tsx (web focus to the screen heading/main container; native
  AccessibilityInfo where supported); restore focus to the trigger when Sheet/
  SharedEditorModal closes.

EVIDENCE (must be satisfied): S3; H-R3/H-R4/H-R5/H-O4; F-O2/F-R3/F-P6; FH-O1/FH-R3/FH-O2.
There is an existing E2E title assertion in tests/app.spec.ts — do not break it.

DO NOT: change routes/URLs (that is Batch 2+), change repositories, change Convex, add
dependencies, refactor unrelated code, modify the audit docs, merge or push.

PROCESS:
1. git status first; create a focused branch (e.g. a11y/batch-1-tab-semantics).
2. Capture the live regression baseline BEFORE editing: npm test and npm run lint
   (handoff claims 16 pre-existing failures; record the real list and note any difference).
3. Implement the scope. Keep the change set minimal and localized.
4. Verify: npx tsc --noEmit (known pre-existing tests/app.spec.ts playwright-types error
   only); npm run lint; npm test (no new failures vs baseline); npm run test:e2e
   (title test still passes). Then use the Playwright MCP session READ-ONLY for
   authenticated checks: each tab set exposes aria-selected on the active tab and a
   tabpanel relationship; Arrow keys move tabs; Tab never enters an inactive pane; after
   tab navigation focus is on the screen heading, not body. Never clear MCP storage.
5. Report concisely: changed files, exact commands + results, baseline vs new failure
   counts, any regression, and remaining issues. Do not claim success without output.
```

---

## 8. Explicitly out of scope

Per the handoff and DECISION_OPTIONS: `N1`, `N2`; `T-A`, `T-B`, `T-D`; `U-A`, `U-C`; `S-B`, `S-C`; `C1`, `C2`; the silent-inconsistency/boundary items in `CRITICAL_FINDINGS.md`; the two pending schema migrations (`fix/migration-proposals-batch-2`); native iOS/Android accessibility (not audited); a full navigation redesign or external navigation/framework adoption. `N3`/`S-A`/`U-B`/`C3`/`T-C` are the landed batch 1 baseline, not re-opened here. The dev-only `@expo/log-box` overlay findings are closed as tooling per §2.3.

## 9. Planning-session verification

- Inputs read in the required order; no new full axe audit was run; no Playwright MCP session was started.
- All findings cited above were cross-checked against the audit docs; all file paths were verified against current source on `master`.
- This session wrote only this plan document; no app code, navigation, screens, components, or tests were modified, and no commit/branch/merge/push occurred.

---

## 10. Implementation status (2026-09-10)

Q1–Q6 confirmed with option A. Work landed on branch `a11y/batch-1-tab-semantics` (not merged/pushed); Q1/Q2 recorded in `docs/decisions/0001-tab-state-model.md`.

| Item | Status | Notes |
| --- | --- | --- |
| Batch 1 — B tabs/ARIA/focus + A5 verbs | done | `aria-selected`, `tabpanel`/`aria-controls`/`aria-labelledby`, roving tabindex, Arrow/Home/End, inert panes, controlled `activeIndex`; `aria-current` on bottom bar + finance chips with `push`; selection controls pressed; focus on route change; modal focus restore |
| Batch 2 — A-light health/workouts/settings | done | `?tab=` URL state via `shared/navigation/tabState.ts`; one push per change; deep link/reload/Back verified |
| Lane C1 — contrast | done | cupcake subtext/success/primary/danger + modern outline corrected, `themes.contrast.test.ts`; opacity-blended workout text fixed (`DayCard`, `SetRow`) |
| Lane C2/C3 — roles + names | done | `Button`/`IconButton`/`Chip`/FAB roles; header avatar, finance quick actions, workout/routine/settings icon controls; progressbars named; web-only sibling press layer in `DataCard` (native structure unchanged) |
| Lane C4 — shell identity | done | `lang="es"`, per-route `<title>` via `RouteTitle`, `main`/`banner`/`navigation`, skip link; nested-screen context prevents duplicate `main` |
| Lane C5 — error surface | done | `RouteErrorBoundary` localized message + `role=alert` + focus + retry; social async errors announced |
| Lane D2 — chart alternatives | done | bubble graphics `role=img` + names; canvas summary; weight-trend summary |
| Batch 3 — A-finance | done | `/finance/categories` crash fixed (`fa2b5082`: the shell unmounted the expo-router `Slot` during secondary/persistent transitions, so the router rewrote the URL to `/finance` and could loop); finance inner tabs + budget view modes are URL state with one push per change; shared `useUrlTab` extracted and Batch 2 screens migrated to it |
| Batch 4/5 — D1 grids, D3 reorder | pending | |

Verification on the branch: `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors (2 pre-existing warnings in `app/_layout.tsx`); `npm test` 16 pre-existing failures / no new; `npm run test:e2e` 2 passed; live MCP walk verified deep links, Back/Forward, roving tabindex, inert panes, focus-not-body and the push chain; axe WCAG 2.1 A/AA zero violations on `/`, `/finance`, `/workouts`, `/health`, `/settings/user`, `/finance/budget`, `/finance/recurrentes`. The regression baseline is enumerated in `docs/tasks/critical-bugfixes-status.md`.

Batch 3 verification (same branch, on top of the web-OPFS persistence commit from the concurrent session): `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors (2 pre-existing warnings); `npm test` 16 pre-existing failures / 1802 passed (same failure list); `npm run test:e2e` 3 passed. MCP walk verified `/finance?tab=movements`, `/finance/budget?view=table|list|funding`, `/finance/wealth?tab=settings` deep links, reload restore, Back/Forward over `?tab=`/`?view=` chains, one push per change, `aria-selected`/`tabpanel` intact, and that query-only changes leave the pathname (and therefore the `FinanceShell` prewarm effect) untouched. The `/finance/accounts` → Cuentas chip crash no longer reproduces (0 console errors), and `/finance/recurrentes` → Categorías works. The Batch 3 axe re-scan matches the bar above for the scanned URL states; two states stay non-zero for pre-existing, out-of-scope reasons: the budget bubble/list canvas with rendered data (hardcoded bubble palette contrast, theming §3 pain point 5) and `/workouts?tab=routines` (unlabeled routine inputs — the existing critical `label` finding, surfaced now that the routines tab is reachable).

### 10.1 Verification checkpoint — Batch 1 branch pre-merge (2026-09-10, read-only)

Branch state: exactly **3 commits ahead of `master`** (`fa2b5082`, `a0d13c25`, `a744f731`); merge-base is `master` tip `a3be2832` (the OPFS persistence commit, already merged). `dc062bb1`/`acc64988`/`a44ce9aa` are ancestors of `master`, so Batch 3's "6 ahead" note was a miscount, not a lost or rebased commit. `git status` is clean except untracked root `docs.zip`.

Live MCP walk (authenticated web session, 3 full bottom-tab cycles plus a controlled 2-click run):

- **No console warnings or errors during the cycles**: no duplicate-subscription, Convex-query, or unmounted-update warnings. `[finance] dashboard_query` dev logs fire heavily during navigation (301 in the run window); `route_finance_mount`/`unmount` pairs are an effect-dependency artifact (`OverviewScreen.tsx:40-45`), not real unmounts.
- **Web DOM grows roughly linearly instead of plateauing**: 1,143 nodes before cycle 1 → 5,798 after cycle 3 (+~1.5k/cycle; `main` elements 2 → 25, 24 `aria-hidden`). Hidden `main` elements are repeated full screen sets (finance budget/overview, workouts, health, hogar): every bottom-tab press (`GlobalTabBar.tsx:24`, `router.push`, the deliberate Batch 1 A5 verb `dc062bb1`) pushes a new screen instance and leaves the previous one mounted on web. Heap spiked to ~203 MiB during cycling and GC'd to ~117 MiB after settling; attached DOM did not shrink. Native behavior not verified. Inherited from merged `master`, not introduced by Batch 3, but it is a durable web DOM/memory cost of the push semantics and should be tracked before more nav work.
- Hidden screens do not re-query while idle (0 dashboard logs in a 2.5 s hidden window). Returning to a tab mounts a fresh instance that reads local SQLite rather than revealing the hidden one. A cross-tab mutation check was not attempted because no side-effect-free write path exists in the UI.
- `ModelManagementSection.tsx:30` (`Platform.OS === 'web'` → `null`) is an intentional native-only gate from `275efdfe` (documented in `old/projects/local-ai/08-model-management.md`), not a TODO/stub; it has no inline comment. On web the "Modelos de IA" settings tab renders empty.
- `lib/db/drivers/webPersistence.test.ts` covers all three ADR 0002 fallback paths: OPFS unavailable, `quick_check` failure → close/delete/reopen, and recreate failure → `:memory:`; the ADR claim holds for these.
- Pre-existing console-buffer entries (`useTheme must be used inside ThemeProvider`, `Maximum update depth exceeded`) carry `performReactRefresh` stacks, predate the checkpoint run, and did not reproduce during it.

Read-only checkpoint; no app code changed.

### 10.2 Bottom-tab navigation model fix — `router.replace` (2026-09-11)

Implements [ADR 0003](../../decisions/0003-bottom-tab-navigation-model.md): `GlobalTabBar.tsx:24` now navigates the 5 top-level domains with `router.replace` instead of `router.push`. Inner `?tab=`/`?view=` navigation keeps `push` and FinanceShell's persistent-tab prewarm is untouched.

Methodology (same as §10.1): authenticated MCP Chrome session on `localhost:8081`, full reload to `/`, then 3 cycles of `Inicio → Finanzas → Entreno → Salud → Hogar` clicking the bottom bar; after each press record `document.querySelectorAll('*')`, `main`, hidden `main`, and `performance.memory.usedJSHeapSize` after a settle delay.

- **BEFORE (fresh reproduction on the push code)**: 988 nodes / 1 `main` before cycle 1 → 1,848 / 5 after cycle 1 → 2,937 / 10 after cycle 2 → **4,026 / 15 after cycle 3** (14 hidden), i.e. ~1,000 nodes and 1 hidden `main` per cycle. Heap ~75 MiB before → 118–138 MiB settled (no recovery of attached DOM).
- **AFTER (`replace`)**: per-route counts are identical on every cycle — Inicio 988, Finanzas 1,373, Entreno 1,146, Salud 1,138, Hogar 800 — and after cycles 1/2/3 the settled state is **800 nodes / 1 `main` / 0 hidden** each time. Two extra cycles (4 and 5) also ended at 800/1/0. Heap settled at ~101 MiB after 5 cycles (below the pre-test value); no per-cycle retention.
- **Live behavior**: `aria-current="page"` updates to exactly the pressed item on all 5 routes; `history.length` stayed constant across the 5 presses (replace adds no entries); each domain remounts on re-entry and renders its data from SQLite/`queryRuntime` (no blank frame, 0 console errors).
- **Inner model unchanged**: `/finance → Movimientos → Back → /finance → Forward → /finance?tab=movements`; `/health → Historial → Back/Forward`; `/finance/budget → Vista lista → Back/Forward` all behave exactly as in Batch 3. Combined case is the intended ADR 0003 trade-off: `/finance?tab=movements` → bottom-tab Entreno → Back lands on `/finance` (the bottom-tab replace removes the inner entry). No screen relied on staying mounted for warm data; the deliberate warm path is FinanceShell's in-domain prewarm plus the bounded `queryRuntime` cache.
- **Regression gate**: `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors / 2 pre-existing warnings (`app/_layout.tsx`); `npm test` 16 failed / 1,802 passed — the exact baseline list in `critical-bugfixes-status.md`, zero new; axe WCAG 2.1 A/AA zero violations on `/`, `/finance`, `/workouts`, `/health`, `/settings/user`, `/finance/budget`, `/finance/recurrentes` (21–26 passes each), same as Batch 1–3.
- **E2E caveat (pre-existing, unrelated to this change)**: `npm run test:e2e`'s `setup` project does not load `playwright/.auth/user.json` (the "skip manual login while valid" validation runs with an unauthenticated context), so once the saved OAuth session expires the setup always demands a manual login. A valid session was exported from the authenticated MCP browser into the gitignored auth file and the suite's specs were run directly (`npx playwright test --project=chromium --no-deps`): **2 passed**. The setup-project gap should be fixed separately.

Verification was live and MCP-driven; no production or Convex code touched. Branch `a11y/batch-1-tab-semantics` remains unmerged and unpushed.
