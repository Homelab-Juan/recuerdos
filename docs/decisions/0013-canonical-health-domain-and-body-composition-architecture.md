# ADR 0013 — Health domain: Recuerdos system of record and provider-neutral body-composition model

> **Forward pointer (2026-01-01):** narrowed by
> [ADR 0033](0033-native-ios-client-and-bearer-session-transport.md)
> (native iOS client is a first-class client, not acquisition-only) and
> extended by
> [ADR 0035](0035-healthkit-activity-sleep-workout-contract.md) (new
> `2.0` health events route for HealthKit activity/sleep/workouts/body
> mass; v1 weigh-in contract unchanged).

## Status

Accepted — D1–D4 and D6–D8 (Recuerdos-domain principles for health
measurements). **M10.1.1 reconciliation (2026-12-12):** the U-38 source
audit of the native iOS app (openScale `master` @ `d20dffa`, read-only)
is complete for the code that exists. It **contradicts** the M10.1
working assumption that composition values are provider-reported: the
scale broadcasts only weight (+ impedance on V20/C0); every composition
number is **calculated locally by the phone app** (`OkOkV2Lib`, a port
of reverse-engineered vendor formulas) from normalized weight,
impedance, and the current profile. D1/D2/D5/D7 below are amended to
that pipeline (per-metric calculation-location/implementation
provenance; backend never recalculates composition). U-38 is therefore
**narrowed, not closed**: schema/API freeze still waits on the
remaining U-items in the Non-decisions table (notably U-39/U-43/U-44/
U-47/U-48 and the owner-operated checks in
[health-domain-discovery.md](../health-domain-discovery.md) §12).
Conditional-Proposed now applies only to the exact registry strings,
integer scales, and validation tables listed there — no field is
frozen on an assumed protocol fact. **M10.1.2 freeze resolution
(2026-12-13):** [ADR 0014](0014-health-schema-freeze-resolution.md)
records the reconciled registry/validation/wire/device/API tables as
Conditional-Proposed and gives the five-layer verdicts (canonical
event schema + API contract FROZEN; metric registry CONDITIONAL;
database representation + native iOS payload NOT FROZEN). D1–D8 above
are unchanged; U-38 remains narrowed, not closed.

This ADR supersedes the pre-discovery health sketch in
[DOMAIN_MODEL.md](../../DOMAIN_MODEL.md) §5.2 (single-row
`HealthMeasurement{…, kind}`), exactly as ADR 0012 superseded the
pre-discovery Training sketch. It does **not** amend ADR 0007/0010
(finance privacy/projection), ADR 0011 (finance offline workflows), or
ADR 0012 (Training) — Health reuses their privacy, provenance and
field-authority *principles* where they transfer, and departs where
they do not (notably D4: no covered-window tombstones).

Normative companions: [SECURITY_AND_PRIVACY.md](../../SECURITY_AND_PRIVACY.md)
(wins on any access conflict),
[DOMAIN_MODEL.md](../../DOMAIN_MODEL.md) §5.2 (health entities/invariants,
new H-series), [DATA_GOVERNANCE.md](../../DATA_GOVERNANCE.md)
(ownership/retention/erasure), [API_CONTRACT.md](../../API_CONTRACT.md)
§3.6 (proposed ingestion/read contract),
[OFFLINE_AND_SYNC.md](../../OFFLINE_AND_SYNC.md) §13 (health offline
posture), [INTEGRATIONS.md](../../INTEGRATIONS.md) §9 (native-app
acquisition rules), [AI_ARCHITECTURE.md](../../AI_ARCHITECTURE.md) §5
(future health tools). Synthesis record:
[health-domain-discovery.md](../health-domain-discovery.md).

## Context

Health is Roadmap Milestone 10, private by default
([PRODUCT.md](../../PRODUCT.md) §4; DOMAIN_MODEL §5.2 sketch; U-10 open).
The first useful health source is a bathroom scale whose readings are
acquired by an **existing native iOS application** over Bluetooth:
weight, body-fat %, water %, muscle %, visceral-fat score, protein %,
bone mass, lean body mass, basal metabolic rate, metabolic age, and
impedance are evidenced as displayed outputs (prompt-supplied evidence
for M10.1). **M10.1.1 audit (source read, no device call):** the app
broadcast-scans OKOK variants C0/V20/V11/VF0 (C0 stability = stable
flag; V20 = final flag; V11/VF0 = every valid frame final); the first
final frame stops the scan and a 5–400 kg gate then decides saving
(no once-per-session latch — a required native fix). The parser
already converts weight to kg `Float` (discarding the frame's raw
unit/divider) and impedance to Ω (`raw/10`, V20/C0 only, `nil`
otherwise); `OkOkV2Lib` then calculates all nine composition outputs
on the phone from weight + impedance + current profile
(age/sex/height-cm). `OkOkMeasurement.id` (persisted UUID) is the
stable client event ID; its `date` is `Date()` at final-frame
processing (no scale timestamp, no timezone stored); the profile is
consumed but never snapshotted per measurement; the C0-embedded MAC
is parsed then discarded, and the C0 company-ID high byte changes per
frame, so no persisted stable device ID exists. Persistence is a
whole-file atomic JSON array with **silent decode-failure → empty
history** (a release blocker: the next save overwrites the original).
Full evidence and V13–V20 verdicts:
[health-domain-discovery.md](../health-domain-discovery.md) §12.
iOS Safari/PWA must never become responsible for Bluetooth discovery,
pairing, connection, or protocol decoding — the native app owns
acquisition; Recuerdos owns the permanent history.

## Decisions

### D1. Field-level authority: Recuerdos is the system of record for health history

"Canonical" is defined field by field, never as a blanket claim over
facts Recuerdos cannot observe:

| Field class | Authority | Wins on conflict |
|---|---|---|
| Direct BLE values (weight, impedance) | The scale broadcast, as normalized by the acquiring client (the current parser converts to kg/Ω `Float` and discards raw unit/divider — see D2 layering) | Frozen as reported by the client, immutable once accepted (D7); never re-converted server-side |
| Client-calculated estimates (body-fat %, water/muscle/protein %, lean/bone mass, BMR) and vendor-formula indexes (visceral-fat Float index, metabolic-age Int index) | The **native client's calculation library** (audited: `OkOkV2Lib` port, reverse-engineered vendor formulas), executed on the phone from normalized weight + impedance + profile snapshot | Frozen client outputs, preserved verbatim; **Recuerdos never recalculates or overwrites them at ingestion**; calculation location + implementation provenance per value (D2). Not provider-reported, never renamed an observation |
| Normalized values (defined unit conversions, recorded-timezone UTC derivation) | Recuerdos, once, versioned (`normalization_version`) | Recuerdos derivation; originals retained beside them |
| Calculated values (trends, means, deltas, BMI-type figures) | Recuerdos, recomputed (`derivation_version`) | Never stored as observations (D2) |
| Profile snapshots (inputs frozen per measurement) | The app-reported inputs at measurement time | Immutable per event (D7) |
| Lifecycle (tombstones, capture disposition), access policy | Recuerdos | Per D3/D4 |

Recuerdos-as-system-of-record does **not** widen any principal's
rights: "canonical" never means household or operator ownership
(DATA_GOVERNANCE §1), and previously ingested history remains fully
usable if the app, the scale, the Bluetooth protocol, the vendor, or
the ingestion path is replaced or disappears (D5). No separate health
database or service is introduced (D5).

### D2. Provider-neutral event model; only weight and impedance are direct measurements

One completed weigh-in is one **`HealthMeasurementEvent`** owning
1…N **`HealthMetricValue`** rows (DOMAIN_MODEL §5.2), plus one
immutable **profile snapshot** row per event (§5.2). Occurrences are
never merged at storage; the atomicity unit is one event (D4).

Provenance dimensions are never conflated (ADR 0012 D2 adapted):

- `origin_system` — provenance of the **acquisition ecosystem** for
  direct values (candidate `okok` for this scale family; exact string
  values are U-40, Conditional-Proposed). Per-value authorship is
  carried by the two independent dimensions below — an event-level
  string must never be read as "the scale/vendor authored every
  number".
- `acquired_via` — the path that delivered the event
  (`native_ios_app`, `manual_entry`, `file_import`, `integration`
  future); provenance only, **never identity**. A transport switch
  re-keys nothing: event identity is the client-generated UUID (D4).
- **Calculation location** (new, independent: `none` for direct BLE
  values, `native_client` for the audited OKOK composition outputs,
  `recuerdos_server` only for read-time calculations, `unknown_legacy`
  for migrated rows) and **calculation implementation** (`calculator_id`
  per value: the producing library/port identified by a Recuerdos
  registry string pinned to observed client builds/golden vectors —
  audited candidate `OkOkV2Lib` iOS port; **no per-measurement version
  exists in the current app and none is invented for legacy rows**, which
  carry `unknown_legacy`, their own comparability bucket). Formula
  provenance chain, documented in source: vendor-app reverse
  engineering → Android `OkOkV2Lib.kt` → iOS Swift port; Android and
  iOS differ (Android computes composition inline only for C0 and
  defers V20; iOS applies the formulas to any impedance-bearing
  variant), so platform × variant is part of method provenance. A
  future client must stamp its own build constant; Recuerdos assigns
  the registry ID — `V2` is a file/type lineage name, not a version.
- `contract_version` (ingestion transport), `decoder_version`
  (native-app decode), `normalization_version`, `derivation_version`
  — kept separate (ADR 0012 D4), and separate again from
  `calculator_id` above: decoder, calculator, and *Recuerdos*
  derivation are three different implementations.
- `source_account_id` — FK to the subject-confirmed binding (D3);
  payload-borne attribution fields are rejected, never honoured.

**Computation pipeline (audited, normative for this source):**
(1) scale-broadcast originals (raw weight int in variant
unit/divider; raw impedance ÷10) — **not preserved by the current
client**; (2) client-normalized direct values (weight kg `Float`,
impedance Ω `Float?`) — the layer the current app can actually
deliver, labelled as such (true BLE-original retention at parse time
is a native prerequisite, D5); (3) client-calculated estimates from
layer 2 + frozen profile snapshot, including clamps, an
age-≤17 zero-suppression for water/visceral/protein, and internal
residuals (lean = weight − fat-mass; bone = residual; protein from
internal muscle/water masses). The server's only normalization is a
representation conversion of the client-reported numbers, applied
once and recorded; it never re-derives an estimate (recomputing from
integer-normalized inputs would not reproduce the client's `Float`
operation order, clamps, or corrected body-age clamp — and legacy
snapshots are missing anyway).

**Value classes** (health adaptation of Training's taxonomy; only the
first class is a direct physical measurement):

1. *Direct observation* — sensor channel acquired over BLE: weight
   (load cell), impedance (raw electrical input). With the current
   client these arrive **client-normalized** (kg/Ω `Float`); the
   layer is recorded per value (pipeline layer 2) rather than
   pretending a verbatim transcription exists.
2. *Client-calculated estimate* — **replaces M10.1's
   "provider-reported estimate"** (which the audit contradicted: the
   provider/scale reports none of these). Every composition output
   of the audited app, computed on the phone by `OkOkV2Lib`:
   body-fat %, water %, muscle %, protein %, bone mass, lean body
   mass, BMR, and the two vendor-formula indexes (visceral-fat,
   metabolic age — a *semantic* sub-kind: an index, not a physical
   quantity; visceral is a clamped `Float` 1–60, metabolic age a
   truncated/clamped `Int` 18–80, published only in 10…99). Internal
   sub-computations (residual lean/bone, protein from internal
   masses) do not change the class: the published value is a frozen
   client output with calculator provenance. Never promoted by
   normalization — a normalized body-fat % is still a client
   estimate, and never renamed a neutral observation or a provider
   assertion.
3. *Normalized* — orthogonal representation layer (defined unit
   conversion, timezone→UTC derivation, kind mapping), original
   (as delivered by the client) retained beside it.
4. *Derived (stored, Recuerdos rule)* — **reserved, unused in v1**;
   v1 stores no derived metric rows.
5. *Calculated* — **Recuerdos** version-defined read-time
   recomputation (trends, deltas, BMI-type figures); never stored
   as observation. (Distinct from class 2, whose calculation already
   happened on the client and *is* the stored reported value.)
6. *Subjective/user-entered* — owner-originated manual values and
   event notes; manual *transcription* of a scale display is class
   1/2 delivered via `manual_entry`, not subjective.
7. *AI interpretation* — `source='ai'` insights (§5.3 of DOMAIN_MODEL);
   never feeds back as a measurement, excluded from aggregates by
   default (DATA_GOVERNANCE §8).

**Units and representation (audited semantics; scales still open).**
Weight canonical **kg** (current client delivers client-normalized kg
`Float`; frame unit/divider exists in V11/C0 frames but is discarded —
retaining it at parse time is a prerequisite for claiming a BLE
original, D5; V20/VF0 frames carry no usable unit field and are
assumed kg by the parser). Impedance **Ω** (`raw/10`, 0.1 Ω steps,
V20/C0 only). Percentages are on a **0–100 scale** (never fractions;
`%`↔fraction conversion remains unsafe). Bone mass and lean body mass
are **kg `Float`** (residual/derived internally, clamped 1–4 kg for
bone). BMR is a `Float` kcal-valued output of the Harris-Benedict
coefficients implemented in `OkOkV2Lib` (the source does not name the
formula; per-day denominator is formula-implied but not
client-labelled — server stores the client-reported `kcal` and does
not invent `/d`). Visceral-fat and metabolic-age are unitless
indexes (canonical unit NULL). The client value as delivered (decimal
serialization of its `Float` result) is retained beside any normalized
value; unknown units remain explicitly unknown — never invented.
Normalized values exist only where a **defined** conversion exists,
applied exactly once at ingestion. Canonical storage is
integer-scaled per metric (the §1.2 currency-exponent analogue;
requirement Accepted) — but the exact scales, `Float`→decimal
formatting, and rounding modes are **not frozen** (U-39): the audit
evidenced the units/resolutions, not a lossless integer mapping, and
inventing one now would silently rewrite client outputs. No float
arithmetic in the canonical value path once scales are pinned.

**Comparability buckets.** Aggregates mix values only within
`(canonical_metric_id, value_class, origin_system,
calculation_location, calculator_id or unknown_legacy, decoder_id,
platform × scale-variant applicability, device class,
segment/frequency where applicable, normalized_unit, snapshot
disposition)`; `unknown` calculator/decoder is its own bucket value,
never merged into a known one. Unit *conversion* (defined factor) is
justified; method *equivalence* across providers/devices/algorithms
is not, without evidence. Concretely: every client-calculated
estimate/index (body fat, water, muscle, protein %, lean/bone mass,
visceral index, BMR, metabolic age) and impedance must **never** be
combined, averaged, or trended across providers, calculators,
classes, variants, or frequencies; a missing profile snapshot puts
an estimate in its own degraded bucket; values at a formula clamp
bound (body-fat 5–45, water 20–85, bone 1–4, visceral 1–60,
metabolic-age 18–80…) are potentially censored and labelled as such
in detail. Weight — the sole direct mass — may be trended across
sources only as explicitly labelled segments (including a
client-normalization change) with the source change marked; a
silently pooled line or average is a defect. Client-supplied lean
mass and a Recuerdos-calculated lean/fat mass are different classes
with different provenance and never share a series. Indexes
(visceral-fat, metabolic age) are detail/table-only in v1: no trend
lines, no averages, no relative-% deltas.

**Missing data (audited sentinel table, U-44 narrowed).** Per-metric
presence (`reported | missing | unsupported | not_applicable |
unreadable | sentinel_missing`) plus event disposition — a deliberate
adaptation of T-7. `missing ≠ unsupported ≠ not_applicable ≠ 0 ≠
unreadable ≠ stale`. For the audited app the mapping is evidenced:
V11/VF0 carry no impedance channel ⇒ impedance and all composition
metrics are `unsupported`; V20/C0 impedance `0.0`, or composition
gated off by `age ≤ 5` / non-positive impedance ⇒ `sentinel_missing`
(impedance) / `missing` (composition — the client publishes
all-or-nothing, BMR included although its formula needs no
impedance); ages 6–17 suppress water/visceral/protein to literal `0`
⇒ `sentinel_missing`, and metabolic age is filtered to absent ⇒
`missing`, while body-fat/muscle/bone/lean/BMR report normally.
Unevidenced zeros elsewhere remain values. Freezing the server-side
hard validation bounds that accompany this table stays U-44.

Health has **no `visibility` column in v1** (H-1): scope is derived
solely from the persisted event owner. Deferred kinds (blood
pressure, heart rate, sleep, SpO₂, ECG, temperature, glucose,
activity aggregates) are vocabulary only — excluded **before
storage**, archive included, if encountered in a v1 payload; admission
requires registry + ADR amendment (U-58, H-14).

### D3. Privacy, subject-confirmed binding, and the ingestion credential

- Health data is **private to the explicitly mapped subject** — no
  household-wide scope, no household aggregates, no health SSE hints
  to other members, in v1 without exception. Every path (ingest,
  list, detail, search, trends, export, AI tools) scopes
  `owner_user_id = principal` in SQL, chained through values,
  snapshots and notes with household+owner agreement (ADR 0010 D3
  pattern); hidden IDs are byte-identical to missing IDs.
- **Binding requires subject confirmation.** The link between a
  Recuerdos user and the acquiring install follows the
  `IntegrationMapping` lifecycle semantics (DOMAIN_MODEL §5.1.6;
  ADR 0012 D3) with a health-specific binding extension holding only
  server-side digests/opaque refs (never raw email/name/login, never
  a raw MAC). **Audited correction:** the current app has *no scale
  slots and no profile selection* — one global anthropometric profile
  (plus a fabricated default if unset), and frames carry no subject
  field. The binding is therefore, for this client, **credential ↔
  one Recuerdos user ↔ the install's bound profile**; per-device
  slot identity is the smallest native addition in D5 (locally
  assigned opaque `deviceSlot` labels — C0 MAC kept on-device only as
  a lookup key, never uploaded; `nil`/unknown for variants without an
  embedded MAC and for all legacy rows). One active mapping per
  `(user, origin_system)` **and** reverse uniqueness per
  `(origin_system, external_subject_ref)` and, where a slot label
  exists, `(device_ref, slot_ref)`: two members must never both claim
  the same slot. The household owner manages membership/features but
  can never confirm, unmap, or read another member's binding or
  measurements. Whether the physical table is shared with Training
  or health-specific is an implementation choice (U-48); the
  semantics above, as corrected, are settled.
- **No inference, ever.** Attribution derives only from the binding
  bound to the ingestion credential: with an exact slot-label match
  where the client produces one, otherwise (current app, legacy
  migration) from the bound-profile assertion of that credential —
  an explicitly accepted residual risk (anyone scanned under the
  bound profile is attributed to its subject until tombstoned; the
  current app cannot distinguish them, T-21). The server never
  attributes by email, name, login, household membership, device
  proximity, company ID, weight plausibility, or profile-field
  similarity (profile snapshots are derivation inputs, never identity
  evidence; raw `companyID` is not uploaded — variant/device-class
  only, since the C0 high byte changes per frame). **Ambiguous
  events are rejected and dropped — nothing stored, no quarantine
  copy:** foreign/mismatched slot, guest-mode or (once the client can
  express it) no-profile weigh-ins, events for a person with no
  active binding, and non-matching events inside a bulk history
  buffer are all rejected pre-storage with a generic outcome naming
  no candidates. Legacy-history migration is the one deliberate
  exception path: it replays only after the subject explicitly
  confirms the single-profile history is theirs (D5). The remedy for
  wrong-person use is owner tombstone (D4), never silent
  re-attribution.
- **Ingestion credential (requirement level; mechanics U-41).** One
  credential **per device install**, bound server-side to exactly one
  mapping; ≥256-bit high-entropy secret shown once, server stores
  only its SHA-256 digest, constant-time compare; presented as a
  bearer credential on the ingestion route only — never a browser
  cookie/session, never accepted on session routes, and never
  granting read access to anything. Browser CSRF machinery does not
  apply to it (it is not ambient browser authority). Rotation
  revokes the old credential (no grace in v1, ADR 0012 D3 precedent);
  revocation is immediate and generic (`401 unauthenticated`, no
  unknown-vs-revoked oracle). The device principal resolves through
  a **separate seam** from `PrincipalFromRequest` — browser sessions
  are never widened to accept device credentials, and device
  credentials gain nothing on finance/read routes (regression-tested
  at implementation). Stored on-device in platform protected storage
  (Keychain-equivalent); never in browser storage, logs, audit rows,
  responses, or exports. Theft blast radius is accepted and stated:
  injection of false weigh-ins under that one user until revoked —
  no reads, no finance, no other member.
- **Unmap/disconnect** (subject-initiated, own session): ingestion
  stops and the credential is revoked immediately; imported rows
  stay owner-readable (disconnect never deletes canonical history).
  Remapping requires fresh confirmation plus an explicit
  retain-segment vs tombstone-segment choice — never an invisible
  merge. **Revocation cascade:** membership revocation or user
  disablement stops ingestion, disables the mapping, and revokes
  the credential in the same audited lifecycle that kills sessions;
  the user's rows become API-inaccessible to everyone (U-4
  end-state); queued on-device uploads from the revoked principal
  are rejected per request and never replayed under another session
  or credential; reactivation requires fresh binding confirmation.

### D4. Event identity, atomic ingest, timestamps, lifecycle (no covered windows)

- **Identity is the client-generated event UUID**, minted by the
  native app when the saved measurement is constructed (audited:
  `OkOkMeasurement.id`, persisted in `measurements.json` and stable
  across restarts — reuse it unchanged across every retry/re-migration;
  never re-mint) and persisted on-device *before* the first upload
  attempt (DOMAIN_MODEL §1.1). It doubles
  as the idempotency key: server record
  `(principal, operation=health.measurement_event.create, key=eventId)`
  with a payload fingerprint, committed atomically with event +
  values + snapshot + audit in one SQLite transaction (API_CONTRACT
  §1.5; ADR 0011 D3). Same key + same fingerprint ⇒ duplicate
  (`200`, replayed, no new row, no `revision` bump); same key +
  different fingerprint ⇒ `409 idempotency_key_reuse`; replay is
  checked before any state rejection (response-loss case). **No
  device-supplied `origin_event_key` exists** (audit: frames carry no
  sequence/event ID — resolved negatively; the client UUID is the
  only key, though the server's canonical payload serialization for
  fingerprints must still be pinned, U-57). **Different UUID + same content is accepted
  as a distinct event in v1** — the single-mint guarantee (duplicate
  advertisements/frames never mint two events) is the native app's
  responsibility and is **currently contradicted by audit** (scan-stop
  on the first final frame is the only intra-scan protection; no
  once-per-session latch exists, so restarting a scan on a still-
  broadcasting scale mints again — a required native prerequisite,
  D5). Until that latch ships, duplicate weigh-ins are distinct
  events; the server may flag *possible duplicates*
  (same owner, measured time within a window, equal core values)
  for owner resolution only — no automatic merging, no content-based
  hard rejection. Health idempotency retention is indefinite in v1
  (ADR 0011 D4 analogue; horizon confirmation U-57).
- **Outcomes are explicit and closed:** accepted `201` / duplicate
  `200` / malformed `400` / credential `401` / unknown contract
  major `422 unsupported_contract_version` / validation
  `422` (incl. `unsupported_unit` for a core kind) / reuse or
  cross-scope ID conflict `409` / oversize `413` / rate-limited
  `429` + retryable / server `5xx` retryable. Retry classification
  mirrors OFFLINE_AND_SYNC §5: transient (network, 408, 429, 5xx)
  retries; permanent (409/422/other 4xx) parks visibly on-device,
  never silently retried or dropped. Unknown contract **major**
  fails closed (ingest nothing); additive minor fields are
  tolerated only inside a bounded reported-only extensions surface
  (policy U-42). Strict decode rejects payload-borne attribution
  fields (`userId`, `householdId`, `ownerUserId`, `visibility`,
  `source`, …).
- **Validation is tiered.** Known kind + known unit ⇒ canonicalize.
  Core kind (weight) with unknown unit ⇒ reject the whole event —
  unit is semantics and a guessed conversion would poison the
  permanent trend record. Extension kinds/units inside the bounded
  surface ⇒ store-as-reported (`reported_only`, canonical NULL,
  excluded from canonical aggregates) until a versioned registry
  mapping defines them. Hard validation (unparseable, non-finite,
  overflow-scale, kind/unit mismatch, impossible timestamp) rejects;
  physiologically surprising but representable values are stored
  flagged — no plausibility filtering in v1, and zero is a value
  unless a sentinel table evidences otherwise. All-or-nothing per
  event: no partial event is ever visible; a `partial` capture
  disposition (event stored, some metrics missing/unreadable) is a
  separate axis from storage success.
- **Timestamps — concepts never merged; instant ≠ local
  representation** (DOMAIN_MODEL §1.3, §5.1.1 pattern). *Audited
  current app:* the only time is an absolute instant — `Date()` at
  final-frame processing (after composition, before save); JSON
  stores it via `.iso8601`; **no verbatim local time, IANA zone, or
  offset is captured**, and the frame carries no scale clock (a
  weigh-in while not scanning produces no event at all). The model
  therefore distinguishes *instant known* from *local representation
  known*: `measured_at_utc` is that instant for current/legacy
  events (known, with its source recorded), while
  `reported_local_at`/`reported_timezone`/offset are `unknown` until
  a future client captures them (native prerequisite, D5); a future
  client may instead supply local+zone+offset from which UTC is
  derived once server-side — the basis is always recorded, and UTC
  is NULL only while neither an instant nor a zone is known.
  `ingested_at` (server acceptance) is freshness/provenance only.
  The device clock is untrusted: parseable-but-skewed times are
  stored as reported (flagged), never rewritten to server time; only
  impossible values reject (tolerance/DST/NULL-UTC ordering rules
  remain U-43). Day attribution uses the **per-record recorded
  timezone when known**; household timezone is fallback only,
  labelled (U-8 stays open). Upload time never becomes measurement
  time; delayed/offline uploads keep the original measured instant
  independently.
- **Lifecycle — deliberate departure from T-10.** A push source
  provides no covered-window listing evidence, so there is **no**
  `source_deleted`-by-absence in v1: absence from a device/app (or
  disconnecting/deleting the source) never tombstones Recuerdos
  history. V1 deletion provenance is `owner_deleted` (owner
  tombstones an imported event — the wrong-person/erroneous-reading
  remedy; re-delivery of the same event ID is a no-op that never
  resurrects it; explicit owner restore only) and `manual_deleted`
  (manual rows, deferred per D5). An explicit credential-bound
  source retraction kind exists only if U-38 evidences one (U-58).
  Hard purge (event + values + snapshot + any archive) is
  operator-run, audited, export-first — never an ingest side effect.

### D5. Acquisition: native iOS app, direct ingestion, no gateway

- The existing **native iOS application remains the acquisition
  client** (BLE discovery/pairing/connection, protocol decoding,
  stable-reading detection, local persistence). The PWA never does
  Bluetooth. The app is **not** the permanent owner of health
  history: every completed weighing becomes a persistent local
  event before upload, and Recuerdos remains useful if the app, the
  scale, the protocol, or the vendor is replaced.
- **Direct ingestion into the Recuerdos monolith** is the v1 path:
  `POST /api/v1/health/measurement-events` (single-event; proposed
  shape in API_CONTRACT §3.6) behind the D3 device credential, in
  the same single SQLite database, committed atomically per D4. A
  separate acquisition gateway/service, a separate health database,
  a generic plugin/provider framework, and a batch endpoint are all
  **rejected for v1** (ADR 0012 D2 scale argument: one household,
  one device class; a gateway would additionally break the atomic
  event+idempotency+audit transaction). Historical local history
  migrates by per-event replay through the same endpoint, **reusing
  the persisted `OkOkMeasurement.id` UUIDs** (never re-minted),
  preserving the stored instant and client-normalized values, with
  explicitly degraded provenance (snapshot `missing`, local
  time/zone unknown, device slot unknown, calculator/decoder
  `unknown_legacy` — never backfilled from today's profile/device;
  volume/variant-mix inspection is an owner-operated check, U-45).
  Migration runs only after the persistence fix below (replaying
  from a store that can silently empty itself is how history gets
  destroyed) and only on the subject's explicit confirmation that
  the single-profile history is theirs.
- **Audited specifics + native prerequisites (M10.1.1).** The audit
  settles, for *this* app: metric inventory (weight + impedance +
  the nine `OkOkComposition` outputs; lib-only functions such as
  `getScore` are never published and enter only via registry
  admission), units/resolutions/clamps/sentinels (D2), single-value
  impedance granularity (no frequency/segment channels — the
  multi-row shape is deleted, U-46), profile inputs (exactly
  age/sex/height-cm; no DOB/activity/athlete), no device
  `origin_event_key`, no retraction signal, no networking at all.
  Still Conditional-Proposed: exact registry strings for
  origin/calculator/decoder IDs (U-40), integer scales/`Float`
  formatting (U-39), contract extensions policy (U-42), timestamp
  tolerance/ordering rules (U-43), hard validation bounds (U-44),
  snapshot encoding (U-47), binding physical form (U-48). **Required
  native work before any real-device ingestion** (none exists today;
  this milestone implements none of it): (1) once-per-scan-session
  finalization latch; (2) frozen profile snapshot at finalization,
  including a flag distinguishing a user-configured profile from the
  app's fabricated default; (3) opaque local `deviceSlot` label
  (D3) — raw MAC never leaves the device; (4) corruption-safe
  versioned persistence (quarantine originals on decode failure,
  visible error, never overwrite-with-empty, backup/restore —
  release blocker, before any outbox/migration work); (5) durable
  outbox as its own store; (6) UUID reuse across retries; (7)
  acknowledgement/retry classification per D4; (8) explicit
  deletion semantics (pre-upload discard vs post-ack tombstone list /
  direct-to-PWA behaviour); (9) calculator + decoder implementation
  stamps (client build constants); (10) verbatim local time + IANA
  zone + offset capture; (11) retaining raw weight unit/divider at
  parse time if true BLE originals are ever claimed (else values are
  labelled client-normalized, D2). Pairing/Keychain credential
  storage (D3) is likewise entirely new native work.
- **Manual entry is deferred past Health v1.** The model supports
  manual events conceptually (distinct provenance, owner-editable
  under `revision`), but the v1 creation path is device ingestion:
  hand-originated body-composition values are nonsensical, and
  transcription forms would forge provenance for device estimates
  and create same-event duplicates. Scope/timing is owner-confirmed
  at U-49; ROADMAP Milestone 10 is amended accordingly
  (device-first). Health v1 scope is deliberately small: ingestion,
  permanent storage, owner-scoped history/read API, basic weight and
  composition history UI with deterministic trends/comparisons, and
  owner tombstone/restore — nothing else (see Non-decisions deferrals).

### D6. Offline posture: native outbox is its own store; PWA reads are staged

The finance outbox (ADR 0011: browser IndexedDB executor, pinned
mutation names/registry/fingerprints, CSRF-memory delivery) is
**not reused** — a native app cannot execute it and the PWA never
performs weigh-ins. Only its *patterns* transfer (precedent:
ADR 0012 D6; OFFLINE_AND_SYNC §§12–13):

- **Native side:** a durable on-device outbox (full event payload +
  event UUID + owner fingerprint + state + persisted retry count),
  in a **separate versioned store** — never by extending the current
  whole-file JSON (`measurements.json`), whose silent decode-failure
  → empty → overwrite-on-next-save behaviour (verified) must be
  fixed first (D5 prerequisite 4). The current app has no outbox,
  networking, or credential code at all; all of D6's native side is
  future work, and no offline claim may be read as describing the
  existing app.
  Queue-before-upload: the app may claim "saved on this device" only
  after the store acknowledges. Delivery is foreground +
  reachability-driven, with iOS background tasks only where the OS
  grants them — the guarantee is **no loss, never timely background
  delivery** (force-quit disables background work; stated honestly
  in-product). Exponential backoff with jitter, `429 Retry-After`
  honoured, single-flight in creation order. Permanent failures park
  visibly with a generic class and explicit owner discard (audited
  locally); a `401` pauses until re-pairing **the same owner** —
  entries bound to another owner never deliver, structurally
  enforced by the per-entry owner fingerprint (OFFLINE §7 rule).
- **PWA side:** session-authenticated, principal-scoped persisted
  collections of a bounded working set (sizing U-52 — the finance
  "200" does not transfer), stale-labelled offline values, detail
  on demand. Absence from the cached set is never non-existence.
  No PWA health writes and no outbox registration in v1; there is
  no "pending sync" health badge — the PWA shows server truth only
  and never claims a not-yet-ingested weigh-in exists. Health
  collection/namespace names are pinned at implementation via the
  existing scoped-name machinery; a `derivation_version` bump is a
  defined resync trigger.

### D7. Reported immutability, profile snapshots, payloads, corrections

- **Reported fields are immutable** in v1 for device events: the
  client-delivered value text, unit, and client field name (the
  scale transmits no composition keys/labels — field names are
  client-internal, e.g. `bodyFatPercent`). Re-normalization and
  re-derivation touch the derived layer only, from retained
  originals. No editing of imported reported/derived fields; the
  only owner writes over a device event are tombstone/restore (D4)
  and — when its UX ships — an event note (vocabulary fixed:
  sparse 1:1 owner row, upload-immune, never a measurement, absence
  = not recorded; online-only in v1 if built; timing U-52). Manual
  rows (deferred, D5) are owner-editable under `revision`.
- **Profile snapshots are frozen per event** (H-10). *Audited
  content:* exactly age (Int years), sex (the app's male/female flag,
  shipped verbatim with its encoding recorded), and height (cm) —
  the three inputs `OkOkV2Lib` consumed; no DOB/name/email/activity/
  athlete fields exist to store (DOB handling is moot for this
  client). New synchronized events **require** the frozen snapshot
  (native prerequisite D5.2), including whether the profile was
  user-configured or the app's fabricated default (age 30 / male /
  175 cm when unset — a default-computed estimate must never be
  indistinguishable from a configured one). Legacy migrated events
  carry a snapshot row with disposition `missing` and all inputs
  NULL — the inputs were never persisted and are irrecoverable.
  The layers stay separate by construction: *current profile*
  (lives in the acquiring app in v1; there is no Recuerdos profile
  entity) → *snapshot* (immutable copy) → *client-calculated
  estimates* → *later Recuerdos calculations*. Changing profile
  settings alters future live estimates only — never a saved
  weigh-in, snapshot, or derived value; a missing snapshot degrades
  the bucket, it is never backfilled from today's profile.
  (Exact field encodings remain U-47.)
- **Corrections are overlays, never updates.** Any future correction
  feature (wrong-person, wrong-profile, typo remedies beyond
  tombstone) is an overlay rendered above reported values with a
  "source/profile changed since correction" flag — never an
  `UPDATE` to reported columns (storage rule Accepted; feature
  deferred, U-50). Re-attribution is never a field update: recorded
  owner tombstones their copy; the true subject re-ingests under
  their own binding with both subjects' confirmation where accounts
  differ (D3).
- **Raw payloads — default-deny; U-51 CLOSED (M10.1.1).** Raw BLE
  frames are **not** transmitted to or stored server-side in v1, and
  **no ingestion-payload archive is adopted**: the audit confirms
  frames can carry an embedded MAC plus unnecessary advertising
  data, persisted measurements already exclude all of it, and the
  canonical event + original (client-delivered) metric values +
  provenance metadata are sufficient — no additional archived
  payload is necessary. This **closes U-51** and removes its
  schema-freeze block (there is no archive table to freeze). A
  generic raw-payload facility must not be built without a future,
  demonstrated requirement and a new ADR. Diagnostic frames may
  exist only locally, bounded and ephemeral (as today's capped
  in-memory debug log; its C0 payload hex contains MAC bytes and
  must never be persisted/uploaded or folded into an event).
  Canonical original metric values are not a raw-payload archive
  and must never be confused with one. Deferred-kind and
  non-allowlisted fields are stripped before storage regardless.

### D8. Future AI: deterministic, owner-scoped health tools (Proposed; gated)

No AI is implemented by this ADR. When Roadmap Milestone 9 arrives
(gated on provider class + principal-derived scope authorization per
ADR 0019 D3 — Accepted 2026-12-28; external-provider calls additionally
require U-20 + explicit consent — and on health data existing), health
tools are read-only, deterministic, and **principal-derived — a user is
never a tool argument** (ADR 0012 D8; AI_ARCHITECTURE §5): `list_health_measurements`,
`get_health_measurement`, `health_trend`, `health_period_summary`,
`compare_health_periods` (exact list Proposed in AI_ARCHITECTURE §5).
Every output carries completeness metadata — ingestion snapshot time,
covered/requested range, point and distinct-day counts,
`insufficient_data` states per calculation, the single comparability
bucket used (incl. `calculator_id`/`unknown_legacy`),
`timezone_basis`, `derivation_version` — or
quantitative claims are defects. Trend arithmetic lives in
server tools only (defined windows/thresholds/gap rules are
Proposed, U-52); the model formats given numbers, never recomputes
or invents them, and never fills sparse-data gaps narratively.
External egress is per-provider × per-scope consent, default-off,
granular (trend summaries / measurement detail / profile+raw):
profile-snapshot fields and raw impedance inputs are excluded from
external providers by default even under a broader scope, require
their own explicit opt-in, and device/external refs are never
egressed (confirmation U-53). Diagnosis, healthy-range verdicts,
metabolic-age interpretation, BMR-based prescriptions, weight
targets, injury/illness prediction, and causation claims are
refused or labelled estimate-only, never narrated as facts. Saved
insights inherit cited-scope visibility and record the
derivation/ingestion snapshot so changes invalidate them.

## Alternatives considered

- **Separate health database / acquisition gateway service:**
  rejected — no measured need at one-household/one-device scale; it
  would split the atomic event+idempotency+audit transaction and
  double the backup/retention surface (ADR 0012 D2).
- **Browser cookie + CSRF as the native transport:** rejected —
  full-account blast radius (finance + household admin) for a
  write-only push path; session/CSRF rotation fights background
  upload; least-privilege violation (D3).
- **JWT/refresh or OIDC for the native app:** rejected for v1 —
  AUTH §1's single-instance argument is unchanged; the sessions
  table already is the revocation mechanism, and U-13 closed "no
  external IdP in v1".
- **PWA Web Bluetooth acquisition:** rejected by premise — BLE
  belongs to the native app (D5); the PWA is history/visualization.
- **Payload-borne user/slot attribution:** rejected — attribution
  derives only from the credential-bound binding (D3); strict-decode
  rejection of smuggled fields follows the finance precedent.
- **Server content-fingerprint hard dedupe / automatic merge of
  possible duplicates:** rejected — false-rejects legitimate
  re-weighs and keys on an untrusted device clock; owner-resolved
  advisory flags only (D4).
- **Covered-window deletion authority (Training T-10 copied
  over):** rejected — a push source evidences no listing; absence
  is not deletion (D4; importing T-10 would fabricate semantics).
- **Blanket Recuerdos-authoritative recomputation of estimates
  from today's profile:** rejected — estimates are frozen outputs
  of the client's calculator conditioned on their frozen snapshot
  (D7/H-10); the server preserves them and never recalculates (D1/D2).
- **Raising the raw-payload archive to a facility (U-51):**
  rejected for v1 — no archived payload is necessary (D7 as closed).
- **Treating the scale company ID / embedded MAC as device
  identity:** rejected — C0 company-ID high byte changes per frame
  and the raw MAC is never uploaded (D3/D5).
- **Generic wearable/plugin framework:** rejected — exactly one
  evidenced acquisition path exists (ADR 0012 D2); one ingestion
  boundary suffices. Blood pressure, heart rate, sleep, nutrition,
  medication, and clinical records are deferred kinds (D2), not a
  platform.

## Non-decisions / unresolved

Final register: SPECIFICATION_REVIEW §3g (M10.1) + §3h (M10.1.1
reconciliation). State after the M10.1.1 audit; "blocks" = schema
freeze (S) / API freeze (A) / implementation only (I):

| Item | State after M10.1.1 |
|---|---|
| U-38 native-app evidence audit | **Narrowed, not closed** — source facts in discovery §12; owner-operated checks remain (actual `measurements.json` volume/variant mix, deployed-build = audited source, real-hardware V20/V11/VF0 behaviour). Blocks S+A until those close |
| U-39 Canonical representation (integer scales, rounding, UCUM pin; refines U-10) | **Open — blocks S** (units/resolutions now evidenced; scales/`Float` formatting not frozen) *(M10.1.2: Conditional-Proposed-frozen in ADR 0014 D1; UCUM pin resolved)* |
| U-40 `origin_system` naming / version ownership | Semantics settled (per-value calculation location + calculator/decoder IDs, D2); exact registry strings Conditional-Proposed — **blocks S+A** |
| U-41 Binding pairing proof + credential lifecycle mechanics (requirement Accepted in D3) | Open — blocks A+I |
| U-42 Contract-version/extensions disposition | Open — blocks A |
| U-43 Timestamp tolerance, DST rule, NULL-UTC ordering | Representation redesigned (instant-known vs local-known, D4); tolerance/ordering rules **Open — blocks S+A** |
| U-44 Kind/unit allowlists, sentinel table, plausibility bounds | Sentinel/presence table evidenced + Accepted-proposed (D2); hard bounds **Open — blocks S+A** |
| U-45 Existing local-history migration | Fields/UUIDs settled (D5 degraded provenance); owner volume/confirmation check Open — blocks migration (I) |
| U-46 Impedance granularity + registry governance | Granularity **Resolved** (single value, no frequency/segment); governance Open (I) |
| U-47 Profile-snapshot content / DOB handling | Content settled (age/sex/height-cm only; no DOB for this client; legacy = `missing`, default-flag required); exact encodings Conditional-Proposed — **blocks S** |
| U-48 Binding physical form | Redesign required around credential↔user + optional opaque slot label (D3); table/digest form **Open — blocks S** |
| U-49 Manual-entry scope/timing (deferral Accepted for v1; owner confirmation) | Open — implementation only (I) |
| U-50 Correction-overlay feature (storage rule Accepted in D7) | Open (feature only, I) |
| U-51 Payload-archive scope/cap/retention | **Closed (M10.1.1): no server archive in v1** (D7); no longer blocks freeze |
| U-52 PWA working-set sizing, trend definitions, chart-eligible metrics, note UX timing | Open — UI/trend-API only (I, trend endpoints A) |
| U-53 AI health consent granularity (H1/H2/H3 defaults proposed) | Open, external-egress only — does not block local health tools (Accepted ADR 0019 D3) (I) |
| U-54 Cross-domain Health×Training displays (separate-panels rule Accepted in principle) | Open, post-v1 (I) |
| U-55 Health export scope/format (owner-only canonical+provenance Accepted in principle) | Open, rides U-26 (export API only) |
| U-56 Display-unit preference handling | Open (I; audited app's kg/lb setting is display-only) |
| U-57 Health idempotency-retention confirmation + native-queue semantics detail (+ payload-fingerprint canonical serialization) | Open (I; indefinite retention proposed) |
| U-58 Deferred-kind admission + source-retraction existence | Evidence: no retraction, no deferred kinds in this app; exclude-before-storage Accepted — Open future admission (I) |
| U-4 revoked-user end-state, U-8 per-user timezone, U-20 AI provider (narrowed to external-provider selection by Accepted ADR 0019) | Unchanged, still open |

**Schema/API freeze readiness (M10.1.1 verdict): NOT READY.** The
event-envelope principles (one weigh-in = one atomic event,
client-UUID idempotency, server-derived ownership, no covered-window
tombstones, owner-only reads, device-first scope) are freezeable.
The metric registry, original/normalized representation, value-class/
origin model values, timestamp field forms, snapshot encodings,
binding digests, and validation tables are not, until the S/A items
above close. No schema field may be frozen on the contradicted
M10.1 assumptions (provider-reported composition, verbatim BLE
originals from the current client, scale slots, per-measurement
versions).

**Superseded in part by M10.1.2 ([ADR 0014](0014-health-schema-freeze-resolution.md)):**
the registry/validation/wire/device/API specifics are now recorded as
Conditional-Proposed tables there and in DOMAIN_MODEL §5.2 /
API_CONTRACT §3.6, with five-layer verdicts — canonical event schema
and API contract FROZEN; metric registry CONDITIONAL (promotion gated
on the U-38 owner checks + client formatter/golden vectors); database
representation and native iOS payload NOT FROZEN. The Non-decisions
table above is the M10.1.1 record; current dispositions are ADR 0014
and SPECIFICATION_REVIEW §3i.

Day attribution uses the per-record recorded timezone when known
(verbatim local + recorded assumption; UTC derived once, or the
client-supplied instant for current/legacy events); household
timezone is fallback only, labelled. This is the same narrowing
ADR 0012 recorded for Training; U-8 stays open.

## Consequences

- Documentation amended in the same milestone series (M10.1):
  DOMAIN_MODEL §5.2/§6/§7, DATA_GOVERNANCE, SECURITY_AND_PRIVACY
  (threats T-21…T-27, matrix rows, §10.7), API_CONTRACT §3.6,
  OFFLINE_AND_SYNC §13, INTEGRATIONS §9, AI_ARCHITECTURE §5,
  ROADMAP Milestone 10, PRODUCT/ARCHITECTURE/README consistency
  lines, SPECIFICATION_REVIEW §3g, and the synthesis record
  [health-domain-discovery.md](../health-domain-discovery.md).
  `DECISIONS.md` gains this ADR's row.
- Test obligations carried forward (none exist yet — no health
  code): the two-principal health gate is a **release blocker**
  before any health endpoint is enabled — differential invariance,
  hidden≡missing, ingest-binding rejection with zero stored rows,
  mapping authority + reverse uniqueness, revocation cascade incl.
  queued uploads, export/raw containment canaries, tombstone
  non-resurrection and snapshot-non-retroactivity suites
  (SECURITY §10.7; TESTING_STRATEGY). Bucket-mixing negative tests
  (no cross-provider estimates in any aggregate) are mandatory.
- Migration obligations for the future implementing milestone:
  additive-only health migration in the single Goose series
  (numbering taken at implementation, next free after 00004 at time
  of writing); re-normalization only from retained originals; a
  transport/app switch must be a field-identical no-op re-import
  (D2/D4 identity); unbinding never re-attributes rows.
- If the U-38 audit contradicts a Conditional-Proposed specific in
  D5, nothing in D1–D4/D6–D8 changes: that is the point of the
  split status.
- **M10.1.1 (this amendment):** the audit did contradict D5-era
  working assumptions (provider-reported composition, slot-based
  attribution, verbatim originals) — D1/D2/D3/D4/D7 above are amended
  accordingly, preserving the Accepted principles. Companion docs
  amended in the same series: DOMAIN_MODEL §5.2/H-invariants,
  API_CONTRACT §3.6, OFFLINE_AND_SYNC §13, DATA_GOVERNANCE,
  SECURITY_AND_PRIVACY, INTEGRATIONS §9, AI_ARCHITECTURE §5,
  TESTING_STRATEGY, ROADMAP Milestone 10, SPECIFICATION_REVIEW §3h,
  README/PRODUCT/ARCHITECTURE/DECISIONS consistency lines, and
  health-domain-discovery §12 (V13–V20 verdicts). No code, migration,
  or endpoint was added; the native app was not modified.
