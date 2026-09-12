# ADR 0004 — UI unification: NativeWind stays, React Native Reusables for new web-only views

- **Status:** accepted (2026-09-11) — Phase 1 decision record, documents only, no code changed.
- **Related:** `docs/architecture/UI_FRAMEWORK_OPTIONS.md` (Phase 0 research, all figures 2026-09-11),
  `docs/architecture/DATA_INVENTORY.md` §6 (web-exclusive view candidates),
  `docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md` (WCAG 2.1 AA bar, Batches 1–3),
  `docs/architecture/cross-cutting/theming.md`, `docs/architecture/cross-cutting/ui-components.md`,
  `docs/decisions/0001-tab-state-model.md`, `docs/decisions/0002-web-opfs-persistence.md`,
  `docs/decisions/0003-bottom-tab-navigation-model.md`.
- **Phase 0 inputs (do not re-research):** framework comparison in `UI_FRAMEWORK_OPTIONS.md` §§1–4;
  data shapes in `DATA_INVENTORY.md` §§1–6. Figures there were pulled 2026-09-11 and go stale — re-check
  only the NativeWind release line (see Action item) at implementation time.

## Context

Phase 0 established two facts that decide this:

1. The WCAG 2.1 AA bar (zero axe violations on `/`, `/finance`, `/workouts`, `/health`,
   `/settings/user`, `/finance/budget`, `/finance/recurrentes`) was earned on the **in-house
   components** (Batches 1–3: `aria-selected`/`role`/`aria-controls`, roving tabindex, inert panes,
   named icon controls, corrected contrast tokens). `UI_FRAMEWORK_OPTIONS.md` §0 shows only
   **Mode 1** (keep components, swap the styling engine) preserves that work; every **Mode 2**
   (full component kit) re-opens it component by component.
2. The app already runs on **NativeWind `5.0.0-preview.2` + `react-native-css 3.0.4`**
   (`package.json`), with the theme tokens bridged as CSS vars (`ThemeProvider`). Mode 1 on
   NativeWind is therefore a continuation, not a rewrite — the only Mode 1 option with small
   migration cost (§1 table). Current usage is StyleSheet/inline-first (136 files calling
   `useTheme()`, only 29 using `className`).

## Decision

1. **NativeWind (Mode 1, styling engine only) stays as the foundation for all existing
   components.** Zero re-audit: no existing screen or primitive is re-styled onto a new kit, and the
   Batches 1–3 a11y bar stays intact. Follow-on work is a gradual `useTheme()` → `className`
   migration, split by domain (see `docs/tasks/ui-unification/`).
2. **React Native Reusables is adopted ONLY for new web-exclusive views** — the six candidates in
   `DATA_INVENTORY.md` §6, observations 1–6. It is copy-paste, not a dependency, and is **not
   retrofitted** onto any existing screen. Each new view is re-audited individually against the
   a11y checklist (`docs/tasks/ui-unification/06-rnr-setup-and-a11y-checklist.md`).
3. **Action item (before further `className` migration): resolve NativeWind `5.0.0-preview.2` →
   pin to stable.** As of 2026-09-11 the stable line is **v4.2.6** and v5 is still in preview
   (the repo is even one preview behind: `5.0.0-preview.4` exists; a v5 RC → `latest` promotion was
   announced 2026-06 but not shipped). Task `01` must check the current release status first, then
   pin to **v4 stable or v5 once GA** — whichever is the stable line at implementation time.

## Alternatives rejected (one line each, from `UI_FRAMEWORK_OPTIONS.md` §§3–4)

1. **Tamagui** — kit-level a11y unproven (open discussion #3466: teams needed substantial
   customisation), plus compiler/build complexity and v1→v2 churn; Mode 1 core costs medium-large
   for zero gain over already-installed NativeWind (§2).
2. **gluestack-ui v5** — fresh major (2026-06-25) that dropped Next.js and de-prioritised web-only
   frameworks: the maintainer direction points away from this initiative's web-exclusive views;
   Mode 2 needs per-component re-audit (§2).
3. **React Native Paper** — company-backed but largest backlog by far (331 issues / 158 PRs), MD3
   visual language fights the victorian/modern design, mobile-first with no large-screen story;
   Mode 2 is a near-rewrite (§2).
4. **react-native-unistyles v3** — documented bus factor (one native + one web dev), and the web
   `StyleSheet` opaque-props bug breaks `expo-image` (issue #1165), which this app uses; full
   StyleSheet rewrite cost (§2).
5. **HeroUI Native** — youngest (launched 2025-06), native-first with web views in a *separate*
   HeroUI web library (split parity), largest unpacked bundle (5.27 MB); Mode 2 needs per-component
   re-audit (§2).
6. **Shopify Restyle** — archived: Shopify's 2026-09-10 engineering post ends maintenance at end
   of 2026; cannot meet the maintenance horizon (§3). (UI Kitten / Dripsy / Magnus UI excluded in
   §3 as inactive — no current releases.)

## Consequences

- Positive: the zero-axe-violation bar is never re-opened on existing screens; migration work is a
  styling pass with per-domain regression gates, shippable in the Batch 1–3 pattern.
- Costs and limits: Mode 1 alone does **not** fix the documented structural duplication
  (`ui-components.md` §3: four dialog systems, badge/pill fragmentation, card proliferation) or the
  `isModern` fan-out (`theming.md` §3.8) — those need separate product decisions, explicitly out of
  scope here.
- `AGENTS.md` ("Use `useTheme()`…") is **not** changed in this phase; the domain migration tasks
  update the rule per-domain as they land, so the doc always describes current reality.
- Execution order is fixed in `docs/tasks/ui-unification/README.md`; each task file states what it
  unblocks. Do not re-litigate the framework choice — implement the task files in order.
