# 01 — Tokens, theme mapping, font token, `t()` copy seam

Binding decisions: D2 (fonts), D3 (copy/i18n deviation), D8 (Mantine mapping). Read first:
DECISIONS.md D2/D3/D8, SPEC.md (Tokens), FINDINGS.md §1, §3, §7. No visible redesign yet —
this task wires the token system so the current UI renders through it unchanged in layout.

## Goal
Map every SPEC token into the Mantine theme + CSS variables (dark values verbatim; light theme
derived with equivalent roles at ≥4.5:1 text contrast; Auto kept), define `--font-sans` and the
domain-accent CSS-variable contract (`data-domain` switching comes with the shell in task 05),
and introduce the typed `t(key)` copy helper + English dictionary (D3). No hardcoded hex in
components from this task on.

## Likely files
- `web/src/main.tsx` (pass theme to `MantineProvider`)
- new `web/src/theme.ts` (createTheme + token definitions) and/or a small CSS file for
  `--font-sans`, accent variables, tabular-nums role
- new `web/src/copy/en.ts` (+ `t()` helper; colocated test if the helper has logic)
- `web/index.html` (`theme-color` — align with token bg; keep static, note light/dark limitation)
- touched components only where hex/color names are replaced by tokens (expect: `App.tsx` badges)

## Steps
1. Verify the current Mantine 9 `createTheme` / CSS-variables API from official docs (AGENTS.md
   §3 — do not code from memory). Map: bg, topbar/nav, surface, surface-2, border, text,
   text-muted, text-soft, radii (card 14, control 10), font sizes/weights (h1 28/700, h2 16/600,
   body 14, label 13 muted, chip 11/600/+0.04em), status/chip/danger palettes.
2. Derive the light theme role-by-role (ink-on-bg, muted text, borders, accents darkened enough
   for 4.5:1 text; accent fills keep SPEC's on-accent text colors where contrast holds). Document
   chosen light hexes in the theme file with a contrast note per text role.
3. Define `--font-sans` once (system stack per D2: e.g. `system-ui, -apple-system, "Segoe UI",
   Roboto, sans-serif`) and a tabular-nums treatment for money/metric values (class or Mantine
   style prop role) — applied where money/metrics already render; no formatter changes (D3).
4. Domain accent contract: CSS variables for finance/health/global accents keyed by
   `[data-domain="finance"|"health"]` on the shell root (attribute added in task 05; variables
   and fallback defined here).
5. Copy seam: `web/src/copy/en.ts` typed dictionary + `t(key)` helper. Seed with the shell-chrome
   strings this task touches (API status pill states, Theme Light/Dark/Auto, Settings). Do not
   mass-migrate component copy in this task — later tasks use `t()` for everything they touch.
6. Replace ad-hoc hex/named colors in touched files with tokens. Keep `money.ts` formatter and
   all behavior unchanged.

## Acceptance criteria
- Dark theme renders SPEC tokens exactly (spot-check bg/topbar/surface/border/text/accent hexes
  in the CSS variables); light theme text roles meet 4.5:1 (state the ratios in a comment or the
  theme file); Auto still follows the OS and the existing theme switch still works.
- `--font-sans` is the single font definition; money/metric values use tabular numerals.
- `t()` is typed (unknown key = compile error); seeded strings render identically to before.
- No new dependency; no component gains a hardcoded hex.

## Gates
- Fast: `npm run typecheck`, `npm run lint`, `npm test` (Vitest) in `web/`.
- E2E (relevant): `bash web/e2e/run-auth-e2e.sh` (login/theme chrome) — update specs only if a
  `data-testid` or accessible name you changed breaks it (D7).

## Out of scope
- Shell layout, navigation, pages, sheets (tasks 05+). Mass copy migration. `Intl` money changes.

Then update PROGRESS.md, commit, stop.
