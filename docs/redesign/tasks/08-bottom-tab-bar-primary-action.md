# 08 — Bottom tab bar and primary action (mobile)

Binding decisions: D8 (AppShell footer, collapsed on desktop), D1 (registry-fed). Read first:
DECISIONS.md D1/D8, SPEC.md (Shell mobile, tab bar + primary-action button), FINDINGS.md §3.

## Goal
Below `sm`: the domain navbar becomes a fixed bottom tab bar (68px + safe-area inset, four registry
items, icon above 11px label, active in domain accent) via AppShell footer, and the shell gains a
primary-action mechanism: a 56px round FAB rendered when the current page registers one (Finance
pages register "Add transaction" starting in task 12 — this task ships the mechanism, no fake
wiring).

## Likely files
- new `web/src/shell/MobileTabBar.tsx`, `web/src/shell/PrimaryAction.tsx` (context + FAB)
- `web/src/App.tsx` (AppShell `footer` prop with `hiddenFrom`/collapsed on desktop; main bottom
  padding so content is never covered)
- `web/src/copy/en.ts` (action labels if the FAB needs shell-owned copy)

## Steps
1. Tab bar: AppShell footer visible only below `sm` (collapsed on desktop per D8), height 68px +
   `env(safe-area-inset-bottom)`; items = current domain's four registry sections, anchor links,
   Phosphor icon (22–24px) above 11px label; active item in `var(--accent)` + `aria-current`;
   inactive muted. Only on finance/health routes (not `/settings`).
2. Content clearance: `AppShell.Main` bottom padding ≥ bar height on mobile so footers/lists are
   never hidden behind the bar (check the longest pages at 390px).
3. Primary action: small context/provider in the shell — pages register
   `{ label, icon?, onPress }` (e.g. via a `useRegisterPrimaryAction` hook or render-prop slot);
   FAB (56px round, accent background, on-accent icon, `aria-label` = label) renders fixed above
   the tab bar at right when registered, within the current domain only (Finance in SPEC; Health
   registers none). Unregister on unmount/route change — never a stale action.
4. `data-testid`s: `mobile-tab-bar`, `primary-action-btn`.

## Acceptance criteria
- At 390px on finance/health: bottom bar shows the domain's 4 sections, active accent correct,
  safe-area respected, nothing permanently hidden behind it; at ≥768px no footer renders.
- `/settings` has no tab bar; no layout shift/overlap on desktop.
- FAB mechanism: registering a test action shows the FAB and pressing it fires exactly once;
  route change/unmount removes it. (Real registration lands in task 12.)

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-finance-e2e.sh` (mobile viewport assertions if you add any;
  keep existing desktop-flow green, same-commit updates per D7).

## Out of scope
- Add-transaction sheet wiring (09 primitive, 12 registration), desktop navbar (07), kebab (06).

## Amendment A8 — real-device validation (binding)

**A8. Real-device validation (tasks 05 to 09, 20).** The PWA has prior real-iPhone validation (M5, `docs/poc/ios-validation-report.md`). Task 09 (sheet primitive) must also produce `docs/redesign/owner-iphone-checklist.md`: bottom-sheet focus and keyboard behavior with the on-screen keyboard, safe-area insets on the bottom tab bar and kebab panel in standalone PWA mode, scroll lock, and back-gesture behavior. The agent cannot run it. It does not block progress, but task 20 and final sign-off record it as pending until Juan runs it.

Acceptance addendum for this task: bottom tab bar safe-area inset (home indicator, standalone PWA), FAB clearance above the tab bar, and content clearance/scroll behavior are covered by the task-09 checklist on a real iPhone — recorded **pending** in task 20/sign-off until Juan runs it; does not block this task.

Then update PROGRESS.md, commit, stop.
