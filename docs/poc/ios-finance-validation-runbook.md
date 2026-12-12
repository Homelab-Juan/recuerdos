# iPhone finance offline validation runbook (M9)

- **Status:** **NOT RUN — owner verification required.** No physical
  iPhone is available in the agent environment; no simulator or
  desktop browser result is substituted for these cases. M5's PoC
  iPhone PASS (install/persist, offline read, offline create +
  reconnect exactly-once, principal isolation, interrupted-sync
  recovery; see [ios-validation-report.md](ios-validation-report.md))
  does **not** transfer to the finance edit/void/transfer flows
  below, which were deliberately deferred by M5 to finance-core time.
- **Application under test:** branch `2.0` at the M9 final commit
  (record the exact commit SHA below). Deploy that build to the test
  deployment (never the production N100) first.

## Setup (owner)

1. On the iPhone, open the test deployment in Safari, sign in as the
   household owner, create/confirm a shared account and a private
   account with known balances, and add the app to the Home Screen.
2. Launch from the Home Screen icon (PWA mode). Confirm finance data
   loads online (accounts, recent transactions, overview totals).
3. Record for every case: device model, iOS version/build,
   Safari vs Home Screen PWA mode, application commit, network
   condition used (Wi-Fi / airplane mode), and the exact outcome
   (pass/fail + what the UI showed). Server-side corroboration
   (transaction list from a second device/session) is required for
   the "exactly once" claims.

## Cases

| # | Case | Steps | Expected |
|---|---|---|---|
| 1 | Install/update + online load | Install/update the PWA; launch from Home Screen online; open finance | Accounts/transactions/overview load; connectivity badge shows online |
| 2 | Offline create | Enable airplane mode; create an expense; check badges | Row visible with "Pending sync"; "1 queued on this device"; no success claim beyond queued |
| 3 | Force-close + relaunch offline | Force-close the PWA; relaunch from Home Screen still offline | Pending expense still visible (offline shell restore); still queued |
| 4 | Reconnect exactly once | Disable airplane mode; wait for sync | Exactly one server-side expense (verify from a second session); pending returns to 0; server timestamp/revision shown |
| 5 | Offline edit | Offline, edit an existing synced transaction's amount; force-close; relaunch offline; reconnect | One revision bump on the server with the new amount; no duplicate |
| 6 | Offline transfer + privacy | Offline, queue a shared→private transfer; reconnect; then check as the other member (second device/Web): shared leg only, plain expense, no counterpart/private destination; as owner: both legs linked | Atomic two-leg transfer; projections per ADR 0010 |
| 7 | Conflict handling | Device A edits a transaction offline; Device B edits the same transaction online (revision bump); Device A reconnects | Device A shows a conflict card (your change vs current server version), server value NOT overwritten; exercise both Discard and Re-apply on latest revision |
| 8 | Pending count + logout blocking | Queue a change offline; tap Log out | Offline: discard-confirmation modal with count/types (no "leave queued" option). Reconnect with a change still queued (e.g. server blocked): Sync-now/stay modal blocks logout. Log out with empty queue: works normally |
| 9 | Connectivity recovery | While finance is open offline, disable airplane mode without reloading | Connectivity badge flips to online and queued work syncs without a manual page reload (backoff may take up to ~60 s; wait) |

## Known unverified areas (record explicitly if exercised)

- Storage eviction under pressure, and storage-failure behaviour on
  iOS (M5 left these unverified; do not provoke eviction on a daily
  device — a spare/test device only).
- Background-tab follower promotion timing (desktop finding:
  relaunched tab becomes leader; same-session promotion can exceed
  30 s — OFFLINE_AND_SYNC §2).
- Offline edit/void while the app is fully cold-started offline
  before any online session in that install (scope-hint restore
  requires one prior online sign-in on that device).

## Result record

| Case | Outcome (PASS/FAIL/NOT RUN) | Device / iOS / mode | Commit | Notes (server corroboration) |
|---|---|---|---|---|
| 1 | NOT RUN — owner verification required | | | |
| 2 | NOT RUN — owner verification required | | | |
| 3 | NOT RUN — owner verification required | | | |
| 4 | NOT RUN — owner verification required | | | |
| 5 | NOT RUN — owner verification required | | | |
| 6 | NOT RUN — owner verification required | | | |
| 7 | NOT RUN — owner verification required | | | |
| 8 | NOT RUN — owner verification required | | | |
| 9 | NOT RUN — owner verification required | | | |
