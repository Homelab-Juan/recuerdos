# 10 — Global Settings split (`/settings`)

Binding decisions: D3 (`t()`), D8. Read first: DECISIONS.md D3/D8, SPEC.md (Global Settings),
FINDINGS.md §3. Interim state (intentional): `HealthDeviceSettings` still renders at the bottom of
this page until task 18 moves it to Health Settings — mark it with a one-line code comment.

## Goal
Turn the mixed settings stack into the SPEC global Settings page: left section list (Household,
Appearance, This device, Account) with the four cards, composed from existing panels unchanged in
behavior. Domain-specific settings no longer live here (health device leaves in 18).

## Likely files
- new `web/src/settings/GlobalSettingsPage.tsx` (page + section list)
- `web/src/App.tsx` (`/settings` route renders the page, passes logout handler + session)
- `web/src/auth/HouseholdPanel.tsx` (only if a prop/testid seam is needed — prefer none)
- `web/src/copy/en.ts` (section labels via `t()`)

## Steps
1. Page layout: desktop = left section list (sticky anchors `href="#household"` etc. with
   `scroll-margin-top`) + right column of cards; mobile = stacked cards with the list as a compact
   anchor row on top. Page root keeps `data-testid="settings-panel"`; sections get
   `settings-section-household|appearance|device|account`.
2. Household card: existing `HouseholdPanel` unchanged (name, "you are Owner"/role, members,
   Create invitation, invitations with status chips + expiry).
3. Appearance card: existing theme switch (`theme-switch` testid preserved) Light/Dark/Auto.
4. This device card: existing sync status block (online/offline, queued count, other-tab note,
   storage warning) fed by `FinanceSyncStatus` from the provider (task 03) — copy via `t()` where
   touched, testids `settings-sync-status`, `settings-connectivity`, `settings-pending` preserved.
5. Account card: "Signed in as \<loginName\>" + Log out button wired to the same
   logout-with-pending gate as the user menu (task 05). `data-testid="settings-logout-btn"`.
6. Interim: render `HealthDeviceSettings` after the four cards with a `TODO(task 18)` comment.
7. `h1` = `t('settings')` ("Settings") with `tabIndex={-1}` for router focus (D1).

## Acceptance criteria
- `/settings` shows the four SPEC sections with working anchors (click scrolls + focuses section
  heading where sensible); no domain navbar on this route (task 07).
- Household invitations, theme switch persistence, sync status and logout gate behave exactly as
  before (same testids); health device card still reachable here until task 18.
- E2E updated same-commit if navigation to Settings changed (auth spec uses Household flows).

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-auth-e2e.sh` + `bash web/e2e/run-finance-e2e.sh` (settings
  sync-status assertions) — same-commit updates per D7.

## Out of scope
- Removing the health device card (18), HouseholdPanel feature changes, theme tokens (01).

Then update PROGRESS.md, commit, stop.
