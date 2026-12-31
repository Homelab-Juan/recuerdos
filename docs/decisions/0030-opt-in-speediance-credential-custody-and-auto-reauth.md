# ADR 0030 — Opt-in encrypted Speediance credential custody and automatic re-authentication

## Status

**Accepted for implementation (owner-directed, 2026-12-31).** This ADR
amends [ADR 0021](0021-speediance-cloud-history-and-confirmed-plan-publishing.md)
D1/D3 and [ADR 0012](0012-canonical-training-domain-and-provider-neutral-architecture.md)
D5″ for the owner's explicit request that each Recuerdos user may opt in to
server-side encrypted Speediance credential storage so an expired provider
token can be refreshed without a manual reconnect. The Gym Monster
real-account and session-slot validation gates in ADR 0021 D4 and ADR 0012
D5″ remain open and are not changed by this ADR.

## Context

ADR 0021 D1 made Speediance provisioning credentials ephemeral: after an
explicit connect/reconnect the server stored only the resulting provider
token. That is the safe default, but it forces a manual reconnect whenever
the token is missing, expired, or rejected by the provider. The owner asked
for an opt-in way to keep working across token expiry, and explicitly asked
for multi-user support so each Recuerdos user connects and owns their own
Speediance account.

A second, unrelated operational bug surfaced in the same work: session
rotation could fire from concurrent requests in the same rotation interval,
each writing a new token digest and invalidating the response of another
request. That caused a logged-in user to be signed out roughly every
rotation interval. Its fix is recorded in ADR 0031.

## Decisions

### D1. Credential custody is opt-in per connection and encrypted at rest

- `POST /api/v1/training/connect` and `/reconnect` accept an optional
  boolean `remember` (default `false`). `training_connections` records
  `remember_credentials`; migration `00029` adds the column.
- With `remember: true`, the server stores the Speediance email and password
  encrypted with AES-256-GCM. A per-connection 256-bit key is derived with
  HKDF-SHA256 from the master key with salt = connection ID and info
  `recuerdos-speediance-cred-v1|<household>|<user>|<connection>`. The AEAD
  additional authenticated data binds the envelope version, `key_id`,
  household, user, connection and provider external user ID. A ciphertext
  copied to another connection or user path cannot be decrypted.
- Ciphertext lives outside SQLite at
  `DATA_DIR/secrets/speediance/<connection-id>/credentials.enc`, mode `0600`
  inside restricted directories, written atomically. The JSON envelope is
  `{v,key_id,nonce,ciphertext}` and contains no plaintext.
- The master key comes from `SPEEDIANCE_CREDENTIAL_KEY` (base64-encoded
  exactly 32 bytes). An optional `SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS` keeps
  rotation possible: reads try the current key then the previous key, and a
  lazy successful read re-encrypts with the current key; setting a previous
  key without a current key is refused at startup.
- Without a configured key the store fails closed: `remember: true` returns
  HTTP 422 `credential_storage_unavailable` before any provider call, and
  `remember: false` connects still work. The status endpoint reports only
  shared capability (`credential_storage`) and whether the caller's own
  connection has readable saved credentials (`credentials_saved`); it never
  returns email, password or token material.
- Reconnecting with `remember: false` deletes previously saved credentials.
  Disconnect and household membership revocation delete both the encrypted
  credentials and the token for the affected connection. Credentials are
  never written to SQLite, logs, audit details, metrics or API responses.
- This amends ADR 0021 D1's "provisioning credentials are ephemeral" bullet:
  ephemeral remains the default and only explicit opt-in custody is allowed.

### D2. Automatic re-authentication is server-side, bounded and parked on failure

- The read-only sync CLI fork still never logs in and retains its
  no-auto-reauth guarantee (ADR 0012 D5″). Automatic re-authentication is a
  separate Recuerdos server orchestration step outside the sync binary.
- When the connection opted in and readable credentials exist, a missing or
  account-mismatched token, or an explicit provider authentication rejection
  (exit 2/91) from a read-only sync/library/current command, triggers one
  provisioning login through the existing provisioning binary (credentials
  over stdin). The server verifies the provisioned external user ID and
  region match the bound connection before replacing the token.
- Re-authentication is rate-limited to at most one attempt per connection
  per 15 minutes. Success is audited as `training.speediance.reauth`
  (payload-free). Failure parks the connection as `auth_expired` /
  `requires_action: reconnect`, audits `training.speediance.reauth_failed`,
  and does not loop or call provisioning again inside the backoff window.
  Parking after an unfixed auth rejection is audited as
  `training.speediance.auth_parked` without secret material.
- A read-only command is retried at most once after a successful re-auth.
  Publishing may retry remote creation only for an explicit authentication
  rejection, once after successful re-auth; an unknown or possibly completed
  outcome is never retried and never triggers re-authentication (this
  narrows ADR 0021 D3's "only after the owner reconnects" for the explicit
  opt-in remembered-credentials path; all duplicate-creation safeguards are
  unchanged).
- Re-authentication remains explicit-opt-in only. The UI defaults the
  remember checkbox off and explains the tradeoff; clearing credentials or
  revocation stops automatic re-auth immediately.

### D3. Multi-user isolation and per-owner concurrency

- Each Recuerdos user owns at most one active Speediance connection in their
  household scope; another user (including another household) sees the same
  hidden/not-connected state and cannot read, decrypt, refresh, publish or
  disconnect it.
- Provider operations are serialized per `(household, user)` rather than by
  one service-wide lock, so different users may connect/sync/publish
  concurrently while one user's operations remain serialized. Plan mutation
  serialization is unchanged.
- Two-principal tests cover credential isolation, cross-connection ciphertext
  swap rejection, member revocation deleting only that member's secrets,
  hidden status, and concurrent sync of two users versus same-user
  serialization.

## Consequences

- Operators who want the opt-in feature must configure a stable
  `SPEEDIANCE_CREDENTIAL_KEY`; losing it makes saved credentials unreadable
  (connections fall back to requiring a manual reconnect and re-opt-in). The
  key and the `secrets/speediance` subtree must be backed up with the same
  protection as other secrets, separately from Litestream's SQLite replica.
- Storage of credentials increases the impact of a host compromise: an
  attacker with both the master key and the data volume can decrypt saved
  passwords. This is the explicit tradeoff of opt-in custody; the default
  remains token-only and ephemeral credentials.
- Existing connections default to `remember_credentials = 0`; no backfill or
  automatic enrollment occurs.
- ADR 0021 D1/D3 and ADR 0012 D5″ keep their original text with pointers to
  this ADR; production validation of Speediance login/session behavior
  remains open.
