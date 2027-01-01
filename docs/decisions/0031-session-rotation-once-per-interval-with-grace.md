# ADR 0031 — Session rotation once per interval with a previous-token grace window

## Status

**Accepted (bug fix, 2026-12-31).** This records the fix for a production
logout defect in the session rotation behavior described in
`AUTHENTICATION_AND_SESSIONS.md` §12.3 and ADR 0006. No API shape or session
lifetime policy changes. Amended 2026-01-01 by
[ADR 0033](0033-native-ios-client-and-bearer-session-transport.md):
bearer-authenticated rotation winners deliver the replacement token in
`X-Recuerdos-Session-Token`; the rotation interval, atomic conditional
update and grace window are unchanged.

## Context

Periodic rotation was evaluated per request and could rotate a session more
than once within one rotation interval when concurrent requests (or a
response race) all observed an eligible session. Each rotation replaced the
stored token digest, so responses carrying an earlier freshly-rotated cookie
could be immediately invalid, and the browser's next request was treated as
unauthenticated. The frontend also cleared its CSRF state on the first 401,
so a single racing response logged the user out after roughly one rotation
interval.

## Decisions

- The `sessions` table records `token_rotated_at`, plus
  `previous_token_digest` and `previous_token_expires_at` (migration
  `00028`). Rotation eligibility is measured from `token_rotated_at`, so a
  session rotates at most once per `SESSION_ROTATION_INTERVAL`.
- Rotation is an atomic conditional update keyed on the currently matched
  token digest (`WHERE token_digest = ?`). Concurrent requests cannot install
  multiple successive tokens from the same observed state.
- During a two-minute grace window (`sessionRotationGrace = 2 * time.Minute`)
  the previous digest is still accepted and resolves to the same session
  without triggering another rotation. Requests using the current digest
  continue normally.
- The PWA `authedFetch` rechecks `/api/v1/auth/session` once on a 401 before
  clearing CSRF/auth state, so a transient racing 401 does not force a logout.

## Consequences

- Concurrent requests around a rotation boundary do not log the user out;
  old tokens are usable only for the bounded grace window and are then
  invalid.
- Logout, password change/recovery/admin reset and membership revocation
  still revoke the session row immediately as before.
