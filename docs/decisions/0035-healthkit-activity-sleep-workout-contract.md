# ADR 0035 — Health events v2: HealthKit activity, sleep, workouts and body mass

## Status

**Accepted (owner-directed, 2026-01-01).** Amends ADR 0013 D2/D3/D5 and
ADR 0014 by admitting new canonical kinds through a **new major contract
and a new additive route**. The frozen v1 weigh-in contract
(`POST /api/v1/health/measurement-events`, contract `1.x`) is unchanged.
Implemented in slices (migration `00033`, `/api/v1/health/events`,
owner-scoped reads, iOS mapping).

## Context

The native iOS Recuerdos client (ADR 0033) reads Apple HealthKit
local-first (steps, active energy, distance, sleep, workouts, body mass).
The existing health contract admits only `weigh_in` events with 11
body-composition metrics and OKOK provenance; activity, sleep and workouts
are explicitly deferred kinds that fail closed before storage
(DOMAIN_MODEL §5.2.5, H-14, U-58), and ADR 0014 requires registry
admission plus an ADR amendment. A `1.x` minor cannot carry new canonical
kinds or new provenance without changing frozen semantics, and reusing
the v1 route risks regressions in the frozen lookup precedence that the
existing OkOkScale client depends on.

Health and Training remain distinct domains: a HealthKit workout is a
Health-domain activity observation, not a canonical Training workout
(ADR 0012/0021 unchanged).

## Decision

### 1. New route, new major; v1 untouched

- `POST /api/v1/health/events` accepts only `contractVersion: "2.0"`
  (missing/bad version → the same `400`/`422` taxonomy as v1; unknown
  minor is rejected until a later minor policy exists).
- Auth is the same per-device write-only credential seam
  (`Authorization: Bearer hdev_…` resolved independently of session
  bearer tokens, ADR 0033 D4); pairing, binding, owner resolution and
  revocation are unchanged. The resolved owner/household are persisted
  server-side; payloads never carry them.
- `POST /api/v1/health/measurement-events` and its `1.x` validation,
  registry semantics, fingerprint and DTOs are byte-for-byte unchanged
  (golden corpus gate).
- Event identity is the client-supplied persistent UUID `eventId`
  (canonical lowercase UUID string). The body is authoritative; replay of
  the same `eventId` + same fingerprint returns `200 {"eventId",
  "replayed":true}`; a different fingerprint for the same event id is
  `409 idempotency_key_reuse`; a replay is checked before state
  rejection. Fingerprints are SHA-256 over canonical JSON with domain
  separator `health.event.create/1\n`, excluding only `clientCreatedAt`.
  Rows are immutable once accepted (corrections are new events).

### 2. Canonical event kinds (`kind`)

All events carry: `contractVersion`, `eventId`, `kind`, `timezone` (IANA,
validated), `offsetSeconds` (integer −50400..50400), `clientCreatedAt`
(excluded from fingerprint), optional `extensions` (reported-only,
bounded), and a `source` object with `originSystem:"healthkit"`,
`acquiredVia:"native_ios_app"`, `decoderId:"healthkit_ios"` and optional
`sourceBundleId` / `deviceName` (never credentials). Decimal values are
JSON strings, never floats; strict decoding rejects unknown fields.

| Kind | Time fields | Canonical content | `valueClass` |
|---|---|---|---|
| `body_mass_observation` | `measuredAtUtc` | exactly one metric `weight` (`kg`, scale 1000); own comparability bucket, never merged with OKOK `weigh_in` | `direct` |
| `activity_sample` | `startUtc`, `endUtc` (`end ≥ start`) | exactly one metric from `steps`, `active_energy`, `distance` | `direct` |
| `activity_daily_aggregate` | `localDate` (`YYYY-MM-DD`), `startUtc`, `endUtc` | 1..3 metrics from `steps`, `active_energy`, `distance` (unique per event) | `provider_aggregate` |
| `sleep_session` | `startUtc`, `endUtc` | 1..256 stage spans `{stage, startUtc, endUtc}` sorted, non-overlapping, inside the session; stages from `in_bed`, `asleep_unspecified`, `asleep_core`, `asleep_deep`, `asleep_rem`, `awake` | `direct` |
| `workout` | `startUtc`, `endUtc` | `activityType` from a closed token set (running, walking, cycling, swimming, strength_training, hiit, yoga, hiking, rowing, elliptical, other) and optional 0..3 `metrics` from `active_energy`, `distance`, `workout_duration` | `provider_aggregate` |

New metric registry entries (additive; existing 11 IDs unchanged):

| Metric ID | Unit | Scale | Kind |
|---|---|---|---|
| `steps` | `{count}` | 1 | integer count |
| `active_energy` | `kcal` | 1000 | decimal ≥ 0 |
| `distance` | `km` | 1000 | decimal ≥ 0 |
| `workout_duration` | `s` | 1 | decimal ≥ 0 |
| `sleep_asleep_duration` | `s` | 1 | reserved for aggregate reads |
| `sleep_in_bed_duration` | `s` | 1 | reserved for aggregate reads |

Metric objects use the existing presence vocabulary
(`reported|missing|unsupported|not_applicable|unreadable|sentinel_missing`)
and `{metricId, presenceStatus, value, unit}`; a present value must match
the registry unit and decimal grammar. Sleep stage spans are the canonical
truth; durations are derived on read, never treated as a second source.
The server never recalculates HealthKit-computed aggregates; it stores
them as `provider_aggregate` with their original unit/scaled integer.

### 3. Storage (additive migration `00033_health_events.sql`)

New owner-scoped tables, no changes to the v1 health tables except closed
check extensions:

- `health_events` — `id` (event UUID), `household_id`, `owner_user_id`,
  `binding_id`, `origin_system`, `acquired_via`, `decoder_id`,
  `contract_version`, `kind`, `value_class`, `timezone`,
  `offset_seconds`, `measured_at_utc` (nullable), `start_at_utc`,
  `end_at_utc` (nullable), `local_date` (nullable), `activity_type`
  (nullable), `fingerprint`, `extensions_json`, `received_at`,
  `lifecycle_state` (`accepted` only in v1 of this contract),
  `deleted_at`, `revision`. Composite owner/household keys mirror the
  existing health tables.
- `health_event_values` — `event_id`, `ordinal`, `metric_id`,
  `presence_status`, `value_decimal`, `value_scaled`, `unit`, `scale`.
- `health_event_stages` — `event_id`, `ordinal`, `stage`, `start_at_utc`,
  `end_at_utc`.
- `health_event_idempotency` — `(owner_user_id, operation, event_id)` →
  fingerprint, result status, `received_at` (event insertion, values,
  stages and idempotency row are atomic in one transaction).
- Indexes for owner-scoped reads ordered by `start_at_utc DESC, id ASC`
  (point events use `measured_at_utc`) and by `kind`.

### 4. Owner-scoped reads

Session-authenticated, server-derived visibility (owner of the resolved
device binding only; hidden/other-owner ≡ missing `404`), same
truthful/non-leaky conventions as v1 reads:

- `GET /api/v1/health/events?kind=&from=&to=&limit=&cursor=` — cursor
  pagination (limit ≤ 200) over the caller's accepted events ordered
  newest first; DTO carries `id, contractVersion, kind, valueClass,
  originSystem, acquiredVia, timezone, offsetSeconds, measuredAtUtc,
  startAtUtc, endAtUtc, localDate, activityType, metrics[], stages[],
  receivedAt`. Sleep durations may be returned as derived fields labelled
  derived; they are never stored as canonical values.
- `GET /api/v1/health/events/{id}` — detail for the same owner scope;
  tombstoned/other-owner/unknown return byte-identical `404`.

Training, AI tools, cross-domain analysis and the PWA Health UI remain on
their existing contracts; consuming v2 events there is a separate
milestone (ADR 0020/0026 unchanged).

### 5. iOS producer mapping (informative, implemented by ADR 0034/0033)

- `HKQuantitySample` for `.stepCount`, `.activeEnergyBurned`,
  `.distanceWalkingRunning`/`.distanceCycling` → `activity_sample`;
  HealthKit statistics-collection daily totals → `activity_daily_aggregate`.
- `HKCategorySample` `.sleepAnalysis` bedtime spans → one `sleep_session`
  with stage spans (mapping the Apple stage tokens to the closed set;
  in-bed overlaps preserved).
- `HKWorkout` → `workout` (`activityType` mapped to the closed tokens,
  `other` fallback; duration = span).
- Body mass `HKQuantitySample` (kg) → `body_mass_observation`.
- `eventId`: the HealthKit sample UUID when it is a canonical UUID,
  otherwise a deterministic UUIDv5 over the HealthKit identifier so
  retries/restarts reuse the same event. IDs are persisted locally before
  enqueueing. Local collection never waits for upload.

## Alternatives considered

- **`1.1` + `extensions`** — rejected: extensions are `reported_only`
  non-canonical and cannot represent kinds, spans or new metrics
  canonically (ADR 0014).
- **Same route accepting `2.0`** — rejected: keeps regression risk in
  the frozen v1 lookup/precedence path and couples OkOkScale's client
  to the new lifecycle.
- **HealthKit workouts as canonical Training workouts** — rejected:
  distinct domain and authority (ADR 0012); Training sync keeps its own
  provider contracts.
- **Deriving daily aggregates from samples server-side** — rejected for
  now: source truth and comparability buckets stay explicit
  (`valueClass`); merging requires measured need and a later ADR.

## Trade-offs, risks and consequences

- (+) v1 frozen contract and the independent OkOkScale client are
  untouched; new data is additive and owner-scoped.
- (+) Clients can push typed, stable-ID events with the proven replay and
  conflict taxonomy; local-first HealthKit storage never blocks on the
  network.
- (−) New tables duplicate some event envelope shape from v1; kept
  separate deliberately to avoid widening frozen checks.
- (−) HealthKit correction/deletion semantics are not yet fully modelled:
  v2 accepts immutable events; retractions/corrections remain new events
  (or a future lifecycle slice) and are listed as an open follow-up.
- (−) Apple unit/source variance: values keep their registry unit and
  `sourceBundleId` for comparability; cross-source merging is out of
  scope.
- **Verification bar:** v1 golden/regression suite unchanged; v2 strict
  decode (unknown fields, floats, bad units, span ordering/overlap/limits)
  for every kind; replay + fingerprint-mismatch tests; response-loss
  replay; two-principal/owner-scope hidden≡missing on list/detail;
  migration additive-only; iOS mapping/golden vector tests for each kind.

## Addendum (2027-01-01): nutrition daily aggregates

Status: Accepted (owner decision 2027-01-01). This addendum admits the
narrow nutrition scope the ROADMAP health line had deferred; the
deferred-list sentence is amended accordingly. Everything else in this
ADR stands unchanged (v1 frozen; v2 additive-only).

### Admission

One new kind and four new registry entries, both additive:

| Kind | Time fields | Canonical content | `valueClass` |
|---|---|---|---|
| `nutrition_daily_aggregate` | `localDate` (`YYYY-MM-DD`), `startUtc`, `endUtc` (local completed-day bounds) | 1..4 metrics from `dietary_energy`, `dietary_carbohydrates`, `dietary_fat_total`, `dietary_protein` (unique per event) | `provider_aggregate` |

| Metric ID | Unit | Scale | Kind |
|---|---|---|---|
| `dietary_energy` | `kcal` | 1000 | decimal ≥ 0 (food energy consumed, `HKQuantityTypeIdentifier.dietaryEnergyConsumed`) |
| `dietary_carbohydrates` | `g` | 1000 | decimal ≥ 0 |
| `dietary_fat_total` | `g` | 1000 | decimal ≥ 0 |
| `dietary_protein` | `g` | 1000 | decimal ≥ 0 |

Kind gating mirrors `activity_daily_aggregate` exactly: `startUtc`/
`endUtc` required (`end ≥ start`), `localDate` required, `measuredAtUtc`,
`activityType` and `stages` rejected. The metric cap is 4 per event
(`v2MaxNutritionMetrics`), versus 3 for activity daily aggregates.
`protein_percent` (scale body composition, v1) is unrelated and unchanged.

### Storage (migration `00034_health_nutrition.sql`)

Additive CHECK extension over `00033`: `health_events.kind` admits
`nutrition_daily_aggregate`; `health_event_values.metric_id` admits the
four dietary ids and their unit/scale CHECK rows. SQLite cannot alter
CHECK constraints in place, so both tables are rebuilt verbatim except
for the extended CHECK lists and existing rows copied untouched (the
standard 12-step shape, `PRAGMA foreign_keys` off for the rebuild —
hence `-- +goose NO TRANSACTION`). No column, index or v1-table change.
Rollback deletes nutrition rows (the admitted vocabulary goes with it)
and restores the pre-addendum CHECKs.

### Producer policy (native iOS)

Owner decision: daily totals, not per-meal samples. The client captures
the four HealthKit quantity types as anchored samples over the
completed-day window, sums them per **completed local day** (the current
day is excluded — its totals still grow), and emits one
`nutrition_daily_aggregate` per completed day carrying only the metrics
actually present (absence of data is not an honest zero). Event identity
is a deterministic UUIDv5 over `nutrition:<yyyy-MM-dd>` in the existing
aggregate namespace, so re-import is a no-op for known days; a late-
revised day freezes at its first-captured total (the documented
limitation already accepted for activity daily aggregates). Sources
writing energy in kJ are normalized to kcal client-side (÷4.184) before
emission; the registry unit stays `kcal`.

### Display

iOS shows the captured totals in the health record list
(`nutrition_daily_aggregate` rows labelled Energy/Carbs/Fat/Protein;
the Today summary never includes them because the current day is not
captured). The PWA never captures nutrition; its role is read-only
rendering from the owner-scoped v2 list via formatter entries. As of
2027-01-01 the PWA has no v2 health view at all — its health domain
renders only the frozen v1 scale data — so PWA display is deferred to
a future slice that introduces a v2 view; the formatter-entries-only
constraint stands and no capture path may be added to the PWA.

## Addendum (2027-01-02): inverse source filter for HealthKit workouts

Status: Accepted (owner decision 2027-01-02). The Speediance app mirrors
its machine sessions into Apple Health, so the HealthKit workout store
holds the Apple-side activities this ADR ingests PLUS machine sessions
the Speediance bridge already owns (observed live: the 2027-01-01
"Torso superior B" 509 kcal mirrored `workout` event sits next to the
treadmill walk the Speediance sync skips as non-machine).

### Producer policy (native iOS)

The client skips an `HKWorkout` whose HealthKit source identifies the
Speediance app — case-insensitive substring "speediance" over
`sourceRevision.source.bundleIdentifier` or `.name`, in the pure
`WorkoutSourcePolicy` seam of `RecuerdosCore` (unit-tested; the vendor's
iOS bundle id may differ from the Android package, so the display name
is matched too). This is the inverse of the Training-side skip of
id-less provider records (ADR 0021 addendum): each bridge ingests only
the activity the other side does not. Filtered workouts never enter the
local archive or the upload outbox; captured workouts keep their
`source` stamps (bundle id / device name) unchanged for comparability.

### Deferred cleanup

Mirrored events ingested before this policy remain as honest history;
the owner will run a one-time manual purge pass after verifying the
filtered capture. No retraction lifecycle is added to v2 for this.
