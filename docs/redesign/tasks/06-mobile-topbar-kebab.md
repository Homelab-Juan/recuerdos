# 06 — Mobile topbar and kebab panel

Binding decisions: D8, D3. Read first: DECISIONS.md D3/D8, SPEC.md (Shell mobile), FINDINGS.md §3.
Depends on 05 (desktop topbar/user menu exist; mobile gets its own variant below `sm`).

## Goal
Below 768px (`sm` breakpoint): topbar shows wordmark, current domain (accent dot + name) and a
44px kebab button opening a panel under the topbar with scrim — DOMAINS checks + ACCOUNT rows,
52px each — matching SPEC and the Mobile Menu mockup.

## Likely files
- `web/src/shell/Topbar.tsx` (responsive variants via Mantine `visibleFrom`/`hiddenFrom` or
  `useMediaQuery`)
- `web/src/copy/en.ts` (menu/domain/account strings)
- e2e: add/adjust a mobile-viewport check in the auth spec if cheap (see Gates)

## Steps
1. Mobile topbar (<sm): wordmark left; current domain chip (dot in domain accent + label from
   registry) — on `/settings` show global/settings label instead; kebab `ActionIcon` 44px,
   Phosphor `DotsThreeVertical`, `aria-label` = `t('openMenu')`, `aria-expanded`/`aria-haspopup`.
   Desktop topbar (task 05) unchanged at ≥sm.
2. Panel: opens under the topbar with a scrim (Mantine `Drawer` position="top" with overlay, or
   equivalent AppShell section — pick the one that traps focus and returns it to the kebab;
   Esc and scrim-click close). Rows 52px:
   - "DOMAINS" label; Finance, Health links (registry) with accent dots; active domain has a
     Phosphor `Check` at the right.
   - "ACCOUNT" label: "Signed in as \<loginName\>", API status row (same truthful states as the
     pill), Global settings → `/settings`, Log out → existing logout gate (task 05 wiring).
3. Closing the panel (route change, Esc, scrim, item click) returns focus to the kebab button.
4. `data-testid`s: `mobile-menu-btn`, `mobile-menu-panel`, reuse `user-menu-logout` semantics via
   a mobile-specific testid if needed (`mobile-logout-btn`) — document any new testid in PROGRESS.
5. Respect reduced motion (Drawer defaults); ensure the panel never traps scroll on small heights
   (panel itself scrolls if needed).

## Acceptance criteria
- At 390px: topbar = wordmark + current domain + kebab only; no horizontal overflow.
- Panel matches SPEC contents/order; active domain checked; every row ≥52px clickable via real
  links/buttons with labels; Esc/scrim close and focus returns to kebab.
- Log out from the panel still goes through the pending-changes gate; Global settings navigates.
- Desktop (≥768px) topbar and user menu unaffected.

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-auth-e2e.sh`; if you add a mobile-viewport Playwright case
  (set viewport 390×844, open kebab, assert panel + navigate), keep it in the auth spec and green.

## Out of scope
- Bottom tab bar / FAB (08), domain navbar desktop (07), segmented switcher removal (19).

## Amendment A8 — real-device validation (binding)

**A8. Real-device validation (tasks 05 to 09, 20).** The PWA has prior real-iPhone validation (M5, `docs/poc/ios-validation-report.md`). Task 09 (sheet primitive) must also produce `docs/redesign/owner-iphone-checklist.md`: bottom-sheet focus and keyboard behavior with the on-screen keyboard, safe-area insets on the bottom tab bar and kebab panel in standalone PWA mode, scroll lock, and back-gesture behavior. The agent cannot run it. It does not block progress, but task 20 and final sign-off record it as pending until Juan runs it.

Acceptance addendum for this task: kebab panel safe-area inset (standalone PWA, home-indicator clearance), scroll lock while open, and close/back-gesture behavior are validated on a real iPhone via the checklist produced in task 09 — recorded **pending** in task 20/sign-off until Juan runs it; does not block this task. Ensure the panel uses `env(safe-area-inset-*)` so the check can pass.

Then update PROGRESS.md, commit, stop.
