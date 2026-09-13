# A11y checklist template — new web-exclusive views (created by task 06)

Copy this file to `docs/tasks/ui-unification/<task>-a11y-checklist.md` (or attach it to the
task's verification), fill every field, and file it with the task's evidence. All items trace to
`docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md` (workstreams B/C/D); the bar
is WCAG 2.1 AA with **zero axe violations** on the new route in **both** themes.

This template is the per-view **record**; the copy-paste procedure lives in
`06-rnr-setup-and-a11y-checklist.md`. Read it before starting. This template is the minimum —
expand it, never shrink it.

## View record

- Task: ____ (07–12)
- Route(s): ____ (web-only; no native navigation entry)
- Reusables primitives copied: ____ (component name(s) + their `@rn-primitives/*` peers)
- Peer pin used: `rn-primitives@<version>` (expected `1.4.0`; record any change)
- Copied-code location: ____ (never `shared/ui`; no existing screen/primitive touched)
- Date / commit: ____

## Copy protocol (from task 06)

- [ ] Reusables stays copy-paste: `react-native-reusables` was **not** added as a dependency;
      only the pasted component's stated peer deps were installed.
- [ ] No Reusables `:root` / `.dark:root` CSS-var block or `@theme` token declaration was pasted
      into `global.css`; tokens still come from `ThemeProvider` + the task-02 `@theme inline`
      bridge.
- [ ] Every shadcn semantic class in the copy was remapped to a bridged token (mapping table in
      task 06); no copied class resolves to no rule.
- [ ] Any overlay primitive (dialog/select/popover/dropdown/tooltip) mounts `PortalHost` inside
      the view, not in an existing layout, and its `aria-*`/role wiring survived the class
      rewrite (RNW drops `accessibilityState`; `aria-*` only — plan §2.1).

## Axe (both themes; filed output)

- [ ] `node scripts/axe-check.mjs <route> cupcake` → exit 0
- [ ] `node scripts/axe-check.mjs <route> modern` → exit 0

## Checklist

- [ ] Shell identity (C4): per-route `<title>`, `lang="es"`, `main`/`navigation`/`banner`
  landmarks, skip link, exactly one `h1`.
- [ ] Controls (C2/C3): every interactive element has a role + accessible name; no role-less
  `div[tabindex]`; icon-only buttons named; progressbars named.
- [ ] Selection state (B4): `aria-pressed` / `aria-checked` / `aria-current` — never colour alone;
  keyboard-operable.
- [ ] Focus (B5): route entry moves focus to the heading/`main`; modal close restores focus to
  the trigger; async errors announced via live region, never raw `error.message` (C5,
  `resolveErrorMessage`).
- [ ] Data views (D1/D2): grids carry roles + headers + named cells with arrow-key navigation;
  charts carry `role="img"` + summary name or a hidden data table.
- [ ] Pointer parity (D3): every drag/hover-only interaction has a keyboard equivalent.
- [ ] Contrast (C1): all text/boundary pairs meet 4.5:1 (3:1 large/graphical) in both themes;
  new pairs added to `themes.contrast.test.ts`.
- [ ] i18n: all strings in `i18n/es.ts` + `i18n/en.ts`; no hardcoded user-facing copy.
- [ ] Local-first: reads go `screen -> hook -> repository -> SQLite`; no `convex/` import in
  repositories; renders without waiting for auth/network/sync.

## Evidence

- Axe output (cupcake): ____
- Axe output (modern): ____
- Gate results (`tsc` / `lint` / `vitest` vs `critical-bugfixes-status.md`): ____
- Screenshot / MCP spot-check notes: ____
