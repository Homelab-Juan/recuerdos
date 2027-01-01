# Authentication and sessions — architecture and M6 implementation record

- **Status:** *Implemented* in M6 (ADR 0006 Accepted). Sections 1–11 are
  the M4 evaluation that selected Option A; **§12 is the normative
  implementation record** (exact parameters, endpoints, procedures and
  limitations as built and tested). Where §2's M4-era proposals differ
  from §12 (e.g. idle expiry), §12 wins. §12 is amended by ADR 0033
  (bearer session transport for the native iOS client; own-session
  listing/revocation).
- Implementation: `server/internal/identity/` (config, password,
  service, household, principal, http, limiter, store), migration
  `00002_auth_household.sql`, CLI in `server/cmd/recuerdos/admin.go`,
  frontend in `web/src/auth/`. The bootstrap placeholders
  (`GET/POST /api/v1/session`) are removed.
- This document evaluates the three candidate architectures for this
  system's shape — **same-origin Go API + embedded PWA, one SQLite
  database, one instance, two users** — and recommends one for the
  authentication milestone. It is written so that milestone needs no
  further design exploration, only owner confirmation of the flagged
  defaults (U-12…U-15 in SPECIFICATION_REVIEW).

## 1. Options considered

### Option A — Opaque server-side sessions in SQLite (**recommended**)

The server issues a random session identifier at login, stores its
**hash** plus user, expiry, and metadata in SQLite, and returns the raw
value only in a cookie. Every request looks the session up (cheap at this
scale), checks expiry/membership, and derives the principal server-side.

- *Fit:* single instance + single SQLite DB already exists; revocation,
  logout, "sign out everywhere", and membership-revoke session-kill are a
  `DELETE`/flag in the same DB. No new infrastructure, no token-signing
  key management beyond the DB itself. Same-origin embedded PWA is the
  canonical cookie deployment.
- *Cost:* one indexed lookup per request (negligible for a household app);
  sessions table grows trivially at two users.

### Option B — JWT access tokens + refresh tokens

Short-lived signed access tokens (stateless) plus rotating refresh tokens,
necessarily stored server-side too if revocation/logout semantics above
are required (refresh-token families, reuse detection).

- *Fit:* appropriate for multi-instance API fleets and non-browser
  clients. Here it buys nothing: there is exactly one validating instance,
  clients are browsers on the same origin, and revocation requirements
  force server-side state anyway — while adding token storage in browser
  JS (XSS-exfiltratable if in `localStorage`, or a second cookie dance if
  not), signing-key rotation, and clock-skew edges. **Rejected for v1**;
  revisit only if a genuinely separate API client appears.

### Option C — External IdP / reverse-proxy authentication

Header-trusting (`X-Forwarded-User`) behind an authenticating reverse
proxy, or OIDC against an external provider.

- *Fit:* attractive if the homelab already operates a hardened IdP for
  many services. Costs: a new critical dependency for a two-user app,
  provisioning/linking semantics to build anyway (proxy identity → local
  user → household membership), and a dangerous failure mode — if the
  header is trusted without the proxy, anyone can assert any identity
  (exactly the `X-Poc-Principal` failure mode, §9).
- *Verdict:* **deferred, not rejected forever.** The recommended design
  keeps a single `PrincipalFromRequest` seam so an IdP can replace the
  credential check later without touching authorization. Adopting C in v1
  would make a second system a hard dependency of the household's finance
  data. Owner input U-13: does the homelab already run a mandated IdP?
  If yes, this recommendation must be re-argued before the milestone.

## 2. Recommended design (Option A, detailed)

### 2.1 Credentials and passwords

- Login identifier: `login_name` (unique per user, case-insensitive) +
  password. **No public registration** — see §7 bootstrap/invite.
- Hashing: **Argon2id** with OWASP-recommended parameters as the starting
  point (e.g. m = 19 MiB, t = 2, p = 1, adjusted at implementation time by
  benchmarking on the target host; parameters stored per-hash for future
  upgrades/re-hash-on-login). Salt: per-user random, stored with the hash.
  Go implementation (`golang.org/x/crypto/argon2`) is a **new dependency
  for the auth milestone** — explicitly not added in M4. bcrypt is the
  acceptable fallback if Argon2id parameters cannot be benchmarked on
  target hardware; SHA-*/plaintext/custom schemes are forbidden.
- Password policy: minimum length (proposed ≥ 12 chars, U-14), checked
  against known-breached lists only if an offline list is practical —
  otherwise length + uniqueness-of-user. No forced composition rules or
  periodic rotation (modern guidance); rotation is forced on
  compromise/revoke events.
- Verification is constant-shape: unknown user and wrong password return
  the **same generic error** and comparable timing (dummy hash verify).

### 2.2 Login, rate limiting, abuse controls

- Per-account and per-source-IP throttling with exponential backoff
  (e.g. lockout/backoff thresholds are *Proposed* U-15 — implement as
  configurable server constants with audit logging, not magic client
  logic). No account-existence oracle in responses or timing.
- Successful login audits (user, time, source IP as seen by the trusted-
  proxy rules §6) without passwords/tokens.
- No CAPTCHA dependency in v1; throttling + generic errors suffice at
  this exposure (LAN/VPN-first deployment).

### 2.3 Session cookie

- Name: proposed `recuerdos_session` (exact name fixed at implementation,
  then stable — cookie names are wire contract).
- Attributes: `HttpOnly` (JS cannot read it — XSS cannot steal it),
  `Secure` (HTTPS only; local-dev exception §8), `SameSite=Lax`
  (proposed; `Strict` considered — `Lax` chosen because PWA deep-links /
  invite links arriving from another tab should still establish the
  session on navigation, while cross-site POST CSRF is blocked by
  SameSite=Lax for top-level POSTs; CSRF token §3 provides defense in
  depth), `Path=/`, `Max-Age` aligned with absolute expiry.
- Value: ≥ 128-bit CSPRNG random; only its SHA-256 (or stronger) hash is
  stored server-side, so a DB read alone yields no usable session.

### 2.4 Session lifecycle

- **Rotation:** new session ID on login, on privilege change (invite
  acceptance, password change), and periodically thereafter (proposed:
  rotate when older than 24 h of activity — U-15).
- **Expiry:** absolute expiry (proposed 30 days) **and** idle timeout
  (proposed 7 days of inactivity, slid forward on authenticated use).
  Expired rows are deleted lazily/on login sweep. Values are proposals
  pending owner confirmation, centralized as server config constants.
- **Multiple devices/concurrent sessions:** allowed; each login is an
  independent session row. A "sessions" view listing own sessions
  (device labels from user-agent hints, created/last-seen) is proposed
  for the auth milestone UI.
- **Logout:** deletes the server row and expires the cookie
  (`Max-Age=0`), server-side effective immediately (current tab removed,
  other tabs of that session see unauthenticated on next request).
  *Logout-all* deletes every session of the user. Logout semantics for
  **pending offline operations** are defined in OFFLINE_AND_SYNC §7 —
  logout there means "end this browser principal", coordinated with the
  outbox policy, never silent loss or cross-user replay.
- **Password change / recovery / revoke** invalidate existing sessions
  (all, or all-but-current only if the change was authenticated — exact
  rule at implementation, default: invalidate others).

### 2.5 Account recovery

There is **no email infrastructure and no public reset flow in v1**
(homelab-first; inventing SMTP is out of scope). Recovery paths, in order:

1. **Authenticated password change** (knows current password) — primary.
2. **Household-owner reset** (the other member/owner sets a temporary
   password or issues a one-time recovery link/code for the locked-out
   user) — single-use, short expiry (proposed ≤ 24 h), hashed at rest,
   audit-logged, forces password change at next login, kills sessions.
3. **Operator CLI recovery** (server host shell access) — last resort,
   same-audit properties. This is also the bootstrap mechanism (§7), so
   no new code path is invented for it.

Email-based reset is a future feature gated on mail infrastructure
existing for another reason. U-14 tracks confirmation that the
owner-assisted flow is acceptable to both household members.

## 3. CSRF

SameSite=Lax (§2.3) is one layer; state-changing requests additionally
require either (a) a CSRF token bound to the session, fetched from an
authenticated `GET` endpoint and echoed in a custom header
(e.g. `X-CSRF-Token`) — the custom header requirement itself blocks
simple cross-origin form posts — or (b) an `Origin`/`Sec-Fetch-Site`
server check as an equivalent. Recommended: **(a) token + header**,
validated server-side on every non-GET mutation including the offline
executor's deliveries (executor obtains/refreshes the token through the
normal session channel; token rotation rules at implementation). GET
requests must be safe/idempotent and never mutate.

## 4. Principal resolution seam

All handlers obtain the principal through one server-side function
(`PrincipalFromRequest`): session cookie → hashed lookup §2.3 → active
user → current household membership → principal value passed via request
context. Handlers and repositories never read cookies, headers, or
membership independently. §9 defines how the PoC header is eliminated
from this seam. Tests inject principals at this seam; production has
exactly one implementation.

## 5. Inviting the second household member

1. An authenticated household **owner** creates an invite
   (target household fixed; suggested display name + login name reserved).
2. Server stores only the **hash** of a random single-use token with
   expiry (proposed 72 h, U-15), `created_by`, and audit fields.
3. The invitee opens the link (delivered out-of-band by the members —
   the app sends no email in v1), chooses their own password, and the
   server atomically: creates/activates the user, creates membership,
   consumes the invite, sets the initial session. Reuse/expiry ⇒ generic
   failure, no oracle about which.
4. Invites are revocable by the owner before acceptance; expired invites
   are dead. There is no "anyone with the URL registers" mode beyond the
   single-use token.

## 6. Reverse proxy, HTTPS termination, trusted proxies

- Deployment baseline: homelab reverse proxy (or equivalent) terminates
  HTTPS and forwards to the Go server on the LAN; the PWA and API are
  same-origin (embedded by the Go binary — *Implemented* shape:
  `main.go` serves API + embedded static from one origin).
- The app must know whether it is behind a trusted proxy to set `Secure`
  cookies and scheme correctly. Configuration (proposed): explicit
  `TRUSTED_PROXY` / `PUBLIC_SCHEME` server settings — **never** trust
  `X-Forwarded-*` headers unconditionally. When a trusted proxy is
  declared, forwarded-proto/host are honored only from that hop; direct
  exposure without HTTPS must refuse `Secure` assumptions and warn loudly
  in logs (and, proposed, refuse non-localhost plain-HTTP binds outside
  explicit dev mode).
- Client IP for rate limiting/audit uses the same trusted-proxy rule.

## 7. First administrator bootstrap (no permanent bootstrap secret)

Requirement: the first owner is provisioned securely on an empty system,
and **no permanent bootstrap credential remains active afterwards**.

Recommended mechanism: a **local CLI subcommand** on the server host
(`recuerdos admin create` / equivalent, finalized at implementation):

- Available only when the users table is empty (or with an explicit
  operator flag + audit), requires host/shell access to the deployment —
  i.e. the same trust boundary as the database file itself.
- Prompts interactively (no password in argv/env/history), creates the
  owner user + household, and refuses to run once any user exists.
- No env-var password, no default password, no setup token printed to
  logs. If the CLI proves impractical in the container image, the
  fallback is a **one-time setup code generated on first boot, printed
  once to the server log, valid until first use or first restart past
  first-user creation** — still no standing secret. Env-var bootstrap
  passwords that persist in deployment manifests are **forbidden**.

After bootstrap: login with the created credentials, then invite member
two per §5. The CLI path doubles as operator recovery (§2.5).

## 8. Local development behavior

- Dev may use plain HTTP on localhost with `Secure` cookies relaxed by an
  explicit dev-only setting; the setting must default **off** and its
  activation must log a warning (mirroring how `POC_DEV_MODE=1` warns
  today). Vite dev (`make web-dev`, proxying `/api` to Go on `:8080`)
  preserves the same-origin shape so cookies/CSRF behave as in production.
- The PoC principal names (`alice`/`bob` in slice-2 e2e) are **not** users
  and must not seed any development login.

## 9. Replacement for `X-Poc-Principal` (production rule)

Today: `X-Poc-Principal` is read only when `POC_DEV_MODE=1` registers the
PoC routes (`server/internal/pocnotes/http.go`, `server/cmd/recuerdos/main.go`),
and the header is documented in the OpenAPI spec as "NOT authentication".

Production rule: **the header is removed from the production contract
entirely.** The auth milestone must, in one change: (1) derive the
principal solely from the server session (§2); (2) delete the PoC header
reading from any route reachable without `POC_DEV_MODE=1` (and ideally
delete the PoC routes from production builds); (3) update the OpenAPI
spec to remove the header parameter; (4) add a regression test asserting
that sending `X-Poc-Principal: <anyone>` without a session grants nothing
on every route. A test that only checks the PoC route is insufficient —
the seam (`PrincipalFromRequest`) must have exactly one production
implementation (session lookup) plus, eventually, test doubles injected
in tests, never header-based.

## 10. WebAuthn / passkeys

**Future enhancement, explicitly out of the auth milestone.** Rationale:
password+Argon2id+opaque sessions meets the two-user homelab threat model;
WebAuthn adds relying-party/origin ceremony, credential storage design,
and iOS Safari passkey behavior that must be validated on real devices
(the same gate as Milestone 3). The `AuthenticationIdentity` entity
(DOMAIN_MODEL §2) reserves the shape — a `webauthn` provider identity
would attach to the same user without changing authorization. Revisit
after iOS validation, as its own proposal.

## 11. What the auth milestone must deliver (exit criteria preview)

Session login/logout, Argon2id credentials, CSRF protection, rate
limiting, bootstrap CLI, invite flow, membership revocation with session
kill, `PrincipalFromRequest` as the single seam, OpenAPI updated, PoC
header eliminated from production routes, and the two-principal
authorization test suite skeleton (see TESTING_STRATEGY). ADR 0006 moves
`proposed → accepted` at that milestone's kickoff if U-13/U-14 confirm.

## 12. M6 implementation record (normative)

### 12.1 Credentials

- Native accounts only; invitation-only creation; no public registration
  and no mandatory email/OIDC (U-13 resolved: no external IdP required
  for v1; the `PrincipalFromRequest` seam keeps later OIDC possible
  without touching domain authorization).
- Login identifier: unique, normalized (trimmed, lower-cased), 3–64
  characters of `[a-z0-9._-]` starting alphanumeric.
- Passwords: **Argon2id, m=19456 KiB (19 MiB), t=2, p=1, key 32 B,
  salt 16 B** — the OWASP cheat-sheet option selected for a
  memory-constrained N100-class host. Stored as a PHC string
  (`$argon2id$v=19$m=…,t=…,p=…$salt$key`) in `users.password_hash`, so
  parameters travel with each hash; successful logins transparently
  rehash when defaults are raised (`NeedsRehash`). Library:
  `golang.org/x/crypto/argon2` (reputable maintained implementation;
  not hand-rolled). Benchmark evidence: ≈13 ms/hash on the M6
  development workstation (Ryzen 7 7800X3D, 5-hash mean). **The N100
  production host itself was not benchmarked in M6**; the parameter set
  is memory-bound at 19 MiB and expected to remain far below 1 s there,
  but target-host timing must be confirmed at deployment (Milestone 11).
- Policy (U-14 resolved): 12–128 characters, length-only (no composition
  rules, no periodic forced rotation). Unknown login, wrong password
  and disabled account all return the same generic
  `401 invalid_credentials`, with a dummy-hash verification for unknown
  logins to equalize timing shape.

### 12.2 Login throttling

In-process sliding-window limiter (`internal/identity/limiter.go`):
after **10 failures per login identifier or 30 per source IP within
15 minutes**, further attempts return `429 rate_limited` with a real
`Retry-After` until failures age out (never a permanent lockout).
State is per-process memory: a restart clears counters (documented
trade-off; no Redis at two users). Successful login clears the
account's failure history.

### 12.3 Sessions

- Opaque server-side sessions in SQLite (`sessions` table). Raw token:
  256-bit CSPRNG; only its SHA-256 hex digest is stored. The CSRF token
  (also 256-bit) is likewise stored only as a digest. The raw token is
  delivered to the client either in the session cookie (PWA) or as an
  `Authorization: Bearer` header (native iOS client, ADR 0033); both
  transports share the same session row, expiry, rotation and revocation.
- **Idle expiry 14 days, absolute expiry 30 days** (U-12 resolved),
  configurable via `SESSION_IDLE_TTL` / `SESSION_ABSOLUTE_TTL` (Go
  durations, e.g. `336h`). Idle expiry slides on authenticated use with
  at most one write per minute, capped at the absolute expiry. Expired
  rows are swept lazily on login (`CleanupExpiredSessions`, also run at
  startup).
- Rotation: a fresh session on every login; rotation on password
  change and recovery redemption; periodic rotation on authenticated
  requests once a session is older than `SESSION_ROTATION_INTERVAL`
  (default 24 h), measured from `token_rotated_at`, so a session rotates
  at most once per interval (ADR 0031, migration `00028`). Rotation is an
  atomic conditional update keyed on the matched token digest; concurrent
  requests cannot install successive tokens from the same observed state.
  The previous token digest is accepted for a 2-minute grace window without
  re-rotating (identical for both transports), and the PWA rechecks
  `/api/v1/auth/session` once on a 401 before clearing CSRF/auth state.
  When the rotation winner authenticated by bearer, the replacement raw
  token is delivered in the `X-Recuerdos-Session-Token` response header;
  cookie responses keep `Set-Cookie`. Each device holds an independent
  session row; logout, password change/recovery/admin-reset revoke rows
  immediately. Membership revocation kills that user's sessions in
  the household; disabling a user blocks resolution and login.
- Bearer transport (ADR 0033): `POST /auth/login` accepts an optional
  `"transport"` field. `""`/`"cookie"` keep the existing cookie + CSRF
  response unchanged; `"bearer"` returns the raw `sessionToken` and
  `expiresAt` in the JSON body, sets **no** cookie and returns **no**
  `csrfToken` (any other value is `422 validation_failed`).
  `POST /auth/password` under bearer skips `Set-Cookie` and returns the
  new `sessionToken` + `expiresAt` (plus the replacement header above).
  The `Authorization: Bearer <raw token>` header is exclusive: when any
  `Authorization` header is present the cookie is never consulted, and
  an invalid bearer is a generic `401`. Client-side, the native app
  stores the token in the iOS Keychain
  (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) so background
  sync can run while locked, never in UserDefaults or logs; logout
  deletes it. That storage class is a client concern, not a server one.
- Cookie: `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`.
  Production name `__Host-recuerdos_session` with `Secure`;
  non-production local HTTP uses `recuerdos_session` without `Secure`
  (config `COOKIE_SECURE`; production rejects `false` at startup).
  `Max-Age` runs to absolute expiry. Forwarded headers never influence
  cookie attributes.

### 12.4 CSRF and Origin

- State-changing authenticated requests require `X-CSRF-Token`: a
  session-bound synchronizer token. It is issued in session-establishing
  response bodies (login, password change, recovery redemption,
  invitation acceptance) and rotated by `GET /api/v1/auth/csrf` (the
  previous token stops working; other tabs recover via one automatic
  refresh-and-retry in `web/src/auth/client.ts`). Bearer-authenticated
  principals skip this requirement (ADR 0033): a bearer header is
  explicit client intent, not ambient browser authority, and cannot be
  replayed by a cross-site form submission; cookie sessions keep it.
- Origin validation on unsafe methods: if `APP_ORIGIN` is configured it
  must match `Origin` exactly; otherwise a present `Origin` host must
  equal the request `Host`. Absent `Origin` (non-browser clients) is
  permitted by this layer; protected cookie-authenticated routes still
  require CSRF (bearer mutations are exempt, above).
- Trusted proxies: `X-Forwarded-For` (client IP for throttling/audit)
  and `X-Forwarded-Proto` are honored **only** when `TRUST_PROXY` is
  explicitly enabled for a configured reverse proxy; otherwise the TCP
  peer address is used and forwarded headers are ignored. With
  `TRUST_PROXY` enabled only the **rightmost** `X-Forwarded-For` entry
  (the address appended by the trusted proxy) is used; earlier entries are
  untrusted client input.

### 12.5 Principal resolution and PoC isolation

- `Service.PrincipalFromRequest` is the single production identity
  seam: `Authorization: Bearer <raw token>` (exclusive; native client,
  ADR 0033) or the session cookie → digest lookup → active user → active
  membership → `Principal` in request context (`AuthMethod` records
  `cookie` or `bearer`). Handlers never read identity headers, cookies
  or user IDs themselves. It ignores `X-Poc-Principal` by construction
  (regression-tested).
- Configuration fails closed: `APP_ENV` defaults to `production`;
  `POC_DEV_MODE=1` in production, or `COOKIE_SECURE=false` in
  production, **refuses startup**. PoC routes register only with
  `POC_DEV_MODE=1` in `development`/`test`. The production-served
  OpenAPI documents the PoC routes as dev-only; they return 404 in
  production. Regression tests cover all three production cases plus
  a valid session resolving through the seam.

### 12.6 Household lifecycle

- Roles are administrative only: `owner` (manage invitations, revoke
  memberships, issue recovery tokens) and `member`. Role grants no
  access to another member's private resources — finance-domain
  authorization is a separate future layer.
- Invitations (U-15 resolved): owner-created, **72 h** (`INVITATION_TTL`),
  single-use, digest-only storage, raw token returned exactly once,
  revocable, generic `invalid_invitation` for invalid/expired/revoked/
  redeemed tokens. Acceptance is atomic (validate → create/associate
  user → create/reactivate membership → redeem → session → audit) and
  safe under concurrent redemption. An authenticated user may accept
  with token only (joins as member of that household).
- Membership revocation (owner-only, never self, never the last active
  owner) revokes the membership and kills the target's sessions in
  that household immediately; the user record and any future private
  data are retained (U-4 disposition still open — no destructive
  deletion in M6).
- Recovery (U-14 resolved): owner-issued **single-use 24 h**
  (`RECOVERY_TTL`) tokens for another active member, digest-only,
  shown once; redemption sets the new password, revokes all of the
  user's sessions and other pending tokens, audits, and issues a
  fresh session. Authenticated password change and the host-local CLI
  reset (below) are the other paths. No email/SMTP anywhere.

### 12.7 CLI bootstrap and emergency recovery

Run with the server stopped, against the same directory the server
uses (`DATA_DIR` env or `--data-dir`; database file
`<DATA_DIR>/recuerdos.sqlite`):

```
recuerdos admin bootstrap            # empty database only; interactive prompts
recuerdos admin reset-password <login>
```

- Passwords are prompted with terminal echo disabled (`x/term`) and
  are never accepted as arguments or environment variables; a repeated
  bootstrap, a password mismatch, or a policy failure creates nothing.
  Bootstrap atomically creates the first user, household and owner
  membership and audits `admin_bootstrap`; there is no default or
  standing bootstrap credential.
- `admin reset-password` sets a new password, revokes all sessions
  and pending recovery tokens, and audits `admin_password_reset`. It
  requires host/shell access — the same trust boundary as the database
  file itself. The new password must be conveyed to the user over a
  trusted channel.
- With `DATA_DIR` unset the server uses an ephemeral in-memory
  database (loud startup warning) — a development convenience only;
  accounts do not survive restart and CLI bootstrap cannot target it.

### 12.8 Audit events

`audit_events` records, without secrets or private financial data:
`admin_bootstrap`, `login_success`, `login_failed` (reason-coded:
unknown login / wrong password / disabled / no membership — internal
only), `logout`, `sessions_revoked` (via password flows and
self-service session revocation, reason `user_revoke`),
`password_changed`, `recovery_issued`, `recovery_redeemed`,
`admin_password_reset`, `invitation_created`, `invitation_accepted`,
`invitation_revoked`, `membership_revoked`. Retention period remains
U-24 (open; in-database until a governance decision).

### 12.9 HTTP surface (implemented)

`POST /auth/login`, `POST /auth/logout`, `GET /auth/session`,
`GET /auth/csrf`, `POST /auth/password`,
`POST /auth/recovery/redeem`, `GET /me`, `GET /me/sessions`,
`DELETE /me/sessions/{id}`, `GET /household`,
`GET /household/members`, `POST|GET /household/invitations`,
`DELETE /household/invitations/{id}`, `DELETE /household/members/{id}`,
`POST /household/members/{id}/recovery`, `POST /invitations/accept`
(full contract in `server/internal/api/openapi.yaml`). Own-session
management (ADR 0033): `GET /me/sessions` lists the caller's own active
sessions (opaque id, user agent, IP address, timestamps, `current`
flag — never token material or digests), newest first;
`DELETE /me/sessions/{id}` revokes one own session immediately and
audits `sessions_revoked` (reason `user_revoke`); unknown, already-
revoked or another user's session id is a byte-identical `404
not_found`; revoking the current cookie session clears the cookie.
Error codes:
`invalid_credentials`, `rate_limited`, `unauthenticated`, `forbidden`,
`csrf_invalid`, `origin_invalid`, `not_found`, `invalid_invitation`,
`invalid_token`, `login_taken`, `already_member`, `invalid_state`,
`validation_failed`, `invalid_body`. Cross-household resource ids
resolve as `not_found`. No response contains password hashes or token
digests, and session management never returns raw session tokens
(test-asserted).

### 12.10 Frontend and browser-cache policy

- Session restoration via `GET /auth/session` at startup; the
  principal is established before any user-specific UI renders.
  Logout/expiry detaches live UI and clears the in-memory CSRF token.
- Production storage namespaces for future collections derive from
  the server-established user+household (`web/src/auth/scoped.ts`),
  mirroring the PoC's per-principal naming. Persisted per-principal
  browser stores are **not deleted** on logout (pending offline work
  must survive and must never replay under another principal) and are
  only opened under that same principal's session. Browser-local
  stores are not an encrypted vault (OFFLINE_AND_SYNC §8).
- To preserve M5's offline PWA start for the PoC demonstrator, the app
  remembers a non-secret last-known shell mode (`localStorage`
  `recuerdos-last-mode`: `poc`|`auth`) used only when the session
  endpoint is unreachable. It grants nothing: in production the PoC
  routes 404. Authenticated offline launches in production show the
  login screen (session restore needs reachability; no finance
  collections exist yet to restore).
- **Not revalidated in M6:** physical-iPhone behavior of the new auth
  shell (no new iOS claim is made). Desktop Chrome evidence: PoC e2e
  5/5 including offline start, auth e2e 3/3.

### 12.11 Configuration reference

| Variable | Default | Notes |
|---|---|---|
| `APP_ENV` | `production` | `production` \| `development` \| `test` |
| `POC_DEV_MODE` | off | `1` only outside production; startup-refused in production |
| `COOKIE_SECURE` | production: true, else false | `false` refused in production |
| `SESSION_IDLE_TTL` | `336h` (14 d) | Go duration syntax |
| `SESSION_ABSOLUTE_TTL` | `720h` (30 d) | Must be ≥ idle |
| `SESSION_ROTATION_INTERVAL` | `24h` | `0s` disables periodic rotation |
| `INVITATION_TTL` | `72h` | |
| `RECOVERY_TTL` | `24h` | |
| `APP_ORIGIN` | unset | Bare origin, e.g. `https://recuerdos.example` |
| `TRUST_PROXY` | off | Honor `X-Forwarded-*` only behind a configured proxy |
| `DATA_DIR` | unset (ephemeral) | Durable SQLite directory |
| `SPEEDIANCE_CREDENTIAL_KEY` | unset | Base64 32-byte master key for opt-in encrypted Speediance remembered credentials; unset keeps token-only mode and fails `remember` closed |
| `SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS` | unset | Optional old master key for lazy rotation; requires `SPEEDIANCE_CREDENTIAL_KEY` |
| `PORT` | `8080` | |

### 12.12 Known limitations

- One household per deployment in practice (v1 shape): the schema
  admits memberships in multiple households, and invitation acceptance
  switches the new session's context to the joined household, but
  there is no household-switching UI and login picks the earliest
  active membership. Finance authorization (next milestones) must not
  assume more until designed.
- No email recovery, no WebAuthn/passkeys, no external IdP, no account
  deletion (U-4), no audit-retention period (U-24). The self-service
  session listing/revocation **API** exists (`GET /me/sessions`,
  `DELETE /me/sessions/{id}`, ADR 0033); the PWA UI for it is still not
  built.
- Rate-limiter state is memory-only (restart clears it).
- Argon2id parameters were benchmarked on the development workstation,
  not on the N100 target (see §12.1).

### 12.13 Native bearer transport (summary, ADR 0033)

The native iOS client is a first-class client of the same API with the
same opaque sessions delivered over `Authorization: Bearer` instead of
cookies:

- **Login/password change:** `"transport": "bearer"` returns the raw
  `sessionToken` + `expiresAt` in the body (no cookie, no CSRF token);
  any other transport value is `422 validation_failed`.
- **Header is exclusive:** any `Authorization` header suppresses cookie
  lookup; a malformed or invalid bearer is a generic `401`.
- **Client token handling:** the token is stored in the iOS Keychain
  (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`), never in
  UserDefaults or logs, and deleted on logout (client-side; the server
  enforces nothing about it).
- **CSRF:** skipped for bearer-authenticated mutations; cookie sessions
  keep the synchronizer token (§12.4).
- **Rotation race tolerance:** rotation remains atomic and server-
  authoritative with the unchanged 2-minute grace window. A bearer
  client must persist any replacement token arriving in
  `X-Recuerdos-Session-Token` on every response before using it; losing
  a concurrent rotation race is tolerable — the client's token stays
  valid through the grace window.
- **Device-credential seam unchanged:** the health device-pairing
  bearer credential stays on its own resolver; session bearer tokens
  gain nothing on device routes and vice versa.

Verification: auth-seam tests for both transports
(`server/internal/identity/bearer_test.go`) — CSRF exemption only for
bearer, rotation + grace + atomic winner for both transports,
two-principal privacy and own-session listing/revocation isolation.
