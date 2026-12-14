# ADR 0016 — OkOK cloud as a second Health acquisition provider

## Status

Accepted — owner-directed (2026-12-14). This ADR adds a **server-side
pull provider** (OkOK cloud, `intl.chips-cloud.com/v3`) alongside the
existing openScale iOS **push** provider. It amends ADR 0014's
provenance registry (additive vocabulary only; no existing string
changes meaning) and supersedes the "no OKOK cloud dependency"
sentence in INTEGRATIONS §9 and the §9 boundary bullet. The openScale
pipeline, its stamps, and its pairing flow are unchanged.

## Context

- GMVoice previously retrieved the owner's body-composition history
  from the OkOK cloud via a Python client (retired with the Python
  tree in `gmvoice@c1f5458`; recoverable at `c1f5458^:speediance-mcp/
  src/speediance_mcp/okok.py` + `tools/bodycomp.py`). The Go port
  stubs sync as unavailable and was never completed.
- The owner directs that Recuerdos Health Settings gain the ability
  to sync measurements from OkOK cloud, with openScale retained
  ("we'll just use OkOK for now"). The OkOK cloud client semantics
  were audited from that retired code: MD5-password login
  (`POST /account/login`), session tokens returned in `Cs-Token` /
  `Cs-Token-Expirytime` response headers (no refresh endpoint — the
  password must be retained server-side for re-authentication),
  `GET /roles`, and `GET /mdata_ex?role_id=&start=&end=` (ms epoch).
  This is an unofficial, reverse-engineered vendor API (hardcoded
  app id `ebcad75de0d42a844d98a755644e30`, app version 3.1.66 in
  `wdata`); it may break without notice and fails closed (below).
- **Live verification is pending.** No owner credentials were
  available to this machine during implementation; `weight_time`
  format and per-field units are taken from the audited Python
  parser/`bodycomp.py` metric table and must be confirmed by a
  read-only live probe before the mapping is called verified
  (residual task, recorded in ROADMAP). The mapper is written
  defensively across the plausible timestamp shapes so a probe
  finding changes parsing, not architecture.

## Decision

### D1. Provider-neutral ingestion provenance

The health ingestion pipeline becomes provider-aware instead of
hardcoding the iOS source in `sqlstore.go`/`validate.go`:

- `health_bindings.origin_system` gains `'okok_cloud'` (the openScale
  binding stays `'okok'`). A cloud link creates its own bindings row
  (slot digest NULL), so one owner may hold an active openScale
  binding and an active cloud binding simultaneously (the unique
  indexes are per `(household, owner, origin)`).
- Events carry `origin_system='okok_cloud'`,
  `acquired_via='okok_cloud_api'`, `provenance_epoch='cloud'`.
- `StoreAccepted` resolves the binding by the event's provenance
  origin; attribution for cloud events is `bound_profile_asserted`
  (the link was subject-confirmed at link time, D3).

### D2. Cloud stamp vocabulary (additive registry amendment)

Cloud-sourced values carry, per value:

| row | calculation_location | calculator_id | decoder_id |
|---|---|---|---|
| direct reported (weight) | `none` | `none` | `okok_cloud_api` |
| composition/index reported | `vendor_cloud` | `okok_cloud` | `okok_cloud_api` |
| non-reported | `none` | `none` | `okok_cloud_api` |

Epoch detection accepts exactly the three audited stamp sets
(iOS stamped, cloud, legacy); mixing sets in one event rejects.
Cloud composition therefore lands in its own comparability bucket
(`calculator_id=okok_cloud`) and is never presented as phone- or
scale-calculated. `calculation_location` gains the value
`vendor_cloud` (migration `00007` rebuilds the three CHECKs).

### D3. Identity mapping and credentials

- A **cloud link** binds one OkOK `role_id` to exactly the Recuerdos
  user who entered the credentials (subject-confirmed, ADR 0012 D3
  narrowing). If the account has multiple roles, the user explicitly
  picks the role that is them; attribution derives only from the
  server-side link — never from email, nickname, or payload fields
  (the payload `role_id` must equal the linked role or the record is
  skipped, counted, and never stored).
- Credentials (email + password) live **only** in a server-side
  secret file outside SQLite (`0600`, under the configured data
  dir's `secrets/okok/`; in-memory only when no data dir is
  configured), keyed by link id. They are never in the database,
  logs, metrics, or any API response; the browser never persists
  them (password field cleared on submit/unmount). This follows
  ADR 0012 D3's Speediance-secret precedent: hashing is impossible
  because OkOK re-login needs the plaintext password (MD5 is applied
  in transit/at login only).
- Disconnect deletes the secret and revokes link+binding; imported
  rows stay with their owner (same semantics as device revoke).

### D4. Metric mapping (cloud → canonical registry)

From the audited `bodycomp.py` metric table (units as reported):

| OkOK field | canonical kind | rule |
|---|---|---|
| `weight` (kg) | `weight` | reported; `0`/absent ⇒ record skipped |
| `axunge` (%) | `body_fat_percent` | `0` ⇒ `sentinel_missing` |
| `water` (%) | `water_percent` | `0` ⇒ `sentinel_missing` |
| `bone` (kg) | `bone_mass` | `0` ⇒ `sentinel_missing` |
| `viscera` (index) | `visceral_fat_index` | `0` ⇒ `sentinel_missing` |
| `metabolism` (kcal) | `basal_metabolic_rate` | `0` ⇒ `sentinel_missing` |
| `body_age` (years) | `metabolic_age` | integral values only; else `sentinel_missing` |
| `muscle` (kg), `bmi`, `score` | — (no canonical kind) | preserved verbatim in bounded `extensions` (`reported_only`), never canonical |
| — | `impedance`, `protein_percent`, `lean_body_mass`, `muscle_percent` | `missing` on every cloud event (cloud reports none) |

Floats become decimal strings via shortest round-trip formatting
(`strconv.FormatFloat(f, 'f', -1, 64)`); the canonical pipeline then
applies the usual grammar/scaling exactly once. No cloud value is
ever recalculated server-side.

### D5. Timestamps and snapshots

- `weight_time` is parsed defensively: full datetime
  (`YYYY-MM-DD HH:MM:SS`, `T` separator, optional fractional/offset)
  becomes `measuredLocal` (verbatim wall text, `T`-normalized) with
  **no timezone asserted** — UTC derivation therefore stays NULL
  (`derivationStatus=none_known`) until a live probe evidences a
  zone; an explicit offset, if present, becomes `measuredOffsetSeconds`
  only. Date-only values cannot form a usable time basis under
  ADR 0014 D2.4 and are skipped+counted (not imported with an
  invented midnight). This deliberately under-claims rather than
  guessing a zone the record does not carry; day attribution uses
  the recorded local text where present.
- The per-record profile (`age`, `sex`, `height`) becomes the frozen
  snapshot when complete (`profileConfigStatus=user_configured` —
  it is the account profile the vendor holds for the role; sex ints
  `0/1` and the Chinese labels map to the R-3 `male/female` +
  `bool_isMale_v1` pair). Incomplete provider profiles yield the
  server-assigned `missing` disposition (all inputs NULL), the same
  honest shape as legacy events. The iOS presence matrix does not
  apply to cloud events (no impedance channel exists to evidence
  it); cloud presence is per-field independent.

### D6. Sync model

- **Manual only in v1:** `POST /api/v1/health/okok/sync` (session +
  CSRF + origin, owner-scoped). No scheduler, no background lease.
- Backfill window: first sync fetches `[now−365d, now]` (GMVoice's
  default); later syncs fetch `[min(last_sync)−7d, now]` overlap.
  The window end is always `now` at fetch time; the cursor
  (`last_sync_at`) advances only after the batch commits.
- Event identity is deterministic: `eventId = UUIDv5(namespace,
  "okok_cloud:<role_id>:<cloud_id>")`, so re-syncs replay through
  the existing fingerprint path as no-ops. A cloud record whose
  mapped payload differs under the same derived id surfaces as the
  existing idempotency-reuse conflict and is counted, not stored.
- Absence of a cloud record is **never** a deletion (consistent
  with ADR 0013 D4 for health): no tombstones from sync, ever.
- The same weigh-in arriving via openScale and via OkOK cloud is
  **kept twice, labelled by provenance** (owner decision). Weight
  series may therefore show both; composition buckets never mix.
  Possible-duplicate advisories are a future slice.

### D7. Failure behaviour

Closed generic taxonomy over the sync/link endpoints:
authentication failure at OkOK ⇒ `401` generic (link parked, nothing
stored, secret retained only if a link already existed — a failed
*initial* link stores nothing); transport/5xx ⇒ `502` generic with
no upstream message; validation ⇒ `422`. Unknown contract shapes
(missing `data.mdata`, non-object rows) fail closed per record
(skip+count) rather than guessing. Nothing about OkOK internals
(role ids of other people, tokens, upstream codes) reaches logs
beyond counts, or any response beyond the caller's own link status.

## Addendum 2026-12-14 — live probe results (D5 amended)

The owner ran the first live sync through Health Settings against
a dev copy of production (53 records fetched, 53 inserted, 0
skipped/failed — the mapper's defensive parsing matched reality):

- `weight_time` is a **naive local datetime** (`YYYY-MM-DD HH:MM:SS`),
  never date-only and never zoned in this account's history.
- All seven mappable metrics were present with sane values;
  `muscle` (kg)/`bmi`/`score` landed in extensions as designed.
- Because the original D5 asserted no zone, events imported as
  NULL-UTC `local_unzoned` — visible in history but **excluded
  from series/charts**, which breaks the primary-source UX.

**Amended D5:** naive cloud wall times now carry the linked
household's stored IANA `timezone` as `measuredTimezone`, so the
canonical derivation yields UTC (`time_basis=derived_from_local`,
zone recorded per event — never silently guessed beyond the
household's own configured zone, the same fallback DOMAIN_MODEL
already sanctions for day attribution). Known residual: households
bootstrapped before any timezone UI store `UTC`, so their cloud
times derive as wall-as-UTC (series order/timing-of-day preserved,
clock shifted by the true offset) until the household zone is set
correctly; a household-zone settings surface is a separate slice.
Prod had zero cloud events at probe time (egress was blocked —
see DEPLOYMENT_AND_OPERATIONS), so no re-derivation migration of
existing rows arises; future zone changes likewise never rewrite
imported rows (re-syncs of already-imported events under a new
zone count as failed/idempotency-reuse rather than overwriting).
