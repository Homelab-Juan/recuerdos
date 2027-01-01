# ADR 0033 — Native iOS client as a first-class client; bearer transport over opaque sessions

## Status

**Accepted (owner-directed, 2026-01-01).** Supersedes the PRODUCT.md §6
non-goal that excluded a native iOS client from the product. Amends
ADR 0006 (second transport for the same opaque sessions) and ADR 0031
(rotation delivery for bearer clients). Narrows ADR 0013 D5: the native
iOS app is no longer acquisition-only. The existing OkOkScale iOS scale
app remains independent.

## Context

Recuerdos was specified as one responsive PWA; ADR 0006 rejected JWT
access/refresh tokens "for v1 … revisit only if a genuinely separate API
client appears", kept opaque SQLite sessions with cookie + CSRF, and the
only non-browser credential was the write-only health device credential.
The owner now wants a native iOS client of Recuerdos with automatic Apple
HealthKit synchronization, built with xtool/SwiftPM on Linux under
`ios/Recuerdos/`, sharing the same Go API and server authority.

Two constraints shape the design:

- The PWA must keep working unchanged (cookie + CSRF, same origin, no
  CORS changes, no iOS assumptions in shared backend domain logic).
- Session lifecycle, revocation, rotation, audit and all domain
  authorization already live server-side in one place; a second token
  family would duplicate them and add signing-key management for a
  single-instance service.

## Decision

1. **First-class native client.** The native iOS app is a first-class
   client of the same Go monolith and API (`/api/v1`). The server remains
   authoritative for business rules, permissions and durable data;
   authorization and privacy stay server-derived in repository SQL. The
   PWA remains the browser/desktop client and stays fully functional.
   No iOS-specific routes are added to domain logic; the native client
   uses the same resource endpoints and error taxonomy.

2. **Same opaque sessions, bearer transport.** No JWT, no separate
   refresh-token family, no signing keys, no external IdP, no new
   identity service. A session is still a row in the existing SQLite
   `sessions` table with digest-at-rest tokens, idle/absolute expiry,
   immediate revocation, atomic once-per-interval rotation and the
   two-minute previous-token grace window (ADR 0031).

   - `POST /api/v1/auth/login` accepts an optional `"transport": "bearer"`
     field. `""`/`"cookie"` keep the existing cookie + CSRF response
     unchanged. `"bearer"` returns the raw `sessionToken` and `expiresAt`
     in the JSON body, sets **no** cookie and returns no CSRF token. Any
     other value is `422 validation_failed`.
   - `PrincipalFromRequest` accepts `Authorization: Bearer <raw token>`
     and resolves it through the same digest lookup, active user/membership
     checks, expiry checks, grace window and rotation logic as a cookie.
     The header is exclusive: when any `Authorization` header is present,
     cookies are never consulted and an invalid bearer is a generic `401`.
   - `Principal.AuthMethod` records `cookie` or `bearer`.
   - `RequireCSRF` (X-CSRF-Token synchronizer token) remains enforced for
     cookie-authenticated mutations and is skipped only for
     bearer-authenticated principals: a bearer header is explicit client
     intent, not ambient browser authority. Origin validation is
     unchanged (absent Origin is still allowed for non-browser clients).
   - Rotation stays server-authoritative: the conditional update and
     grace window are unchanged. When this request won a rotation and
     authenticated by bearer, the replacement raw token is delivered in
     the response header `X-Recuerdos-Session-Token`; cookie responses
     keep `Set-Cookie`. Bearer clients must persist any replacement token
     from every response before using it and tolerate losing a concurrent
     rotation race (their token stays valid through the grace window).
     `POST /api/v1/auth/password` under bearer skips `Set-Cookie` and
     returns the new `sessionToken` + `expiresAt` (and the replacement
     header).
   - The native client stores the session token in the Keychain with
     `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` so background
     synchronization can run while the device is locked, never in
     `UserDefaults` or logs. Logout deletes it.

3. **Own-session management** (previously proposed in API_CONTRACT §3.1):
   `GET /api/v1/me/sessions` lists the caller's own active sessions
   (id, user agent, IP address, timestamps, `current` flag; never token
   material or digests) and `DELETE /api/v1/me/sessions/{id}` revokes one
   own session. Unknown, already-revoked or another user's session id is
   a byte-identical `404 not_found`. Revocation is immediate, as for
   cookies; revoking the current cookie session clears the cookie.

4. **Separate device-credential seam preserved.** Health ingestion keeps
   its per-device write-only bearer credential on its own resolver
   (`/api/v1/health/measurement-events` and pairing routes). Session
   bearer tokens gain nothing on device routes; device credentials gain
   nothing on session routes. The two Bearer schemes are distinguished by
   the receiving seam, never intercepted across seams.

5. **Apple platform integrations.** Widgets, Live Activities,
   notifications and Shortcuts/App Intents are future clients of the same
   native client architecture and session model; none are implemented by
   this decision.

## Alternatives considered

- **JWT access + refresh tokens** — rejected for the same reasons as
  ADR 0006: one validating instance, server-side revocation state is
  required anyway, plus new signing-key management. The opaque session
  already provides every property a native client needs.
- **Reuse cookie + CSRF in native URLSession** — technically possible, but
  cookie storage lacks Keychain-grade protection and `__Host-`/SameSite
  are browser semantics; CSRF rotation adds client churn without an XSS
  threat to mitigate.
- **Expand the health device-pairing credential into a full client
  credential** — rejected: pairing requires an existing session
  (chicken-and-egg for first login) and the device credential is
  intentionally write-only on a separate seam.
- **A separate mobile API or gateway** — rejected: duplicates
  authorization paths and violates the single-API/single-authority
  architecture (AGENTS.md §2.2–2.3).

## Trade-offs and consequences

- (+) One session lifecycle, revocation, rotation and audit shared by
  web and native; no new credential type to secure or sweep.
- (+) Cookie/CSRF behavior for the PWA is byte-for-byte unchanged; no
  CORS changes; no domain logic branches on client type.
- (−) The raw bearer token appears once in the login/password-change
  response body; protected by HTTPS, `Cache-Control: no-store` and
  Keychain storage. This is the accepted native trade-off.
- (−) A bearer token is usable by whoever holds it until revoked;
  mitigations are Keychain data protection, short session TTLs, rotation,
  and own-session listing/revocation. A biometric gate remains a future
  option, not a v1 requirement.
- **Verification bar:** auth-seam tests for both transports, CSRF
  enforced for cookies and bypassed only for bearer, rotation + grace +
  atomic winner for both transports, two-principal privacy and
  cross-household `404` unchanged, own-session listing/revocation
  isolation, and device-credential/session-token seam separation.
