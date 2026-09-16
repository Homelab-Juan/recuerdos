---
status: draft
last_reviewed: 2026-09-16
owner: juan
related: [../sync.md, ../finance.md, ../fitness.md, ../health.md, ../hogar.md, ../social.md]
---

# Theming (cross-cutting)

Read-only audit of how the Expo + React Native app handles theming. No app code was changed for this note.

## 1. Current state

No third-party UI/theming framework is used. Theming is an in-house two-theme token system:

- Token sources: `shared/ui/theme/victorianTokens.ts` (`V`, `VFont`, `VDepth`, `VAction`), `shared/ui/theme/modernTokens.ts` (`M`), `shared/ui/theme/bubbleTokens.ts` (`cupcakeBubble`/`modernBubble` canvas chrome), and theme-independent primitives in `shared/ui/theme/tokens.ts` (`spacing`, `radius`, `fontSizes`, `lineHeights`, `textWeights`, `shadows`, `overlay`).
- Theme definitions: `shared/ui/theme/themes.ts` maps `ThemeName = 'cupcake' | 'modern'` to `ThemeColors` (33 keys, all required: `primary`, `accent`, `background`, `card`, `cardAlt`, `inputBg`, `border`, `navbar`, `text`, `subtext`, `success`, `danger`, `warning`, `actionEdit`, `actionDelete`, `surfaceContainer*`, `onPrimary`, `shadow`, `outline*`, …) plus a per-theme `bubble` palette. `DEFAULT_THEME = 'cupcake'`.
- Provider: `shared/ui/theme/ThemeProvider.tsx` (`ThemeProvider`, mounted once in `app/_layout.tsx:60`) holds `themeName` state, persists to kvStore key `ui.theme.name`, exposes `{ themeName, colors, fonts, setTheme, toggleTheme, availableThemes, useWallpaper }` via `ThemeContext`, and injects the full `ThemeColors` surface as NativeWind CSS vars via `vars()` (`themeVars`, lines 85-117, including `--color-warning`). Note the wallpaper override at lines 80-83: when `useWallpaper` is true (cupcake), `colors.background` is replaced with `'transparent'`. Two platform-specific var publications make `var(--color-*)` resolve everywhere:
  - **Web**: a `useLayoutEffect` (lines 137-149) copies `themeVars` onto `document.documentElement`, because react-native-web `<Modal>` portals append to `document.body` and escape the provider View's CSS scope — without root-scoped vars, `var(--color-*)` utilities inside modals fall back to `currentColor` borders / transparent backgrounds.
  - **Native**: the app tree is wrapped in NativeWind v5's `VariableContextProvider` (render branch at the bottom of the component). react-native-css resolves `var(--color-*)` in `className` styles on native from that React context — an inline `vars()` style on a plain `View` does NOT propagate to descendants on native (verified against `react-native-css` dist: `state.variables` is only set when the component also carries compiled className rules), so without the provider every themed border fell back to the platform default (black). `vars()` itself is deprecated in v5 RC in favor of the provider; the provider View keeps its inline vars for first paint.
- Consumer hook: `shared/ui/theme/useTheme.ts` returns `{ ...context, tokens }`, so every consumer gets both theme-aware `colors`/`fonts` and theme-independent `tokens`.
- Enforcement is by convention only: `AGENTS.md` ("Use `useTheme()` and the existing theme tokens for UI", "no hard-coded colors") and `README.md:146` ("Theming is mandatory"). There is no lint rule, no test gate, and no wrapper that blocks raw color literals (the only automated check found is `shared/ui/components/Skeleton.test.tsx:9`, which asserts the Skeleton source contains the `useTheme` import string).
- Typical domain screen consumption (`domains/finance/screens/OverviewScreen.tsx:13,34`): `import { useTheme } from '@/shared/ui/theme'`, then `const { colors } = useTheme()` and inline styles such as `backgroundColor: colors.card` / `borderColor: colors.border` / `color={colors.text}`. Screens are wrapped in `shared/ui/layout/Screen.tsx:28-63`, which itself calls `useTheme()` and paints `colors.background` on the `SafeAreaView`/scroll container, so screens that render inside `Screen` inherit the background without calling the hook. Shared primitives (`shared/ui/components/Card.tsx:22-24`, `Button.tsx:34-35`, `Typography.tsx:20`, `Input.tsx:14`, `Badge.tsx:12`, `sheets/*`, `BottomNav.tsx:50`, `ThemedFrame.tsx:11`) all call `useTheme()` and additionally branch on `themeName === 'modern'` (`const isModern = ...`) to switch border widths, radii, double-border ornament vs flat Material-style surfaces, and fonts (`ThemeProvider.tsx:118-132`).
- Theme switching UI lives in the settings domain: `domains/settings/components/ThemeSelector.tsx:4,15` and `domains/settings/SettingsScreen.tsx:18`.

## 2. Consistency assessment

Enforced in most domains, ad-hoc in pockets — convention without a gate.

- Direct `useTheme` adoption by domain (import sites found): finance (~60+ files: all 6 screens plus budget/bubble/loan/wealth/transactions/forms components), health (7 files: `HealthDashboardScreen`, `HealthDashboardSection`, `HealthQuickActionsCard`, `HealthActionPickerModal`, `EntryEditModal`, `InjectionDayEditor`, `InjectionCycleCard`), social (3 files: `SocialHubScreen`, `AddFriendCard`, `FriendsListCard`), workouts (8 files: `WorkoutsScreen`, `ExerciseForm`, `DayCard`, `DayStripDatePicker`, `DayPlannerModal`, `SetRow`, `WorkoutsCard`, `WorkoutDetailModal`), routines (4 files: `RoutinesScreen`, `RoutineRail`, `ExerciseRow`, `CreateRoutineModal`), home (`domains/home/HomeScreen.tsx:7,34`), settings (6 files including `ThemeSelector`, `SettingsScreen`, `SyncLogsCard`, `ModelManagementSection`). Roughly 7 of 8 domain areas call `useTheme` directly.
- Exceptions that inherit passively: hogar (`domains/hogar/HogarScreen.tsx` has zero `useTheme` imports — it renders `Screen` + `EmptyState`, both themed, so it looks correct without touching the concern) and the activity shell (`domains/activity/screens/WorkoutsRoutinesScreen.tsx`, a plain `<View style={{flex:1}}>` tab container with no background, relying on children).
- Auth screens (`lib/auth/components/SignInScreen.tsx`) also never call `useTheme` directly; they compose themed `Screen`/`Card`/`Button`.
- Within adopting domains, finance and health mix token usage with hardcoded literals in chart/canvas/stripe/chevron code (see section 3), while hogar/social/workouts/routines/home/settings show zero hardcoded hex in domain sources. Shared `sheets/ColorPickerField.tsx:11-14` intentionally ships a fixed third-party-like palette (user content colors, not chrome). Net: the pattern is universal at the shell/primitive level, but leaf-level compliance is voluntary and finance is the long tail.

## 3. Concrete inconsistencies / pain points

Status after the R2 theming-tokenization batch (branch
`ui-unification/r2-theming-tokenization`): items 1–6, 9, 10 are closed;
items 7–8 remain open by design (out of R2 scope). Each item below is
re-verified against current source.

1. [CLOSED — R2] Health chart + progress bar now use theme tokens —
   `domains/health/components/dashboard/HealthDashboardSection.tsx`:
   `WeightTrendBars` draws line/area/dots in `colors.success`
   (`:160-164`), baseline in `colors.border` (`:158`), dot fill in
   `colors.card`; the progress track/fill are bridge classes
   `bg-success-soft`/`bg-success` (`:318-324`); the goal `StatCard`
   passes `colors.accentSoft`/`colors.accent` directly (`:409-410`,
   R2 removed the last `??` fallbacks there).
2. [CLOSED — earlier batch] Finance pending-tag chip is tokenized —
   `domains/finance/components/transactions/FinanceTransactionRow.tsx:142`
   (`className="bg-card-alt"`) and `:150` (`Body color="subtext"`).
3. [CLOSED — earlier batch] Year-grid zebra striping is tokenized —
   `domains/finance/components/budget/YearGrid.tsx:295,365` pass
   `stripeBg` as `bg-card-alt`/`bg-card` class names, applied via
   className in `EditableBudgetCell.tsx:207` and
   `yearGridPrimitives.tsx:141`.
4. [CLOSED — R2] White icon/text on themed fills now uses the token —
   cupcake defines a real `onPrimary: '#FFFFFF'` (`themes.ts:93`, the
   value every old fallback resolved to) and all five consumers use it
   directly (`BudgetScreen.tsx:72,238`,
   `FundingSourcePreferencesModal.tsx:255`,
   `FloatingActionButton.tsx:32`, `FilterActiveBadge.tsx:54`). Remaining
   `#fff` is intentional: the `ColorPickerField.tsx:84` Check on
   user-content data swatches (carve-out), and bubble flat fills now via
   the palette's `inkInverse` (`Bubble.tsx`).
5. [CLOSED — R2] Finance bubble engine runs on a theme-keyed palette —
   `shared/ui/theme/bubbleTokens.ts` (`cupcakeBubble`/`modernBubble`,
   owned per theme in `themes.ts`); `BubbleCanvas`, `bubbleData`,
   `layout`, `Bubble` (`ink`/`inkInverse` props), and the
   `useBudgetPillarViewData` pseudo-nodes all resolve through it.
   Cupcake values are the exact pre-tokenization literals (including
   the documented `savings`/`savingsWealth` near-duplicate, kept
   distinct so cupcake pixels don't move). `pillarColors.ts:16-21`
   stays the data-color carve-out, as does its `PillarPickerModal`
   mirror.
6. [CLOSED — R2] `colors.danger` fallbacks removed — `BudgetTabContent`
   uses `colors.danger` directly, the dead `?? colors.border` /
   `?? colors.text` fallbacks in `LoanReviewBanner.tsx:36` and
   `SplitTransactionSheet.tsx:461` are gone (`danger` is a required
   `ThemeColors` key), and the `useBudgetPillarViewData` savings/
   investment pseudo-nodes use the bubble palette.
7. Raw hex inside the theme definitions themselves — `shared/ui/theme/themes.ts:76` (`inputBg: '#EDE8DC'` duplicates `V.cream` instead of referencing it) and `:113` (`inputBg: '#F0EFEC'` exists in neither `M` nor `V`), plus cupcake `success/danger` (`:81-84`) hand-picked per theme rather than shared. Token provenance is untraceable for these keys. (Still open — out of R2 scope.)
8. Duplicated `isModern` branching in ~25 call sites — `shared/ui/components/Card.tsx:24`, `Button.tsx:35`, `Chip.tsx:15`, `Badge.tsx:13`, `Input.tsx:15`, `IconButton.tsx:13`, `SwipeableTabs.tsx:96`, `ThemedCard.tsx:12`, `BottomNav.tsx:52`, `ThemedFrame.tsx:11`, `sheets/PickerField.tsx:73`, `DatePickerField.tsx:37`, `TimePickerField.tsx:52`, `components/layout/AppShell.tsx:34`, `Header.tsx:38,96`, `GlobalTabBar.tsx:20`, `Sidebar.tsx:33`, `domains/finance/components/FinanceSectionChips.tsx:19`, `SplitTransactionSheet.tsx:109`, `domains/workouts/components/DayCard.tsx:47`. Every component independently re-derives "modern vs victorian" styling; adding a third theme means editing all of them, and several already disagree (e.g. `Button.tsx:41-69` maps `primaryContainer`/`actionEdit` per variant while `Card.tsx:28-47` maps `card`/`border`). (Still open — maintenance risk, not a rendering gap.)
9. [CLOSED — R2] NativeWind CSS-var bridge now covers the full
   `ThemeColors` surface — `ThemeProvider.tsx:85-117` maps
   `accent`/`accentSoft`, `inputBg`, `navbar`, `cardAlt`,
   `primaryContainer`, `successSoft`/`dangerSoft`, **`warning`**
   (`:106`, added R2 alongside the required `ThemeColors.warning` key
   `themes.ts:28,88,123`), and all surface/on/outline keys; `global.css`
   exposes `--color-warning`, and `Typography` accepts
   `color="warning"` (`text-warning`). The old
   `SyncStatusIndicator.tsx:38` TODO is resolved (stuck-queue notice
   renders `color="warning"`). The `SwipeableTabs` modern active
   indicator is a `border-primary` className (`SwipeableTabs.tsx:340`,
   `mStyles` comment at `:469`) — the `#8b6b45` literal is gone.
10. [CLOSED — R2] Shadow/overlay literals are tokenized — `shadow` is a
    required `ThemeColors` key (cupcake `#000000`, modern `#0f172a`
    matching `tokens.shadows`); every `colors.shadow ?? '#000'` now
    reads `colors.shadow` (`WealthScreen`, `AccountsScreen`,
    `RecurrentesScreen`, `FundingSourcePreferencesModal`,
    `MonthlyFundingView`, `FAB`, `SortableList`, `health.styles`,
    `YearGrid` sticky column). Overlays live in `tokens.overlay`
    (`tokens.ts`): `backdrop` (Sidebar), `divider` (SummaryBlock),
    `pressed` (TransactionsSheet), `topShade` (Input) — same values as
    the literals they replace. `HealthActionPickerModal` renders via
    `Sheet` (no hand-rolled scrim); section chevrons use `colors.subtext`.

## 4. Coupling with domains

- Finance (`docs/architecture/finance.md`) touches theming the most and would be most affected by any change: all screens/components consume `colors`, but the budget/bubble subsystem (pillar colors, `BubbleCanvas`, `bubbleData`, `layout`, `YearGrid`, `SummaryBlock`, `PillarPickerModal`) carries the largest hardcoded surface (pain points 2-6, 10). Any token rename, third theme, or lint gate hits finance first; the bubble palette would need an explicit mapping decision (data colors vs theme colors).
- Health (`docs/architecture/health.md`) is the second-most affected: dashboard chart/progress colors (pain point 1) plus history/setup cards. Small surface, but the chart literals are user-visible on the primary dashboard.
- Social (`docs/architecture/social.md`) and fitness (`docs/architecture/fitness.md`, implemented as `domains/workouts` + `domains/routines` + `domains/activity` shell): light coupling — a handful of `useTheme` consumers each, zero hardcoded hex found in domain sources. A theme change flows through shared primitives (`Card`, `DataCard`, `ThemedCard`, `Screen`) with no domain edits expected.
- Hogar (`docs/architecture/hogar.md`): zero coupling today — `HogarScreen.tsx` is `Screen` + `EmptyState` with no theme imports. Building the real domain later just inherits whatever system exists.
- Sync (`docs/architecture/sync.md`): no coupling — repositories, sync engine, and Convex transport never touch theme; only `SyncStatusIndicator`/`SyncLogsCard` in settings render sync state with theme colors (plus the `warning` TODO noted above).

## 5. Options going forward

- Option A — Adopt an existing RN UI/theming framework (e.g. Restyle/Unistyles/NativeWind-theme-first component kit): involves replacing `ThemeColors`/`tokens` plumbing and the `isModern` branches with the framework's variant system, migrating ~35 shared primitives first then domain leafs; scope large; would NOT solve the bubble/chart data-color question or remove the need for a palette decision, and would NOT by itself stop one-off literals without a lint gate.
- Option B — Harden the in-house token system + enforce via lint/test: involves filling token gaps (`onPrimary` usage, `warning`, `inputBg` provenance, missing CSS vars), codifying the `isModern` branch into primitive variants, and adding an ESLint rule (no hex/rgba literals in `domains/` + `shared/ui`, with an allowlist for user-content palettes like `ColorPickerField`/`pillarColors`) plus extending the `Skeleton.test.tsx`-style source assertion; scope medium; would NOT reduce the two-theme branch complexity or fix visual design debt, only freeze it.
- Option C — Leave the architecture as-is and fix only the worst offenders: involves converting pain points 1-4 (health chart, pending chip, zebra stripe, `#fff`→`onPrimary`) to existing tokens and deduplicating nothing else; scope small; would NOT address the bubble palette fork, the `isModern` fan-out, the CSS-var gaps, or prevent recurrence.
- Option D — Split semantic (chrome) vs data (chart/bubble/pillar) palettes explicitly: involves declaring `pillarColors`/`bubble`/`chart` colors as theme-independent data tokens (documented as intentionally stable across themes) while routing all chrome through `ThemeColors`, removing the ambiguity that causes half the literals; scope small-medium; would NOT fix enforcement, shadow/overlay sprawl, or the per-component `isModern` branching.
