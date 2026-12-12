# Authentication and sessions — architecture proposal

- **Status:** *Proposed* (ADR 0006). **Nothing in this document is
  implemented yet.** Today the server has only a placeholder:
  `GET /api/v1/session` always returns `{"authenticated": false}` and
  `POST /api/v1/session` returns `501 not_implemented`
  (`server/internal/api/server.go`, `server/internal/api/openapi.yaml`).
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
