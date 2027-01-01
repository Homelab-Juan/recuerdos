# ADR 0006 — Authentication/session architecture: opaque server sessions

- **Status:** Accepted (M6 implementation, 2026-12-12; U-12/U-13/U-14/U-15
  resolved by the implementation defaults in
  `AUTHENTICATION_AND_SESSIONS.md` §12. Conformance verified by the
  Go security suite + Playwright auth/PoC e2e on commit series starting
  `b1abe096`.) Amended 2026-01-01 by
  [ADR 0033](0033-native-ios-client-and-bearer-session-transport.md):
  the same opaque sessions are also accepted via `Authorization: Bearer`
  for the native iOS client (no JWT; CSRF stays for cookies only).
- **Normative detail:** `AUTHENTICATION_AND_SESSIONS.md` (this ADR records the choice and its grounds).

## Context

The PoC authenticates nothing: `X-Poc-Principal` is a demonstrator harness
behind `POC_DEV_MODE=1`, `GET /api/v1/session` always reports
unauthenticated, and `POST /api/v1/session` returns 501 (all verified in
code/OpenAPI at M4). Production needs server-side sessions with
HttpOnly/Secure/SameSite cookies, CSRF protection, per-request
authorization, immediate revocation, bootstrap without a standing secret,
and no public registration — for a same-origin Go API + embedded PWA,
one instance, one SQLite DB, two users.

## Decision (accepted; implemented parameters in AUTH §12)

**Option A — opaque server-side sessions stored in SQLite**, Argon2id
passwords, CSRF token + custom header on mutations, rate-limited login,
CLI-only first-admin bootstrap (empty-users-table only), invite-token
joining for the second member, and a single `PrincipalFromRequest` seam.
The `X-Poc-Principal` header is eliminated from all production routes
(with a regression test); it survives, if at all, only inside the
`POC_DEV_MODE=1` demonstrator.

## Alternatives considered

- **JWT access + refresh tokens — rejected for v1.** Stateless validation
  buys nothing with exactly one validating instance; revocation/logout
  semantics force server-side refresh-token state anyway, while adding
  browser token-storage XSS surface and signing-key management.
- **External IdP / reverse-proxy auth — deferred.** Clean only if the
  homelab already mandates an IdP (U-13). Otherwise it makes a second
  critical system a hard dependency of household finance data and invites
  the header-trust failure mode. The §4 seam keeps it adoptable later.
- **Permanent bootstrap secret/env password — rejected.** Standing
  credentials in manifests/env leak and linger; CLI-on-empty-DB has the
  same trust boundary as the database file itself.

## Trade-offs and consequences

- (+) Revocation, logout-all, invite consume, and membership-revoke
  session-kill are ordinary rows in the existing single SQLite DB.
- (+) Cookie-only credentials: XSS cannot read the session (HttpOnly),
  CSRF is layered (SameSite + token/header).
- (−) One indexed session lookup per request — negligible at this scale;
  sessions table needs lazy expiry sweeping.
- (−) No email-based recovery in v1 (owner-assisted + CLI paths instead);
  documented and accepted for a two-person homelab until mail exists for
  another reason.
- WebAuthn/passkeys remain a future enhancement behind the reserved
  `AuthenticationIdentity` provider shape, gated on iOS validation.
