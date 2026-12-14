# 05 — Desktop topbar and user menu

Binding decisions: D8 (AppShell header, Menu, data-domain), D3 (`t()` for new strings), D1
(registry-fed links). Read first: DECISIONS.md D3/D8, SPEC.md (Shell topbar), FINDINGS.md §3.
The old segmented switcher below the header stays until task 19 (interim duplication is expected).

## Goal
Rebuild the authenticated header as the SPEC topbar (≥sm): wordmark, registry domain links with
accent dots, truthful API status pill, and a user menu (initial avatar, username, chevron)
containing global Settings and Log out — wired through the existing logout-with-pending gate.
The standalone gear and Log out header buttons are removed in this task.

## Likely files
- new `web/src/shell/Topbar.tsx` (+ mobile variant stub handled in 06)
- `web/src/App.tsx` (AppShell header, `data-domain` on shell root from current route)
- `web/src/copy/en.ts` (api status, menu labels)
- e2e specs/helpers that used `settings-btn` / `logout-btn` (see Acceptance)

## Steps
1. Topbar row (56px): wordmark "Recuerdos"; domain links from the registry (task 02) as real
   anchors (`AppLink`), active domain on surface-2, every link preceded by an 8px dot in its own
   domain accent token; `aria-current` stays on nav tabs (task 07), domain links expose
   `aria-current="page"` too when active (one current page per route — domain link points at the
   domain root/summary, tab at the exact section; keep exactly one `aria-current` per page).
2. API pill: reuse the existing `useHealth()` states truthfully — ok → green dot + `t()` "API OK";
   loading → "API connecting…"; error → "API unreachable" (never fake OK). Keep the poll/refetch
   behavior from `App.tsx` as-is; just restyle/relabel (drop the Mantine `Badge` colors for tokens).
3. User menu (Mantine `Menu`): trigger button with initial avatar (first letter of loginName,
   uppercase), loginName, Phosphor `CaretDown`; items: Settings → `/settings` (Phosphor `Gear`),
   Log out → existing `onLogoutClick()` (pending gate/modal unchanged). `data-testid`s:
   `user-menu-btn`, `user-menu-settings`, `user-menu-logout`.
4. Set `data-domain="finance"|"health"|"global"` on the shell root from the current route so the
   accent variables (task 01) switch; global routes use the neutral primary.
5. Below `sm`, hide domain links + username text for now (task 06 adds the mobile topbar/kebab);
   nothing may overflow at 390px in the interim.
6. Remove the old gear `ActionIcon` and standalone Log out button from the header. Update e2e in
   the same commit: helpers that clicked `settings-btn` now open `user-menu-btn` →
   `user-menu-settings`; logout flows use `user-menu-logout`. Keep `theme-switch` etc. intact.

## Acceptance criteria
- Desktop header matches SPEC topbar; active domain highlighted with accent dot; pill reflects real
  API state in all three states.
- User menu: Settings navigates to `/settings`; Log out with pending changes still hits the
  existing block/discard modal (offline e2e logout-policy test proves it).
- No gear button, no standalone Log out button in the header; exactly one `aria-current` per page.
- `data-domain` switches accent variables between finance/health/global routes.

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-auth-e2e.sh` + `bash web/e2e/run-offline-finance-e2e.sh`
  (logout gate lives in offline spec) — same-commit spec updates per D7.

## Out of scope
- Domain navbar (07), segmented-switcher removal (19), mobile topbar/kebab (06), logout-gate logic
  changes (behavior must not change).

## Amendment A8 — real-device validation (binding)

**A8. Real-device validation (tasks 05 to 09, 20).** The PWA has prior real-iPhone validation (M5, `docs/poc/ios-validation-report.md`). Task 09 (sheet primitive) must also produce `docs/redesign/owner-iphone-checklist.md`: bottom-sheet focus and keyboard behavior with the on-screen keyboard, safe-area insets on the bottom tab bar and kebab panel in standalone PWA mode, scroll lock, and back-gesture behavior. The agent cannot run it. It does not block progress, but task 20 and final sign-off record it as pending until Juan runs it.

Acceptance addendum for this task: the user menu and topbar states this task ships (menu open/close, focus return, logout gate entry) are added by task 09 to `owner-iphone-checklist.md` for Juan's real-iPhone run. Recorded as **pending** in task 20 and final sign-off until Juan runs it; does not block this task.

Then update PROGRESS.md, commit, stop.
