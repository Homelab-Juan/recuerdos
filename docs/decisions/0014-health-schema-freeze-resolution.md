# ADR 0014 — Health schema freeze resolution

> **Forward pointer (2026-01-01):** extended by
> [ADR 0035](0035-healthkit-activity-sleep-workout-contract.md): the
> frozen `1.x` weigh-in contract is unchanged; HealthKit activity, sleep,
> workouts and body mass use the additive `2.0` route and tables. (M10.1.2)

## Status

Conditional-Proposed — the M10.1.2 freeze resolution for Health
([ADR 0013](0013-canonical-health-domain-and-body-composition-architecture.md)
principles are unchanged and remain Accepted). This ADR records, per
reviewed U-item, what is **Accepted**, what is frozen as
**Conditional-Proposed** (adopted tables/strings an implementation may
build against, promotable to Accepted only when the named evidence
lands), and what stays **Open** behind owner-operated checks. It does
not close U-38, does not change ADR 0012 (Training), U-51 (closed: no
raw archive), or any preserved boundary in ADR 0013 D1–D8/D5.

Evidence base: ADR 0013 as reconciled M10.1.1 (native iOS source audit,
openScale `master @ d20dffa`, read-only), DOMAIN_MODEL §5.2, API_CONTRACT
§3.6, SPECIFICATION_REVIEW §3h, and four bounded read-only M10.1.2
reviews (metric registry; validation/sentinels; device identity; API
contract) reconciled by the lead. One external documentary check was
made by the lead: UCUM 2.3 unit codes (see D1.3). No device, scale, or
deployed-build call was made; no personal measurement, device-model
detail, formula version, or owner consent is asserted anywhere below.

Normative homes for the frozen specifics (this ADR records the
decisions; those documents carry the tables implementers read):

- Metric registry, presence/sentinel tables, snapshot encodings,
  binding/credential semantics: [DOMAIN_MODEL.md](../../DOMAIN_MODEL.md)
  §5.2 and H-invariants.
- Wire encoding, fingerprint, outcome/retry taxonomy, credential wire
  contract: [API_CONTRACT.md](../../API_CONTRACT.md) §3.6.
- Synthesis/disposition record: [health-domain-discovery.md](../health-domain-discovery.md)
  §13 and [SPECIFICATION_REVIEW.md](../SPECIFICATION_REVIEW.md) §3i.

## D1. Metric registry (U-39, U-40, U-10, U-46 governance slice)

### D1.1 Canonical metric IDs (Conditional-Proposed)

Exactly eleven v1 metrics, provider-neutral IDs with vendor keys kept
separately in `origin_metric_key` (DOMAIN_MODEL §5.2.2). The pre-audit
candidate `visceral_fat_score` is corrected to `visceral_fat_index`
(audited `Float` index, not an integer score); bone/lean units corrected
`g`→`kg`; BMR unit `kcal/d`→`kcal` (per-day denominator is
formula-implied, never client-labelled — the ID
`basal_metabolic_rate` is kept with the registry note "unit `kcal`,
per-day unlabelled" and is display-hazard-flagged, never rendered
"`kcal/d`").

| `canonical_metric_id` | Class / calculation | Presence on audited variants |
|---|---|---|
| `weight` | direct observation, client-normalized kg | reported (all variants) |
| `impedance` | direct observation, client-normalized Ω (V20/C0) | reported or `unsupported`/`sentinel_missing` (D2) |
| `body_fat_percent`, `water_percent`, `muscle_percent`, `protein_percent` | client-calculated estimates, `%` 0–100 | per presence matrix (D2) |
| `bone_mass`, `lean_body_mass` | client-calculated estimates, kg | per presence matrix |
| `basal_metabolic_rate` | client-calculated estimate, kcal (no impedance input) | per presence matrix |
| `visceral_fat_index` | client-calculated vendor-formula index, unitless `Float` | per presence matrix; detail/table-only |
| `metabolic_age` | client-calculated vendor-formula index, unitless `Int` (not years) | per presence matrix; detail/table-only |

Lib-only formulas (`getScore`, obesity, ideal weight) remain excluded;
admission is registry + ADR amendment only (U-46 governance, D1.6).

### D1.2 Units (Conditional-Proposed; UCUM pin resolved)

Canonical unit strings: `kg` (weight, bone_mass, lean_body_mass);
`Ohm` (impedance — ASCII form; `Ω` is display-only); `%` (four percent
kinds, 0–100 scale, never fractions); `kcal` (basal_metabolic_rate);
SQL NULL for both indexes (never the string `"unitless"`).

**UCUM pin (closed as a lookup):** these four strings are exactly the
UCUM 2.3 (2026-12-08, official table at ucum.org, checked 2026-12-13)
case-sensitive codes `kg`, `Ohm`, `%`, `kcal`. Limited conformance
(literal comparison of a closed v1 enumeration) is sufficient; no UCUM
expression algebra is adopted in v1. Any future unit outside this set
is a registry admission decision, not a silent extension. U-10 is
thereby answered (UCUM codes, plain-string storage); its remaining
representation content lives in U-39 below.

### D1.3 Integer scales, decimal conversion, rounding (Conditional-Proposed)

`normalized_value_scaled = round_half_up(original_decimal × scale)`,
parsed from the delivered decimal **string** with exact decimal
arithmetic (never binary float server-side). Truncation is rejected
(it is off-by-one-quantum on roughly half of binary32-derived values).
`original_value_text` is retained byte-for-byte beside the normalized
value and is authoritative; rounding touches only the derived
(normalized) layer, so a scale/rounding change is a
`normalization_version` bump with total re-normalization from originals
— never an update to client-delivered text (ADR 0013 D7/H-5).

| Metric(s) | Scale | Quantum | Why |
|---|---|---|---|
| `weight`, `bone_mass`, `lean_body_mass` | ×1000 | 1 g | Exact vs evidenced frame dividers (≤100); 1 g commensurability across masses |
| `impedance` | ×10 | 0.1 Ω | Exact vs evidenced `raw/10` step; finer scales would only encode formatter noise |
| four `*_percent`, `basal_metabolic_rate`, `visceral_fat_index` | ×1000 | 0.001 unit | Representation choice for computed `Float`s (no evidenced source step); preserves ≤3 dp exactly |
| `metabolic_age` | ×1 | 1 | Exact — source is `Int` |

Deviation record: a reviewer proposed hard-rejecting values not exactly
representable at the pinned scale. Rejected by the lead — computed
`Float` outputs routinely carry longer decimal tails, so rejection
would fail ordinary payloads; the retained verbatim original is the
exact record and the normalized integer is admittedly a rounded
representation, recorded as such by `normalization_version`.

Preconditions that keep this Conditional-Proposed rather than Accepted:
(1) the future client pins **one** deterministic `Float`→decimal
formatting rule with golden vectors (no rule is evidenced today; Swift
shortest-round-trip printing is a candidate, not a fact); (2) the
legacy importer captures the JSON numeric token from
`measurements.json` verbatim, or legacy "originals" are reconstructions
(U-45). The outbox already stores the full payload (ADR 0013 D6), so
string-identical resend — on which fingerprint equality depends (D4) —
is the client's duty to preserve.

### D1.4 Provenance registry strings (U-40; Conditional-Proposed)

| Field | Frozen values |
|---|---|
| `origin_system` | `okok` (acquisition ecosystem for direct values only; never read as authoring composition values) |
| `calculation_location` (per value) | `none \| native_client \| recuerdos_server \| unknown_legacy` |
| `calculator_id` (direct values) | explicit string `none` (not NULL — bucket determinism) |
| `calculator_id` (audited iOS composition) | `okok_v2lib_ios_port` (bare `OkOkV2Lib` rejected: `V2` is lineage, and Android/iOS implementations differ; the registry entry pins source commit `d20dffa` + golden vectors once the deployed-build check lands) |
| `decoder_id` (per value, client-delivered) | `okok_parser_ios` |
| Legacy rows | direct: `calculation_location=none`, `calculator_id=none`, `decoder_id=unknown_legacy`; composition/index rows: all three `unknown_legacy` (never a guessed `OkOkV2Lib`; own comparability bucket forever unless a registry-versioned reclassification — never an `UPDATE` — is later evidenced) |

`decoder_id` is implementation lineage; the event-level
`decoder_version` is the client build stamp captured at finalization.
The future client stamps immutable calculator + decoder build constants
per event (ADR 0013 D5 prerequisite 9); an unrecognized stamp never
maps silently to a known calculator (own bucket). Any formula change
mints a new `calculator_id`; there is no separate calculator-version
field.

### D1.5 Comparability bucket correction

`normalization_version` joins the H-8 bucket tuple (it was absent):
values normalized under different versions never mix in one aggregate
until a total re-normalization has run. `unknown_legacy` remains its
own bucket value in every dimension.

### D1.6 Registry governance (U-46 slice; Conditional-Proposed)

Entries are immutable once used by stored rows; a semantic change
(unit, scale, class, calculator applicability) mints a new entry/version
and re-normalizes from retained originals where defined. Admission of
new metrics/kinds requires registry entry + ADR amendment (ADR 0013
H-14). Physical form (seeded table vs code constants) is an
implementation choice that must preserve immutability and versioning.

## D2. Validation, presence, wire encoding (U-44, U-43, U-47)

Full tables live in DOMAIN_MODEL §5.2.2/§5.2.3 and API_CONTRACT §3.6;
the decisions are:

### D2.1 Three tiers, never collapsed (Accepted principle; table Conditional-Proposed)

1. **Wire/dimensional impossibility** — unparseable or non-finite decimal
   text, JSON numbers where decimal strings are required, scaled
   int64 overflow, kind/unit mismatch, sign/scale-domain violation
   (D2.3), impossible timestamp (D2.4): **hard-reject the whole event**
   (`422`; HTTP form in D4).
2. **App-derived bounds** (parser 5–400 kg save gate; calculator clamps
   body-fat 5–45, water 20–85, bone 1–4 kg, visceral 1–60,
   metabolic-age 18–80 with 10…99 publication gate): **provenance/
   censoring labels only, never server rejection bounds.** A clamp
   censors; it does not invalidate a frozen client output. Values at a
   clamp bound are labelled potentially censored in detail.
3. **Physiologically surprising but representable**: stored flagged; no
   plausibility filter in v1 (already Accepted).

Presence classification runs **before** dimensional validation: an
evidenced sentinel cell is `sentinel_missing` even though literal `0`
would otherwise be a value.

### D2.2 Presence matrix (Accepted — audit-evidenced; wording corrected)

The audited sentinel/presence mapping is **Accepted (evidenced)**, not
"Accepted-proposed": V11/VF0 ⇒ impedance + all composition
`unsupported`; V20/C0 impedance `0.0` ⇒ impedance `sentinel_missing`,
all nine composition outputs `missing` (all-or-nothing publication,
BMR included); impedance > 0 with age ≤ 5 ⇒ impedance `reported`,
composition `missing`; age 6–17 ⇒ water/protein/visceral literal `0`
= `sentinel_missing`, metabolic-age filtered absent = `missing`, other
outputs `reported`. `not_applicable` has no v1 metric×weigh-in case
(reserved); `unreadable` is vocabulary-only (unparseable wire text is a
Tier-1 rejection, not an `unreadable` row). Precedence:
variant-unsupported > impedance-zero > age≤5 > age 6–17 suppression.
**Impedance zero is a sentinel only on V20/C0-evidenced records**; an
unevidenced zero is a flagged reported value (H-7). The legacy importer
maps a zero to a presence state only where the legacy record itself
evidences the mechanism (variant + age are irrecoverable for legacy
rows — snapshot `missing` forever); otherwise the zero is retained
verbatim as a flagged reported value. New clients must never encode
absence as `0`: non-reported means `presenceStatus` + explicit `null`
value/unit (D2.3), and a `reported` `"0"` in an evidenced sentinel cell
of a new-contract event is a presence/value mismatch (Tier-1 reject).

### D2.3 Wire value encoding (Conditional-Proposed)

Every `values[]` entry carries `kind`, required non-null string
`presenceStatus ∈ reported|missing|unsupported|not_applicable|unreadable|sentinel_missing`,
decimal-string `value` (non-null iff `reported`; explicit `null`
otherwise; JSON numbers forbidden), and `unit` verbatim (required iff
`reported` for unit-bearing kinds; `null` for indexes even when
reported, and for all non-reported entries). A v1 `weigh_in` payload
contains exactly one entry per v1 registry metric for known kinds —
omission is malformed, not `missing` — plus any extension entries
under D4's tier (§4.3 of API_CONTRACT §3.6). Normalized
value/unit are server-derived only; clients never supply them.
Decimal grammar: optional `-`, digits, optional `.`+digits; `-0`
parses to 0 (presence rules decide), original text retained. Hard
rejects when `reported` (Conditional-Proposed): any negative value on
all eleven metrics; percent kinds `<0` or `>100` (scale-domain
violation — a wire `0.25` means 0.25%, never auto-converted; fraction
units for percent kinds are kind/unit mismatches); fractional text for
`metabolic_age` (strict integer grammar — `"30.0"` rejects); weight
`presenceStatus ≠ reported` on a weigh-in (a weightless weigh-in is not
stored as `partial`). Excess decimal places on `Float`-origin kinds are
**not** rejected (D1.3 rounding); scaled int64 overflow is.

### D2.4 Timestamps (U-43; Conditional-Proposed)

Encoding: `measuredInstant` is an RFC 3339 UTC string ending `Z`
(offset forms reject in this field; fractional seconds allowed);
`measuredLocal` is verbatim local date-time text stored byte-for-byte
(grammar pinned with the future client's capture format — semantics
frozen now, grammar Open until that format exists); `measuredTimezone`
is an IANA name (`null` = unknown, never defaulted); 
`measuredOffsetSeconds` is a JSON integer in `[-43200, +50400]`.
Both-supplied disagreement: the instant wins for `measured_at_utc`
(basis `instant_reported`), local/tz/offset retained verbatim with a
stored `timestamp_disagreement` flag. Derivation from local+tz is
performed only when the mapping is unique: DST gap ⇒ UTC NULL + flag
`dst_gap` (never shift); fall-back ambiguity ⇒ derive only if a supplied
offset matches exactly one occurrence, else NULL + `dst_ambiguous`;
offset without tz derives arithmetically; tz+offset disagreement ⇒
**explicit offset wins** for the instant, flagged, day attribution still
by tz. Minimal impossible-reject set: unparseable/invalid calendar
values, instant before `1970-01-01T00:00:00Z`, year >9999, basis/format
mismatches above, and neither-basis events (a stored NULL-UTC row can
then arise only via legacy timeless migration or failed DST derivation,
both flagged — derivation-status storage is a schema requirement, D5).
Skew is stored flagged, never rewritten and never rejected for
plausibility: future-at-ingest, epoch-exact (`epoch_suspect`), and the
DST/offset flags above are recorded at ingest (they cannot be
recomputed later); merely old timestamps are legitimately offline/
legacy uploads. Ordering: `measured_at_utc DESC, id ASC`, NULL-UTC rows
last (group ordered by `first_seen_at DESC, id ASC`); NULL-UTC events are
excluded from all instant-windowed trends/aggregates in v1 and are
never placed by `ingested_at` or household-timezone fallback.

### D2.5 Profile snapshot encodings (U-47; Conditional-Proposed)

Content stays exactly age/sex/height-cm + configured-vs-fabricated
flag (Accepted). Encodings frozen here: `age_years` JSON integer;
sex as a verbatim string pair (`sex_category_reported` +
`sex_encoding_reported`, both present or both null; no ontology, no
normalization); height as decimal string + verbatim unit (audited:
`cm`), normalized metres server-derived only (never client-supplied);
`profile_config_status` enum required on every new device event;
`snapshot_disposition` is server-assigned (`missing`/`not_applicable`
⇒ all inputs NULL, hard invariant). Deviation record: a height with an
unknown unit is accepted verbatim with normalized NULL and disposition
still `complete_for_source` (completeness describes supplied inputs,
not conversion availability). Fabricated-default profiles are stored
flagged, never rejected (rejecting them would reject the audited app's
only unset-profile mode); profile trust never affects attribution (D3).
Exactly one snapshot row per event for every v1 source. Exact
`sex_encoding_reported` token values pin with the calculator registry
entry (D1.4) — field presence/semantics frozen, first token value
Conditional-Proposed until the client stamps it.

## D3. Device identity and binding (U-48; U-41 binding slice)

Canonical semantics below are **Accepted** unless marked
Conditional-Proposed; the physical DDL split waits on the owner picks
named in D5.

- **Slot identity (Conditional-Proposed):** for v1 the two legacy
  digests (`device_ref`, `slot_ref`) collapse to **one** server-side
  slot identity: the digest of a client-generated opaque `deviceSlot`
  label — UUIDv4-random (122-bit), minted once per (install × physical
  scale), persisted on-device, retrieved locally keyed by the C0 MAC
  which never leaves the device. A MAC-derived label is prohibited
  (re-imports brute-forceability/correlation). `(device_ref, slot_ref)`
  pair-uniqueness vocabulary is retained for a future multi-slot scale
  transmitting a real slot ID. `device_class_reported` (variant) is
  non-identifying provenance, not identity.
- **Digest (Conditional-Proposed):** server stores
  `SHA-256(canonical label bytes)` (122-bit random label ⇒ plain
  SHA-256 is sound, mirroring the credential digest); byte form and
  column type pin at DDL time. HMAC rejected for v1 (key custody buys
  nothing once label entropy is mandated). Never digest a MAC, email,
  name, or profile field. NULL slot means "not produced" — the string
  `"unknown"`/`""` is never stored as a slot value (it would falsely
  collide and falsely match).
- **Mapping lifecycle (Accepted):** subject-confirmed only; unmap ⇒
  credential revoked, rows stay; remap is a new segment with explicit
  retain-vs-tombstone choice (no invented default — the owner chooses
  at remap time); `owner_user_id` snapshotted at ingest never changes.
- **Reverse uniqueness (invariants Accepted; index form
  Conditional-Proposed):** at most one active mapping per
  `(household, user, origin_system)`, per
  `(household, origin_system, external_subject_ref_digest)` where
  present (inert in v1: the audited client has no external subject —
  never fabricated from email/profile), and per
  `(household, origin_system, slot_digest)` where a slot exists.
  Active-only partial uniqueness (remap after unmap stays possible);
  NULL slots never collide. Uniqueness is enforced at activation.
- **Credential binding (Accepted cardinality; slot-change consequences
  Conditional-Proposed):** 1 credential ↔ 1 mapping ↔ 1 user; rotation
  revokes the old credential immediately, mapping/slot unchanged;
  a presented non-NULL slot mismatching the bound slot rejects
  pre-storage, and slot (re)enrollment requires subject confirmation
  (no auto-enroll on first sight); a NULL event slot under a slotted
  binding still attributes by bound-profile assertion (the client
  cannot produce a label for that variant). At most one active
  credential per mapping.
- **Replacement (Conditional-Proposed, derived from the Accepted
  cardinality):** new install ⇒ new credential + fresh subject
  confirmation, old mapping ends as a segment (retain/tombstone choice)
  and its credential is revoked. Scale-only replacement on the same
  install = slot update, credential unchanged. History continuity is
  keyed by `owner_user_id`, never by device.
- **Attribution (Accepted):** exact slot match where produced, else
  bound-profile assertion (T-21 residual accepted); ambiguous events
  rejected pre-storage, nothing stored, no quarantine, generic outcome
  (code assigned in D4); legacy migration only on explicit subject
  confirmation. Binding, profile trust, and future guest/no-profile
  selection are three orthogonal axes — fabricated-default ≠ guest.
- **Revocation cascade (Accepted):** subject unmap → `unmapped` +
  credential revoked; membership/disable → `revoked` + credential
  revoked + sessions killed in one audited lifecycle; queued uploads
  from a revoked principal are rejected per request and never replayed
  under another credential/session; reactivation requires fresh
  confirmation. Rows are never deleted or moved by any cascade.

## D4. API contract (U-41, U-42, U-55, U-57 slices)

HTTP-facing specifics live in API_CONTRACT §3.6; decisions:

- **Idempotency scope (Conditional-Proposed-freeze):**
  `(principal, operation, key)` with `principal` := the **resolved
  owner user** (credential → digest → mapping → bound user), so replay
  survives credential rotation/re-pairing for the same user; 
  `operation = health.measurement_event.create`; `key = eventId`
  (body-authoritative: a differing `Idempotency-Key` header is `400`;
  no header is required). Same principal+key+fingerprint ⇒ `200`
  duplicate ack; same key+different fingerprint ⇒
  `409 idempotency_key_reuse`; same UUID under a different principal ⇒
  `409 id_conflict` with a generic body (the sender supplied the UUID;
  no owner/value data ever returned). Because key ≡ eventId there is no
  separate-key case in v1 — the two finance codes collapse as stated.
  Precedence chain: authenticate (401) → strict decode/size (400/413) →
  fingerprint lookup **before any state rejection** (tombstoned replay
  acks `200`, never resurrects) → cross-principal PK conflict (409) →
  contract-version gate, attribution, tiered validation, insert.
  Rejections create **no** idempotency record (a corrected resubmit is
  a clean first acceptance). Retention indefinite in v1
  (Conditional-Proposed adoption of the ADR 0011 D4 pattern; horizon
  confirmation remains U-57 governance).
- **Fingerprint (Conditional-Proposed-freeze):** server-computed
  `hex_lower(SHA-256("health.measurement_event.create/1\n" ‖ canonical_json))`
  over the strictly decoded DTO (never raw request bytes): keys sorted
  bytewise, no insignificant whitespace, absent ≡ null, `values[]`
  sorted by `(kind, unit, value)`, verbatim decimal strings (so
  `"72.0" ≠ "72.00"` — string identity is the contract; numeric
  equivalence belongs to D1.3 normalization, not identity). Included:
  contractVersion, eventId, time-basis fields as delivered, per-value
  kind/value/unit/calculation fields, profile snapshot verbatim,
  capture disposition/device class, and `extensions` content
  recursively. Excluded: `clientCreatedAt` (untrusted hint, never a
  conflict input), Authorization/credential, request-id/content-type,
  and every server-derived field. `payload_hash` **is** this
  fingerprint (one hash, not two). Golden vectors are server-side test
  artifacts confirmed against the first real client payload at
  implementation; the algorithm needs no client cooperation.
- **Duplicate ack (Conditional-Proposed-freeze):** minimal body
  `{"eventId": …, "replayed": false}` on `201`, `{"eventId": …,
  "replayed": true}` + `Idempotent-Replay: true` header on `200`. No
  `revision`, status, values, or timestamps (a `200` asserts only prior
  acceptance of this fingerprint, not current visibility; the device
  credential is write-only). This deliberately differs from finance's
  `omitempty` replay spelling — one health spelling, frozen.
- **Ambiguous attribution (new pin):** `422 validation_failed` with a
  generic body (permanent, parks on-device) — the closed taxonomy
  previously had no code for reject-ambiguous; implementers must not
  invent divergent ones.
- **Contract minor + extensions (U-42; Conditional-Proposed policy):**
  unknown/malformed major ⇒ `422 unsupported_contract_version`, ingest
  nothing. Higher minor is tolerated **only** if all additive content
  is confined to `extensions`; unknown top-level or in-value fields
  outside `extensions` ⇒ `400` (strict decode preserved). Extensions
  content is stored `reported_only` under the fingerprint (canonical
  NULL, excluded from canonical aggregates/series), never stripped;
  reserved attribution keys (`userId`, `householdId`, `ownerUserId`,
  `visibility`, `source`, credential/MAC/ref-like keys) anywhere —
  recursively — reject `400` rather than strip. Bounds are classified
  now (body cap ⇒ `413`; logical extensions caps ⇒ `422`), numbers are
  implementation constants with boundary tests. The
  unsupported-major-vs-replay precedence question is a deferred
  back-compat note (single major in v1), not a v1 blocker.
- **Credential wire (U-41 slice; requirements Accepted, wire
  Conditional-Proposed-freeze):** `Authorization: Bearer …` on the
  ingest route only; missing/malformed/unknown/revoked/rotated-out ⇒
  byte-identical generic `401 unauthenticated` (no oracle, constant
  `WWW-Authenticate` if sent); session credentials on the ingest route
  and device credentials on session routes both `401` (separate seam,
  both directions, regression-tested); ingest scope is the single POST
  (no reads/PATCH/DELETE/batch); rotation has no overlapping-valid
  grace pair. Pairing/issuance endpoints + UX, token encoding, throttle
  and body-cap **numbers** stay Open → implementation milestone
  (`429`/`413` codes, `Retry-After`, and the no-oracle throttle
  constraint are frozen; values are not).
- **Retry taxonomy (Conditional-Proposed-freeze):** three client
  classes over the closed outcome list — success (`201`/`200`,
  terminal), retryable (network, `408`, `429` honouring `Retry-After`,
  `5xx`; same UUID, backoff+jitter, single-flight creation order), and
  permanent-park (`400`/`409`/`413`/`422` and any other 4xx; visible
  on-device park, explicit owner discard/repair, never silent retry or
  UUID re-mint) — with **`401` pause-until-repair as a distinct
  fourth state**: entries retained, delivery suspended, resuming only
  on re-pairing to the **same owner** (per-entry owner fingerprint
  structurally forbids cross-owner delivery). Atomicity (Accepted):
  event + values + snapshot + idempotency record + audit in one SQLite
  transaction; validation/attribution rejections write nothing; crash,
  busy, or disk failure is retryable `5xx` with no ack claimed.
- **Versioning split (Conditional-Proposed-freeze):** URL `/v1` and
  payload `contractVersion` `<major>.<minor>` are independent axes.
  Ingest DTO is strict/version-gated; read DTOs are additive-tolerant
  (new fields may appear; clients ignore unknowns), so read field
  freeze may lag ingest freeze. `reported_only` values are excluded from
  canonical series/aggregates or explicitly flagged — never silently
  mixed (H-8).
- **U-55 export:** principle Accepted (owner-only canonical + provenance;
  never raw frames, credentials/digests, or device/slot refs; gated on
  the two-principal suite); **no export API contract is frozen here** —
  format/endpoint/mechanics ride U-26 to their own milestone and do not
  block ingest/read freeze.

## D5. Freeze verdicts (the five layers)

| # | Layer | Verdict | Grounds / remaining gate |
|---|---|---|---|
| 1 | Canonical event schema | **FROZEN** (logical v1 schema) | Event + 11 presence-explicit metric rows + 1 snapshot row, identity, timestamp concepts, provenance axes, lifecycle — all decidable now without hardware facts. Physical column forms are layer 4. |
| 2 | Metric registry | **CONDITIONAL** (tables frozen in D1; promotion to Accepted gated) | IDs/units/scales/strings adopted; promotion waits on U-38 owner checks (deployed build = `d20dffa`; household variant incl. V20 assumed-kg; real-hardware V20/V11/VF0) + client formatter pin with golden vectors. UCUM pin closed (D1.2). |
| 3 | API contract | **FROZEN** (ingest HTTP contract) | Scope/ordering/fingerprint/ack/extensions/credential-wire/retry/atomicity in D4. Numeric limits (body cap, extensions caps, throttle) are implementation constants; read-DTO field freeze may lag. U-55 export contract explicitly excluded. |
| 4 | Database representation | **NOT FROZEN** | Logical model frozen; physical DDL is not: shared-core vs health-specific table (D3 proposal: shared core + 1:1 extension — owner pick), digest byte form/column type, credential storage shape, timestamp-flag column forms. Blocked also by U-40 strings until D1.4 promotes. |
| 5 | Native iOS payload contract | **NOT FROZEN** (wire spec frozen as target) | The wire format in D2/D4 is the frozen target for the future client, but the audited app today produces none of: presence entries, frozen snapshot, local+tz+offset, implementation stamps, slot label, or networking. Real-device freeze waits on ADR 0013 D5 prerequisites (persistence fix first, then latch/snapshot/slot/outbox/stamps/tz capture) + formatter/golden vectors. |

No partial-freeze layer may be read as permission to implement against
the *current* app behaviour where the frozen contract requires fields
it cannot yet produce (API_CONTRACT §3.6's producibility rule stands).

## Owner decisions recorded (M10.5 addendum, 2026-12-13)

The owner approved the M10.4 readiness recommendations below for the
M10.5 server-first, mock-client implementation milestone. Recording a
choice here does **not** promote any Conditional-Proposed table to
Accepted, freeze any DDL, or close any U-item: the registry-promotion
gates (U-38 owner checks O-1…O-7 in
[health-ingestion-readiness.md](../health-ingestion-readiness.md) §8,
formatter golden vectors generated from client code, `measuredLocal`
grammar pin) remain outstanding, and no production migration, endpoint
mounting, or real-device ingestion is authorized by this addendum.

| Decision | Owner-approved choice (recorded M10.5) | Effect / honest limit |
|---|---|---|
| U-48 / R-1 | **Health-specific physical tables** (event / metric-value rows / snapshot / binding / credential / idempotency in the health namespace), not a speculative shared integration core. This explicitly diverges from the shared-core proposal for the *binding* in D3: binding **semantics** (subject-confirmed lifecycle, revocation cascade, active-only reverse uniqueness) are unchanged; only the physical table form departs from that proposal. | Direction selected; **layer 4 DDL is still NOT FROZEN**. Digest byte encodings, timestamp-flag column types, purge policy, and all other DDL details in readiness §6.4 remain for the DDL milestone after registry promotion. No Goose migration is created in M10.5. |
| U-39 / R-2 | **Swift shortest-round-trip decimal representation** (`String(describing:)` grammar for `Float`-origin values; integer description for `Int` kinds) is the approved wire formatter rule. | The *decision* is recorded; promotion still needs golden vectors **generated from the future client's code path** and the U-38 checks. The server in M10.5 validates delivered decimal strings only and never formats client floats. |
| U-47 / R-3 | Sex-token pair **`male` / `female`** with `sex_encoding_reported = "bool_isMale_v1"` (both present or both null, no server normalization). | Token pair pinned by owner decision for the mock-client contract core; the configured-vs-fabricated capture flag itself remains unbuilt native work (readiness §4.4). |
| U-40 / R-4 | Non-reported rows on a **new-contract** event carry `calculation_location=none`, `calculator_id=none`, `decoder_id=okok_parser_ios` when no calculation ran; **legacy** rows use `unknown_legacy` per D1.4 (reported direct legacy values: `none`/`none`/`unknown_legacy`). | Stamp-combination table adopted for server validation; deployed-build confirmation (O-1) still gates registry promotion. |
| U-49 | **Manual entry remains deferred beyond Health v1** — the deferral is confirmed, not merely proposed. | No manual-entry endpoint or UX in M10.5; scope of any later manual slice is unchanged. |
| U-57 | **Indefinite idempotency retention adopted for Health v1** (the ADR 0011 D4 pattern). | Governance word recorded; native background-delivery verification remains a real-device step-8 item. |
| R-5 | **Server-first implementation against mock clients** (M10.5), native prerequisites in parallel in openScale, legacy-history migration last. | M10.5 builds and tests the contract core with synthetic vectors only; it does not enable real-device ingestion. |

Five-layer freeze status after this addendum (unchanged verdicts,
clarified where the owner pick landed):

| # | Layer | Status after M10.5 recording |
|---|---|---|
| 1 | Canonical logical schema | **FROZEN** (unchanged) |
| 2 | Metric registry | **CONDITIONAL** — tables remain Conditional-Proposed until O-1…O-7 owner evidence and formatter/client vectors satisfy the promotion gates; R-2/R-3/R-4 decisions are recorded but are not themselves promotion evidence |
| 3 | Ingestion API contract | **FROZEN** (unchanged); M10.5 implements it server-side against mock clients |
| 4 | Physical database representation | **NOT FROZEN** — owner has selected the health-specific direction (R-1); DDL remains unfrozen and no migration is written in M10.5 |
| 5 | Native payload | **NOT FROZEN** (unchanged) until the ADR 0013 D5 native prerequisites and client design pins are implemented |

## Owner decisions recorded (M10.6 gate assessment, 2026-12-13)

M10.6 implements persistent Health storage for **new-contract events
only**. This addendum records the two gates §4 of the M10.6 mission
required before any migration was written. It does not claim a native
client exists, does not verify any installed binary, and does not
implement legacy import.

### Registry promotion — verdict: PROMOTED for new-contract events only

Evidence weighed (U-38): current source implementation (M10.5 contract
core, GV-1…GV-6); the owner-identified icon-introduction commit
`d20dffa429251fb59bc46157f93aa1ee6f71fc18` as the **remembered**
installed build; parser/calculator/composition/BLE files byte-identical
between that commit and the audited M10.3/M10.4 source; the confirmed
household `OKOK C0` variant and `kg` display unit; and the rule that
historical imports retain `unknown_legacy` provenance forever.

- **Promoted:** the D1 registry tables (11 metric IDs, UCUM units,
  integer scales/rounding, provenance strings, presence matrix, hard
  bounds, snapshot encodings incl. R-3 sex tokens, R-4 stamp combos,
  R-2 `String(describing:)` formatter rule) for events delivered under
  the current pinned contract with explicit build/provenance stamps.
  The server validates the stamp vocabulary and epoch consistency for
  every stored row, so a future client cannot smuggle unstamped or
  mixed-epoch values into the stamped epoch.
- **Not promoted / not claimed:** the identity or source revision of
  any installed IPA binary is **not cryptographically proven** and is
  not represented as verified anywhere. Historical measurements remain
  legacy (`unknown_legacy` calculator/decoder); no legacy version is
  invented. Legacy-history import stays deferred (U-45); O-2/O-3
  diagnostics, historical profile classification, and reinstall/backup
  acceptance (O-6/O-7) are legacy-migration / release-acceptance
  concerns and are explicitly **not** blockers for new-event storage.

### Layer 4 physical DDL — verdict: FROZEN as health-specific tables

The owner-selected direction (R-1, health-specific tables, not a
generic shared core) is frozen with these physical decisions
(migration `00005_health.sql`, the next number after `00004`):

| Subject | Frozen physical decision |
|---|---|
| Tables | `health_bindings`, `health_device_credentials`, `health_pairing_tokens`, `health_measurement_events`, `health_metric_values`, `health_profile_snapshots`, `health_idempotency` (health namespace only; no generic integration core, no raw-payload archive) |
| Identifiers | Event/binding/credential/pairing IDs are canonical UUID strings (event ID is the client UUID verbatim; server-generated IDs are UUIDv4) |
| Digests | SHA-256 stored as fixed 32-byte `BLOB` (`CHECK length = 32`): slot digest = plain `SHA-256(deviceSlot label)`; pairing-token and device-credential digests are domain-separated (`recuerdos.health.pairing_token.v1\0‖token`, `recuerdos.health.device_credential.v1\0‖credential`); payload fingerprint `BLOB` is the decoded bytes of the M10.5 hex fingerprint (its own domain separator is inside the fingerprint algorithm) |
| Timestamps | UTC instants as RFC3339Nano `TEXT` (existing convention); `measured_at_utc` nullable; local/tz/offset verbatim; `time_basis`/`time_derivation_status` constrained `TEXT` vocabularies; disagreement/skew flags as `INTEGER` 0/1 |
| Vocabularies | Finite status sets (presence, calculation location, calculator/decoder IDs, lifecycle, binding/credential/pairing states, snapshot disposition) are constrained `TEXT` via `CHECK`s; metric rows enforce presence↔value/unit consistency and kind→canonical-unit mapping in `CHECK`s |
| Cardinality | Active-only partial unique indexes: one active binding per `(household, owner, origin_system)` and per `(household, origin_system, slot_digest)` where a slot exists; one active credential per binding; one active unconsumed pairing token per owner; `UNIQUE(event_id, canonical_metric_id)`; `UNIQUE(event_id)` snapshot; metric/idempotency uniqueness as frozen |
| Foreign keys | Composite household+owner→membership FKs and household+binding FKs (ADR 0010 D3 pattern); event→values/snapshot FKs |
| Idempotency | Health-specific table keyed `(resolved_owner, health.measurement_event.create, eventId)` plus global `UNIQUE(event_id)` for cross-principal conflict detection; **retained indefinitely in v1**, including its fingerprint and acceptance/tombstone state, even if event detail is later removed |
| Extensions | Bounded reported-only canonical JSON `TEXT` (≤8192 bytes) or NULL on the event row; never canonical values |
| Tombstone/deletion | `lifecycle_state ∈ accepted|owner_deleted|manual_deleted` with `deleted_at`+`deletion_provenance`; non-accepted rows hidden (≡ missing) on every read path but retained for replay classification; **no hard-purge operation in v1** |
| Atomicity | Event + 11 values + snapshot + idempotency + payload-free audit insert in **one** SQLite transaction; any failure leaves zero rows |
| Migration safety | Forward migration at startup under the single-instance guarantee; production rule is unchanged — verified Litestream backup **before** applying a migration-bearing release, rollback by restore-previous-DB + previous binary (DEPLOYMENT_AND_OPERATIONS §7), never live goose-down |

Five-layer status after this addendum: layer 1 FROZEN; layer 2
**PROMOTED for new-contract events** (historical import deferred,
installed-binary identity unverified); layer 3 FROZEN; layer 4
**FROZEN** (health-specific DDL above); layer 5 NOT FROZEN (no native
client exists yet — the next openScale milestone implements pairing
and synchronization against this backend).

## Non-decisions / unresolved after M10.1.2

| Item | Disposition |
|---|---|
| U-38 native-app evidence audit | **Narrowed, not closed** (unchanged). Owner-operated checks remain the promotion gate for layers 2 and 5: inspect real `measurements.json` (volume/range/variant mix/corruption), confirm deployed build = audited `d20dffa`, confirm household scale variant/unit (esp. V20 assumed-kg), real-electrode impedance sanity, sideload/backup survival. Blocks Accepted promotion of D1 and any real-device ingestion — not the design freeze above. |
| U-39 canonical representation / U-10 | **Conditional-Proposed-frozen** (D1.2/D1.3 tables; UCUM pin closed by lookup). Promotion gated on formatter pin + golden vectors + U-38 checks. |
| U-40 registry strings | **Conditional-Proposed-frozen** (D1.4). Promotion gated on deployed-build check + golden vectors. |
| U-41 pairing/credential mechanics | Wire contract **Conditional-Proposed-frozen** (D4); pairing/issuance endpoints, UX/proof flow, token encoding, throttle/cap numbers **Open → implementation**. |
| U-42 extensions/minor policy | **Conditional-Proposed-frozen** policy (D4); cap numbers + key convention → implementation constants. |
| U-43 timestamps | **Conditional-Proposed-frozen** (D2.4) except `measuredLocal` grammar (pins with future client capture format — Open). |
| U-44 validation/sentinel/bounds | Sentinel/presence table **Accepted (evidenced)**; hard-bound table **Conditional-Proposed-frozen** (D2.1/D2.3). |
| U-45 local-history migration | Importer rules frozen here (D2.2 legacy zeros); owner volume/confirmation check still Open — blocks migration only. |
| U-46 impedance granularity + governance | Granularity Resolved (unchanged); governance **Conditional-Proposed** (D1.6). |
| U-47 snapshot encodings | Content Accepted (unchanged); encodings **Conditional-Proposed-frozen** (D2.5) except exact sex-encoding token strings (pin with D1.4 registry entry). |
| U-48 binding physical form | Semantics Accepted / slot+digest **Conditional-Proposed** (D3); physical table/digest DDL **Open** (owner picks: shared-core+extension vs health-specific; digest byte form at DDL). Blocks layer-4 freeze only. |
| U-49/U-50/U-52/U-53/U-54/U-56/U-58 | Unchanged (implementation/feature gates; see SPECIFICATION_REVIEW §3i). |
| U-51 payload archive | **Closed** (unchanged): no server archive in v1. |
| U-55 export | Principle Accepted; contract **Open**, rides U-26; does not block ingest/read freeze. |
| U-57 retention/fingerprint | Fingerprint **Conditional-Proposed-frozen** (D4); indefinite retention **Conditional-Proposed** (horizon confirmation still governance); native background-delivery verification Open (device milestone). |
| U-4/U-8/U-20 | Unchanged, still open. |

Minimum evidence to promote layer 2 and unblock layer 5 (no code
required for the design decisions, decisive for promotion): owner
confirmation of the three D3 physical picks; the U-38 owner checks
above; a native-client design note for ADR 0013 D5 prerequisites 2/3/9/10
(snapshot flag, slot mint/persist, implementation stamps, local+tz
capture) including the pinned decimal formatter; golden vectors from the
audited calculator/decoder sources.

## Alternatives considered

- **Freeze everything at once** (declare DDL + registry Accepted):
  rejected — it would freeze guesses about a physical table, digest
  byte forms, and deployed-build facts nobody has verified (exactly
  ADR 0013's M10.1.1 warning).
- **Freeze nothing until U-38 closes**: rejected — scales, wire
  encoding, fingerprint, presence, and API ordering are design choices
  decidable now (several reversible via retained originals); deferring
  them buys no evidence and blocks parallel mock-client work.
- **Hard-reject non-representable decimals** (vs D1.3 rounding):
  rejected for the reason recorded in D1.3.
- **Convert clamps to server rejection bounds**: rejected (D2.1) —
  censoring is provenance, not invalidity; rejection would destroy
  legitimate frozen outputs from future calculators.
- **Silently ignore unknown minor fields / strip extensions**: rejected
  — additive semantics in a permanent record must be preserved
  losslessly (`reported_only`) or fail closed (D4/U-42).
- **HMAC slot digests**: rejected for v1 (D3) — mandated label entropy
  makes plain SHA-256 sound without key custody.
- **Freeze an export contract now**: rejected (D4/U-55) — placeholder
  surfaces are forbidden by precedent until their own gate.

## Consequences

- Companion documents amended in this milestone (M10.1.2 slices):
  DOMAIN_MODEL §5.2 (+H-7/H-8 bucket), API_CONTRACT §3.6,
  SPECIFICATION_REVIEW §3i, health-domain-discovery §13, ADR 0013
  status/non-decisions pointers, DECISIONS index, ROADMAP Milestone 10,
  README/INTEGRATIONS consistency lines. No code, migration, endpoint,
  or dependency added.
- Test obligations for the implementing milestone gain frozen-corpus
  subjects: scale/rounding golden vectors, presence-matrix fixtures
  (variant × impedance × age), fingerprint vectors (incl.
  `"72.0" ≠ "72.00"`), ordering/DST fixtures, NULL-slot uniqueness
  fixtures, and the replay/rotation matrix — atop the existing
  two-principal release-blocker suite (ADR 0013 Consequences).
- If an owner check contradicts a Conditional-Proposed table (e.g. the
  deployed build is not `d20dffa`, or the household scale is not kg on
  V20), only that table is superseded via its version axis
  (`calculator_id` / `normalization_version` / registry version) — the
  Accepted principles and the frozen envelope do not move.
