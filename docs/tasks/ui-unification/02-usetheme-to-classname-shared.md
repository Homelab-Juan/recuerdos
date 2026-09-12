# Task 02 — `useTheme()` → `className` migration: shared primitives

## Scope

- Harden the NativeWind CSS-var bridge first: `ThemeProvider.tsx:85-116` currently omits
  `accent`/`accentSoft`, `inputBg`, `navbar`, `cardAlt` and others (`theming.md` §3.9). Add the
  missing vars so `className`-styled code never needs arbitrary values.
- Migrate the ~25 shared primitives (`shared/ui/components/*`: `Button`, `Card`, `Badge`,
  `Chip`, `Input`, `IconButton`, `SwipeableTabs`, `ThemedCard`, `BottomNav`, `ThemedFrame`,
  `FloatingActionButton`, sheets field kit) plus `shared/ui/layout/Screen.tsx` from
  `useTheme()`-driven inline styles to `className` referencing the bridged vars.
- Codify the ~25 scattered `isModern` branches (`theming.md` §3.8) into per-primitive variants;
  keep `useTheme()` only where a value genuinely cannot be expressed as a var (document each
  remainder inline).
- Data colours stay theme-independent per `theming.md` §5 Option D (pillar/bubble/chart palettes
  are data tokens, intentionally stable across themes) — chrome goes through `ThemeColors`.

## Acceptance criteria

- Pixel-equivalent rendering in **both** themes (`cupcake`, `modern`) on `/`, `/finance`,
  `/workouts` (screenshot-compare or manual sign-off noted in the commit).
- Axe zero violations on all seven guarded routes (see `README.md`); full suite green vs
  `critical-bugfixes-status.md` baseline.
- No new hardcoded colour literals; `SwipeableTabs.tsx:374`-style arbitrary fallbacks resolved via
  the hardened bridge.
- A11y behaviour of `SwipeableTabs`/`GlobalTabBar`/`Sheet` (roles, `aria-selected`, roving
  tabindex, inert panes, focus restore) unchanged — verified by existing contract tests plus axe.

## Must not contradict

- ADR (Mode 1: components stay, engine only; zero re-audit).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` Batches 1–3 fixes and acceptance bar (WCAG 2.1 AA).
- `theming.md` §§1–3 (token sources, bridge gaps, pain points) and `ui-components.md` §1
  (primitive catalogue — no API renames that break domain call sites).
- `AGENTS.md` UI rules; update the "Use `useTheme()`" line for `shared/` only if this task makes
  it stale, otherwise leave it.

## Done means

Done means the shared kit is `className`-native on a complete var bridge with a green gate, so
tasks **03b, 04, 05** can migrate their domains without touching shared plumbing.
