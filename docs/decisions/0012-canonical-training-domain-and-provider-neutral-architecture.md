# ADR 0012 — Training domain: Recuerdos system of record and provider-neutral architecture

## Status

Accepted — D1–D4 and D6–D8 (Recuerdos-domain principles). Proposed and
conditional — D5 (GMVoice transport): a candidate acquisition path only,
gated on U-29, live-account checks V1/V2/V11, and GMVoice maintainer
approval as its own milestone (discovery §5.1 conditions 1–3). D5 creates
**no commitment** to build or adopt Option A; if its conditions fail,
Option B (an independent Recuerdos-side connector) stands without
revisiting D1–D4. Review trigger: the first of the V2 result, a GMVoice
refusal, or the owner's U-29 decision.

This ADR amends the gate recorded in
[training-domain-discovery.md](../training-domain-discovery.md) §§1/12,
[INTEGRATIONS.md](../../INTEGRATIONS.md) §7, and
[SPECIFICATION_REVIEW.md](../SPECIFICATION_REVIEW.md) §3e ("no ADR until
U-29 + V1/V2 land"). The amendment is narrow: the ownership,
provider-neutrality, privacy and sync principles are decidable without
the transport (discovery §5.2: Option B changes only the transport, not
the normalization contract), so they are Accepted now. Everything that
depends on the transport, the owner's real account, or GMVoice's
cooperation stays Proposed/Unresolved below. **Speediance authentication
is not validated by this ADR**; the GMVoice login-slot question (discovery
§3.1, V2) remains unverified on a live account.

Normative companions: [SECURITY_AND_PRIVACY.md](../../SECURITY_AND_PRIVACY.md)
(wins on any access conflict), [DOMAIN_MODEL.md](../../DOMAIN_MODEL.md)
§5.1 (training entities/invariants, as rewritten by this ADR),
[DATA_GOVERNANCE.md](../../DATA_GOVERNANCE.md) (provenance/retention),
[INTEGRATIONS.md](../../INTEGRATIONS.md) (acquisition contract),
[OFFLINE_AND_SYNC.md](../../OFFLINE_AND_SYNC.md) §12 (training offline
posture). This ADR narrows, for training records only:
INTEGRATIONS §1.3/§3 ("external remains authoritative / newer external
wins") and DOMAIN_MODEL §5.1's pre-discovery sketch + invariant I-10.
It does not amend ADR 0007/0010 (finance privacy/projection) or
ADR 0011 (finance offline workflows).

## Context

M10.0 discovery (2026-12-12) established, from code and recorded
fixtures only — **no live Speediance call was made** — that: GMVoice
`main` live-fetches Speediance history/detail for its own Coach but
exposes no usable history API (`/api/ai/data/sessions` is a stub; its
training-cache tables are dormant; its Go parser drops target reps,
level, rest, scores/PR flags, catalogue and per-rep telemetry); the
upstream history feed is a date-range list with no evidenced
pagination, cursor, or per-session `updated_at`; detail loads are
parser-derived (side-array rules), units are the account's verbatim
kg/lb, the exercise catalogue is version-gated (silent omission below
the gate), and deleted-template sessions permanently refuse detail.
Full evidence: discovery §§3–4. The discovery proposed a native
Recuerdos Training domain (its §§6–9) fed by one of two acquisition
options, and deferred opening an ADR until U-29/V1/V2. M10.0.2 now
establishes the transport-independent architecture formally, while
keeping the transport itself conditional.

## Decisions

### D1. Field-level authority: Recuerdos is the system of record for its domain records

"Canonical" is defined field by field, never as a blanket claim over
upstream facts Recuerdos cannot observe:

| Field class | Authority | Wins on conflict |
|---|---|---|
| Reported upstream fields (existence, title, times as reported, reps, loads as reported, scores/PR flags, `totalCapacity`) | External source (Speediance; GMVoice under Option A is transport/cache, not origin) | External, only on covered-window hash evidence (D4); never overwritten by local edits (D7) |
| Normalized + parser-derived fields (canonical load + rule, kind interpretation, derived UTC instants, skipped/complete flags) | Recuerdos, once, versioned (`derivation_version`) | Recuerdos derivation; recomputable, never presented as reported |
| Calculated values (volume trends, Recuerdos PRs, muscle attribution, streaks) | Recuerdos, recomputed | Never stored as observations |
| User feedback | The owning Recuerdos user | User; sync never writes these rows (D7) |
| Lifecycle (tombstones, local override, detail disposition) | Recuerdos | Per D4 precedence |
| Access/visibility | Recuerdos server (SECURITY §3) | Principal-scoped SQL only |

Recuerdos-as-system-of-record does **not** widen any principal's
rights: "canonical" never means household or operator ownership
(DATA_GOVERNANCE §1 — users own their private data; the operator is
custodian; the household-owner role grants no training access,
SECURITY §§3.1/9). Previously imported history remains fully usable
when any provider is unavailable, authentication fails, an API changes,
equipment changes, or a source is disconnected/removed (D4/D6).

### D2. Provider-neutral internal model; origin is not the transport

Provider-neutrality is scoped precisely: the internal domain schema and
API do not expose provider IDs as primary keys and do not bake a
transport name into table/column names. It does **not** create a plugin
framework, an ingestion service, a provider registry, or a generic
cursor engine (see Alternatives). One internal server-side transport
port (list-window / get-detail / catalogue / sync-status operations)
with static implementations is the whole abstraction; manual entry and
a future verified file import are additional *sources* at that boundary,
not plugins. A separate ingestion service remains rejected (discovery
§5.3).

Canonical entities (DOMAIN_MODEL §5.1): `WorkoutSession` →
`WorkoutExercise` (occurrence, never merged at storage) → `WorkoutSet`
(kind-gated), with session-level `UserFeedback`, an
`IntegrationMapping`, per-mapping sync state, and a purpose-limited
source-payload archive (D7). Per-rep telemetry, standalone cardio/HR
summary entities, a synced exercise-catalogue entity, and
per-exercise feedback are **deferred shapes**, not v1 entities (D7);
their conceptual vocabulary is fixed in DOMAIN_MODEL §5.1 so later
milestones do not reinvent it.

Source identity (supersedes INTEGRATIONS §2's `gmvoice` keying):

- `origin_system` = the system that authored the record
  (`speediance` for this domain). `via` = acquisition path that
  delivered a given fetch (`gmvoice_api | direct_speediance |
  file_import | manual_entry`), provenance only — **never part of
  identity**, so an A↔B switch re-keys nothing.
- External IDs are stored as **TEXT verbatim** (never coerced through a
  numeric type). The session natural key is scoped
  `(household_id, source_account_id, origin_system, external_id)`;
  upsert preserves the local UUID (feedback FKs depend on it, D7).
  External IDs are never assumed globally unique across accounts.
- No `visibility` column exists for training in v1: ownership is the
  persisted `owner_user_id` on the session, derived server-side
  (SECURITY §3). There is no shared-workout scope in v1.
- No permanently-NULL `external_updated_at` column is created to
  "document absence." For Speediance, external update timestamps are
  unsupported upstream (discovery §4.1); change detection is
  list/detail payload hashes (D4). I-10 is amended accordingly.

Measurement semantics are kind-gated and labelled by class —
provider-reported observation, provider-reported assertion (vendor
scalars/flags, algorithm unknown), normalized, derived, calculated,
subjective feedback, AI interpretation (DOMAIN_MODEL §5.1 taxonomy).
Original values + units are retained beside canonical ones; a load's
comparability bucket is `(quantity, canonical unit, derivation rule
incl. bilateral aggregation, origin device class)` — aggregates mix
only within a bucket or label/exclude, because equal "kg" from
different methods/providers is not thereby comparable.

### D3. Privacy, identity mapping, and source credentials

- Training data is **private to the mapped Recuerdos user** — not
  household-shared, in v1 without exception. Every path (list, detail,
  search, aggregates, export, sync status, AI tools) scopes
  `owner_user_id = principal` in SQL, chained through every training
  table with household+owner agreement (ADR 0010 D3 pattern); hidden
  IDs are byte-identical to missing IDs (SECURITY §3).
- **Mapping requires subject confirmation.** The link between a
  Recuerdos user and an external account is created only by an explicit
  act confirmed by the data subject (the Recuerdos user whose external
  account is linked), with GMVoice-side proof under Option A — the
  household owner may enable the feature and manage membership, but
  can never confirm a mapping *for another member* or gain visibility
  through administration (SECURITY §3.1; DATA_GOVERNANCE §§1/6).
  Mechanism remains U-21 (refined); the principle is settled and blocks
  Option A acceptance until subject-side proof exists.
- **No inference, ever.** Attribution derives only from the
  server-side mapping bound to the credential — never from email,
  display name, login name, or any payload field. Unmapped or
  mapping-mismatched records are **rejected at ingestion** (nothing
  stored, no quarantine copy of a third party's data).
- Unmap/disconnect stops future sync and revokes the source credential
  at the source; imported rows stay with their owner. Re-attribution is
  never a silent upsert: default is export + re-import under the new
  owner with both subjects' confirmation where accounts differ.
  Remapping one user to a different external account requires an
  explicit retain-segment vs tombstone-segment choice — never an
  invisible merge.
- Membership revocation or user disablement stops that user's sync,
  disables the mapping, and revokes/deletes the source credential as
  part of the audited lifecycle (SECURITY §5; end-state U-4). Training
  rows of a revoked user are API-inaccessible to everyone, exactly like
  private finance records.
- Credentials (requirement level; mechanism U-30):
  - *Option A:* one revocable, read-only service credential **per
    mapping**, enforced by GMVoice to exactly that one GMVoice user
    (a per-installation/"mapped set" token is rejected — it widens
    blast radius on theft or misconfiguration). High-entropy,
    shown once, GMVoice stores only its SHA-256 digest, constant-time
    compare; human cookies and the WS gateway token are never reused.
    Recuerdos holds the plaintext only in server-side secret storage
    outside SQLite (inside the backup confidentiality boundary if
    backed up); never in browser storage, logs, audit rows, responses,
    exports, or collections. Rotation revokes the old token (no grace
    by default). Auth failure parks sync with a generic error — never
    a fallback credential, never silent re-login. Transport security
    (HTTPS vs documented private-network assumption) is recorded at
    implementation (U-30).
  - *Option B:* Recuerdos must present a reversible Speediance secret,
    so hashing-at-rest is not a control and must never be claimed as
    one: per-user secret storage outside the DB (`0600`-equivalent file
    or encryption with a key outside the DB/backup), entered only by
    the data subject in their own session, audited payload-free.
    Bike-slot login discipline and no auto-relogin on displacement are
    security requirements (discovery §3.1/§4.8; threat T-20 in
    SECURITY_AND_PRIVACY).

### D4. Synchronization principles (transport-independent)

The upstream is weak (date-range feed, no cursor/`updated_at`, detail
loss possible), so sync is window- and hash-based, never cursor-based:

- **Covered windows are Recuerdos' record**, stored as merged intervals
  per mapping, recorded only after a window was fully listed **and**
  its session upserts committed. A transport's `coveredWindow` echo is
  an attestation, not the authority. Coverage is never removed by a
  partial fetch; a suspect/truncated listing counts as uncovered.
  Tombstone membership tests use the source-reported local date
  (verbatim), never a derived-UTC date.
- **Idempotency:** natural-key upsert (D2) with separately hashed list
  row and detail payload. Field-identical replay is a no-op (no
  `revision` bump); a hash change updates reported fields and flags
  detail for verification refetch. Sync imports do not shoehorn into
  the client-mutation idempotency table (API_CONTRACT §1.5 governs
  client mutations; D6 if/when feedback goes offline).
- **Backfill:** bounded by an explicit owner/config choice, chunked by
  month, resumable from covered intervals + per-session detail
  disposition (persisted state, never an in-memory cursor).
  **Tail:** rolling `[today − 7d .. today]` by feed-date strings (the
  7-day overlap is a heuristic, not a guarantee — stated honestly),
  plus a periodic broader reconcile; ≥60 s spacing per mapping;
  concurrency-1 per mapping via a persisted sync-run lease; manual
  refresh coalesces with a running sync. Detail-fetch priority keeps
  recent sessions ahead of backfill backlog.
- **Atomicity unit is one session** (session + occurrences + sets +
  extensions in one transaction), not one batch. List coverage and
  detail completeness are separate progress axes: a covered window may
  contain `pending`/`unreadable` details without blocking coverage.
- **Detail dispositions** (session-level enum, not per-field enums):
  `pending | stored | unreadable | summary_only_manual | failed`.
  "Template deleted" settles `unreadable` permanently: the session
  still counts as trained, contributes no exercises/volume/PRs, and is
  never refetched in a loop. `unreadable ≠ empty ≠ not-yet-synced` in UI.
- **Deletions, four distinct kinds, precedence
  `local_override > source_deleted > active`:**
  `source_deleted` = absence inside a fully covered window (tombstone,
  retained, auto-resurrects audited if listed again — self-healing
  against truncation artifacts); `local_override` = owner tombstones an
  imported session in Recuerdos (sync updates hashes/`last_seen_at` but
  never resurrects; explicit owner restore only — semantics Accepted
  here, confirmation UX stays U-22); `user_deleted` = owner deletes a
  Recuerdos-manual record; `unreadable` is a detail disposition, not a
  deletion. Zero tombstones may be generated from an incomplete
  listing. Source disconnection/deletion never deletes canonical
  history (D1); hard purge is operator-run and audited, never a sync
  side effect.
- **Failures** map at the adapter boundary to a closed generic taxonomy
  (transient/throttle → backoff; auth/unknown-major → parked visible;
  permanent-detail → settled; over-size/invalid raw → normalized stored
  with `raw_omitted_reason`). Raw upstream codes/messages never reach
  storage or UI beyond their generic class. Unknown contract **major**
  fails closed (ingest nothing); additive minor fields are tolerated.
- **Derivation ownership:** canonical derivation rules (load, kind
  mapping, skipped/complete) live **once, versioned, in Recuerdos**
  (`derivation_version`, a single integer bumped when any Recuerdos-side
  derivation affecting stored/displayed values changes; `load_rule` and
  transport `contract_version`/catalogue snapshot IDs are recorded
  separately as provenance, never conflated). Provider-computed values
  arrive labelled provider-reported with their own version and never
  silently become canonical. Re-derivation touches derived fields only
  and must never bump `revision` for a no-op replay.

### D5. CONDITIONAL: GMVoice Option A is the preferred candidate transport

Option A (a narrow, versioned, read-only GMVoice history API behind a
per-mapping credential, discovery §§5.1/6.2) remains preferred
**conditionally**, because credential/session custody is the scarce,
risky resource and GMVoice already holds it. It is not built, not
committed to, and not usable today (stub endpoint, dropped parser
fields, dormant cache, no service credential, §3.1 login-slot defect).
Conditions, all required: (1) GMVoice maintainer approval as its own
small milestone; (2) V2 confirms GMVoice (re)login does not displace
the official app; (3) the API is additive/versioned with fail-closed
unknown-major handling. Endpoint names are not asserted anywhere in
this ADR — inventing them would fabricate a contract (INTEGRATIONS).
If any condition fails, Option B stands pre-designed (discovery §5.2)
with identical normalization/sync semantics; Recuerdos never reads
GMVoice's database/files, and never depends on GMVoice's gateway, WS
control path, Android path, templates, or Coach.

### D6. Offline posture for Training v1 (staged; finance outbox not reused unchanged)

ADR 0011 is finance-specific (mutation names, registry key, finance
idempotency fingerprints, logout queue counting). Training reuses its
**patterns** (principal-scoped namespaces, bounded working sets,
truthful states, stable names), never its code or names unchanged:

- **Reads:** principal-scoped persisted collections of **session
  summaries** (bounded working set; sizing is a new U-item, U-36 — the
  finance "200" does not transfer) rendered offline with honest
  stale labelling. Session **detail is fetched on demand** (online) in
  v1; overview aggregates offline are the last successful **server**
  values labelled stale, never computed from the cached subset
  (ADR 0011 D5 rule). A future denormalized-nested collection choice is
  U-36's, made with payload-size evidence.
- **Feedback writes are online-only in v1** — the staging ADR 0009 D7
  used for finance M7. Offline feedback, if a later milestone justifies
  it, gets its own amendment: new stable mutation-function names and
  registry key (renames orphan outbox entries), its own idempotency
  operations and retention decision, logout-with-pending counting
  **both** queues, and the full AGENTS §8 offline test list. Until
  then, no training mutation is registered with any outbox, and the UI
  must not imply offline durability for feedback or manual entry.
- **Manual workout creation is excluded from Training v1.** Source
  "manual" sessions (Speediance type-10) are imported summary-only
  records. The model supports Recuerdos-manual records conceptually
  (distinct provenance, D2), but building nested offline creation
  (client UUID trees, revisions, conflicts) is a future milestone, not
  smuggled into this one.
- New training collection/namespace names are pinned from day one
  (`recuerdos-training-…` via the existing scoped-name machinery,
  incl. the ≤56-char OPFS limit, OFFLINE_AND_SYNC §10). A
  `derivation_version` bump is a defined resync trigger for persisted
  derived values, or stale loads would display as current. The
  finance-specific iPhone runbook remains **NOT RUN** (ADR 0011 D10);
  no training offline claim exceeds that evidence.

### D7. Reported/derived/calculated separation, payload retention, corrections

- **Reported fields are immutable** once imported under a derivation
  version; re-derivation replaces derived fields only. Training v1 is
  **read-mostly**: no editing of imported reported/derived fields. The
  only user writes over imported sessions are feedback rows and the
  local tombstone/restore (D4). A future correction feature, if ever
  built (U-35), must be an **overlay** rendered above reported values
  with a "source changed since correction" flag — never an `UPDATE` to
  reported columns. The storage rule is Accepted now; the feature is not.
- **Feedback survival:** sync never writes feedback tables. Detail
  replacement reuses session/exercise local IDs whose occurrence
  fingerprint matches; per-exercise feedback (deferred in v1) would
  detach with a denormalized snapshot on mismatch — never fuzzy
  reattach by name. Session feedback survives because upsert preserves
  the session UUID (D2). Absent feedback is a normal state, never a
  neutral zero; device-reported `rpe` is never merged with felt effort.
- **Missing data** is represented by NULL + canonical kind + session
  detail disposition (plus vendor-sentinel normalization, e.g.
  `maxHeartRate: 0` → missing): `missing ≠ unsupported ≠ 0 ≠ unreadable`
  in display, without per-field disposition enums.
- **Source-payload archive (bounded, purpose-limited):** the verbatim
  list row and detail payload **as received through the versioned
  contract** are retained server-side solely for (a) re-derivation
  without refetch and (b) hash change detection. This is an archive,
  not a queryable document store: canonical queries, AI tools, exports,
  logs, SSE and search never read it; exports carry normalized fields +
  provenance + hashes/versions, never raw payloads, credentials, or
  external account refs. It is labelled adapter-verbatim (under Option
  A it is one hop from Speediance — never mislabelled upstream-verbatim).
  Excluded-from-Training rows (phone-health imports, U-33) are excluded
  **before** storage. Integrity: stored SHA-256 verified before any
  re-derivation; mismatch quarantines. Unknown contract major ingests
  nothing (D4). Retention follows the parent session's lifecycle
  (tombstoned sessions keep their archive; erasure cascades to it,
  backup-rotation caveat applies, DATA_GOVERNANCE §5); exact scope/
  size-cap/retention detail is U-34 and blocks schema freeze, as does
  the telemetry-in-raw decision (U-32 split). Per-rep telemetry series
  are ragged independent arrays — never index-zipped into rep rows —
  stored from v1.1 (U-32); v1 shows telemetry as absent, honestly.
- **Catalogue:** the concept is defined now (system reference snapshot
  keyed `(origin_system, origin_group_key)`; generic library entries
  carry no private data, but snapshot provenance — fetched-at,
  version-code-used, account unit/region/device class — and every
  usage join are owner-scoped private data). Training v1 does **not**
  sync a standalone catalogue entity: occurrences carry reported name/
  body-part (and, when available, reported muscle names) as
  reported-at-import fields, and the muscle-distribution panel states
  "unavailable — catalogue incomplete" until a catalogue milestone
  (U-37, gated on V8) decides ownership/snapshot supersession.
  Absence from a snapshot is never deletion (version gating).
- Canonical load representation (integer canonical mass, original +
  unit retained, converted exactly once at ingestion) is Accepted as a
  **requirement**; milli-units vs decimal string stays U-31, blocked on
  V1 (account unit) and V5/V6. Reported totals whose units are
  unverified (calorie, V10) are displayed as reported, labelled —
  never silently canonicalized.

### D8. Future AI: deterministic, owner-scoped training tools (Proposed; gated)

No AI is implemented by this ADR. When the AI milestone (Roadmap 9,
gated on U-20) arrives, training tools are read-only, deterministic,
and **principal-derived — a user is never a tool argument**
(superseding AI_ARCHITECTURE §5's example signatures for training):
`list_workouts`, `get_workout`, `exercise_progression` (incl.
Recuerdos-calculated personal records, labelled apart from
device-reported PR flags), `weekly_summary`, `muscle_distribution`
(catalogue-gated, D7), `compare_periods`, `get_feedback`. Every tool
output carries completeness metadata — sync snapshot time, covered
range, unreadable-session count, `derivation_version`, catalogue
snapshot when used — or quantitative claims are defects
(AI_ARCHITECTURE §1.5). Consent scopes for training are distinct
(summaries / session detail / feedback effort / feedback notes);
free-text notes are excluded from external-provider egress by default.
Saved insights inherit cited-scope visibility and must record the
derivation/sync snapshot so derivation changes invalidate them.

## Alternatives considered

- **Blanket Recuerdos-authoritative over upstream facts:** rejected —
  Recuerdos cannot observe truth it did not originate (no upstream
  `updated_at`, inferred deletions); the field-level matrix (D1) is the
  honest form.
- **Blanket external-authoritative mirror (pre-M10.0 INTEGRATIONS
  §1.3/I-10 as written):** rejected for training — it loses Recuerdos'
  ownership of derivations, lifecycle, feedback and access policy, and
  its "newer wins" has no signal to compare on this feed.
- **Separate ingestion service/process (Option C):** rejected —
  unjustified for one household/one device (discovery §5.3); restated
  here so provider-neutrality is never read as a service boundary.
- **Generic plugin/provider framework:** rejected — exactly one
  candidate transport pair exists; one internal port suffices (D2).
- **Manual/export-only acquisition (Option D) as primary:** rejected —
  no verified vendor history export exists (discovery §4.9); manual
  entry remains a fallback and the feedback journal.

## Non-decisions / unresolved

| Item | State after this ADR |
|---|---|
| U-29 transport A vs B | **Open** — D5 conditional; blocks implementation, not these principles |
| U-30 credential + contract shape (per-mapping requirement Accepted; mechanism, rotation/expiry, transport security open) | Open, V11-gated |
| U-21 mapping mechanism (subject-confirmation principle Accepted; pairing/token-issuance shape open) | Open (refined) |
| U-22 local-override semantics Accepted (D4); confirmation/restore UX open | Narrowed |
| U-31 canonical load representation | Open, blocked on V1/V5/V6 |
| U-32 telemetry persistence (v1 deferral Accepted; stored-series timing + raw-series retention open) | Open |
| U-33 phone-health exclusion + type-10 inclusion Accepted for v1; future activity-kind/manual-entry design open | Narrowed |
| U-34 payload-archive scope/cap/retention detail | **New**, blocks schema freeze |
| U-35 correction-overlay feature (storage rule Accepted in D7) | **New** (feature only) |
| U-36 training offline working-set sizing / detail-on-demand vs nested | **New**, blocks Training v1 UI milestone |
| U-37 catalogue sync ownership + snapshot supersession | **New**, gated on V8 |
| U-4 revoked-user end-state, U-8 per-user timezone, U-10/V10 units, U-20 AI provider | Unchanged, still open |
| V1–V12 (discovery §10) | All still open; V1/V2/V11 gate D5/U-31; none upgraded by this ADR — no live call was made |

Day/week attribution uses the per-record recorded timezone (verbatim
local start + recorded assumption; derived UTC nullable until known);
household timezone is fallback only. This narrows the ambiguity among
DOMAIN_MODEL §1.3, DATA_GOVERNANCE §3 and discovery §7.2 for training;
U-8 (per-user override) stays open.

## Consequences

- Documentation amended in the same milestone series: DOMAIN_MODEL
  §5.1/§6/§7, DATA_GOVERNANCE, INTEGRATIONS §§1–8, SECURITY_AND_PRIVACY
  (threats T-13…T-20, matrix), AI_ARCHITECTURE, OFFLINE_AND_SYNC §12,
  ROADMAP Milestone 8, PRODUCT/ARCHITECTURE consistency lines, and the
  discovery's §14 final-decision addendum. `DECISIONS.md` gains the
  missing ADR 0011 row and this ADR's row.
- Test obligations carried forward (none exist yet — no Training code):
  two-principal differential + hidden≡missing suites as a release
  blocker before any Training endpoint is enabled; tombstone-override
  resurrection test; transport contract fixtures; raw-payload
  containment assertions (SECURITY §11 extension, TESTING_STRATEGY).
- Migration obligations for the future implementing milestone:
  A↔B switch must be a field-identical no-op re-import (D2 keying);
  derivation bumps are atomic per session and labelled in aggregates
  during transition; catalogue supersession (when built) must pin
  snapshot attribution and never delete on absence; unmapping must
  never re-attribute rows silently.
- If D5's conditions fail, nothing in D1–D4/D6–D8 changes: that is the
  point of the split status.
