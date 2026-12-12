# Integrations — GMVoice and future services

- **Status:** contract *Proposed*; **no integration is implemented**.
  GMVoice is an **independent application with its own repository/API**.
  This document defines how Recuerdos will consume it — and what must be
  inspected before any code is written. **M10.0 discovery (2026-12-12)
  inspected GMVoice `main` and a Speediance reference project; outcome
  in §7 below and [docs/training-domain-discovery.md](docs/training-domain-discovery.md):
  no GMVoice history contract exists today, and the verified requirement
  is now a native Recuerdos Training domain fed by the smallest possible
  acquisition path — not a general GMVoice integration.**
- **No endpoints, fields, or behaviours of GMVoice are asserted here.**
  At integration-kickoff the implementer must inspect the current
  GMVoice repository/API (its OpenAPI spec if one exists, its auth model,
  its versioning) and record findings in an ADR amendment. Inventing
  endpoint names here would fabricate a contract.

## 1. Boundary rules (non-negotiable)

1. **Versioned API only.** Recuerdos consumes a documented, versioned
   HTTP API (OpenAPI-described where GMVoice provides one). **Never** a
   shared database, a shared SQLite file, an internal Go/TS package, or
   GMVoice's private storage format.
2. **Independent deployability.** GMVoice can be absent, down, or
   upgraded without breaking Recuerdos finance/health-manual flows.
   Integration sync is asynchronous and degradable.
3. **Recuerdos owns its normalized copy.** Ingested workouts land as
   Recuerdos-domain records (DOMAIN_MODEL §5.1) with provenance; the
   external system remains authoritative for its own records.

## 2. Identity mapping

- Each ingested record carries `(external_system='gmvoice', external_id)`
  — unique per system; duplicates are the same record (idempotent upsert).
- **User-profile mapping:** a GMVoice user maps to exactly one Recuerdos
  user, bound by an explicit, owner-confirmed link (mechanism *Unresolved*
  until the GMVoice auth model is inspected: config mapping, OAuth/OIDC
  subject match, or GMVoice-issued token — U-21). Unmapped external users'
  records are quarantined (stored raw-with-provenance or rejected per
  kickoff decision), never silently attributed to a household member.
- Credentials/tokens for GMVoice live **server-side only** (config/secrets,
  DEPLOYMENT_AND_OPERATIONS), scoped to the minimum GMVoice permissions;
  never in browser storage, never in logs.

## 3. Sync model

| Aspect | Contract |
|---|---|
| Incremental cursors | Per `(external_system, mapped_user, entity_type)` cursor (timestamp + opaque page token as GMVoice requires). Cursor advances only after a batch is durably committed locally. |
| Idempotent imports | Upsert keyed by `(external_system, external_id)`; replays are no-ops or field-identical updates. Import jobs are restartable. |
| Updates | External `updated_at`/revision (or ETag if offered) drives change detection; newer external wins for integration-owned fields (DOMAIN_MODEL I-10). |
| Deletions / tombstones | External deletions arrive as explicit tombstones or absence-on-full-reconcile (per inspected API); locally they become tombstones (`deleted_at`) with provenance — never hard deletes during sync. Deletion authority: external delete ⇒ local tombstone; local manual delete of an integration record is flagged and either rejected or recorded as an override per kickoff decision (U-22). |
| Initial sync | Backfill with pagination + rate limits; progress + resumability; no unbounded bulk fetch. |
| Scheduling | Server-side periodic/manual sync (exact cadence is config, unspecified here); failures retry with backoff and surface status, never block manual entry. |

## 4. Data normalization rules

- **Timezones:** instants stored UTC; local-day attribution uses the
  *record's* timezone if GMVoice provides one (recorded as provenance),
  else the mapped user's household timezone — the choice is recorded per
  record, never guessed silently at display time. Workout start/end are
  instants; durations are seconds (integer).
- **Units:** distances/durations/energies convert to Recuerdos canonical
  units at ingestion (proposed: metres, seconds, kilocalories — confirmed
  against GMVoice's actual units at kickoff); original value+unit retained
  in provenance fields alongside the canonical value (same pattern as
  health, DOMAIN_MODEL §5.2).
- **Provenance:** every ingested record keeps `source = integration`,
  `source_ref = gmvoice:<external_id>`, ingestion timestamp, and the sync
  cursor that produced it (DATA_GOVERNANCE).
- **Visibility:** ingested workouts/health are private to the mapped user
  by default (DOMAIN_MODEL §5); sync never widens visibility, and a
  mapping change (records moving between users) requires explicit
  re-attribution with audit, never silent reassignment.

## 5. Failure and compatibility behaviour

- Retry transient failures (network, 408/429/5xx) with exponential
  backoff + jitter; permanent failures (4xx auth/validation) park the
  sync job in a visible failed state with a generic, credential-free
  error. Partial batches commit or roll back atomically per batch.
- **Version compatibility:** the adapter pins the GMVoice API version it
  was built against (from inspection); unknown-version responses fail
  closed (no ingestion) rather than guessing fields. Upgrades of either
  side are validated by contract tests against recorded fixtures
  (TESTING_STRATEGY) before deployment.
- Clock skew: cursors use server/external timestamps defensively
  (overlap window re-fetch + idempotent upsert) so skew never loses or
  duplicates records.

## 6. Future integrations (same rules)

Any future external service (health-device export, bank statement import,
…) adopts §§1–5 unchanged: versioned API, external IDs, cursors,
tombstones, provenance, server-side credentials, independent operation.
File-format imports (CSV/statements) are *manual-case* integrations: they
still require provenance, idempotency keys per file/row, and a preview/
confirm step (see DATA_GOVERNANCE import provenance) — detailed formats
are *Unresolved* (U-23) and out of scope until a milestone opens them.

## 7. M10.0 discovery outcome (2026-12-12) — verified facts vs. proposed adapter

Full evidence: [docs/training-domain-discovery.md](docs/training-domain-discovery.md).
This section distinguishes what was **verified** from what is merely
**proposed**; nothing here asserts that a contract exists.

**Verified (code/fixtures read; no live call made):**

- GMVoice (`main` @ `0f23661`) already fetches Speediance history and
  session detail *live* for its Coach (`AthleteSnapshot`:
  `userTrainingDataRecord` 2020-01-01→today; `SessionDetail`: four
  detail routes), but exposes **no usable history API**: the one
  candidate route, `GET /api/ai/data/sessions`, is a stub returning
  `[]`; the `training_sessions`/`session_extras`/`cache_sync` tables
  are migrated but dormant in Go; the Go parser drops target reps,
  level, rest, scores/PR flags, exercise group IDs, cardio, catalogue,
  and all per-rep telemetry that the upstream payloads carry. Its
  retired Python service had a durable training cache with a
  tail-window sync — the design §6 of the discovery adopts.
- GMVoice's Go login always sends `App_type: SOFTWARE` (the phone-app
  session slot) even though its stored client type says `bike`; its
  retired Python logged in on the free `BIKE` slot. Whether the Go
  login displaces the official app is **unverified live (V2)** and
  blocks relying on GMVoice re-login — see discovery §3.1.
- The upstream history feed is a date-range list with no evidenced
  pagination/cursor/`updated_at`; detail loads are parser-derived
  (side-array rules), units are the account's verbatim kg/lb, the
  catalogue is version-gated (silent omission below gate), and
  deleted-template sessions permanently refuse detail. No vendor
  history export was found.
- GMVoice has human cookie auth + a shared WS gateway token only —
  **no scoped service credential** for server-to-server reads.

**Proposed (not agreed, not built):** one of two acquisition adapters
(U-29, owner decision): (A) a narrow, versioned, read-only GMVoice
history API (date-windowed list + detail + catalogue) behind a scoped
service credential, reviving GMVoice's cache design; or (B) an
independent Recuerdos-side Speediance connector implementing the same
sync contract. Either way Recuerdos owns its normalized private
training copy, syncs with bounded windows + rolling overlap +
idempotent upsert + window-bounded tombstones, maps users only by
explicit owner-confirmed link (U-21 refined), and remains fully usable
with the source down. **No endpoint names are asserted** — the
contract shapes in discovery §6.2 are obligations to negotiate, not an
existing API. An ADR opens only after U-29 and live-account checks
V1/V2 (discovery §10) land.

## 8. Kickoff checklist for the GMVoice milestone (Milestone 8)

Inspect GMVoice repo/API → record base URL/versioning/auth → entity list
(workouts first) → external ID + updated_at semantics → deletion semantics
→ pagination/cursor mechanism → rate limits → timezone/unit fields →
map PII/credential handling. Only then amend this document with the
verified contract and open the adapter milestone. ROADMAP Milestone 8
exit criteria assume this checklist is completed and cited. *M10.0
(2026-12-12): this inspection is done for the training-history slice
only — see §7 and the discovery report; the checklist remains the gate
for any broader adapter.*
