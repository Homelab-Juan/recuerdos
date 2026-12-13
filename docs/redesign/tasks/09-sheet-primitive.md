# 09 — Sheet primitive (side / bottom)

Binding decisions: D8 (Drawer: right 440px desktop, bottom mobile). Read first: DECISIONS.md D8,
SPEC.md (Behaviour and accessibility — Sheets), FINDINGS.md §10 (iOS focus risk). No page uses the
sheet yet — this task lands the primitive only, with zero visible change.

## Goal
One reusable sheet component wrapping Mantine `Drawer`: title + close, optional footer actions,
scrim, Esc-to-close, focus trapped inside and returned to the trigger on close, labelled dialog —
right-side 440px on desktop, bottom sheet on mobile.

## Likely files
- new `web/src/shell/Sheet.tsx`
- `web/src/copy/en.ts` (close label)
- no page files (first consumers: tasks 12, 13, 17)

## Steps
1. API: `Sheet({ opened, onClose, title, children, footer?, ariaLabel?, testId? })` — title renders
   as the dialog's heading; the Drawer gets `aria-label` from the title/label prop; close button
   (Phosphor `X`, `aria-label` = `t('close')`) always present unless `hideClose` is explicitly set
   by a consumer with its own affordance.
2. Responsive: ≥`sm` → `position="right"`, `size={440}`; <`sm` → `position="bottom"`, height auto
   with `maxHeight: 92dvh`, content scrolls internally. Use Mantine's breakpoint via
   `useMediaQuery` on the theme (48em) — no parallel pixel system (DESIGN.md §2).
3. Focus: rely on Mantine's trap; verify focus returns to the invoking element on close (store
   `document.activeElement` at open if Mantine does not, and restore it). Esc closes (Drawer
   default — verify, don't assume). Scrim click closes (unless a consumer passes
   `closeOnClickOutside={false}` for destructive flows — default true per SPEC).
4. Footer slot rendered sticky at the sheet bottom (Cancel/Save pattern for task 12); body scrolls.
5. No `@testing-library` dependency (not installed; adding one needs approval): verify by consumer
   tasks 12/13/17 e2e + a manual note. Do not add dependencies in this task.

## Acceptance criteria
- Primitive compiles with the API above; desktop right/440 and mobile bottom behavior switch at
  `sm`; Esc closes; focus lands inside on open and returns to the trigger on close (verified when
  first consumed in task 12 — recorded here as the acceptance method).
- Zero visible change in the app (nothing renders a Sheet yet); existing e2e untouched and green.

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-finance-e2e.sh` as a no-regression smoke (must pass unchanged).

## Out of scope
- Any form inside a sheet (12/13/17), modal dialogs for confirmations (existing Mantine `Modal`
  patterns stay), new dependencies.

## Amendment A8 — real-device validation (binding)

**A8. Real-device validation (tasks 05 to 09, 20).** The PWA has prior real-iPhone validation (M5, `docs/poc/ios-validation-report.md`). Task 09 (sheet primitive) must also produce `docs/redesign/owner-iphone-checklist.md`: bottom-sheet focus and keyboard behavior with the on-screen keyboard, safe-area insets on the bottom tab bar and kebab panel in standalone PWA mode, scroll lock, and back-gesture behavior. The agent cannot run it. It does not block progress, but task 20 and final sign-off record it as pending until Juan runs it.

Acceptance addendum for this task: in addition to the primitive, produce **`docs/redesign/owner-iphone-checklist.md`** with runnable checks for Juan on a real iPhone (standalone PWA mode): (1) bottom-sheet focus and keyboard behavior with the on-screen keyboard (field focus, keyboard not covering the active field/footer Save action, dismiss keeps input state sane); (2) safe-area insets on the bottom tab bar and kebab panel; (3) scroll lock (background does not scroll while sheet/kebab open; sheet content scrolls); (4) back-gesture behavior (edge-swipe does not lose an open sheet's close affordance or strand focus). Each item: steps, expected result, pass/fail marker. Include the task 05–08 items (user menu, kebab, sticky navbar, tab bar/FAB) referencing the same checklist. The agent cannot run it; it does not block progress — task 20 and final sign-off record it as pending until Juan runs it. This is a `strong`-tier task (D10).

Then update PROGRESS.md, commit, stop.
