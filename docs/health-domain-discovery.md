# Health domain discovery — body-composition acquisition architecture (M10.1)

- **Date:** 2026-12-12 · **Milestone:** M10.1 (architecture/documentation
  only — no application code, migrations, endpoints, or UI) ·
  **Starting HEAD:** `d4aaa104` on branch `2.0` ·
  **Decision record:** [ADR 0013](decisions/0013-canonical-health-domain-and-body-composition-architecture.md)
  (Accepted principles; OKOK specifics Conditional-Proposed, gated on
  the native-app audit U-38). This document is the synthesis record
  behind ADR 0013, produced by four bounded read-only reviews
  (domain model, privacy/governance, acquisition/API/offline,
  product/AI) reconciled by the lead architect. It mirrors the role
  [training-domain-discovery.md](training-domain-discovery.md) played
  for Training (M10.0), at smaller scope: the acquisition client
  already exists and works, so there is no transport-option study —
  only its audit.

> **M10.1.1 supersession note:** §12 below records the completed
> native-iOS audit. Where §§1–11 describe composition values as
> provider-reported, assume verbatim BLE originals, scale slots, or
> unknown computation location, **§12 (and ADR 0013 as amended)
> supersedes them** — composition is phone-calculated, there are no
> slots, and U-38 is narrowed (not closed). §§1–11 remain as the
> M10.1 historical record.

## 1. Executive summary

Recuerdos will own the permanent history of body-composition
weigh-ins. The existing native iOS OKOK scale application remains a
pure **acquisition client** (BLE + decoding + stable-reading
detection + local persistence); it is not, and must never become, the
permanent owner of health history. iOS Safari/PWA must never perform
Bluetooth acquisition. Health and Training stay separate canonical
domains: correlation displays may come later, merged entities never.

The canonical model is one **weigh-in event** owning many **metric
values** plus one frozen **profile snapshot** per measurement
([DOMAIN_MODEL.md](../DOMAIN_MODEL.md) §5.2). Only weight and impedance
are direct measurements; every other evidenced output (body-fat %,
water %, muscle %, protein %, bone mass, lean body mass, visceral-fat
score, basal metabolic rate, metabolic age) is a **vendor estimate**
computed by an unknown algorithm from impedance + profile inputs,
stored as reported with originals retained, bucketed so estimates
from different providers/algorithms/devices are never averaged or
trended together. Ingestion is a single-event POST into the existing
Go modular monolith (no gateway, no second database, no plugin
framework), authenticated by a per-device credential bound to a
subject-confirmed scale binding, idempotent by client-generated
event UUID, with a durable native-side outbox. Manual entry is
deferred past Health v1 (device-first). Everything that depends on
unverified OKOK internals is Conditional-Proposed (U-38…U-58).

## 2. Evidence and method

**Verified in this repository (docs/code read at `d4aaa104`;
no live device, scale, or app call was made):**

- Finance + auth are implemented; workout/health material was
  *Proposed* (DOMAIN_MODEL §5.2 sketch: canonical + original
  value/unit + provenance, private-by-default, U-10 open).
- ADR 0012 (Training) establishes the reusable principles this
  milestone adapts: field-level authority (D1), provider-neutral
  internal model with `origin_system` ≠ `via` (D2), subject-confirmed
  mapping with no inference and reject-don't-quarantine (D3),
  hash/idempotent sync with tombstone precedence (D4 — **not**
  transferred to a push source, ADR 0013 D4), staged offline posture
  (D6), reported/derived separation + purpose-limited payload
  archive (D7), principal-derived AI tools (D8).
- Server shape: one mux seam (`PrincipalFromRequest`), one Goose
  migration series (00001–00004), finance idempotency as
  `(principal, operation, key)` + fingerprint committed atomically
  (ADR 0011 D3), strict-body decode rejecting smuggled scope fields,
  principal-scoped bounded PWA collections.
- SECURITY_AND_PRIVACY already fixes health as owner-only with no
  shared scope (§§1, 3, 9) and a two-principal release-blocker bar.

**Prompt-supplied evidence for M10.1 (not repo-verified):** the
metric list above; that the scale/app uses age/height/sex/unit
preferences when producing estimates; that changing profile settings
alters live estimates without changing the saved weigh-in
(screenshot-demonstrated); that the native app detects/decodes
stable completed readings and keeps a local history.

**Explicitly unknown — must not be invented (audit U-38, §10):**
BLE services/frames/encoding and pairing; where estimates are
computed (scale firmware vs phone app vs cloud); algorithm
names/formulas/versions; impedance frequencies/segments/electrodes;
vendor metric keys, labels, units as transmitted, display
resolutions; sentinel values; score ranges; timestamp source and
timezone availability on-device; stable device event IDs; offline
scale memory behaviour; multi-profile/guest semantics; local store
technology and durability. No § below asserts any of these.

## 3. Metric taxonomy (evidence-bounded)

Value classes follow ADR 0013 D2 (health adaptation of Training's
seven): *provider-reported observation* (weight, impedance) ·
*provider-reported estimate* (all BIA outputs/scores) · *normalized*
(representation layer, never a semantic upgrade) · *derived-stored*
(reserved, unused v1) · *calculated* (read-time recomputation) ·
*subjective* (owner-originated manual values/notes) · *AI
interpretation* (never a measurement).

| Metric (`canonical_metric_id` candidate) | Class | Canonical unit candidate | Profile-dependent | Comparability rule |
|---|---|---|---|---|
| `weight` | observation | `g` (integer scaled) | No | Cross-source trending only as labelled segments; strict aggregates single-bucket |
| `impedance` | observation (raw BIA input) | `Ohm` | No | Never across providers/frequencies/segments; multiple rows/event possible (U-46) |
| `body_fat_percent` | estimate | `%` | Yes | **Never cross-provider/algorithm/device-class** |
| `water_percent` | estimate | `%` | Yes | Never cross-provider; denominator is vendor-defined |
| `muscle_percent` | estimate | `%` | Yes | Never cross-provider; skeletal-vs-total semantics vendor-bound |
| `protein_percent` | estimate | `%` | Yes | Never cross-provider |
| `bone_mass` | estimate | `g` if mass-delivered | Yes | Never cross-provider; never presented as DXA-equivalent; unit-split or park `unknown` if delivered as % |
| `lean_body_mass` | estimate (vendor) | `g` if mass-delivered | Yes | Vendor value ≠ Recuerdos-calculated lean mass — different classes, never one series |
| `visceral_fat_score` | estimate (opaque ordinal) | NULL (unitless) | Typically | Detail/table only in v1; no averages, no trends, no cross-provider numerals |
| `basal_metabolic_rate` | estimate | `kcal/d` *only if unit evidenced* | Yes | Detail/table only in v1; never assume delivered "calories" = kcal |
| `metabolic_age` | estimate (comparison score) | NULL (score, not years) | Yes | Detail/table only in v1; never an age measurement, never cross-provider |

Not evidenced, therefore not v1 metrics: BMI, fat mass,
subcutaneous fat, segmental values. If the audit finds them, they
enter as provider-reported estimates via registry admission (U-46/
U-58); Recuerdos-calculated BMI/fat-mass remain read-time
calculations. Percent-dimensions (`%` vs fraction) are never
converted without evidenced semantics; unitless scores get no
conversion at all. Exact integer scales/rounding/UCUM pinning are
U-39 (refines U-10); the retained verbatim original makes any later
re-scaling lossless.

**Comparability bucket (normative):** `(canonical_metric_id,
value_class, origin_system, method/algorithm incl. version or
unknown, device class, segment/frequency where applicable,
normalized_unit)`. `unknown` algorithm is its own bucket. Defined
unit conversion ≠ method equivalence. Detail view (§8) always shows
device/provider + method-or-"not provided by source" context;
untitled "Body fat %" charts are defects.

## 4. Canonical model summary (DOMAIN_MODEL §5.2)

- **`HealthMeasurementEvent`** — one weigh-in: client UUID identity,
  owner (derived, never inferred), `origin_system` (conditional
  name), `acquired_via`, binding FK, four separate version axes
  (contract/decoder/normalization/derivation), verbatim local time +
  recorded timezone + nullable derived UTC, server first-seen/
  ingested times, device provenance (server-side refs only),
  `capture_disposition` (`complete_for_source | partial |
  unreadable | manual`), deletion provenance (`owner_deleted`
  v1; `source_deleted` vocabulary only, inactive), payload hash.
  No `external_updated_at` is created to document absence; a stable
  device `origin_event_key` exists only if evidenced.
- **`HealthMetricValue`** — one metric occurrence: canonical ID via
  versioned map from verbatim vendor key/name (unknown parks as
  `unknown`, never guessed), value class, per-metric presence
  status, verbatim original value text + unit (unknown stays
  unknown), integer-scaled normalized value + unit after exactly
  one recorded conversion (NULL unless a defined conversion
  exists), method/algorithm/frequency/segment/quality fields only
  if actually supplied. At most one reported row per
  `(event, canonical metric, origin key, method discriminator)`;
  multi-frequency impedance rows are distinct occurrences.
- **`HealthProfileSnapshot`** — one immutable row per event:
  age-as-used (never DOB), sex category verbatim (no canonical
  ontology), height original + normalized-if-safe, unit preferences
  at measurement, activity/athlete modes only if supplied,
  disposition. Current profile lives in the vendor app (no
  Recuerdos profile entity in v1); snapshots never backfill.
- **Metric registry** — versioned system reference data (generic
  entries carry no private data); re-mapping re-normalizes from
  retained originals (derived layer only).
- **Deferred vocabulary (no shapes built):** `HealthEventNote`
  (sparse 1:1 owner row; vocabulary fixed, UX timing U-52),
  stored derived metric rows, and deferred kinds (blood pressure,
  heart rate, sleep, SpO₂, ECG, temperature, glucose, activity) —
  excluded before storage if encountered (H-14).

## 5. Ingestion and offline contract summary (ADR 0013 D4–D6)

- **Endpoint (proposed):** `POST /api/v1/health/measurement-events`
  (single-event, atomic) behind a per-device-install credential
  bound to one subject-confirmed mapping (digest-at-rest, shown
  once, revoke-to-kill, separate principal seam; browser sessions
  rejected on this route and vice versa). Strict bodies reject
  payload-borne `userId`/`householdId`/`visibility`/`source`.
  Values travel as decimal **strings**, never JSON floats.
- **Outcomes:** accepted `201` · duplicate `200` replayed ·
  `400` malformed · `401` credential · `422` validation / unknown
  contract major / `unsupported_unit` (core) · `409` reuse or
  cross-scope ID · `413` · `429`/`5xx` retryable. Permanent
  failures park visibly on-device; transient retry with backoff.
- **Identity/idempotency:** event UUID minted at stable-reading
  completion, persisted before first upload; UUID doubles as the
  idempotency key with payload fingerprint (API_CONTRACT §1.5);
  field-identical replay is a no-op; different-UUID-same-content
  accepted as distinct (possible-duplicate flag is advisory,
  owner-resolved — no automatic merging). Retention indefinite in
  v1 (U-57 confirmation).
- **Native outbox (its own durable store — finance outbox not
  reused):** queue-before-claim, per-entry owner fingerprint (no
  cross-principal replay, structurally), single-flight creation
  order, persisted retry count, explicit discard. Background
  delivery is OS-discretionary: **no loss is guaranteed, timely
  delivery is not** (stated honestly in §D6 of the ADR).
- **History migration:** per-event replay with original times/units;
  migration-minted UUIDs only if the existing store lacks stable
  IDs (provenance-marked; events without trustworthy recorded times
  are a U-45 disposition, never server-now).
- **Timestamps:** verbatim local + recorded zone/offset stored;
  UTC derived once, nullable; `ingested_at` is freshness only;
  skewed device clocks stored-as-reported, only impossible values
  reject (U-43).
- **Read API (proposed):** owner-scoped cursor list/detail of
  events, flat canonical series by kind, and server-computed
  summary/trend endpoints (API_CONTRACT §3.6). Device credential
  gets no read access. PWA: bounded principal-scoped collections,
  stale-labelled, detail on demand (U-52 sizing).

## 6. Privacy summary (ADR 0013 D3; SECURITY T-21…T-27)

Owner-only SQL on every path incl. ingest, trends, export, AI
tools; no visibility column; hidden ≡ missing `404`. Binding =
subject-confirmed `IntegrationMapping` semantics + health extension
(slot/device/subject digests, reverse uniqueness so two members
cannot claim one slot). Exact slot match or reject-and-drop — no
quarantine, no candidate hints, no profile-similarity matching;
bulk history buffers are checked per-event pre-storage (T-26). The
household owner gets no health read/mapping/credential rights.
Revocation cascades to mapping + credential + queued uploads
(never replayed cross-principal); rows become inaccessible to all
(U-4 end-state). Raw BLE frames never reach the server; any adapter
payload archive defaults to **none** in v1 (U-51). Profile snapshot
is restricted derivation-input PII: excluded from logs, external AI
egress by default, and matching. Audit is payload-free (mapping/
credential lifecycle, security rejections by generic class,
tombstone/export/purge); values, profile fields, device refs, and
payload hashes never appear in logs (route-pattern logging only).
Proposed new threats T-21 (misattributed weigh-in — the everyday
shared-scale risk), T-22 (credential/phone misuse), T-23 (raw
archive leak), T-24 (differential oracle via outcomes/status),
T-25 (profile-snapshot inference), T-26 (bulk-buffer third-party
deposit), T-27 (fabricated/replayed measurements) are recorded in
SECURITY_AND_PRIVACY §2 with honest severities.

## 7. Product and AI summary

**Health v1 experience (Proposed spec, ADR 0013 D5/D8):** weight
history (latest card, uncollapsed point series with labelled mean
overlays, summary strip, chronological list → detail); one
metric-picker composition view (percentages/masses charted
single-bucket with estimate badges; visceral score, BMR, metabolic
age, impedance detail/table only — no fabricated interval meaning);
measurement detail with full provenance (reported vs normalized,
device/method-or-"not provided", three distinct timestamps,
snapshot context or explicit not-provided, missing listed as
missing). **No composite panel, no summed/stacked percentages**
(vendor definitions overlap; sums >100 % are artefacts), **no
health verdicts** (no zones, bands, goals, or good/bad arrows in
v1). Trends are deterministic server calculations with exact
definitions (daily-mean basis, trailing 7/30-day means with
minimum distinct-day thresholds, period deltas in percentage
**points** for %-kinds, `insufficient_data` with counts — never
interpolation/fill/smoothing; definitions Proposed, U-52). Day
attribution uses the recorded measurement timezone; `ingested_at`
never determines day or ordering. Manual entry is **out of v1**
(D5). Cross-domain Health×Training views are post-v1,
separate-panels-only, causation-free (U-54).

**Future AI (gated on Roadmap 9 + U-20, Proposed):** read-only
deterministic owner-scoped tools (`list_health_measurements`,
`get_health_measurement`, `health_trend`, `health_period_summary`,
`compare_health_periods`), principal never a tool argument,
mandatory completeness metadata (snapshot time, covered range,
counts, bucket, `timezone_basis`, `derivation_version`). External
egress scopes H1 trend summaries / H2 measurement detail / H3
profile+raw (H3 excluded by default, separate opt-in; device refs
never egressed; U-53). Diagnosis, healthy verdicts, metabolic-age
interpretation, BMR prescriptions, targets, injury prediction, and
causation are refused; "what did the scale report?" may be answered
only by restating the labelled tool value.

## 8. First-release boundary

**In:** native-app single-event ingestion (D5 contract) · permanent
canonical+original storage with provenance · owner-scoped
history/read/trend API · basic weight + composition history UI ·
owner tombstone/restore of imported events · (later, gated)
owner-scoped read-only AI tools.

**Explicitly deferred:** blood pressure, heart rate, sleep,
SpO₂/ECG/temperature, nutrition, medication, clinical records ·
manual entry creation UX (U-49) · correction overlay (U-50) ·
generic wearable/HealthKit framework · goals/zones/alerts ·
predictive/diagnostic features · shared/household health scope ·
health export endpoint (own gate, U-55) · cross-domain views
(U-54) · event-note UX (vocabulary fixed, U-52).

## 9. Verification required on the real app/device (before implementation)

These are the U-38 audit questions. **No schema field, registry
entry, or endpoint payload may be frozen on assumed answers.**
None was verified in M10.1 (no live call, no app audit).

| ID | Question | Blocks |
|---|---|---|
| V13 | Stable-reading rule: completion signal, can one weigh-in emit multiple completions, dedupe of advertisements/streaming samples, lock-out window | Single-mint guarantee (D4) |
| V14 | Computation location per metric (scale/phone/cloud) and algorithm identity/version as transmitted, if any | `origin_system`, buckets |
| V15 | Complete emitted metric inventory with vendor keys/labels, units, resolutions, and scale semantics (incl. score ranges, sentinel values) | Registry (U-39/U-44/U-46) |
| V16 | Profile fields actually maintained/used (slot selection automatic/manual/absent, age/height/sex fields, DOB-only?, athlete/activity modes) | Snapshot (U-47), binding (U-41) |
| V17 | Timestamps: clock source, timezone/offset availability at weigh-in, DST/travel behaviour, resolution, offline scale memory timestamps | Timestamps (U-43) |
| V18 | Local store: technology, transactional durability, survival across kill/update/reinstall, backup inclusion, encryption | Native outbox (D6) |
| V19 | Existing history: count/range/fields/stable IDs, editability, prior syncs (HealthKit/cloud second source of truth?), guest/unattributed events present? | Migration (U-45) |
| V20 | Device identity available (model/firmware/serial-class refs), multiple scales, minimum iOS, background entitlements declared, any retraction/deletion signal | Binding, lifecycle (U-58) |

## 10. Risks, unknowns, decisions, and non-goals

- **Accepted (ADR 0013 D1–D4, D6–D8):** Recuerdos owns permanent
  history with field-level authority; provider-neutral event model
  with estimate/observation separation and comparability buckets;
  subject-confirmed binding, no inference, reject-ambiguous;
  per-device digest credential on a separate seam; client-UUID
  idempotent atomic ingest; no covered-window tombstones;
  frozen snapshots; default-deny raw payloads; native outbox as
  its own store; direct monolith ingestion; device-first v1.
- **Conditional-Proposed:** all OKOK specifics (registry, units,
  scales, algorithms, sentinel table, impedance granularity,
  archive) pending U-38.
- **New unresolved:** U-38…U-58 (SPECIFICATION_REVIEW §3g). U-10
  is narrowed by U-39, not closed. U-4/U-8/U-20 unchanged.
- **Non-goals (reaffirmed):** no PWA Bluetooth; no generic
  healthcare platform from a scale integration; no medical
  interpretation or diagnosis; no shared health scope; no separate
  health service/database; no plugin framework; no modification of
  the native app in this milestone (its audit is a separate,
  later task).

## 11. Verification of this discovery (git & docs)

M10.1 is documentation-only on branch `2.0` from `d4aaa104`. Each
slice is committed independently with `make docs-check` green
between slices; no application code, migration, endpoint,
dependency, or native-app file is touched, and nothing is pushed.
The milestone report records exact test outcomes (documentation
checks only — no code tests exist or were run for health).

## 12. M10.1.1 reconciliation — native iOS audit (2026-12-12)

**Evidence:** source audit (read-only) of the adapted openScale iOS
app, `master @ d20dffa429251fb59bc46157f93aa1ee6f71fc18` (`ios/OkOkScale/`),
by four bounded reviewers reconciled by the lead. No device, scale,
or deployed-build call was made; the openScale tree was not modified.
Verdicts below are per V-item (§9 definitions). HEAD corrections to
M10.1 working assumptions are marked †.

**Actual pipeline:** scale broadcasts weight (+ impedance V20/C0
only) → parser converts to kg/Ω `Float` (raw unit/divider discarded†;
V20/VF0 assumed kg) → scan stops at first final frame, 5–400 kg gate
decides saving (gate runs *after* stop†; no latch†) → `OkOkV2Lib`
calculates all nine composition outputs **on the phone** from
weight + impedance + current profile (age Int, sex flag, height-cm
`Float`) → saved with persisted UUID (`OkOkMeasurement.id`) and
`Date()` processing instant (no tz stored†) into whole-file JSON
(silent decode-failure → empty → overwrite on next save†).

| Metric | Class (corrected) | Unit / precision | Evidence |
|---|---|---|---|
| weight | direct BLE, client-normalized | kg `Float`; frame dividers 1/10/100 discarded | `OkOkParser.swift` V20/V11/VF0/C0 paths |
| impedance | direct BLE (V20/C0; `nil` = unsupported V11/VF0) | Ω, raw/10 (0.1 Ω steps; 0.0 = sentinel) | parser `:150,260` |
| body_fat_percent | client-calculated | % 0–100, clamped 5–45 | `OkOkV2Lib.swift:106-108` |
| water_percent | client-calculated (0-suppressed age≤17) | %, clamped 20–85 | `:57-70` |
| muscle_percent | client-calculated (own SMM-mass formula, unclamped %) | % | `:30-35` |
| protein_percent | client-calculated, internally derived | %, unclamped | `:118-122` |
| bone_mass | client-calculated residual (`1–4 kg` clamp) | kg `Float`† (not g/%) | `:77-81` |
| lean_body_mass | client-calculated (`weight − fatMass`) | kg `Float`† | `:26-28` |
| visceral_fat_index | client-calculated vendor-formula index | unitless `Float` 1–60† (not integer) | `:83-94` |
| basal_metabolic_rate | client-calculated (Harris-Benedict coefficients, unnamed in source; **no impedance input**; `/d` not client-labelled) | kcal `Float`, unclamped | `:110-116` |
| metabolic_age | client-calculated vendor-formula index | unitless `Int`, clamped 18–80, published 10…99 (0-suppressed age≤17 → filtered) | `:172-187` |

No formula/decoder/calculator version is persisted anywhere†
(`V2` is lineage, not a version); Android differs (C0-only inline,
V20 deferred) so platform × variant is provenance. BMR coefficients
are the Harris–Benedict equations as implemented — the source does
not name them, and Android calculations are never silently adopted.

| ID | Verdict | Result (evidence in §12 table notes / ADR 0013 D2–D5) |
|---|---|---|
| V13 stable-reading/dedupe | **Partially verified; single-mint contradicted** | Real flags V20/C0; V11/VF0 always-final; scan-stop is the only intra-scan guard, no latch → restart duplicates. Latch = required prerequisite. Only C0 is hardware-verified in repo |
| V14 computation location | **Verified (phone-local†); version unresolved** | All composition by phone `OkOkV2Lib`; scale broadcasts weight/impedance only; no version transmitted/stored |
| V15 metric inventory/units/sentinels | **Partially verified** | Client inventory closed (above); no scale-transmitted composition keys/labels; resolutions/clamps/sentinels evidenced (DOMAIN §5.2.2); display rounding ≠ stored `Float` |
| V16 profile fields | **Verified for this app; slot assumption contradicted†** | Single global age/sex/height-cm; no DOB/activity/athlete/slots/selection; fabricated default 30/male/175 if unset; historical inputs lost |
| V17 timestamps | **Partially verified; tz/local contradicted†** | Phone `Date()` at processing, `.iso8601` JSON; no tz/offset/local capture; no scale clock/memory — unscanned weigh-ins produce no event |
| V18 local store | **Partially verified; durability contradicted†** | Atomic whole-file JSON, swallowed errors, silent-empty decode → overwrite on next mutation; no version/backup/encryption; sideload-reinstall survival unanswerable from source |
| V19 existing history | **Partially verified; volume/guest open** | Fields/UUIDs known (reuse verbatim), delete-only, no prior sync/cloud; count/range/variant mix require inspecting the actual `measurements.json` (owner check); "guest" does not exist in-app |
| V20 device identity/retraction | **Partially verified; mostly absent†** | C0 MAC in frame, dropped before storage; company-ID high byte per-frame noise; no model/firmware/serial; min iOS 17; foreground-only; no retraction signal |

**U-38 final status: narrowed, not closed.** Settled for this app:
computation location, metric inventory, profile inputs, timestamp
source, store technology, UUID stability, absence of slots/network/
retraction. Remaining owner-operated checks: inspect the real
`measurements.json` (volume/range/variants/corruption), confirm the
deployed build matches audited source `d20dffa`, confirm the
household scale's variant/unit configuration (esp. V20 assumed-kg),
real-electrode impedance sanity, and sideload/backup survival.
**U-51 closed:** no server raw-BLE/payload archive in v1 (frames can
carry a MAC; nothing archived is necessary). **Schema/API freeze:
NOT READY** — blockers U-39 (scales/`Float` formatting), U-40
(registry strings), U-42 (extensions), U-43 (tolerance/ordering),
U-44 (hard bounds), U-47 (snapshot encodings), U-48 (binding form),
plus the owner checks above. Event-envelope principles are
freezeable (ADR 0013 Non-decisions).

**Implementation prerequisites.** *iOS (none exist today):* latch;
frozen snapshot (+ default-profile flag); opaque local `deviceSlot`
(C0 MAC on-device only — smallest addition, ADR 0013 D5);
corruption-safe versioned persistence **before** outbox/migration;
durable outbox; UUID reuse; ack/retry classification; sync-aware
deletion; calculator+decoder stamps; local+tz+offset capture; raw
weight retention at parse (or permanent client-normalized labelling);
pairing/Keychain credential. *Recuerdos:* final schema after
blockers; credential + subject-confirmed binding; atomic idempotent
ingest + duplicate ack; owner-scoped reads; two-principal suites;
legacy importer (degraded provenance, subject-confirmed). *Parallel:
backend credential/ingest against a mock client ∥ iOS persistence
fix → outbox; schema freeze gates both real paths; legacy migration
last.* Full disposition: SPECIFICATION_REVIEW §3h.

## 13. M10.1.2 freeze resolution (2026-12-13) — ADR 0014

**Method:** four bounded read-only reviews (metric registry U-39/U-40;
validation/sentinel/wire U-43/U-44/U-47; device binding U-48; API
U-41/U-42/U-55/U-57) reconciled by the lead, plus one lead documentary
check (UCUM 2.3 official table). Decision record:
[ADR 0014](decisions/0014-health-schema-freeze-resolution.md);
normative tables in DOMAIN_MODEL §5.2 (registry/presence/snapshot/
binding) and API_CONTRACT §3.6 (wire/fingerprint/outcomes). §§1–12
above remain the M10.1/M10.1.1 record. No device/app call; U-38 owner
checks unchanged (§12 list).

**Registry (Conditional-Proposed):** 11 metric IDs as audited
(`visceral_fat_score`→`visceral_fat_index` corrected; bone/lean in
`kg`; BMR in `kcal`, never `kcal/d`). Unit strings are verified
UCUM 2.3 codes `kg`/`Ohm`/`%`/`kcal`, NULL for indexes. Scales:
×1000 weight/bone/lean/percents/BMR/visceral, ×10 impedance, ×1
metabolic-age; `round_half_up` on the exact decimal string at the
normalized layer only (truncation rejected; originals verbatim and
authoritative, so re-scaling is a `normalization_version` bump).
Provenance strings: `okok`; `calculation_location ∈
none|native_client|recuerdos_server|unknown_legacy`; calculator
`none` (direct) / `okok_v2lib_ios_port`; decoder `okok_parser_ios`;
legacy `unknown_legacy` pins per ADR 0014 D1.4. Bucket gains
`normalization_version`. Promotion gates: U-38 owner checks + pinned
client decimal formatter with golden vectors.

**Validation/wire (sentinel matrix Accepted-evidenced; bounds
Conditional-Proposed):** three tiers — wire/dimensional impossibility
rejects whole-event, app clamps/gates are censoring labels only
(never rejection bounds), surprising-but-representable stores
flagged. Presence precedes dimensional checks; full variant×age
matrix in DOMAIN_MODEL §5.2.2. New clients send presence + explicit
nulls, never `0`-as-absence. Hard rejects (reported): negatives,
percent `<0`/`>100`, fractional `metabolic_age`, weight not reported.
Timestamps: `Z`-form instant, verbatim local, IANA + offset
`[-43200,+50400]`, DST gap/ambiguity ⇒ NULL UTC + status (no
shifting), offset wins disagreements, minimal impossible-set only,
skew stored flagged at ingest, NULL-UTC sorts last and is excluded
from instant-windowed trends. Snapshot encodings pinned (integer age,
verbatim sex pair, cm decimal-string height, server-derived metres,
required `profile_config_status`, server-assigned disposition;
fabricated-default stored flagged, never rejected).

**Device (semantics Accepted; slot/digest Conditional-Proposed):**
one collapsed slot identity — SHA-256 of a UUIDv4-random on-device
`deviceSlot` label (MAC on-device lookup key only, never uploaded or
digested); NULL means not-produced (never the string `"unknown"`).
Active-only reverse uniqueness; 1 credential ↔ 1 mapping ↔ 1 user;
rotation/slot-change/replacement consequences and the revocation
cascade per ADR 0014 D3. Physical table/digest DDL stays Open
(owner picks) — layer 4 NOT FROZEN.

**API (frozen at HTTP level):** idempotency `(resolved-user,
health.measurement_event.create, eventId)` body-authoritative;
precedence auth → decode → fingerprint-before-state → conflict →
version → attribution → validation; minimal ack
`{eventId, replayed}`; ambiguous attribution ⇒ generic
`422 validation_failed` (new pin). Fingerprint: server-defined
domain-separated SHA-256 over canonical JSON of the decoded DTO
(verbatim decimal strings — `"72.0" ≠ "72.00"`; `clientCreatedAt`
excluded; `payload_hash` is the fingerprint). Extensions/minor:
unknown major fails closed, higher minor only inside `extensions`
(stored `reported_only`, reserved keys reject). Credential wire:
Bearer-only ingest seam, byte-identical generic `401`, no-grace
rotation. Retry classes: success / retryable / permanent-park, with
`401` pause-until-repair-to-same-owner distinct. U-55 export remains
principle-only (rides U-26).

**Freeze verdicts:** ① canonical event schema **FROZEN** ·
② metric registry **CONDITIONAL** (promotion gated) ·
③ API contract **FROZEN** (ingest; numeric caps deferred) ·
④ database representation **NOT FROZEN** · ⑤ native iOS payload
**NOT FROZEN** (target wire spec frozen; audited app produces none of
it yet). Full disposition: SPECIFICATION_REVIEW §3i. No code changed.
