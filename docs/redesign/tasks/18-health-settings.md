# 18 — Health Settings (pairing + danger zone)

Binding decisions: D3, SPEC screens. Read first: DECISIONS.md D3, SPEC.md (Health/Settings),
FINDINGS.md §3/§5. Completes the split interim-started in task 10 (device card leaves global
Settings here).

## Goal
Routed `/health/settings` with three cards: Paired scale (status, paired time, app last active,
latest measurement), Pair a new scale (generate-token flow + SPEC explanation), and a separate
Danger zone card (Revoke paired device behind confirmation). Remove `HealthDeviceSettings` from
the global `/settings` page; Summary/empty-state device buttons now route here.

## Likely files
- new `web/src/health/pages/HealthSettingsPage.tsx`
- `web/src/health/HealthDevicePanel.tsx` (split into the three cards; keep API calls identical)
- `web/src/settings/GlobalSettingsPage.tsx` (interim device card removed; TODO comment resolved)
- `web/src/copy/en.ts` (explanation + danger-zone copy via `t()`)
- health + auth/finance e2e spec updates (D7)

## Steps
1. Paired scale card: status chip (paired/unpaired from `DeviceStatus`), paired-at time, app
   last-active, latest measurement time — reuse `deviceSummary()` derivations from
   `HealthDevicePanel.tsx` (same truthful unknowns handling: failures show "unknown", never
   fabricated times). Keep existing device testids where the same elements move.
2. Pair a new scale card: existing generate-pairing-token flow (button, token display, error
   handling, 401 → session-expired) + SPEC explanation copy via `t()`: generating a token alone
   revokes nothing; completing a new pairing replaces and revokes the old device.
3. Danger zone card (visually distinct danger token styling): "Revoke paired device" button
   (`health-revoke-btn` preserved if that's today's id — check) opening a confirmation modal
   naming the consequence (DESIGN.md §6 destructive-action rule); confirm calls the existing
   revoke (`DELETE /api/v1/health/device` via current API helper) and refreshes device state.
   Unpaired state: card explains nothing to revoke (disabled/hidden with honest copy — match
   today's behavior).
4. Remove the device card from global `/settings` (task 10's interim block) and its TODO comment.
5. Point interim device buttons to `/health/settings`: Health Summary empty state (task 15) and
   any other `onOpenSettings` remnants. Update e2e same-commit: pairing flow navigates via the
   Health settings navbar tab; global-settings assertions no longer expect the device card.

## Acceptance criteria
- `/health/settings` shows the three SPEC cards in order; token generation revokes nothing by
  itself (copy + behavior); completing pairing and revoking behave exactly as today.
- Revoke requires explicit confirmation; cancel leaves the device paired (assert in e2e or unit
  where the harness allows).
- Global `/settings` no longer contains health/device content; health e2e + auth e2e green with
  same-commit updates.

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-health-e2e.sh` + `bash web/e2e/run-auth-e2e.sh` (settings
  navigation changed) — same-commit updates per D7.

## Out of scope
- Pairing protocol/API changes, token format/lifetime changes, device-summary derivation changes.

## Amendment A9 — health scope restraint (binding)

**A9. Health scope restraint (tasks 15 to 18).** The native iOS payload is not frozen and the Health backend defines what exists. Build UI only from fields the current API returns. A metric the API does not return is absent, not placeholdered. "Show trend" links appear only for metrics with a series. No new Health endpoints.

Acceptance addendum for this task: paired-scale/latest-measurement fields come only from the current device-status API (unknowns stay honest unknowns, per existing `deviceSummary()` rules); no new Health endpoints and no assumed native-payload fields.

Then update PROGRESS.md, commit, stop.
