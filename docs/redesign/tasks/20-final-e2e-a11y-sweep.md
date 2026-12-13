# 20 — Final e2e and a11y sweep

Binding decisions: D7 (full gate set; this is a sweep, not a rescue — the system should already be
green). Read first: DECISIONS.md D7, SPEC.md (Behaviour and accessibility), FINDINGS.md §1/§8.
The separate final verification session (VERIFICATION.md) happens after this task; this task makes
the tree ready for it.

## Goal
Sweep the finished IA for accessibility and e2e health: keyboard/focus audit, `aria-current` and
label audit, contrast spot-checks in both themes, touch-target check on mobile layouts, reduced
motion, and a last full-gate run. Fix only small sweep findings; anything structural goes in the
PROGRESS note as a follow-up for verification, not a drive-by redesign.

## Likely files
- e2e specs/helpers (final selector hygiene), shell/page components (label/focus fixes only)
- `docs/redesign/PROGRESS.md` (sweep notes)
- no new dependencies (axe is not approved — D8/FINDINGS §1; use Playwright + manual checks)

## Steps
1. Keyboard/focus walk (Playwright or manual via dev server at 1280px and 390px): Tab order
   topbar → domain navbar/tab bar → page → FAB → sheets; visible focus ring everywhere; sheet
   open traps + close returns focus (tasks 09/12/17 contracts); route change focuses `h1`
   (task 02) without scroll jumps; skip-link only if you find a genuine tab-order trap (don't add
   one speculatively).
2. ARIA/label audit: exactly one `aria-current="page"` per route (topbar domain link vs navbar tab
   vs tab-bar item — verify per route at both widths); icon-only buttons all have `aria-label`
   (kebab, FAB, sheet close, avatar menu trigger named by username text); sheet dialogs labelled;
   form inputs have visible labels; status pill/text states never color-alone (API, queued,
   Shared/Private chips).
3. Contrast: spot-check token pairs in light + dark (text/bg, muted text, accent links, chip
   fg/bg, danger) against 4.5:1 from the task-01 theme values — list any failure with computed
   ratio; fix by token adjustment only.
4. Touch/layout: mobile interactive targets ≥44px (topbar controls, kebab rows 52px, tab bar,
   FAB 56px, sheet fields/buttons); no horizontal overflow at 390px on any route; safe-area inset
   on tab bar; `prefers-reduced-motion` respected (no custom animations added beyond Mantine
   defaults — verify none were introduced).
5. E2E hygiene: grep specs for legacy testids (`app-nav`, `settings-btn`, header `logout-btn`,
   inline-form ids) — must be clean; ensure each spec navigates via registry URLs/sheets.
6. Run the full gate set; record exact outcomes + sweep findings in PROGRESS.md note. List any
   leftover deviations honestly (verification session owns the verdict).

## Acceptance criteria
- Full gate set green vs FINDINGS §8 baseline (typecheck, lint, Vitest, go vet/test, docs-check,
  auth+finance+health+offline e2e).
- A11y audit checklist above passes at 1280px and 390px in light and dark, or each failure is
  either fixed in this commit (small) or recorded as a follow-up with severity in PROGRESS.
- `VERIFICATION.md` remains for the final session — do not write it here.

## Gates
- **Full gate set (D7):** typecheck, lint, Vitest, `go vet ./...`, `go test ./...`,
  `make docs-check`, all four e2e scripts.

## Out of scope
- New features, visual redesign changes, new dependencies/tooling (axe), VERIFICATION.md, push/merge.

## Amendment A8 — real-device validation pending (binding)

**A8. Real-device validation (tasks 05 to 09, 20).** The PWA has prior real-iPhone validation (M5, `docs/poc/ios-validation-report.md`). Task 09 (sheet primitive) must also produce `docs/redesign/owner-iphone-checklist.md`: bottom-sheet focus and keyboard behavior with the on-screen keyboard, safe-area insets on the bottom tab bar and kebab panel in standalone PWA mode, scroll lock, and back-gesture behavior. The agent cannot run it. It does not block progress, but task 20 and final sign-off record it as pending until Juan runs it.

Acceptance addendum for this task: verify `docs/redesign/owner-iphone-checklist.md` exists (produced in task 09) and covers the 05–09 items; record it in PROGRESS.md as **pending Juan's real-iPhone run** — task 20 does not mark it passed, and final sign-off remains pending on the same item. The agent cannot run it and must not claim it.

Then update PROGRESS.md, commit, stop.
