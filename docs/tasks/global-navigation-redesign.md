# Task — Global navigation redesign

Read `docs/tasks/ROADMAP.md` first for house rules. This is roadmap item 1.

## Context

The app currently has three stacked navigation surfaces:

- A hamburger menu (`components/ui/Sidebar.tsx`, triggered from
  `components/layout/Header.tsx`'s `HeaderMenuButton`) with 6 items: home,
  exercise, health, finance, wealth, and a disabled `home-life` placeholder.
- A per-domain bottom bar (`shared/ui/components/BottomNav.tsx`, mounted
  from `components/layout/AppShell.tsx`'s `BottomNavigation()`), currently
  only active on Finance routes, showing Finance's 5 internal sections
  (Resumen, Presupuesto, Patrimonio, Recurrentes, Cuentas). It becomes
  horizontally scrollable whenever it has more than 2 items
  (`scrollable = items.length > 2` in `BottomNav.tsx`), which is why it
  currently reads as unreliable/confusing rather than as a stable tab bar.
  Its height is content- and theme-driven, not fixed (Modern ≈46-52px,
  Victorian ≈80px including decorative rail/molding) — not viewport-driven
  as originally suspected.
- Paired sub-tabs inside individual screens via
  `shared/ui/components/SwipeableTabs.tsx` (e.g. Resumen/Movimientos inside
  `ResumenMovimientosScreen.tsx`, Resumen/Configuración inside
  `WealthScreen.tsx`). These are NOT part of this task — leave them as-is.

## Goal

Replace this with two clean levels:

1. **One fixed, global, non-scrolling tab bar** with exactly 5 items:
   Home, Finanzas, Entreno, Salud, Hogar. Icon + label. Constant height on
   every screen size, in both the Modern and Victorian themes. Visible on
   every primary domain route; hidden on `/auth/*`, `/settings/*`, and
   `/social` (matching the current bar's existing hide-list for those
   routes).
2. **Finance's existing 5 sections become a horizontal chip row** under the
   Finance header, using the existing `Chip` component
   (`shared/ui/components/Chip.tsx`) inside `ScrollableNav`
   (`shared/ui/components/ScrollableNav.tsx` — the gradient-fade one, NOT
   `ScrollableNavContainer.tsx`, which is an older unused duplicate). Same
   5 sections, same data source (`FINANCE_NAV_ITEMS` /
   `domains/finance/constants/tabRoutes.ts`), different location and visual
   treatment (pill/chip active state, not tab-bar active state).

The hamburger menu is removed. Everything it carried has a home:

- Home / Finanzas / Salud → already becoming top-level tabs.
- Patrimonio (`/finance/wealth`) → already one of Finance's 5 persistent
  sections; the sidebar entry was a redundant duplicate.
- Social → already has its own dedicated icon in
  `Header.tsx`'s `HeaderRightActions` (the people-icon circle next to the
  avatar). Verify it navigates to `/social`; wire it if it currently
  doesn't.
- Settings (`/settings/user`) → goes behind tapping the avatar in
  `HeaderRightActions`. Verify it navigates there; wire it if it currently
  doesn't.
- `home-life` (disabled placeholder) → becomes the real Hogar tab (see
  below).

## Locked decisions (do not re-litigate these)

1. **Fixed bar height: 56pt of tab content** (icon + label), excluding the
   safe-area-bottom inset, identical in both themes. Victorian's decorative
   rail/molding treatment may stay visually but must not add height beyond
   this constant — adapt the decoration to fit inside 56pt, don't grow the
   bar to fit the decoration.
2. **Icons: lucide-react-native**, matching the set already used in
   `OverviewScreen.tsx` and the home-tab redesign (e.g. `Wallet`, a running
   icon for Entreno, `Heart` for Salud). Pick a `House`/`Home`-family icon
   for Home and a distinct one (e.g. `Landmark` is already used for
   Préstamos, so avoid reusing it — consider something like `DoorOpen` or
   a generic house icon) for Hogar so the two aren't visually confusable at
   a glance.
3. **New component, not a rework-in-place of `BottomNav.tsx` for both
   jobs.** Build a new component (suggest
   `components/layout/GlobalTabBar.tsx`) for the fixed 5-tab bar, backed by
   a new constant (suggest `components/layout/globalTabItems.ts`) with
   shape `{ href, labelKey, icon }` for exactly the 5 confirmed domains.
   Build a second, separate, new lightweight component (suggest
   `domains/finance/components/FinanceSectionChips.tsx`) for the Finance
   chip row, consuming the existing `FINANCE_NAV_ITEMS` data. Do not try to
   make one component serve both jobs — they have different data shapes,
   different visual treatments, and different scroll behavior (global bar
   never scrolls; the chip row may need to on narrow phones with all 5
   labels visible).
4. **i18n keys: do not reuse the existing `tabs.home` key** — its current
   usage (labeling the disabled `home-life` sidebar item) is ambiguous
   between "the Home dashboard" and "the Hogar domain," and reusing it
   risks carrying that ambiguity forward. Add two new, unambiguous keys to
   both `i18n/es.ts` and `i18n/en.ts`: one for the Home dashboard tab, one
   for the Hogar domain tab (exact key names are the Planner's call — just
   keep them distinct from `tabs.home` and from each other). Leave the
   existing `tabs.home` key alone; whether it's still needed elsewhere is
   out of scope for this task.
5. **Hogar needs a minimal real destination**, since the tab has to point
   somewhere. In scope for this task: a new route (suggest
   `app/hogar/_layout.tsx` + `app/hogar/index.tsx`, following the same
   auth-gated `<Slot />` pattern as `app/social/_layout.tsx`) rendering a
   minimal empty-state screen (e.g. "Próximamente: Mascotas, Quehaceres,
   Despensa" — use `shared/ui/components/EmptyState.tsx`, don't build a new
   empty-state pattern). The actual Mascotas/Quehaceres/Despensa features
   are NOT in scope — later roadmap items build inside this shell.
6. **Sidebar.tsx and HeaderMenuButton: unwire, don't delete.** Stop
   rendering `Sidebar` from `AppShell.tsx` and stop rendering
   `HeaderMenuButton` from `Header.tsx`. Leave `Sidebar.tsx` and any
   `HeaderMenuButton`-specific code as unused files for a dedicated cleanup
   task later — keeps this diff about navigation behavior, not repo
   tidiness.
7. **The bottom-bar visibility predicate inverts.** Today `BottomNav` is
   hidden almost everywhere and shown only on Finance routes. The new
   `GlobalTabBar` should be shown by default on every primary domain route
   (`/`, `/finance/*`, `/workouts/*`, `/health/*`, `/hogar/*`) and hidden on
   `/auth/*`, `/settings/*`, and `/social` — matching the existing hide-list
   for those last three, just inverted for everything else.
8. **`FINANCE_NAV_ITEMS` / `tabRoutes.ts` data itself does not change** —
   only where it's rendered. `domains/finance/constants/tabRoutes.test.ts`
   (asserts the 5 persistent-tab paths) must keep passing unmodified;
   confirm this explicitly in your report rather than assuming it.

## Files likely touched

- New: `components/layout/GlobalTabBar.tsx`, `components/layout/globalTabItems.ts`
- New: `domains/finance/components/FinanceSectionChips.tsx`
- New: `app/hogar/_layout.tsx`, `app/hogar/index.tsx`, a minimal Hogar screen
  (suggest `domains/hogar/HogarScreen.tsx` following the existing per-domain
  screen convention)
- Modified: `components/layout/AppShell.tsx` (swap `BottomNavigation()` for
  `GlobalTabBar`, remove `Sidebar` mount, invert the visibility predicate)
- Modified: `components/layout/Header.tsx` (remove `HeaderMenuButton`
  render call; verify/wire the social icon and avatar `Pressable`
  navigation targets)
- Modified: `domains/finance/FinanceShell.tsx` (mount `FinanceSectionChips`
  above the persistent tab content)
- Modified: `i18n/es.ts`, `i18n/en.ts` (two new keys per decision 4)
- New tests: source-contract style tests for `GlobalTabBar` (asserts
  exactly 5 items, asserts the fixed-height style value, asserts each item
  has an icon) and `FinanceSectionChips` (asserts it reads from
  `FINANCE_NAV_ITEMS`, asserts it uses `Chip` + `ScrollableNav`), following
  the existing pattern in e.g. `WealthScreen.test.ts`.
- Do NOT modify: `SwipeableTabs.tsx` or any of its 4 current call sites,
  `shared/ui/components/ScrollableNavContainer.tsx` (leave the unused
  duplicate alone — a separate cleanup concern), `Sidebar.tsx` itself
  (unwire only, per decision 6).

## Verification before reporting done

- Run the full existing test suite; report pass count and any pre-existing
  failures explicitly (house rule 7).
- Confirm `domains/finance/constants/tabRoutes.test.ts` still passes
  unmodified (locked decision 8).
- Do not conclude anything about visual correctness from `WebFetch` alone
  (house rule 6) — ask Juan for a real screenshot if visual confirmation is
  needed before closing this out, or note it as unverified in your report.

## Out of scope (explicitly — do not touch)

- Mascotas, Quehaceres, Despensa feature content (roadmap items 3, 4, 6) —
  only the empty-state Hogar shell from decision 5.
- The calendar-month "Mes" view (roadmap item 2).
- Any payroll-cycle / "month" boundary logic (roadmap item 7).
- Deleting `Sidebar.tsx` or `HeaderMenuButton`'s own files (decision 6).
- `finance-calendar-density-redesign` (already in progress per
  `docs/tasks/INDEX.md` — unrelated surface, don't touch it from this task).
