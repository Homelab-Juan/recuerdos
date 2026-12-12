# ADR 0013 — Health domain: Recuerdos system of record and provider-neutral body-composition model

## Status

Accepted — D1–D4 and D6–D8 (Recuerdos-domain principles for health
measurements). Conditional-Proposed — D5's OKOK-specific specifics
(device/protocol/algorithm facts): a candidate acquisition path whose
details are gated on the native-app evidence audit (U-38) before any
schema field is frozen on assumed protocol facts. D5 creates **no
commitment** to a field name, unit, or algorithm claim; the existing
native iOS scale application is treated as a working acquisition client
whose detailed implementation will be audited separately. Review
trigger: the U-38 audit result, or the first health implementation
milestone's schema freeze.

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
for M10.1). The repository contains **no OKOK code, protocol evidence,
or fixtures**; where BIA estimates are computed (scale firmware, phone
app, or cloud), which profile fields feed them, the emitted units and
resolutions, and any stable device event IDs are **unknown** and must
not be invented (U-38). iOS Safari/PWA must never become responsible
for Bluetooth discovery, pairing, connection, or protocol decoding —
the native app owns acquisition; Recuerdos owns the permanent history.
The architecture below is therefore decidable now in its principles
and explicitly conditional in its OKOK specifics, mirroring ADR 0012's
split status.

## Decisions

### D1. Field-level authority: Recuerdos is the system of record for health history

"Canonical" is defined field by field, never as a blanket claim over
facts Recuerdos cannot observe:

| Field class | Authority | Wins on conflict |
|---|---|---|
| Reported sensor values (weight, impedance as transcribed) | The device/app that produced them, on evidenced terms | Reported, immutable once accepted (D7) |
| Vendor estimates (body-fat %, water/muscle/protein %, lean/bone mass, visceral score, BMR, metabolic age) | The vendor algorithm that computed them (location U-38/U-40) | Reported verbatim + original unit; never renamed a neutral observation (D2) |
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

- `origin_system` — the system that **authored** the numbers (ran the
  estimate algorithm). The candidate string `okok` is **conditional**
  pending U-38/U-40 (computation location unknown); no origin string
  is asserted as fact.
- `acquired_via` — the path that delivered the event
  (`native_ios_app` candidate, `manual_entry`, `file_import`,
  `integration` future); provenance only, **never identity**. A
  transport switch re-keys nothing: event identity is the
  client-generated UUID (D4).
- `contract_version` (ingestion transport), `decoder_version`
  (native-app decode), `normalization_version`, `derivation_version`
  — four version axes, kept separate (ADR 0012 D4).
- `source_account_id` — FK to the subject-confirmed binding (D3);
  payload-borne attribution fields are rejected, never honoured.

**Value classes** (health adaptation of Training's taxonomy; only the
first class is a direct physical measurement):

1. *Provider-reported observation* — sensor channel as transcribed:
   weight (load cell), impedance (raw electrical input).
2. *Provider-reported estimate* (Training's "assertion", renamed
   because it is the majority class here) — every BIA output and
   vendor score. Raw value + original unit retained; never promoted
   by normalization — a normalized body-fat % is still an estimate.
3. *Normalized* — orthogonal representation layer (defined unit
   conversion, timezone→UTC derivation, kind mapping), original
   retained beside it.
4. *Derived (stored, Recuerdos rule)* — **reserved, unused in v1**;
   v1 stores no derived metric rows.
5. *Calculated* — version-defined read-time recomputation (trends,
   deltas, BMI-type figures); never stored as observation.
6. *Subjective/user-entered* — owner-originated manual values and
   event notes; manual *transcription* of a scale display is class
   1/2 delivered via `manual_entry`, not subjective.
7. *AI interpretation* — `source='ai'` insights (§5.3 of DOMAIN_MODEL);
   never feeds back as a measurement, excluded from aggregates by
   default (DATA_GOVERNANCE §8).

**Units and representation.** Original value (verbatim decimal text)
and original unit are retained beside any normalized value; unknown
units remain explicitly unknown — never invented. Normalized values
exist only where a **defined** conversion exists, applied exactly
once at ingestion. Canonical storage is integer-scaled per metric
(the §1.2 currency-exponent analogue; requirement Accepted, exact
scales/rounding/UCUM pinning open as U-39, blocked on U-38 evidence).
Unitless vendor scores carry canonical unit NULL. No float arithmetic
in the canonical value path.

**Comparability buckets.** Aggregates mix values only within
`(canonical_metric_id, value_class, origin_system,
method/algorithm incl. version or unknown, device class,
segment/frequency where applicable, normalized_unit)`; `unknown`
algorithm is its own bucket value, never merged into a known one.
Unit *conversion* (defined factor) is justified; method
*equivalence* across providers/devices/algorithms is not, without
evidence. Concretely: every BIA estimate and score (body fat, water,
muscle, protein %, lean/bone mass, visceral score, BMR, metabolic
age, impedance) must **never** be combined, averaged, or trended
across providers, algorithms, classes, or frequencies. Weight — the
sole direct mass — may be trended across sources only as explicitly
labelled segments with the source change marked; a silently pooled
line or average is a defect. Vendor-supplied lean mass and a
Recuerdos-calculated lean/fat mass are different classes and never
share a series. Ordinal scores (visceral score, metabolic age) are
detail/table-only in v1: no trend lines, no averages, no relative-%
deltas.

**Missing data.** Per-metric presence (`reported | missing |
unsupported | not_applicable | unreadable | sentinel_missing`) plus
event disposition — a deliberate adaptation of T-7, because health
events are metric-heterogeneous. `missing ≠ unsupported ≠
not_applicable ≠ 0 ≠ unreadable ≠ stale`. An unevidenced zero is a
value; vendor sentinels normalize to missing only via a versioned,
audit-evidenced sentinel table (U-38/U-44).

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
  Recuerdos user and a scale profile/slot follows the
  `IntegrationMapping` lifecycle semantics (DOMAIN_MODEL §5.1.6;
  ADR 0012 D3) with a health-specific binding extension holding only
  server-side digests (external subject ref, device ref, slot ref —
  never raw email/name/login). One active mapping per
  `(user, origin_system)` **and** reverse uniqueness per
  `(origin_system, external_subject_ref)` and `(device_ref, slot_ref)`:
  two members must never both claim the same scale slot. The
  household owner manages membership/features but can never confirm,
  unmap, or read another member's binding or measurements. Whether
  the physical table is shared with Training or health-specific is
  an implementation choice (U-48); the semantics above are settled.
- **No inference, ever.** Attribution derives only from the binding
  bound to the ingestion credential, with an exact slot-ref match.
  The server never attributes by email, name, login, household
  membership, device proximity, weight plausibility, or
  profile-field similarity (profile snapshots are derivation inputs,
  never identity evidence). **Ambiguous events are rejected and
  dropped — nothing stored, no quarantine copy:** missing/unknown/
  foreign slot, guest-mode or no-profile weigh-ins, events for a
  person with no active binding, and non-matching events inside a
  bulk history buffer are all rejected pre-storage with a generic
  outcome naming no candidates. A weigh-in actually made under the
  subject's bound slot on the subject's credential is attributed to
  the subject by construction; the remedy for wrong-person use is
  owner tombstone (D4), never silent re-attribution.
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
  native app at stable-reading completion and persisted on-device
  *before* the first upload attempt (DOMAIN_MODEL §1.1). It doubles
  as the idempotency key: server record
  `(principal, operation=health.measurement_event.create, key=eventId)`
  with a payload fingerprint, committed atomically with event +
  values + snapshot + audit in one SQLite transaction (API_CONTRACT
  §1.5; ADR 0011 D3). Same key + same fingerprint ⇒ duplicate
  (`200`, replayed, no new row, no `revision` bump); same key +
  different fingerprint ⇒ `409 idempotency_key_reuse`; replay is
  checked before any state rejection (response-loss case). A stable
  device-supplied `origin_event_key` natural key exists **only if**
  U-38 evidences one. **Different UUID + same content is accepted
  as a distinct event in v1** — the single-mint guarantee (duplicate
  advertisements/frames never mint two events) is the native app's,
  verified by audit; the server may flag *possible duplicates*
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
- **Timestamps — three concepts, never merged** (DOMAIN_MODEL §1.3,
  §5.1.1 pattern): `measured_local` verbatim as recorded on-device +
  recorded timezone (IANA + basis, or `unknown`) + offset-in-effect
  if supplied; `measured_at_utc` derived server-side once, **nullable
  while the timezone is unknown**; `ingested_at` server acceptance
  time (freshness/provenance only). The device clock is untrusted:
  parseable-but-skewed times are stored as reported (flagged), never
  rewritten to server time; only impossible values reject (tolerance
  U-43). Day attribution uses the **per-record recorded timezone**;
  household timezone is fallback only (U-8 stays open). Upload time
  never becomes measurement time; delayed/offline uploads keep the
  original measured time independently.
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
  migrates by per-event replay through the same endpoint with
  original measured times/units (UUIDs minted once at migration if
  absent, persisted thereafter, provenance-marked; volume/fields
  U-45).
- **Conditional specifics (gated on U-38):** the concrete metric
  registry (canonical IDs, UCUM units, integer scales, safe
  conversions), `origin_system` naming and computation-location
  provenance, impedance granularity (single vs frequency/segment
  rows), the sentinel table, and exact profile-snapshot contents
  are all **Proposed** until the audit evidences them. No OKOK
  protocol fact is asserted by this ADR.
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
  event UUID + owner fingerprint + state + persisted retry count).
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

- **Reported fields are immutable** in v1 for device events: original
  value text, unit, vendor key/name. Re-normalization and
  re-derivation touch the derived layer only, from retained
  originals. No editing of imported reported/derived fields; the
  only owner writes over a device event are tombstone/restore (D4)
  and — when its UX ships — an event note (vocabulary fixed:
  sparse 1:1 owner row, upload-immune, never a measurement, absence
  = not recorded; online-only in v1 if built; timing U-52). Manual
  rows (deferred, D5) are owner-editable under `revision`.
- **Profile snapshots are frozen per event** (H-10): the age/height/
  sex-category/unit-preference inputs the vendor algorithm consumed,
  captured as reported at measurement time (minimum-necessary:
  no DOB/name/email stored — content U-47). The four layers stay
  separate by construction: *current profile* (lives in the vendor
  app in v1; there is no Recuerdos profile entity) → *snapshot*
  (immutable copy) → *reported estimates* → *later Recuerdos
  calculations*. Changing profile settings alters future live
  estimates only — never a saved weigh-in, snapshot, or derived
  value; a missing snapshot degrades the bucket, it is never
  backfilled from today's profile. DOB itself is never stored; if
  the app supplies only DOB, age is derived once at ingestion and
  the DOB discarded (U-47).
- **Corrections are overlays, never updates.** Any future correction
  feature (wrong-person, wrong-profile, typo remedies beyond
  tombstone) is an overlay rendered above reported values with a
  "source/profile changed since correction" flag — never an
  `UPDATE` to reported columns (storage rule Accepted; feature
  deferred, U-50). Re-attribution is never a field update: recorded
  owner tombstones their copy; the true subject re-ingests under
  their own binding with both subjects' confirmation where accounts
  differ (D3).
- **Raw payloads — default-deny.** Raw BLE frames are **not**
  transmitted to or stored server-side in v1 (densest carrier of
  profile structs, device IDs, and other slots' readings; no
  re-derivation purpose once normalization happens once at
  ingestion). The ingestion payload as received may be archived
  **only** if a specific debugging/re-derivation purpose is proven
  at schema freeze, under ADR 0012 D7 limits (purpose-limited,
  SHA-256-verified, bounded size, retention follows the event incl.
  tombstones, erasure cascades, never read by queries/exports/AI/
  logs/SSE; labelled adapter-verbatim). Default is **no archive in
  v1**; scope/cap/retention numbers are U-51 and block schema
  freeze. Deferred-kind and non-allowlisted fields are stripped
  before storage, archive included. The canonical measurement must
  remain understandable if diagnostics are later discarded.

### D8. Future AI: deterministic, owner-scoped health tools (Proposed; gated)

No AI is implemented by this ADR. When Roadmap Milestone 9 arrives
(gated on U-20, and on health data existing), health tools are
read-only, deterministic, and **principal-derived — a user is never
a tool argument** (ADR 0012 D8; AI_ARCHITECTURE §5): `list_health_measurements`,
`get_health_measurement`, `health_trend`, `health_period_summary`,
`compare_health_periods` (exact list Proposed in AI_ARCHITECTURE §5).
Every output carries completeness metadata — ingestion snapshot time,
covered/requested range, point and distinct-day counts,
`insufficient_data` states per calculation, the single comparability
bucket used, `timezone_basis`, `derivation_version` — or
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
  from today's profile:** rejected — estimates are vendor outputs
  conditioned on their frozen snapshot (D7/H-10).
- **Generic wearable/plugin framework:** rejected — exactly one
  evidenced acquisition path exists (ADR 0012 D2); one ingestion
  boundary suffices. Blood pressure, heart rate, sleep, nutrition,
  medication, and clinical records are deferred kinds (D2), not a
  platform.

## Non-decisions / unresolved

Final register: SPECIFICATION_REVIEW §3g. Summary:

| Item | State after this ADR |
|---|---|
| U-38 OKOK/native-app evidence audit (protocol, computation location, fields, units, sentinels, stable IDs, multi-profile behaviour) | **Open — blocks schema freeze** |
| U-39 Canonical representation (integer scales, rounding, UCUM pin; refines U-10) | Open, audit-gated |
| U-40 `origin_system` naming / version ownership | Open |
| U-41 Binding pairing proof + credential lifecycle mechanics (requirement Accepted in D3) | Open |
| U-42 Contract-version/extensions disposition | Open |
| U-43 Timestamp tolerance, DST rule, NULL-UTC ordering | Open |
| U-44 Kind/unit allowlists, sentinel table, plausibility bounds | Open, audit-gated |
| U-45 Existing local-history migration (volume, fields, replay) | Open |
| U-46 Impedance granularity + registry governance | Open |
| U-47 Profile-snapshot content / DOB handling | Open |
| U-48 Binding physical form (shared vs health-specific mapping table; ref digest/HMAC) | Open (semantics Accepted) |
| U-49 Manual-entry scope/timing (deferral Accepted for v1; owner confirmation) | Open |
| U-50 Correction-overlay feature (storage rule Accepted in D7) | Open (feature only) |
| U-51 Payload-archive scope/cap/retention (default none Accepted; numbers open) | **Open — blocks schema freeze** |
| U-52 PWA working-set sizing, trend definitions, chart-eligible metrics, note UX timing | Open |
| U-53 AI health consent granularity (H1/H2/H3 defaults proposed) | Open, U-20-gated |
| U-54 Cross-domain Health×Training displays (separate-panels rule Accepted in principle) | Open, post-v1 |
| U-55 Health export scope/format (owner-only canonical+provenance Accepted in principle) | Open, rides U-26 |
| U-56 Display-unit preference handling | Open |
| U-57 Health idempotency-retention confirmation + native-queue semantics detail | Open |
| U-58 Deferred-kind admission + source-retraction existence | Open, audit-gated |
| U-4 revoked-user end-state, U-8 per-user timezone, U-20 AI provider | Unchanged, still open |

Day attribution uses the per-record recorded timezone (verbatim
local + recorded assumption; derived UTC nullable until known);
household timezone is fallback only. This is the same narrowing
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
