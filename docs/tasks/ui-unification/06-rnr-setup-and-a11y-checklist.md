# Task 06 — React Native Reusables setup + a11y checklist template

## Scope

- Set up React Native Reusables as a **copy-paste source for new web-exclusive views only**
  (never a dependency, never retrofitted onto existing screens). Depends only on task 01
  (stable engine); parallel-safe with tasks 02–05.
- Document the exact procedure: which primitives may be copied (and their `rn-primitives`
  peer requirements), where copied code lives (new web-only route directories, not `shared/ui`),
  how each copy is wired to the task-02 CSS-var bridge and theme tokens, and the a11y
  re-audit each copy gets (Reusables' 2026-07-02 portal a11y pass is a starting point, not a
  pass for our bar).
- Create `docs/tasks/ui-unification/a11y-checklist-template.md` (the template below is the
  minimum — expand, don't shrink): every view task (07–12) must cite it and file its completed
  copy with its verification.

## A11y checklist (minimum contents of the template)

- Axe: **zero violations** on the new route, in **both** themes, matching
  `NAVIGATION_ACCESSIBILITY_PLAN.md` acceptance (WCAG 2.1 AA; target sizes advisory).
- Landmarks/headings/skip-link/title/`lang` per C4; focus placement on route entry and modal
  focus restore per B5; controls expose role + accessible name (no role-less `div[tabindex]`,
  no unnamed icon-only buttons) per C2/C3; selection state via `aria-pressed`/`aria-checked`/
  `aria-current`, never colour alone, per B4; data views get programmatic alternatives
  (grid roles + named cells, or chart `role="img"` + summary/hidden table) per D1/D2; keyboard
  parity for every pointer/drag interaction per D3.

## Acceptance criteria

- A second agent can add one Reusables-based web view following only this file + the template,
  without touching `shared/ui` or any existing screen.
- Template file exists and view tasks 07–12 each reference it.
- Full suite green vs `critical-bugfixes-status.md` baseline (setup alone changes no behaviour).

## Must not contradict

- ADR §2 (Reusables scope: new web-exclusive views from `DATA_INVENTORY.md` §6 obs 1–6 only).
- `UI_FRAMEWORK_OPTIONS.md` §2 Reusables notes (copy-paste, `rn-primitives@1.4.0`, portal a11y
  pass 2026-07-02).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` (every checklist item traces to workstreams B/C/D, not
  invented rules); `AGENTS.md` rules 6–7 (no new system without need; a11y floor).

## Done means

Done means the checklist template exists and the Reusables procedure is documented, so view
task **07** (and 08–12) can start building new web-exclusive components against it.
