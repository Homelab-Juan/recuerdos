# A11y checklist template — new web-exclusive views (created by task 06)

Copy this file per view task (07–12), fill it in, and file the completed copy with the task's
verification. All items trace to `docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md`
(workstreams B/C/D); the bar is WCAG 2.1 AA with **zero axe violations** on the new route in
**both** themes.

- [ ] Axe clean on the new route (`cupcake` + `modern`), filed output attached to the task.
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
