# Task 01 — NativeWind preview → stable migration (isolated, no UI changes)

## Scope

- Check the current NativeWind release status first (`npm view nativewind versions`,
  `nativewind/nativewind` releases page). As recorded in the ADR, on 2026-09-11 the stable line
  was **v4.2.6** with v5 still in preview (`5.0.0-preview.4`; repo is on `5.0.0-preview.2`).
- Pin `package.json` (`nativewind`, `react-native-css` / interop companion) to the stable line at
  implementation time: **v4 stable, or v5 once it is GA** — whichever `latest` resolves to.
- Follow the official v4→v5 migration guide only if landing on v5; if landing on v4 (downgrade
  from preview), remove preview-only APIs from the ~29 current `className` call sites and the
  `ThemeProvider` CSS-var bridge (`shared/ui/theme/ThemeProvider.tsx:85-116`).
- No visual changes: zero `className`↔`StyleSheet` conversions, zero token changes, zero new
  components. Any file touched must render byte-identical UI in both themes.

## Acceptance criteria

- `npm ls nativewind react-native-css` (or interop equivalent) resolves to non-preview versions
  compatible with Expo 57 / RN 0.86 / React 19.2.
- Full test suite passes with no new failures vs `docs/tasks/critical-bugfixes-status.md`.
- Axe spot check on `/`, `/finance`, `/workouts` shows zero violations (unchanged from baseline).
- `git diff` contains only version/bridge-plumbing changes; reviewer can verify no style values
  changed.

## Must not contradict

- `docs/architecture/decisions/ADR-ui-unification.md` (Action item: check-then-pin).
- `docs/architecture/UI_FRAMEWORK_OPTIONS.md` §1 (Expo 57 / RN 0.86 compat row) and §2 NativeWind
  notes (v5 preview + pinned `lightningcss` supply-chain watch).
- `AGENTS.md` rules 1–3 (executed tests, regression gate, branch discipline).

## Done means

Done means the stable styling engine is pinned with a green gate, so task **02** (and 06, which
only needs 01) can start `className` work without building on a preview foundation.
