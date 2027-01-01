# API contract

- **Status:** conventions + *Proposed* endpoints. The implemented HTTP
  surface is listed in §2, exactly as in
  `server/internal/api/openapi.yaml` (embedded and served at
  `GET /api/v1/openapi.yaml`). M7 implemented the finance core (§2 rows
  `/finance/*`: online-only mutations, idempotency keys, expected-revision
  concurrency, cursor pagination, single-leg-safe transfer projections).
  M13 (ADR 0021) adds the owner-private Training/Speediance routes in §2,
  including explicit create-only plan publishing. No app invalidation
  stream (§4.1), budgets, splits/tags, attachments or export endpoint
  exists yet. **The Personal AI Harness conversation/run/cancel routes,
  the run-event stream in §4, the M1c proposal routes, the M3 memory
  routes + conversation deletion, the M4 skills/evidence/safety/
  grounding routes, the M6 MCP-admin routes and the M7
  answer-review route in §3.7 are
  *Implemented* (ADRs 0027–0029, owner 2026-12-30; M1a–M7 complete).**
  ADR 0032 (persistent multi-conversation + automatic compaction) is
  *Implemented* too (owner 2026-12-31): conversation archive/rename,
  the one-transaction reload snapshot, SSE `?after=` resume, the
  deterministic auto-title and idempotent orphan recovery (§3.7);
  its provider accounting + context-budget and compaction planes are
  internal runtime state/configuration (no new endpoint — §3.7); the
  live Pyroclast compaction evaluation is recorded in
  [docs/harness-compaction-evals.md](docs/harness-compaction-evals.md).
- Normative companions: [SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md)
  (authorization + transfer projection), [DOMAIN_MODEL.md](DOMAIN_MODEL.md)
  (entities/invariants), [AUTHENTICATION_AND_SESSIONS.md](AUTHENTICATION_AND_SESSIONS.md)
  (sessions/CSRF), [OFFLINE_AND_SYNC.md](OFFLINE_AND_SYNC.md) (outbox).

## 1. Conventions (proposed contract for all future resources)

### 1.1 Versioning and shape

- Base path `/api/v1`. Breaking changes require `/v2`; additive fields are
  non-breaking. JSON everywhere (`application/json`); OpenAPI 3.1 is the
  machine-readable contract, served from the binary and diffed in review.
- Same-origin only: the Go binary embeds the PWA and serves API + static
  from one origin (*Implemented*). No CORS requirement in v1; do not add
  permissive CORS to compensate for split-origin deployments without an
  ADR.
- IDs in URLs/bodies are the opaque UUIDs of DOMAIN_MODEL §1.1. Integer
  database IDs never appear.

### 1.2 Authentication and authorization

- Every route except `healthz`/`readyz`/`openapi.yaml` and the login
  endpoints requires a session (AUTHENTICATION_AND_SESSIONS); the principal is resolved
  once at the §4 seam and every repository query is scoped by it.
- Existence hiding: unauthorized-but-existent IDs return `404` identical
  to missing IDs (SECURITY §3).
- The `X-Poc-Principal` header is **not** part of this contract and must
  never be accepted outside the `POC_DEV_MODE=1` demonstrator routes
  (SECURITY §10, ADR 0006).

### 1.3 Error format

Current *Implemented* shape (PoC + placeholders): `{"code": "...",
"message": "..."}` with codes such as `not_implemented`, `not_found`,
`missing_principal`, `idempotency_key_reuse`, `validation_failed`.

*Proposed* evolution (backward-compatible superset, adopted from the
first finance endpoint onward):

```json
{
  "code": "record_conflict",
  "message": "This record changed since you loaded it.",
  "requestId": "01J…",
  "details": { "expectedRevision": 3, "currentRevision": 4 }
}
```

Rules: `code` is a stable machine-readable snake_case string (the
contract; `message` is advisory and may change). `details` never contains
another principal's data. HTTP mapping (proposed): 400 malformed,
401 unauthenticated, 403 authenticated-but-forbidden-hard (rare; most
scope failures are 404), 404 not found/not visible, 409 conflict
(idempotency reuse, note/record ID conflict, stale revision), 422
validation, 429 rate-limited, 5xx internal (generic message only).

### 1.4 Pagination, filtering, sorting

- List endpoints use **cursor pagination** (proposed): `?limit=` (default
  50, max 200 — proposals U-16) and opaque `?cursor=`; responses carry
  `items` + `nextCursor` (nullable). Offset pagination is not used (it is
  unstable under concurrent offline inserts).
- Filters are explicit query params per resource (e.g. `accountId`,
  `from`/`to` on `transaction_date`, `categoryId`, `type`); sorting is
  allow-listed per endpoint (default `transaction_date desc, id asc` for
  transactions) — arbitrary sort strings from clients are rejected.
- The PoC notes list is *Implemented* without pagination (bounded demo);
  it is not a precedent.

### 1.5 Idempotency keys

Generalizing the *PoC-proven* semantics (slice 2/3, `pocnotes`):

- Every mutating request delivered by the offline executor carries
  `Idempotency-Key: <stable key>` (executor-generated, stable across
  retries/restarts for that operation).
- Server storage key: `(principal, operation, key)` → request fingerprint
  (hash of canonical payload) + stored result, committed **atomically in
  the same DB transaction** as the mutation.
- Same key + same fingerprint ⇒ replay the original result (PoC: `200`
  with `replayed: true` vs `201` first time). Same key + different
  fingerprint ⇒ `409 idempotency_key_reuse`. Same entity ID under a new
  key ⇒ `409` ID-conflict code per resource.
- Online (non-outbox) mutations also send a key (client-generated per
  user action) — double-submit protection is not online-only logic.
- Retention (ADR 0011 D4, U-17 closed): finance idempotency records
  are retained **indefinitely** in v1 (no pruning). The outbox can
  outlive extended offline periods; forgetting a key early would
  break exactly-once effect. Any future horizon must exceed every
  supported retry period and ship via its own ADR/migration.

### 1.6 Optimistic concurrency

- Every mutable DTO carries `revision` (integer ≥ 1).
- Updates/deletes/transfers-edit require `expectedRevision` (in body for
  executor-delivered mutations; `If-Match` header equivalent for direct
  calls — implementation picks one form per route in OpenAPI, not both
  silently). Mismatch ⇒ `409 record_conflict` with `currentRevision` in
  `details` (SECURITY: no payload leak). **Never last-write-wins** for
  financial records (AGENTS.md §7).
- Creates carry no expected revision; ID collision is handled by §1.5.

### 1.7 Correlation IDs, timestamps

- Every response carries `X-Request-Id` (server-generated, echoed if the
  client supplied a well-formed one); errors include it as `requestId`;
  logs use it. Format proposed: UUID/ULID string; validation at the edge.
- Wire timestamps: RFC 3339 UTC instants for `createdAt/updatedAt/
  syncedAt`; `transactionDate` is `YYYY-MM-DD` (DOMAIN_MODEL §1.3).
  Monetary fields: `amountMinor` (integer) + `currencyCode` (ISO 4217).

### 1.8 Request limits and media

- Body size limits per route (PoC: 4 KiB) with `413` on excess; JSON
  decoding rejects unknown fields on strict endpoints (proposed);
  `Content-Type` must be `application/json` for mutations.

## 2. Implemented endpoints (verified 2026-12-12, M6)

| Endpoint | Behavior today |
|---|---|
| `GET /api/v1/healthz` | `200 {"status":"ok"}` — liveness |
| `GET /api/v1/readyz` | `200 ready` / `503 not_ready`; DB ping |
| `GET /api/v1/openapi.yaml` | The embedded spec (`server/internal/api/openapi.yaml`) |
| `POST /api/v1/auth/login` | Argon2id login; generic `401 invalid_credentials`; `429 rate_limited`. Cookie transport (default): sets session cookie, returns CSRF token. Optional `"transport":"bearer"` (ADR 0033, native client): returns `sessionToken`+`expiresAt` in the body, **no** cookie, **no** CSRF token; any other value is `422 validation_failed` |
| `POST /api/v1/auth/logout` | Session + CSRF; revokes server-side, expires cookie |
| `GET /api/v1/auth/session` | `200` principal or `401` with `authenticated:false` |
| `GET /api/v1/auth/csrf` | Session; rotates + returns CSRF token |
| `POST /api/v1/auth/password` | Session (cookie + CSRF, or bearer — CSRF not required for bearer, ADR 0033); change password, revoke others, rotate session. Cookie: new cookie + CSRF token. Bearer: no `Set-Cookie`; returns the new `sessionToken` + `expiresAt` (and `X-Recuerdos-Session-Token` header) |
| `POST /api/v1/auth/recovery/redeem` | Single-use recovery token redemption; revokes prior sessions |
| `GET /api/v1/me` | Session principal (user + household context) |
| `GET /api/v1/me/sessions` | ADR 0033: caller's own active sessions, newest first (opaque id, user agent, IP address, timestamps, `current` flag; never token material or digests); session cookie or bearer |
| `DELETE /api/v1/me/sessions/{id}` | ADR 0033: revoke one own session immediately (session + CSRF, or bearer — CSRF not required for bearer). Unknown, already-revoked or another user's id is a byte-identical `404 not_found`; revoking the current cookie session clears the cookie; audits `sessions_revoked` reason `user_revoke` |
| `GET /api/v1/household` | Session; caller's household |
| `GET /api/v1/household/members` | Session; members with states |
| `POST /api/v1/household/invitations` | Owner + CSRF; `201` with raw token shown once |
| `GET /api/v1/household/invitations` | Owner; list without token material |
| `DELETE /api/v1/household/invitations/{id}` | Owner + CSRF; revoke pending (`404`/`409` semantics in OpenAPI) |
| `POST /api/v1/invitations/accept` | New account (token+login+password) or token-only when logged in; atomic, single-use |
| `DELETE /api/v1/household/members/{id}` | Owner + CSRF; revoke membership + kill household sessions (never self/last owner) |
| `POST /api/v1/household/members/{id}/recovery` | Owner + CSRF; `201` single-use recovery token shown once |
| `GET\|POST /api/v1/finance/accounts`, `GET\|PATCH /api/v1/finance/accounts/{id}`, `POST /api/v1/finance/accounts/{id}/archive` | M7 (ADR 0009): session+CSRF; visible set only with derived balances; create is idempotent (`Idempotency-Key`, `201`/`200 replayed`/`409 idempotency_key_reuse`); PATCH/archive require `expectedRevision` (`409 record_conflict` + `details.currentRevision`); strict bodies reject smuggled scope fields |
| `GET\|POST /api/v1/finance/transactions`, `GET\|PATCH\|DELETE /api/v1/finance/transactions/{id}` | M7+M8+M9: cursor page (`transaction_date,created_at,id` DESC, limit ≤200) with account/date/category/payee/type filters over the visible set; signed `amountMinor` (income >0, expense <0, adjustment free-sign with description; `transfer_leg`/`opening` not directly creatable); DELETE voids (transfer legs void both legs, both-legs rights required; single-leg edit/void → generic `409 invalid_state`). Create/update/void are durable-offline-capable (ADR 0011 D3): all require `Idempotency-Key` (`400 missing_idempotency_key` otherwise; fingerprint includes `expectedRevision` for update/void), replay is checked before revision/state rejection so a lost response replays (`200` + `replayed:true`), `409 idempotency_key_reuse` on key+fingerprint mismatch. Single-leg transfer rows are presented as plain income/expense by sign, and the `type` filter follows that projection (ADR 0010) |
| `POST /api/v1/finance/transfers`, `GET /api/v1/finance/transfers/{id}` | M7+M8: atomic two-leg creation (positive magnitude); detail only for both-legs viewers (others `404`, byte-identical to missing); single-leg transaction DTOs omit all counterpart/association fields and show `income`/`expense`; malformed transfers fail closed (`404` on detail) |
| `GET\|POST\|PATCH /api/v1/finance/categories`, `/category-groups`, `/payees` | M7: household-shared categories/groups (no seeded defaults — households start empty and an emptied list stays empty; no usage metadata); scoped payees (private payee unusable on shared accounts); revision-checked updates (rename/re-kind); categories archive/unarchive via tri-state `archive` (`true` archives, `false` unarchives, omitted unchanged); archived categories unused by any transaction hard-delete via `DELETE` + `expectedRevision` (`409 category_in_use` when referenced, `409 invalid_state` when not archived) |
| `GET /api/v1/finance/summary?from&to` | M7: viewer-scoped balances (total/shared/own-private), period income/expense/net (transfers/openings/adjustments/voided excluded), by-category totals, recent transactions. Credit accounts contribute their signed (negative-when-owed) derived balance; their purchases count once as expenses |
| `GET/PATCH /api/v1/finance/accounts/{id}` (credit fields) | M11 (ADR 0017): `type:"credit"` requires `creditLimitMinor>0`, `paymentAccountId` (visible cash/bank account, not self/credit), `closingDay` 1–31, `paymentDelayDays` 0–60, optional `autoSettle` (default true); credit fields on asset accounts ⇒ `422 validation_failed`. PATCH merges credit fields (credit accounts only). Responses add `outstandingMinor/availableCreditMinor/usedCreditMinor/overLimitMinor`; `paymentAccountId` present only when the viewer can see that account (`paymentAccountVisible`) |
| `GET /api/v1/finance/credit-statements`, `GET .../credit-accounts/{id}/statements`, `GET .../credit-statements/{id}` | M11: snapshot statements for visible credit accounts (elapsed cycles generate lazily on read). Detail adds snapshot `items` (with `liveVoided/liveMismatch`), `carriedForward`, `cutoffCandidates`, `manualCandidates`, and `coverage` (payment balance, earlier same-account remaining obligations, projected remainder/shortfall; balance/remainder/shortfall fields are absent — not zero — when the payment account is not visible). Gross `amountDueMinor` uses the cumulative partition rule of ADR 0017 D4 (opening debt billed once; excess credits carry forward); cutoff changes cascade through later unpaid statements and are refused when a later statement is paid or payments are linked. `displayStatus`: `awaiting_payment/payment_due/payment_overdue/paid/attention`. Read-only: an invisible credit account ⇒ `404` |
| `PATCH /api/v1/finance/credit-statements/{id}/cutoff` | M11: `{lastIncludedTransactionId, expectedRevision}` + `Idempotency-Key`; `""` selects no transactions. Unpaid statements only (`409 invalid_state` when paid); membership/totals recompute atomically from snapshots; replays return the same statement (`200 replayed:true`) |
| `POST /api/v1/finance/credit-statements/{id}/settle` | M11: explicit pay-now/retry (`Idempotency-Key` required; recorded only on success). Pays only the remaining due (gross due minus linked payments): insufficient funds ⇒ `422 insufficient_funds` with `details{availableMinor,shortfallMinor,dueMinor}` and no transfer; unlinked inbound manual money ⇒ `409 manual_payment_review`; member changed since assignment ⇒ `409 statement_inconsistent`; payment account not visible to the caller ⇒ `409 invalid_state`. Creates the internal remainder transfer or links a single exact-remaining manual payment |
| `POST /api/v1/finance/credit-statements/{id}/link-transfer` | M11: `{transferId, expectedRevision}` + `Idempotency-Key` explicitly links a manual transfer (both-legs viewer; from captured payment account, to the credit account, amount ≤ remaining due, not voided/already linked) as a statement payment; linking the final amount ⇒ paid, partial links reduce the remainder automatic settlement may pay. Detail responses list unlinked candidates under `manualCandidates` and the split under `linkedPaymentsMinor`/`remainingDueMinor` |
| `GET /api/v1/finance/credit-accounts/{id}/overview`, `POST .../credit-accounts/{id}/reconcile`, `POST /api/v1/finance/credit/reconcile` | M11: overview = account + limit figures + latest statement/coverage + next close/payment dates + unbilled (unassigned) totals. Reconcile (session+CSRF+origin) generates elapsed statements and attempts due settlements in due order; idempotent — repeat calls never duplicate statements or transfers |
| `GET/POST /api/v1/finance/commitments`, `GET/PATCH /api/v1/finance/commitments/{id}` | M12 (ADR 0018): recurring/installment definitions. POST requires `Idempotency-Key` (`201`/`200 replayed`); validates kind/frequency/weekend policy, calendar dates, amount rules (fixed recurring requires a positive default; installments are finite 1–600 with no end date), expense-kind category, and an eligible asset funding account when given (visible, non-archived, currency-matching; credit accounts rejected). PATCH merges fields incl. `status` (active/inactive/cancelled) with `expectedRevision` (`409 record_conflict`); schedule edits reconcile only mutable occurrences. `defaultPaymentAccountId/Name` present only when the viewer can see that account (`defaultPaymentAccountVisible`); invisible private commitment ⇒ `404` |
| `GET /api/v1/finance/commitment-occurrences?commitmentId&from&to`, `GET .../{id}`, `GET .../{id}/matches` | M12: occurrences for visible commitments (generating due schedules first; defaults from−365d to horizon). Fields keep nominal/policy-adjusted/override/effective dates distinct, `expectedAmountMinor` absent when unknown, gated `paymentAccountId/Name`, derived `displayStatus` (upcoming/due/overdue/paid/skipped/cancelled), `needsAttention` + `attentionReasons` (unknown_amount/unassigned_account/invisible_account), actual amount/date only for visible linked transactions, and `potentialMatch`. `matches` returns ranked unlinked money-out transaction suggestions — proposals only, never auto-linked |
| `PATCH /api/v1/finance/commitment-occurrences/{id}`, `POST .../{id}/resolve`, `POST .../{id}/link-transaction`, `POST .../{id}/unlink-transaction` | M12: per-occurrence edits (`expectedDateOverride`/`clearDateOverride`, `expectedAmountMinor`/`clearExpectedAmount`, `paymentAccountId` override-or-clear, `expectedRevision`; unresolved only ⇒ `409 invalid_state`). Resolve: `{action: skip\|cancel}`. Link: `{transactionId, expectedRevision}` + `Idempotency-Key` (replays return the paid occurrence); transaction must be visible, non-voided money-out (expense or negative transfer leg), currency-matching and on the effective funding account (adopted when unassigned — asset accounts only); one occurrence per transaction. Unlink reverses; voiding/editing-away the linked transaction un-reconciles automatically and reopens completed plans |
| `GET /api/v1/finance/forecast?from&to` | M12 (ADR 0018 D7): unified available-to-spend projection. Defaults today → calendar month end; horizon ≤366 days (`422` otherwise). Per visible asset account: derived balance, known obligations assigned in window, available/shortfall, sequential covered/partial/uncovered items with running before/after balances; sources are upcoming commitment occurrences (overdue included) and M11 statement remainders counted once. `complete=false` with `unknownCount/unassignedCount/invisibleCount` when any amount is unknown or funding unassigned/invisible; amounts are per-currency (`currencyTotals`), absent (never €0) when unknown. Read-only: forecasting never settles statements or moves money |
| `POST /api/v1/health/measurement-events` | M10.6 (ADR 0013/0014) + ADR 0036 §1: dual ingest auth — `Authorization: Bearer hdev_…` device credential (unchanged generic byte-identical `401` seam) **or** any other bearer = first-party session resolved via the identity service (shape selects the path; no fall-through; cookies never consulted); the session path idempotently provisions the owner's active `okok` binding on first ingest (NULL slot ⇒ `bound_profile_asserted` attribution); strict decode, fingerprint-before-state idempotency scoped to the resolved owner, atomic event+values+snapshot+idempotency+audit in SQLite (migration `00005`); `201`/`200 replayed` minimal ack — see §3.6 for the frozen taxonomy/precedence. Native client (embedded scale acquisition, ADR 0036 §3) since M10.8/M17 |
| `POST /api/v1/health/events`, `GET /api/v1/health/events` (+`/{id}`) | ADR 0035 (additive HealthKit v2, `contractVersion:"2.0"`, migration `00033`) + ADR 0036 §1: same dual ingest auth seam as the v1 route (device credential or first-party session bearer; session path provisions the binding); strict decode, canonical lowercase UUID `eventId`, decimal-string metrics, owner-scoped fingerprint-before-state idempotency (`201`/`200 replayed`, `409 idempotency_key_reuse` on fingerprint mismatch); kinds `body_mass_observation`, `activity_sample`, `activity_daily_aggregate`, `sleep_session`, `workout`; session-authenticated owner-scoped cursor reads (hidden/other-owner ≡ `404`). v1 weigh-in contract unchanged |
| `POST /api/v1/health/pairing-tokens`, `POST /api/v1/health/pairing-tokens/exchange`, `GET\|DELETE /api/v1/health/device` | M10.6: session+CSRF creation of a one-time 10-minute pairing token (digest-only at rest, shown once, rate-limited); unauthenticated native exchange with an opaque UUID `deviceSlot` atomically creates/replaces the binding + credential (generic `401` on token failure; replacement revokes the old credential only on success) and returns, only on success, the stable opaque `ownerScope` for the (household, owner) pair (M10.8: random, rotation-stable, not a credential, grants no authorization, never in status/reads/audit — binds native outbox entries to their owner); own-device status/revoke (no digests/refs returned) |
| `POST /api/v1/health/okok/login-preview`, `POST /api/v1/health/okok/link`, `GET\|DELETE /api/v1/health/okok/link`, `POST /api/v1/health/okok/sync` | ADR 0016 (OkOK cloud pull provider, MIGRATION `00007`): all session+CSRF+origin, owner-scoped. `login-preview` `{email,password}` verifies against OkOK and returns the account's roles (`[{roleId,nickname,heightCm}]`) persisting nothing (`401` generic on bad credentials, `502` generic on upstream failure); `link` `{email,password,roleId}` re-verifies, stores credentials in a `0600` server secret file (never DB/logs/responses), creates the `okok_cloud` binding + link row, replaces any prior link for the owner; `GET link` returns own status only (`{linked,roleId,roleNickname,linkedAt,lastSyncAt,lastSyncCounts}` — never credentials); `DELETE link` revokes link+binding and deletes the secret (imported rows stay); `sync` (manual only) fetches the bounded window, maps to canonical events with deterministic UUIDv5 ids and cloud stamps (ADR 0016 D2/D4), ingests via the canonical pipeline, returns `{fetched,inserted,replayed,skipped,failed}` counts; `409` if a sync is already running for the link. OpenScale pairing/read rows above are unchanged |
| `GET /api/v1/health/measurement-events` (+`/{id}`), `GET /api/v1/health/measurements?kind=` | M10.6: session, owner-scoped in SQL, tombstoned ≡ missing (`404` byte-identical); cursor list ordered `measured_at_utc DESC, id ASC` (NULL-UTC last); detail with delivered+normalized values/provenance/snapshot-or-missing; series grouped by comparability bucket (NULL-UTC excluded + counted). M10.9 additive: list items carry batched per-event metric `values` (one owner-scoped query per page, registry order, no calculation stamps) so history UIs need no per-event detail calls |
| `GET /api/v1/training/status`, `POST /api/v1/training/connect|reconnect`, `DELETE /api/v1/training/connection`, `POST /api/v1/training/sync` | M13 (ADR 0021) + ADR 0030: authenticated owner-scoped per-user Speediance cloud account link. Connect/reconnect accept opt-in `remember` (default false); with it the server encrypts and stores credentials per connection (`SPEEDIANCE_CREDENTIAL_KEY`; fail-closed `422 credential_storage_unavailable` when unconfigured) and may perform one rate-limited credential-backed re-authentication on missing token or explicit provider auth rejection, parking on failure. Without `remember` credentials are never persisted. Status emits `credential_storage`, `credentials_saved` and `connection.remember_credentials` booleans only; credentials/tokens are never returned/logged/audited. Disconnect deletes token and encrypted credentials. Sync is read-only and never writes remotely; region/device type pinned per connection; inclusive monthly raw-history windows cover only completely fetched/committed windows. Real-account/GM2 session-slot behavior remains unverified and is a production-use gate |
| `GET /api/v1/training/library`, `GET /api/v1/training/workouts?limit=`, `GET /api/v1/training/workouts/{id}`, `POST /api/v1/training/workouts/{id}/annotations` | M13: owner-private normalized workout summaries/details and owner-authored annotations; hidden detail IDs return generic `404`. Internal provider archives are not serialized; no completed session is mutable. Units/timezone are honestly labelled as unverified/UTC where applicable |
| `GET /api/v1/training/current?days=` | M13 follow-up (2026-12-31): the owner's live "current" view. On demand (the Library pattern: no cache, no coverage window) runs the read-only capability binary's `workouts --days N --json` — a bounded digest of recent completed sessions, `days` clamped to 1..31 (default 7, window includes today) — plus the templates this account reserved on the machine calendar (`training_publish_attempts` with `scheduled_date >= today`, owner-scoped, date-ordered). Read-only: no remote write. `409 not_connected` / `401 reconnect_required` as elsewhere. The cloud exposes no calendar-list endpoint, so programs scheduled inside the Speediance app stay invisible; the digest carries no per-exercise detail (the synced sidecar owns that) |
| `GET|POST /api/v1/training/plans`, `PUT|DELETE /api/v1/training/plans/{id}`, `GET /api/v1/training/plans/{id}/versions` | M13: owner-private Recuerdos plans with immutable revisions and optimistic revision checks; mutations are online-only. An unresolved remote publication outcome blocks another publish and local plan deletion |
| `POST /api/v1/training/plans/{id}/preview`, `POST /api/v1/training/plans/{id}/publish` | ADR 0021: separate publisher previews an exact create-only future-template payload. PWA must refresh the preview after a schedule-date change and obtain explicit confirmation; server requires CSRF and authorization. No remote template update/delete or machine control; the AI layer reaches publishing only through the proposal-gated `publish_plan` write (ADR 0021 D3's addendum — the person's card confirmation is the explicit authorization). Reservation failure is `502 reservation_failed` with the created template code; uncertain outcomes are `409 publish_outcome_unknown` and must not be blindly retried |
| `GET|POST /api/v1/training/preferences` | M13: owner-scoped structured exercise/equipment preferences; online-only writes |
| `GET\|POST /api/v1/ai/conversations`, `GET\|PATCH /api/v1/ai/conversations/{id}`, `GET .../{id}/snapshot`, `GET .../{id}/messages`, `POST .../{id}/runs`, `GET /api/v1/ai/runs/{id}`, `POST /api/v1/ai/runs/{id}/cancel`, `GET /api/v1/ai/runs/{id}/events` | M1a (ADR 0027) + ADR 0032 lifecycle: owner-private conversations + idempotent harness runs + the resumable run-event SSE. Session+CSRF on mutations; run start requires `Idempotency-Key` (`400`/`409 idempotency_key_reuse`); `409 conversation_busy` while a run is active; hidden≡missing `404`; `503 provider_unconfigured` when no provider (the AI-disabled app keeps working). ADR 0032: the list takes `?status=active\|archived\|all` (default active; `422` on a bad value); `PATCH {title?, archived?}` renames/archives (reversible; a new run on an archived conversation is `409 conversation_archived`; archiving never cancels an accepted run); `GET .../{id}/snapshot` is the one-transaction reload/bootstrap read with the SSE resume cursor; the event stream resumes strictly after `Last-Event-ID` or the initial `?after=` cursor (no duplicates/gaps); orphaned runs are marked `interrupted` at startup with exactly one durable `run.interrupted` event each |
| `GET /api/v1/ai/conversations/{id}/proposals`, `POST /api/v1/ai/proposals/{id}/resolve` | M1c (ADR 0027; the ADR 0026 S5b seam reused through the harness): a run's write-tool calls are captured into ONE proposal with N changes instead of executing in-run — models never mutate directly. Session-only read (newest first; `limit` clamps 1..200); the decision requires Origin+CSRF+`Idempotency-Key`: accepted changes execute in order with their idempotency keys injected, rejected ones settle terminally; replay-safe (`409 idempotency_key_reuse`), stale revisions ride the write's own honest text as `conflict` outcomes, retracted runs mark pending proposals `stale` (`409 proposal_stale`), all-decided resolves (`409 proposal_resolved` afterwards). Payload-free audit `ai.proposal.resolve` |
| `GET /api/v1/poc/notes` | PoC only (`POC_DEV_MODE=1`, non-production): list for `X-Poc-Principal` principal |
| `POST /api/v1/poc/notes` | PoC only: idempotent create (see §1.5); `201`/`200 replayed`/`409`/`422` |
| `GET /*` (static) | Embedded PWA + SPA fallback; unknown `/api/` ⇒ `404 not_found` |

The bootstrap placeholders `GET/POST /api/v1/session` are removed (404).
Session lifetime/cookie/CSRF semantics: AUTHENTICATION_AND_SESSIONS §12.
`X-Poc-Principal` is ignored by every production route; startup with
`POC_DEV_MODE=1` in production is refused.

Security headers on all responses are *Implemented* in
`server/internal/api/server.go`: `nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: no-referrer`, and the slice-2 CSP
(`script-src 'self' 'wasm-unsafe-eval'`).

## 3. Proposed endpoints (not implemented; shapes are commitments to design, not code)

All under `/api/v1`, session-authenticated, CSRF-protected mutations.
DTOs must implement the transfer projection (SECURITY §4) and scope
derivation (DOMAIN_MODEL §3) — these tables name resources; field-level
schemas land in OpenAPI with the implementing milestone.

### 3.1 Identity and household

| Endpoint | Purpose |
|---|---|
| *(implemented in M6 — see §2)* | Session lifecycle, household read, members, invitations, recovery: `POST /auth/login|logout|password|recovery/redeem`, `GET /auth/session|csrf`, `GET /me`, `GET /household`, `GET /household/members`, `POST|GET /household/invitations`, `DELETE /household/invitations/{id}`, `DELETE /household/members/{id}`, `POST /household/members/{id}/recovery`, `POST /invitations/accept` (AUTH §12; OpenAPI is normative) |
| `PATCH /household` | Household profile incl. timezone (still proposed) |
| `PATCH /me` | Own profile management (still proposed; password change is `POST /auth/password`, implemented; own-session listing/revocation `GET /me/sessions` + `DELETE /me/sessions/{id}` is implemented — see §2, ADR 0033) |

### 3.2 Accounts

`GET /accounts` (visible set only, with derived balances per viewer scope),
`POST /accounts`, `GET /accounts/{id}`, `PATCH /accounts/{id}` (no
currency/visibility/owner changes — reject), `POST /accounts/{id}/close`.

### 3.3 Transactions, splits, transfers

| Endpoint | Purpose |
|---|---|
| `GET /transactions` | Cursor page; filters `accountId, from,to,type,categoryId,payeeId,tag,q`; sorting allow-list §1.4 |
| `POST /transactions` | Create income/expense/opening/adjustment; idempotent (§1.5) |
| `GET /transactions/{id}` | Detail incl. splits/tags; single-leg transfer projection when applicable |
| `PATCH /transactions/{id}`, `DELETE /transactions/{id}` | `expectedRevision` required; tombstone on delete |
| `POST /transactions/{id}/splits`, `PATCH …/splits/{splitId}`, `DELETE …` | Split maintenance, sum invariant I-4 |
| `POST /transfers` | Atomic two-leg creation (§1.5); both-account write rights required |
| `GET /transfers/{transferGroupId}` | Only for a principal who sees both legs; single-leg viewers use the transaction endpoint (no group-id disclosure) |
| `PATCH/DELETE /transfers/{transferGroupId}` | Owner-of-legs rules SECURITY §4.4; group id accepted only from both-legs viewers |

### 3.4 Taxonomy and budgets (budgets deferred — U-3)

`GET|POST|PATCH|DELETE /category-groups`, `/categories`, `/payees`, `/tags`
(scope enforced server-side; archive preferred over delete when referenced).
Budgets: `GET|POST /budgets`, `GET /budgets/{id}` (actuals vs allocations)
— *designed, sequenced later*.

### 3.5 Reports, attachments, export

- `GET /reports/cashflow?from&to&accountId&groupBy=month|category` —
  server-computed over the visible set only; amounts are `amountMinor` +
  currency, never floats.
- `POST /transactions/{id}/attachments`, `GET /attachments/{id}`,
  `DELETE /attachments/{id}` — visibility = parent transaction (U-9 storage).
- `POST /exports` → job/streamed download of the requester's authorized
  scope (format CSV/JSON proposed); audited (SECURITY §8).

### 3.6 Health, workouts, AI, integrations

Health and Training route shapes are listed in §2 and the embedded
OpenAPI spec. AI conversational endpoints, exports, SSE, and richer
search/aggregate surfaces remain unimplemented. ADR 0012 fixes the
canonical Training domain/privacy/sync principles; migration 00012 and
the M13 OpenAPI entries implement only the bounded surfaces listed in §2.

**Health (ADR 0013 as reconciled M10.1.1; freeze resolution
ADR 0014/M10.1.2; M10.6 backend implemented — migration `00005`,
OpenAPI entries for ingest/pairing/reads below; the native openScale
client does not exist yet and no real-device ingestion is claimed;
export/SSE/AI health surfaces remain unimplemented):** principles are Accepted per ADR 0013; the registry tables,
wire encodings, validation tiers, fingerprint, and outcome taxonomy
are now pinned Conditional-Proposed in ADR 0014 (DOMAIN_MODEL §5.2
carries the registry/presence/snapshot tables). Remaining Open items
are implementation/OpenAPI-stage only: numeric limits (body cap,
extensions caps, throttle values), `measuredLocal` grammar (pins with
the future client), exact sex-encoding token strings, and promotion of
the registry contents to Accepted (gated on the U-38 owner checks +
client formatter/golden vectors). The ingest HTTP contract itself is
FROZEN at this level (ADR 0014 D5 layer 3); physical DDL and the
real-client payload are NOT FROZEN (layers 4–5). Audited pipeline
facts the DTO must express: direct weight/impedance arrive
client-normalized (kg/Ω); every composition value is a **frozen
client-calculated** output (`calculationLocation=native_client` +
`calculatorId` per value; legacy = `unknown_legacy`); the server never
recalculates them. Nothing here may be read as an existing route, and
no field is mandatory that the current app cannot produce without the
ADR 0013 D5 native prerequisites shipping first (see below).

**Health events v2 (ADR 0035, additive; implemented):** the native iOS
client also ingests HealthKit activity, sleep, workouts and body mass
over `POST /api/v1/health/events` with `contractVersion:"2.0"` and
migration `00033`. It is a separate additive route/table set: the v1
weigh-in contract above is unchanged. Same dual ingest auth seam as v1
(ADR 0036 §1: device credential or first-party session bearer) and
owner-scoped idempotency precedence; decimal values are JSON strings;
`eventId` is a canonical lowercase UUID; accepted rows are immutable
(corrections are new events). Owner-scoped reads are
`GET /api/v1/health/events` (cursor page, `kind/from/to/limit/cursor`)
and `GET /api/v1/health/events/{id}` (hidden/other-owner ≡ `404`).
HealthKit workouts stay Health-domain observations, not canonical
Training records. The OpenAPI entries are normative for the v2 wire
shape.

- **Ingestion (native app — ADR 0013 D3/D5 as amended by ADR 0036 §1):**
  `POST /api/v1/health/measurement-events` — single-event atomic
  create. Auth is dual, selected by header shape: the per-device
  credential bound to one subject-confirmed mapping (bearer,
  digest-at-rest lookup, write-only — unchanged), **or** a first-party
  session bearer resolved through the identity service's own seam (the
  session *is* the subject confirmation; the server idempotently
  provisions the owner's active `okok` binding on first session
  ingest — NULL slot, `bound_profile_asserted` attribution; existing
  bindings are never clobbered). Browser session cookies/CSRF are
  **not** accepted on either path and device credentials gain nothing
  on session routes. Request concepts
  (strict decode; decimal-string values, never JSON floats):
  `contractVersion` (required `<major>.<minor>`, no `v` prefix;
  malformed ⇒ `422 unsupported_contract_version` for a present-but-bad
  value, `400` when missing; unknown major ⇒ ingest nothing — minor
  policy under *Extensions* below),
  `eventId` (client UUID — audited: the persisted
  `OkOkMeasurement.id`, reused verbatim across retries/migration,
  never re-minted; persisted on-device before upload; **body is
  authoritative for idempotency**: no `Idempotency-Key` header is
  required, and a header sent with a differing value ⇒ `400`),
  **time basis (at least one usable basis required, basis recorded)**:
  `measuredInstant` (RFC 3339 UTC string ending `Z` — offset forms
  reject in this field; the only basis the current app/legacy history
  can produce: `Date()` at final-frame processing) and/or
  `measuredLocal` (verbatim local date-time, stored byte-for-byte; no
  zone/`Z`/offset inside it) + `measuredTimezone` (IANA name or null —
  abbreviations rejected) + `measuredOffsetSeconds` (JSON integer
  `[-43200, +50400]` or null; future-client capture — optional until
  that prerequisite ships, a DTO must not require what the client
  cannot yet produce). Server derivation/flags per ADR 0014 D2.4
  (instant wins on disagreement; DST gap/ambiguity ⇒ NULL UTC +
  recorded status, never a shifted guess),
  `clientCreatedAt` (untrusted hint; stored as provenance diagnostic
  only — **excluded from the payload fingerprint**, never a conflict
  input), `deviceSlot` (opaque client label string or null — the
  ADR 0014 D3 UUIDv4 label; a raw MAC/`companyID` here rejects),
  `values[]` — **exactly one entry per v1 registry metric for known
  kinds** (omission is malformed `400`, never `missing`), each:
  `kind`, required string `presenceStatus`
  (`reported|missing|unsupported|not_applicable|unreadable|sentinel_missing`),
  decimal-string `value` (non-null iff `reported`; explicit `null`
  otherwise; JSON numbers ⇒ `422`), `unit` verbatim (required iff
  `reported` for unit-bearing kinds; `null` for indexes and for all
  non-reported entries), per-value `calculationLocation` +
  `calculatorId`/`decoderId` (direct: `none`/`none`/`okok_parser_ios`;
  audited composition: `native_client`/`okok_v2lib_ios_port`/
  `okok_parser_ios`; legacy: `unknown_legacy` per ADR 0014 D1.4,
  never an invented version; normalized values are server-derived and
  never client-supplied), `profileSnapshot` (frozen inputs for new
  events incl. `profile_config_status` and the verbatim sex pair;
  legacy replay carries server-assigned disposition `missing`),
  bounded reported-only `extensions`.
  Payload-borne `userId`/`householdId`/`ownerUserId`/`visibility`/
  `source` are rejected (strict-decode precedent, §2 finance rows).
  Attribution derives from credential → binding (exact slot-label
  match where the client produces one, otherwise the bound-profile
  assertion — accepted residual for the audited single-profile app;
  legacy replay additionally requires explicit subject confirmation);
  ambiguous events store nothing. Raw MACs, raw `companyID`, and raw
  BLE frames are never accepted (variant/device-class only).
- **Ingestion outcomes (closed taxonomy, ADR 0013 D4 + ADR 0014 D4):**
  accepted `201` · duplicate `200` · `400` malformed/unknown field ·
  `401 unauthenticated` (missing/malformed/unknown/revoked/rotated-out
  credential — **byte-identical generic body, no unknown-vs-revoked
  oracle**; session credentials here and device credentials on session
  routes both `401`, separate seam both directions) ·
  `422 unsupported_contract_version` / `validation_failed` (tiered
  validation, presence/value mismatches, and **ambiguous attribution**
  — generic body naming no candidates) / `unsupported_unit` (core kind,
  unknown unit rejects the whole event) · `409
  idempotency_key_reuse` (same key, different fingerprint) / `409
  id_conflict` (same UUID, different principal — generic body, no
  owner/value data) · `413 payload_too_large` · `429 rate_limited` +
  `Retry-After` · `5xx` generic. Error bodies follow §1.3 (`code`,
  `message`, `requestId`, generic `details` only — never values,
  profile fields, refs, or other-principal data).
  **Precedence (frozen):** authenticate → strict decode/size →
  fingerprint lookup **before any state rejection** (a tombstoned
  event's replay acks `200` and never resurrects) → cross-principal PK
  conflict → contract-version gate → attribution → tiered validation →
  insert. Rejections write **no** idempotency record (a corrected
  resubmit is a clean first acceptance).
  **Ack shape (frozen, deliberately not finance's `omitempty`
  spelling):** `201 {"eventId": …, "replayed": false}` ·
  `200 {"eventId": …, "replayed": true}` + `Idempotent-Replay: true`;
  no `revision`/status/values/timestamps (write-only credential; `200`
  asserts prior acceptance of this fingerprint, not visibility).
  **Idempotency (frozen):** record `(principal, operation, key)` with
  `principal` := the **resolved owner user** (credential → binding),
  `operation = health.measurement_event.create`, `key = eventId`
  (body-authoritative, see above), committed atomically with event +
  values + snapshot + audit (§1.5, H-4); retention indefinite in v1
  (Conditional-Proposed, U-57 horizon confirmation still governance).
  **Fingerprint (frozen algorithm, ADR 0014 D4):**
  `hex_lower(SHA-256("health.measurement_event.create/1\n" ‖ canonical_json))`
  over the strictly decoded DTO — keys sorted bytewise, absent ≡ null,
  `values[]` sorted by `(kind, unit, value)`, verbatim decimal strings
  (`"72.0" ≠ "72.00"`; identity is string-based, numeric equivalence is
  normalization's business). Included: contractVersion, eventId,
  time-basis fields as delivered, per-value kind/value/unit/
  calculation fields, profile snapshot verbatim, capture disposition/
  device class, `extensions` recursively. Excluded: `clientCreatedAt`,
  Authorization/credential, request metadata, all server-derived
  fields. `payload_hash` **is** this fingerprint (one hash). Golden
  vectors are server-side artifacts confirmed against the first real
  client payload at implementation.
  **Retry taxonomy (frozen client classes):** success terminal
  (`201`/`200`) · retryable (network, `408`, `429` honouring
  `Retry-After`, `5xx` — same UUID, backoff+jitter, single-flight
  creation order) · permanent-park (`400`/`409`/`413`/`422` and any
  other 4xx — visible on-device park, explicit owner discard/repair,
  never silent retry or UUID re-mint) · **`401` pause-until-repair**
  (distinct fourth state: entries retained, delivery suspended until
  re-pairing to the **same owner**; per-entry owner fingerprint
  forbids cross-owner delivery — OFFLINE_AND_SYNC §13).
  Atomicity failures (crash/busy/disk) are retryable `5xx` with no ack
  claimed and nothing half-stored. No PATCH/DELETE via the device
  credential; no batch endpoint in v1; **no raw-payload archive** (U-51
  closed). Credential scope is this single POST (`Authorization:
  Bearer`, digest-at-rest lookup, write-only; rotation revokes the old
  with no grace).
- **Extensions / minor versions (U-42, frozen policy):** unknown major
  fails closed (above). A higher minor is tolerated **only** if all
  additive content is confined to `extensions`; unknown top-level or
  in-value fields outside it ⇒ `400` (strict decode preserved —
  implemented by decoding `extensions` as a bounded raw subtree).
  Extensions content is stored `reported_only` under the fingerprint
  (canonical NULL, excluded from canonical aggregates/series, flagged
  if surfaced in detail), never stripped. Reserved attribution keys
  (`userId`, `householdId`, `ownerUserId`, `visibility`, `source`,
  credential/MAC/ref-like) anywhere, recursively, ⇒ `400` rather than
  strip. Caps are classified now (body ⇒ `413`, logical extensions
  caps ⇒ `422`); numbers and any key-naming convention are
  implementation constants with boundary tests. The
  unsupported-major-vs-replay precedence is a deferred back-compat
  note (one major in v1).
- **Reads (PWA, session — `RequirePrincipal`, owner-scoped in SQL,
  hidden ≡ missing):** `GET /api/v1/health/measurement-events`
  (cursor page, ordered `measured_at_utc DESC, id ASC` with NULL-UTC
  rows last — group ordered `first_seen_at DESC, id ASC`; cursor
  encodes the null-group discriminator; ADR 0014 D2.4 — default limit
  50/max 200 per §1.4; read DTOs are additive-tolerant, clients ignore
  unknowns, so read field freeze may lag the frozen ingest contract),
  `GET /api/v1/health/measurement-events/{id}` (detail incl.
  client-delivered + canonical values and provenance labels —
  calculation location/calculator, snapshot-or-missing, distinct
  instant/local/ingested times; refs/credentials never
  serialized), `GET /api/v1/health/measurements` (flat canonical
  series by `kind` for charts; `reported_only` values excluded or
  explicitly flagged, never silently mixed — H-8). Owner
  tombstone/restore is proposed as a revision-checked session
  mutation (§1.6; exact shape at implementation) and ships only
  behind the SECURITY §8 health gate; the device credential can
  never tombstone. Server-computed trend/summary reads follow
  AI_ARCHITECTURE §5/D8 definitions (U-52); aggregates are computed
  over the visible set only, never from the PWA-cached subset.
- **M10.6 implementation record (2026-12-13):** OpenAPI spellings
  landed with the routes (`server/internal/api/openapi.yaml`:
  ingestion, pairing-token creation/exchange, device status/revoke,
  event list/detail, bucketed series). Implemented constants:
  body cap 64 KiB (413), extensions caps 8192 B / depth 8 / 128 nodes
  (422, M10.5), pairing-token creation 5 per owner per 10 min and
  exchange failures 10 per source IP per 10 min (both 429 +
  `Retry-After`). Pairing flow: session + CSRF token creation
  (`POST /api/v1/health/pairing-tokens`, one-time `hpair_` token,
  10-minute expiry, digest-only at rest), native exchange
  (`POST /api/v1/health/pairing-tokens/exchange` with a client-minted
  UUID `deviceSlot`, generic 401 on every token failure, atomic
  replacement revoking the prior credential only on success),
  status/revoke (`GET|DELETE /api/v1/health/device`). Physical DDL
  is frozen (ADR 0014 M10.6 addendum, migration `00005`).
  Still open: client `Float`→decimal golden vectors from the future
  native code path and the `measuredLocal` grammar pin with that
  client (the server's current local layouts are the M10.5 mock
  grammar); export contract (U-55 rides U-26 — principle only).
  Export/SSE/AI health surfaces remain **unimplemented** and gated
  (SECURITY §8, ADR 0013 D8).

### 3.7 Personal AI Harness (Accepted — ADRs 0027–0029 + 0032; M1a conversations/runs/SSE + M1c proposals + M2 similarity tool + M3 memory/deletion + M4 skills/evidence tools/safety/grounding + M5 FTS5 search tools + M6 MCP admin + M7 review door + ADR 0032 lifecycle *Implemented*)

**Status: the M1a conversations/messages/runs routes, the run-event SSE,
the M1c proposal routes, the M3 memory routes + the conversation
deletion AND the M4 skills route, the evidence tools, the run-level
safety/grounding state and the warnings-ack route exist
(`server/internal/ai/harness_http.go`; exact schemas in
the embedded OpenAPI as `AiConversation`/`AiMessage`/`AiRun`/`AiRunEvent`/
`AiProposal`/`AiMemory`/`AiReview` + request bodies). Skills are embedded advisory
files served metadata-only; evidence access is a TOOL surface
(`evidence.search`/`evidence.get`), not HTTP routes; the M5 transcript
search (`conversation.search`) and the FTS5-upgraded `evidence.search`
are likewise TOOL surfaces, not HTTP routes; the run's
hard stops/warnings/grounding ride the run/message payloads and the SSE
stream. The M6 MCP-admin routes are registered (the bullet below
records their semantics); the M7 answer-review route
(`POST /ai/runs/{id}/review`) queues a background second opinion on a
completed run's answer — the review record rides the run/proposal
payloads (`AiReview`) and the durable event trail, and review records
never mutate autonomously. ADR 0032's lifecycle slice is
*Implemented* too: the conversation list's `?status=` filter,
`PATCH` rename/archive, the one-transaction reload snapshot
(`GET /ai/conversations/{id}/snapshot`), the SSE `?after=` initial
resume cursor, the deterministic auto-title at the first run's
admission, and idempotent startup orphan recovery (exactly one
durable `run.interrupted` event per orphan) — exact schemas in the
embedded OpenAPI (`AiUpdateConversationRequest`,
`AiConversationSnapshot`, `AiConversation.archived_at`). The
accounting + context-budget plane is internal configuration, not an
HTTP surface (the bullet below records it).**
Shapes follow §1 conventions
(principal-derived scope, idempotency on mutations, optimistic
`expectedRevision`, hidden≡missing, no caller-supplied owner/visibility/
origin/confidence).

- **Conversations/runs (ADR 0027; M1a backend *Implemented*, M1b UI):**
  - `POST /ai/conversations` — *Implemented:* create private conversation
    owned by the session principal (server-derived; no `owner`/`visibility`
    input; optional bounded title).
  - `GET /ai/conversations`, `GET /ai/conversations/{id}` — *Implemented:*
    owner-scoped list (newest activity first — `updated_at DESC, id
    ASC`; `limit` clamps 1..200, default 50 — a malformed limit falls
    back to the default, never a 400) and detail; another principal →
    `404` hidden≡missing. ADR 0032 D1: the list takes `?status=
    active|archived|all` (absent/empty means the active default; any
    other value is an honest `422 validation_failed`, never a silently
    different list); deleted conversations stay excluded from EVERY
    status.
  - `PATCH /ai/conversations/{id}` — *Implemented (ADR 0032 D1):* the
    rename/archive. Body `{title?, archived?}` — at least one field
    required (neither → `422 validation_failed`; the wire pointers make
    "absent" and "present" distinct); unknown fields rejected
    (`DisallowUnknownFields` → `400 invalid_body`). Origin + CSRF, NO
    Idempotency-Key (the createConversation precedent — the body IS the
    change; a repeated archive/rename is idempotent by state). Title:
    trimmed server-side, ≤200 runes (`422` beyond); empty/whitespace
    CLEARS the title (the next run's auto-title may re-stamp).
    Archive is REVERSIBLE metadata: `archived:true` stamps
    `archived_at`, `archived:false` restores explicitly, absent leaves
    the state unchanged; `updated_at` stamps every change and the
    payload-free audit `ai.conversation.update` rides the transaction.
    Archiving NEVER cancels an accepted run (it may complete and
    persist messages/events); a NEW run on an archived conversation is
    refused `409 conversation_archived` until restore; reads (detail/
    messages/proposals/snapshot/SSE) and proposal resolution remain
    allowed while archived. Hidden ≡ missing.
  - `GET /ai/conversations/{id}/snapshot` — *Implemented (ADR 0032
    D6):* the reload/bootstrap read — ONE consistent SQLite read
    transaction returning `{conversation, messages, proposals, run,
    last_event_id, transcript_high_water}`; the client never needs a
    second request to determine the resume point. `run` is the latest
    ACTIVE run, else the latest run (`null` when the conversation has
    no runs); `last_event_id` is that run's latest durable SSE event
    id (`<runID>:<seq>`, EMPTY STRING while it has no events) and
    feeds the SSE `?after=` replay directly; `transcript_high_water`
    is the newest live transcript seq (0 when empty; redacted/system
    rows are not transcript). Archived conversations stay snapshottable
    (archive is a list/run gate, never a read gate); hidden ≡ missing.
  - `GET /ai/conversations/{id}/messages` — *Implemented:* the live
    transcript in seq order; assistant turns carry tool+label citations
    (labels only) and invalidation stamps. Another principal's
    conversation → `404`.
  - `DELETE /ai/conversations/{id}` — *Implemented (M3 lifecycle):*
    owner-only (Origin + CSRF, NO Idempotency-Key — the
    createConversation precedent); the tombstone + the DATA_GOVERNANCE
    §5/ADR 0028 §3 purges: transcript content (redacted markers
    remain), run-event + tool-result payloads (the durable event ORDER
    survives for SSE replay/dedup), sole-origin PENDING proposals
    discarded (resolved/stale records stay); the payload-free audit
    survives; the confirmed memory survives with its message
    provenance detached. Conversation-derived summaries: `ai_insights`
    carries no conversation link — documentation-only in M3. The exact
    Litestream disclosure applies (openapi + UI confirmations).
  - `POST /ai/conversations/{id}/runs` — *Implemented:* start a run from
    a user message; `Idempotency-Key` required (`400
    missing_idempotency_key`); same key + same content replays the
    original run, same key + different content is `409
    idempotency_key_reuse`; a conversation with an active run refuses a
    second start (`409 conversation_busy`; a replayed key never hits that
    gate). ADR 0032 D1: a NEW start on an ARCHIVED conversation is
    refused `409 conversation_archived` — the archived gate precedes the
    busy gate (the archive state is the honest, actionable reason),
    while a replayed key still replays (a retry is not a new run); the
    store re-checks `archived_at` inside the start's own transaction, so
    archive and start linearize. The FIRST run of an untitled
    conversation stamps the deterministic auto-title: the first user
    content's first line, trimmed and bounded to 80 runes — server-side,
    never a model call; an explicit rename overrides it and stays (the
    guard re-checks the empty title at write time). Returns the queued
    run (client may then stream). Bounded-FIFO admission: per-process
    cap `AI_HARNESS_CONCURRENCY` (default 2); above the cap a run waits
    in cancellable FIFO order and the queue timeout refuses it with
    failure class `queue_timeout` (`AI_HARNESS_QUEUE_TIMEOUT`, default
    30s).
  - `GET /ai/runs/{id}` — *Implemented:* run status/outcome summary
    (owner-scoped; `queued|running|cancelled|completed|failed|
    interrupted`; a run left by a previous process is marked `interrupted`
    at startup — orphan recovery). ADR 0032 D6: the recovery is
    idempotent across restarts — each orphan gets EXACTLY ONE durable
    `run.interrupted` event (the event-key dedup makes the append
    idempotent) and the payload-free audit row, in the SAME transaction
    as the status change; a second pass recovers zero. Partial streamed
    content remains for honest display but never gains a completed
    assistant message.
  - `POST /ai/runs/{id}/cancel` — *Implemented:* cancel an active run
    (mid-run or while queued); idempotent terminal state; cancellation
    propagates to provider/tool work (M0: closing the connection frees
    the engine slot promptly).
  - `GET /ai/runs/{id}/events` — **app run-event SSE** *Implemented* (see
    §4): durable, ordered, resumable — the `Last-Event-ID` header when
    present, otherwise the initial `?after=` query cursor (ADR 0032 D6:
    browsers cannot set `Last-Event-ID` on a fresh EventSource, so the
    reload connection passes the snapshot's `last_event_id` there; later
    automatic reconnects use the standard header). Both shapes normalize
    into the same durable strict-after replay path — no duplicates, no
    gaps; the subscription registers before the replay, so an event
    occurring between the snapshot and the subscription is neither
    missed nor applied twice; a foreign/malformed cursor is `422`.
    Includes token deltas, tool-start/result metadata and explicit
    **retracted** events when a ref is deleted/superseded/invalidated
    mid-run. Uncommitted output is never committed; active-run revalidation
    fails closed before model calls, tool calls and final commit. A
    disconnect only detaches the observer — the server run survives it
    (only the cancel endpoint cancels).
  - `POST /ai/runs/{id}/review` — *Implemented (M7):* the EXPLICIT
    answer-review door (ADR 0027 D6) — queue a background second
    opinion on a COMPLETED run's answer. Payload-free (no body — the
    target is the path), Origin + CSRF, NO Idempotency-Key (the target
    IS the key — the review record is UNIQUE per run): `202
    {queued: true}` while the review is absent or failed (the honest
    retry), `200 {review, queued: false}` when an ok record replays; a
    non-completed run → `409 run_not_reviewable`; an unknown/hidden run
    → `404` hidden≡missing. Payload-free audit `ai.review.request` on
    EVERY request (enqueue or replay). The review arrives as a
    background result on the run DTO (`AiRun.review`) — the run never
    blocks on it; proposal reviews ride the proposal payload
    (`AiProposal.review`, attached on list/detail/resolve).
  - Streaming tool loop: the authorized typed tool catalog is the full
    training/health read-only catalog (16 tools; owner decision
    2026-12-30, ADR 0027 D6; M2 adds `find_similar_exercises` — the
    embedded library's deterministic similarity tool, the owner's logged
    history marking the candidates), PLUS — since M1c — the five
    proposal-gated training writes (six since `publish_plan` joined per
    ADR 0021 D3's addendum), PLUS — since M3 — the memory
    plane's two tools (`memory.search` read + `capture_memory`
    proposal-gated write), PLUS — since M4 — the evidence plane's two
    tools (`evidence.search`/`evidence.get` reads), PLUS — since M5 —
    the transcript corpus's `conversation.search` read: 27 tools
    (20 reads + 7 writes),
    drift-pinned against both registries' allowlists AND the harness's
    own memory/evidence/conversation allowlists (`capture_memory` must
    never leak into the training registry): a write call inside a run is
    captured into
    the run's proposal, never executed in-run (the model proposes; the
    person decides). openGym writes stay on the coach ask-path.
  - *Implemented error shapes:* `400 invalid_body`/`missing_idempotency_key`,
    `404 not_found` (hidden≡missing), `409 conversation_busy`/
    `conversation_archived`/`idempotency_key_reuse`/`proposal_stale`/
    `proposal_resolved`, `422 validation_failed`, `503
    provider_unconfigured`/`harness_unavailable` (the AI-disabled app
    keeps working; routes register regardless).
- **Proposals (ADR 0027 M1c; the ADR 0026 S5b seam reused through the
  harness — *Implemented*):**
  - `GET /ai/conversations/{id}/proposals` — *Implemented:* the
    conversation's write proposals, newest first (`limit` clamps 1..200,
    default 50 — a malformed limit falls back to the default, never a
    400); a session-only read — the chat loads proposals on panel open and
    after each terminal run (proposal state is a first-class artifact of
    the conversation, never a run event). Another principal's conversation
    → `404` hidden≡missing. The first write-tool call of a run persists
    the run's proposal; later calls append to it: ONE proposal with N
    changes, each carrying its canonicalised args, stable idempotency key
    and card line. The honest tool result ("proposed — waiting for the
    person's decision") rides back to the model and the run completes
    normally.
  - `POST /ai/proposals/{id}/resolve` — *Implemented:* the person's
    decision; body `{accepted, rejected}` (change-id lists), Origin +
    CSRF + required `Idempotency-Key` (`400 missing_idempotency_key`).
    Accepted changes execute in order through the authorized domain
    registry with their idempotency keys injected (models never mutate
    directly); rejected changes settle terminally. Same key + same
    decision replays the original outcome once; same key + different
    payload is `409 idempotency_key_reuse`. The first error stops the
    settle and the proposal stays decidable (the coach's retry rule): a
    stale revision is that change's `conflict` outcome carrying the
    write's own honest text (no silent overwrite). All changes decided
    (applied|rejected) resolve the proposal; payload-free audit
    `ai.proposal.resolve`.
  - Lifecycle: proposal `status ∈ {pending, stale, resolved}`; per-change
    outcome `∈ {pending, applied, conflict, rejected}`; no expiry. A
    retracted run marks its pending proposals `stale` (never silently
    discarded; retry starts a new run) — resolving a stale proposal is
    `409 proposal_stale`, a resolved one `409 proposal_resolved`.
- **Personal Context memory (ADR 0028; M3 — *Implemented*):**
  - `GET /ai/memory` — *Implemented:* the reviewable memory: the
    principal's own pending/live items plus other members' SHARED live
    items (attribution — `owner_name`, never private metadata); `limit`
    clamps 1..200 (default 50 — a malformed limit falls back to the
    default, never a 400). The server order is the contract (pending
    first, `recorded_at` DESC, `id` ASC); superseded/rejected/deleted
    and out-of-window items leave normal reads (hidden≡missing).
  - `POST /ai/memory` — *Implemented:* the direct user-declared path —
    the item lands LIVE + asserted, private unless declared shared;
    Origin + CSRF, NO Idempotency-Key (the createConversation
    precedent). The server stamps origin/status/visibility-derived
    fields, provenance and timestamps; unknown fields are REJECTED
    (DisallowUnknownFields — the proposal's "choose reject and
    document it": origin/status/provenance are not caller-supplied);
    `visibility`/`confidence` ARE the direct path's declarations
    (confidence is the inferred-path vocabulary; the AI never supplies
    it on this path).
  - `GET /ai/memory/{id}` — *Implemented:* detail with
    revision/validity/provenance; superseded/deleted → `404`
    (hidden≡missing); a shared item reads for any household member
    with the owner's attribution.
  - `POST /ai/memory/{id}/revise` — *Implemented:* the owner's edit
    (Origin + CSRF + Idempotency-Key): an IMMUTABLE new revision
    linked by `supersedes`/`superseded_by`; the old one is immediately
    excluded (its text purges — the deletion table's supersession
    branch; no silent last-write-wins). The proposal's
    `PATCH /ai/memory/{id}` + `expectedRevision` became this route:
    the revision is internal (never a caller-supplied expected value)
    and the key is the idempotency contract (AGENTS §7). Visibility
    carries over server-stamped; origin/confidence are not
    caller-supplied.
  - `DELETE /ai/memory/{id}` — *Implemented:* the deletion table's
    memory row (Origin + CSRF + Idempotency-Key): the topic's
    live/pending chain → deleted markers with text/FTS purged
    (superseded predecessors keep their superseded state);
    dependency-linked proposals staled; **the conversation is NOT
    deleted**; the exact Litestream disclosure applies (openapi + UI).
  - `POST /ai/memory/{id}/approve` | `/reject` — *Implemented:* the
    §1.9 review queue IS the memory list itself (pending items — no
    separate proposals route); approval creates a NEW `user_declared`
    LIVE revision linked to the inferred source (origin flips via a
    new revision only; the pending row supersedes with its text
    purged; confidence never inherited); rejection is terminal (over
    pending or live — a conflict resolves by rejecting one row;
    nothing is silently overwritten). Both carry Origin + CSRF +
    Idempotency-Key.
  - `memory.search` — *Implemented as a TOOL, not an HTTP route
    (recorded deviation):* the typed search runs inside a run for
    every provider class (the model's explicit selection — ADR 0028
    §1.8): the SQL prefilter runs BEFORE the FTS ranking/limit;
    pending/rejected/superseded/expired/conflicting/deleted never
    surface; principal/owner/visibility are never caller- or
    model-supplied; matches carry shared attribution; the audit is
    payload-free (`ai.memory.search`). Result shape:
    `{data:{matches,total}, completeness:{truncated}}`.
  - Deviations from the proposal shape, recorded: the review queue is
    the list itself (no `/ai/memory/proposals`); search is the in-run
    tool (no `POST /ai/memory/search` HTTP route); revise is a keyed
    POST route (no PATCH/expectedRevision).
- **Transcript corpus search (ADR 0027 D6 M5; *Implemented*):**
  - `conversation.search` — *Implemented as a TOOL, not an HTTP route
    (recorded deviation, like `memory.search`):* the person's own
    transcript across every conversation they own; the owner-scoped
    SQL prefilter (household + owner; redacted and deleted lines
    excluded) runs BEFORE the bm25 ranking/limit; deleted and redacted
    content never surfaces and the search never crosses principal;
    matches carry transcript attribution (role, conversation); the
    audit is payload-free (`ai.conversation.search`). Result shape:
    `{data:{matches,total}, completeness:{truncated}}`.
  - `evidence.search` — *Upgraded LIKE → FTS5 (M5):* token-OR match
    with weighted bm25 ranking (summary > quote > used_for/population >
    number) inside the topic/contested prefilter; the exact-ID equality
    branch is retained (ID hits order first); honest total. Semantics
    change recorded: substring match → token-OR + ranking.
  - Migration `00025` adds `ai_message_fts` + `ai_evidence_fts`
    (backfilled at migration time; synced at the write paths — no
    triggers). The catalog stands at 27 tools (20 reads + 7 writes —
    `publish_plan` joined as a proposal-gated write per ADR 0021 D3's
    addendum); no HTTP search route is registered (nothing pins one).
- **Skills/MCP administration (ADR 0027 D4/D5; skills M4 *Implemented*,
  MCP M6 *Implemented* 2026-12-30, owner-only):**
  - `GET /ai/skills` — *Implemented (M4):* the authenticated list of
    installed `agentskills.io` advisory skill metadata (embedded files;
    no scripts; permission metadata advisory only; no upload/execution
    endpoint). Skill content reaches the model as untrusted instructions
    (labelled, never egress-gated); the route is metadata-only.
  - `GET /ai/admin/mcp-servers`, `PUT /ai/admin/mcp-servers/{name}`,
    `DELETE /ai/admin/mcp-servers/{name}` — *Implemented (M6):* the
    operator allowlist, **owner-only** (the household invitation
    precedent's owner middleware — a member gets `403`; the partner's
    view is hidden ≡ missing; the store's owner-scope is the belt).
    The allowlist is RUNTIME CONFIG (migration `00026`, no restart —
    the owner's M6 decision 2026-12-30). PUT **upserts by name** (no
    Idempotency-Key: PUT is idempotent by definition; the audit
    records each call — `ai.mcp.server.upsert` /
    `ai.mcp.server.delete`, payload-free): body `{url}` required
    (http(s) only — stdio is rejected at the door, `422
    validation_failed`), `{credential}` optional (**write-only** —
    omitted KEEPS the stored credential, a value rotates it; never
    returned, never logged; `has_credential` is the honest metadata),
    `{enabled}` optional (absent keeps the stored value on update,
    enables on create). Name validation (non-empty, bounded, no `__` —
    the namespace separator) lives in the store: one validation path.
    DELETE is hidden ≡ missing (an unknown name is `404`, never a
    silent success). Streamable HTTP URLs, tools-only capability,
    protocol `2026-07-28` with unsupported versions rejected; no stdio,
    no OAuth client flow, no Recuerdos-as-server exposure, no vector
    extensions. Tool namespace `mcp__<server>__<tool>`;
    annotations/results untrusted; the namespaced tools join a run's
    tool set per-run (the CORE catalog stays 26 — "26 core +
    allowlisted MCP tools").
  - **Resumption is explicitly different:** app run-event SSE supports
    `Last-Event-ID` replay/dedup (§4); MCP `2026-07-28` has **no
    `Last-Event-ID` stream resumption** — on disconnect the MCP client
    re-subscribes/re-lists. Never reuse app SSE reconnect assumptions for
    MCP.
- **Evidence tools + safety/grounding state (ADR 0029; M4 —
  *Implemented*):**
  - `evidence.search` / `evidence.get` — *Implemented as TOOLS, not HTTP
    routes (recorded deviation, like `memory.search`):* the typed
    evidence KB (migration `00021`; vendored `0x2668/evidence-coach`
    seed subset — 200 claims / 121 sources / 31 contested) is reachable
    only through the run's authorized tool catalog; unknown IDs answer
    `found:false`; per-source redistribution flags are enforced here and
    in exports.
  - The run's safety state rides `AiRun` (`hard_stops`, `warnings`,
    `warnings_acknowledged_at`) and the message's grounding record rides
    `AiMessage.grounding`; the pre-screen/hard-stop/warnings reach the
    client as durable SSE events (§4.2). The person's acknowledgment is
    the payload-free route
    `POST /ai/runs/{id}/acknowledge-warnings` — *Implemented (M4):*
    idempotent by state, origin+CSRF, owner-scoped hidden≡missing.
- **Provider accounting + context budget (ADR 0032 D3/D4 — *Implemented*
  as internal planes; NO new HTTP endpoint, env-var config only):**
  - Every provider inference attempt — assistant rounds, retries and
    compaction calls — records ONE payload-free `ai_provider_calls` row
    (migration `00031`): run/conversation linkage, call kind +
    round/attempt position, provider/model/shim identity, the effective
    capacity the estimate was judged against, the estimator version +
    estimated prompt tokens + component breakdown, the provider-reported
    usage WHEN reported (NULL = not reported, never zero-for-unknown),
    the outcome + failure class and the timestamps. No prompt or
    completion payload rides. Owner-scoped like every plane (hidden ≡
    missing); the rows calibrate the estimator (estimated vs actual per
    run/model).
  - Effective capacity is `min(negotiated provider max, deployment
    maximum)` — the deployment maximum is ENFORCED:
    `AI_HARNESS_CONTEXT_MAX_TOKENS` (default 300000; with the default
    70%/50% waterlines, compaction triggers near 209641 estimated prompt
    tokens and targets near 149744). The hard prompt allowance is 298688
    after the default output reservation and safety margin. The output
    reservation `AI_HARNESS_OUTPUT_RESERVE_TOKENS` (default 800) and the
    safety margin `AI_HARNESS_SAFETY_MARGIN_TOKENS` (default 512) are
    configurable (validation: they must leave room inside the maximum).
    An assembled prompt that cannot fit the effective capacity fails
    honestly BEFORE inference — the run's failure class
    `context_budget_exceeded`, never a silent truncation.
  - The compaction waterlines are validated defaults, not architectural
    constants: `AI_HARNESS_COMPACTION_TRIGGER_RATIO` (default 0.70),
    `AI_HARNESS_COMPACTION_TARGET_RATIO` (default 0.50 — must satisfy
    `0 < target < trigger < 1`) and `AI_HARNESS_COMPACTION_ENABLED`
    (default true). The token estimator is a versioned conservative
    bytes/runes calibration (`bytes-runes-v1`; no tokenizer dependency)
    whose version rides every accounting row.
  - Compaction summaries are UNTRUSTED DERIVED DATA (ADR 0032 D4): they
    never override user instructions, server-owned safety rules,
    authorization or deterministic facts; they are never promoted into
    Personal Context and never FTS-indexed (the immutable transcript
    stays the historical-recall mechanism). No route serves them — the
    checkpoint plane (D4/D5) is internal runtime state with no HTTP
    surface (ADR 0032 implemented; live compaction evals recorded in
    [docs/harness-compaction-evals.md](docs/harness-compaction-evals.md)).
- **Not authorized:** harness exports, background delegation and
  vector/embedding endpoints are future proposals (M7 and a separate
  decision respectively); none is registered or implied implemented by
  this section.

## 4. SSE events (§4.1 proposed; §4.2 *Implemented* in M1a)

### 4.1 App invalidation stream (`GET /api/v1/events`)

- `GET /api/v1/events` — `text/event-stream`, session-authenticated,
  CSRF n/a (GET), heartbeat comment lines every ~25 s (proposed).
- Event frames are **invalidation hints with minimal authorized scope**:

```
id: <monotonic-or-uuid>
event: transactions.changed
data: {"scope":"shared","entityType":"transaction","entityId":"…","revision":5,"occurredAt":"…Z"}
```

Rules: `data` contains no record content, amounts, names, or counterpart
IDs; `scope` is the *viewer's* scope for that entity (an event about a
private entity is simply never sent to the other member). No server-side
replay guarantee in v1: on connect/reconnect (including `Last-Event-ID`
when supplied) the client refetches affected collections regardless —
SSE is an optimization over polling, never the correctness mechanism.
Backpressure/flow control and multi-session fan-out rules are specified
with the implementing milestone; the per-principal filtering above is
non-negotiable from day one.

### 4.2 Harness run-event stream (`GET /ai/runs/{id}/events`, base path `/api/v1` — *Implemented*; ADR 0027 M1a + ADR 0032 D6)

- Distinct contract from §4.1: session-authenticated, owner-scoped
  (`404` for another principal's/nonexistent run), CSRF n/a (GET).
- **Durable, ordered run events** with stable event IDs
  (`id: <runID>:<seq>`) and a monotonic per-run sequence. Reconnect
  supplies **`Last-Event-ID`**; the server replays events after that ID
  and dedups so the client observes **no lost and no duplicate events**.
  M1a replays the run's full durable event history (the events table is
  the durability contract; the stream the optimization); a retention/
  pruning window remains an open decision (ADR 0027/0028).
- **Initial resume cursor (ADR 0032 D6):** a fresh EventSource cannot
  set `Last-Event-ID`, so the reload connection passes the conversation
  snapshot's `last_event_id` as the `?after=` query parameter (`<runID>:<seq>`
  or a bare numeric seq); the `Last-Event-ID` header keeps precedence
  when both are present (automatic reconnects use the standard header).
  Both shapes normalize into the same durable strict-after replay path,
  and a foreign/malformed cursor is an honest `422 validation_failed`.
  Subscription and replay are ordered — the subscription registers
  BEFORE the replay — so an event occurring between the snapshot and
  the subscription is neither missed nor applied twice. A resume whose
  cursor already sits at (or past) the run's terminal event carries
  zero frames: the response header flushes immediately (the honest
  "nothing after your watermark" state).
- **Disconnect-never-cancels (ADR 0032 D6):** a dropped connection only
  detaches the observer — the server run survives it; only the cancel
  endpoint cancels. A genuine process interruption is recovered at
  startup idempotently: the orphan run is marked `interrupted` and
  exactly ONE durable `run.interrupted` event is appended in the same
  transaction (a second pass recovers zero); partial streamed events
  remain for honest display but are never committed or presented as a
  completed answer.
- Event types (*Implemented*): `run.started`, `message.delta`,
  `tool_call_started`, `tool_call_result`, `run.finished`, `run.failed`,
  `run.cancelled`, `run.retracted`, `run.interrupted`, and — with M4 —
  `run.prescreen` (the pre-screen audit marker: rule ids, never
  content), `run.hard_stop` (the fixed server-owned notice) and
  `run.warnings`. M1c's recorded deviation: proposal state lives in the
  controller, not the run-event stream. Payloads are authorized for that
  principal only; no cross-principal or payload-free-audit violations.
  Raw secrets/credentials never appear. Every frame flushes per event;
  the stream closes after a terminal event (the client reconnects/replays
  rather than holding an open stream on a finished run).
- **Never conflate with MCP resumption:** MCP protocol `2026-07-28` has
  **no `Last-Event-ID` stream resumption** — MCP streams have no replayable
  history, so the MCP client re-subscribes/re-lists after disconnect. This
  §4.2 replay contract applies only to the Recuerdos app run-event SSE.

## 5. OpenAPI and client generation

- `server/internal/api/openapi.yaml` is the source of truth, embedded in
  the binary and served at `GET /api/v1/openapi.yaml` (*Implemented*).
- Every milestone that changes HTTP surface updates the YAML in the same
  commit and adds handler tests against it. **TypeScript types/client
  are *Proposed* to be generated** from this file (tool choice at
  implementation — candidate `openapi-typescript`, not yet a dependency);
  until then the web app hand-writes types mirroring the YAML (`web/src/api.ts`
  today) and reviewers diff them manually. Generated code, when adopted,
  is committed and regenerated in CI (TESTING_STRATEGY).
- Contract tests (proposed): validate live responses against the YAML in
  the Go test suite (no new heavy dependency without an ADR).

## 6. Explicit non-claims

No app invalidation stream (§4.1), no budgets/splits/tags/attachments/
export endpoint, and no generated client exists today. **Personal AI
Harness: the M1a–M1c routes exist** (conversations/messages/runs/cancel/
run-event-SSE + the M1c proposal routes — §3.7 *Implemented*; M2 adds no
route — `find_similar_exercises` joins the §3.7 tool catalog); the M3
memory CRUD routes, the M4 skills route, the warnings-ack route and the
evidence TOOL surface (`evidence.search`/`evidence.get`) are registered
(§3.7 *Implemented*); the M5 transcript-search tool (`conversation.search`
— the 26-tool catalog) is registered (§3.7 *Implemented*; tool-only, no
HTTP route); the M6 MCP-admin routes (owner-only allowlist CRUD) are
registered (§3.7 *Implemented*; ADR 0027 D4, the owner's M6 decision
2026-12-30 — runtime config, write-only credential); the M7
answer-review route (`POST /ai/runs/{id}/review` — the explicit
background-review door, 202 queued / 200 replay) is registered
(§3.7 *Implemented*). ADR 0032's lifecycle slice is registered too
(the `?status=` list filter, `PATCH` rename/archive, the snapshot
reload read, the SSE `?after=` initial resume, the auto-title and the
orphan recovery — §3.7/§4.2 *Implemented*); its compaction-checkpoint
plane and provider accounting are INTERNAL — no compaction, summary or
accounting HTTP route is registered, no route serves the summaries, and
the budget plane rides env-var configuration only.
MCP is client-only (Recuerdos is not exposed as an MCP server), and no
vector/embedding endpoint exists. *M8 verification:* router
registration and OpenAPI agree — no export/SSE/attachment/AI route is
registered, and none was added as a placeholder; each must reuse the
ADR 0010 authorized projections and ship dedicated two-principal
privacy tests before it may be enabled (SECURITY §8/§11). (Auth/household endpoints are
implemented in M6 — §2; the finance core is implemented in M7 — §2.
M9 (ADR 0011): transaction create/update/void and transfer creation
are registered with the principal-scoped offline outbox with durable
idempotent replay; account/category/payee administration remains
online-only. SSE remains unimplemented.)
The `/api/v1/poc/notes` routes are a
demonstrator and must not be treated as a product API precedent beyond
the idempotency semantics that §1.5 generalizes; they are refused in
production configuration and grant no identity.
