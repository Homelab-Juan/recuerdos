# Integrations — GMVoice and future services

- **Status:** the GMVoice API contract remains *Proposed* and GMVoice is not
  integrated. The M13 direct Speediance cloud account implementation is
  recorded in §12 (ADR 0021); it is deployed for owner self-testing but not
  live-validated.
  GMVoice is an **independent application with its own repository/API**.
  This document defines how Recuerdos will consume it — and what must be
  inspected before any code is written. **M10.0 discovery (2026-12-12)
  inspected GMVoice `main` and a Speediance reference project; outcome
  in §7 below and [docs/training-domain-discovery.md](docs/training-domain-discovery.md):
  no GMVoice history contract exists today, and the verified requirement
  is now a native Recuerdos Training domain fed by the smallest possible
  acquisition path — not a general GMVoice integration.**
  **M10.0.2 / [ADR 0012](docs/decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md):
  Recuerdos is the system of record for its normalized training records
  (field-level authority matrix, ADR 0012 D1); external systems are
  replaceable acquisition providers. §§1–6 below are narrowed for
  training wherever they conflict with ADR 0012 and the discovery —
  each narrowing is marked *(training, ADR 0012)*. GMVoice remains a
  conditional future transport (ADR 0012 D5); the CLI fork used by M13 is
  separately selected by ADR 0021, but Speediance authentication is not
  validated.**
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
   *(Training, ADR 0012 D1 — narrows this sentence:)* authority is
   field-level. The source is authoritative only for *reported fields as
   fetched*, on covered-window hash evidence; Recuerdos is authoritative
   for its normalized records, derivations, lifecycle/tombstones,
   feedback and access policy. GMVoice under Option A is transport/
   cache, not origin. "Canonical" never widens any principal's access
   (SECURITY §3) and never claims truth Recuerdos cannot observe
   (deletions outside covered windows are inferences, labelled so).

## 2. Identity mapping

- Each ingested record carries `(origin_system, external_id)` —
  unique per **source account**, scoped
  `(household_id, source_account_id, origin_system, external_id)` with
  the external ID as TEXT verbatim; duplicates are the same record
  (idempotent upsert preserving the local UUID). *(Training, ADR 0012
  D2 — supersedes `external_system='gmvoice'` keying:)* for Speediance
  workouts `origin_system='speediance'` regardless of transport;
  `via` (`gmvoice_api | direct_speediance | file_import | manual_entry`)
  is fetch provenance, never identity — an A↔B switch re-imports as a
  field-identical no-op, never a duplicate.
- **User-profile mapping:** a GMVoice user maps to exactly one Recuerdos
  user, bound by an explicit, owner-confirmed link (mechanism *Unresolved*
  until the GMVoice auth model is inspected: config mapping, OAuth/OIDC
  subject match, or GMVoice-issued token — U-21). Unmapped external users'
  records are quarantined (stored raw-with-provenance or rejected per
  kickoff decision), never silently attributed to a household member.
  *(Training, ADR 0012 D3 — narrows both sentences:)* "owner-confirmed"
  means confirmed by the **data subject** (the Recuerdos user whose
  external account is linked), with GMVoice-side proof under Option A;
  the household owner cannot confirm a mapping for another member.
  Attribution derives only from the server-side mapping bound to the
  credential — never from email/name/login or any payload field.
  Unmapped/mismatched records are **rejected at ingestion** (nothing
  stored; quarantine is rejected for training — it would over-collect a
  third party's data with no authorized reader). Unmapping stops sync
  and revokes the credential at the source; imported rows stay with
  their owner; re-attribution is export + re-import, never a silent move.
- Credentials/tokens for GMVoice live **server-side only** (config/secrets,
  DEPLOYMENT_AND_OPERATIONS), scoped to the minimum GMVoice permissions;
  never in browser storage, never in logs.
  *(Training, ADR 0012 D3:)* Option A requires **one credential per
  mapping**, read-only, GMVoice-enforced to that single GMVoice user
  (per-installation/"mapped set" tokens rejected); ≥256-bit, shown once,
  GMVoice stores only its SHA-256 digest, constant-time compare;
  human cookies/WS gateway token never reused; Recuerdos holds
  plaintext only in server secret storage outside SQLite; rotation
  revokes the old token; auth failure parks sync generically — never
  silent re-login or fallback credentials. Option B Speediance secrets
  are reversible by necessity (hashing is not a control): per-user
  `0600`-equivalent/encrypted storage outside the DB, subject-entered
  only (ADR 0012 D3).

## 3. Sync model

| Aspect | Contract |
|---|---|
| Incremental cursors | Per `(external_system, mapped_user, entity_type)` cursor (timestamp + opaque page token as GMVoice requires). Cursor advances only after a batch is durably committed locally. *(Training, ADR 0012 D4:)* **no cursor exists for the Speediance feed** (no pagination/cursor evidenced) — covered **windows** (merged intervals recorded by Recuerdos only after full listing + committed upserts) plus a rolling tail are the bound; cursor language applies only where a future inspected source evidences one. |
| Idempotent imports | Upsert keyed by `(external_system, external_id)`; replays are no-ops or field-identical updates. Import jobs are restartable. *(Training:)* keyed by the scoped natural key of §2 (excl. `via`); change detection is separate list/detail payload **hashes**; per-session atomicity (one session commits or not at all), not per-batch (see §5 training note). |
| Updates | External `updated_at`/revision (or ETag if offered) drives change detection; newer external wins for integration-owned fields (DOMAIN_MODEL I-10). *(Training, ADR 0012 D1/D4:)* no `updated_at`/revision is evidenced upstream, so "newer wins" has no signal — a changed list hash updates *reported* fields and flags detail for verification refetch; a failed refetch keeps the old detail marked stale. Derived fields change only by `derivation_version` bump (Recuerdos-owned rules). |
| Deletions / tombstones | External deletions arrive as explicit tombstones or absence-on-full-reconcile (per inspected API); locally they become tombstones (`deleted_at`) with provenance — never hard deletes during sync. Deletion authority: external delete ⇒ local tombstone; local manual delete of an integration record is flagged and either rejected or recorded as an override per kickoff decision (U-22). *(Training, ADR 0012 D4:)* absence counts **only inside a fully covered window** (source-local date test; suspect/truncated listings count as uncovered and generate zero tombstones). Four kinds with precedence `local_override > source_deleted > active`: `source_deleted` tombstones and auto-resurrects (audited) if re-listed; `local_override` (owner tombstone, U-22 semantics Accepted) is never resurrected by sync — explicit owner restore only; manual records use `user_deleted`; template-deleted detail is `unreadable`, not a deletion. |
| Initial sync | Backfill with pagination + rate limits; progress + resumability; no unbounded bulk fetch. *(Training:)* backfill is window-chunked (bounded by explicit owner/config choice; monthly chunks) with per-window retry and resume from covered intervals + detail dispositions; concurrency-1 per mapping via a persisted lease; tail = rolling `[today−7d..today]` + periodic broader reconcile (heuristic, not a guarantee). |
| Scheduling | Server-side periodic/manual sync (exact cadence is config, unspecified here); failures retry with backoff and surface status, never block manual entry. |

## 4. Data normalization rules

- **Timezones:** instants stored UTC; local-day attribution uses the
  *record's* timezone if GMVoice provides one (recorded as provenance),
  else the mapped user's household timezone — the choice is recorded per
  record, never guessed silently at display time. Workout start/end are
  instants; durations are seconds (integer).
  *(Training, ADR 0012:)* the Speediance start is a **naive local**
  timestamp — stored verbatim with the recorded timezone assumption;
  derived UTC stays nullable while the timezone is unknown, and the end
  instant is derived-labelled (start + duration). Day/week attribution
  uses the recorded per-record timezone (household = fallback only).
- **Units:** distances/durations/energies convert to Recuerdos canonical
  units at ingestion (proposed: metres, seconds, kilocalories — confirmed
  against GMVoice's actual units at kickoff); original value+unit retained
  in provenance fields alongside the canonical value (same pattern as
  health, DOMAIN_MODEL §5.2).
  *(Training:)* conversion happens exactly once at ingestion with the
  original retained; unverified units (calorie, V10) stay displayed as
  reported, never silently canonicalized; loads aggregate only within
  comparability buckets (DOMAIN_MODEL T-8). Canonical representation
  itself is U-31 (account unit V1 unknown — no live verification made).
- **Provenance:** every ingested record keeps `source = integration`,
  `source_ref = gmvoice:<external_id>`, ingestion timestamp, and the sync
  cursor that produced it (DATA_GOVERNANCE).
  *(Training:)* `source_ref = speediance:<external_id>`; `via` records
  the transport (`gmvoice_api` under Option A) separately; timestamps
  are the §5.1.1 server-time set (`first_seen_at`/`last_seen_at`
  advanced only by fully listed windows, `detail_fetched_at`, …) plus
  list/detail hashes — there is no per-session sync cursor to record.
- **Visibility:** ingested workouts/health are private to the mapped user
  by default (DOMAIN_MODEL §5); sync never widens visibility, and a
  mapping change (records moving between users) requires explicit
  re-attribution with audit, never silent reassignment.

## 5. Failure and compatibility behaviour

- Retry transient failures (network, 408/429/5xx) with exponential
  backoff + jitter; permanent failures (4xx auth/validation) park the
  sync job in a visible failed state with a generic, credential-free
  error. Partial batches commit or roll back atomically per batch.
  *(Training, ADR 0012 D4 — supersedes the last sentence for training:)*
  the atomicity unit is **one session** (its rows commit together; the
  batch reports per-session counts), because per-batch atomicity would
  let one unreadable detail block a whole window's coverage and corrupt
  tombstone logic. Adapter outcomes map to a closed generic taxonomy
  (throttle/transient → backoff; auth or unknown contract major →
  parked, ingest nothing; permanent template-deleted → settled
  `unreadable`; oversize/invalid raw → normalized stored with
  `raw_omitted_reason`); additive minor contract fields are tolerated,
  unknown **major** fails closed. Raw upstream codes/messages never
  reach storage/UI beyond their generic class (ADR 0012 D4).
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
*(Training note, ADR 0012:)* future cursor-capable sources keep the
cursor row; the Speediance feed is the evidenced exception (windows +
hashes, §3). A future file import implements the same internal
transport port with preview/confirm at its boundary — no plugin
framework and no separate ingestion service are created for it
(ADR 0012 D2; discovery Option C remains rejected).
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
*M10.0.2 amendment ([ADR 0012](docs/decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md),
2026-12-12):* the last sentence's gate is split. ADR 0012 is now
**Accepted for the transport-independent principles** (canonical
field-level authority, provider-neutral model, privacy/mapping, sync,
offline posture — decidable without the transport) and
**Proposed/conditional for the GMVoice Option A transport** (D5),
which still requires U-29, V1/V2/V11 and GMVoice maintainer approval.
"Owner-confirmed" mapping above is narrowed to *subject-confirmed*
(ADR 0012 D3). Speediance authentication remains **not validated**.
*2026-12-25 proposal, amended by ADR 0021 (2026-12-26):* the owner selected
Option B′ (`SpeedianceCLIAdapter`, `acquired_via='speediance_cli'`) for
implementation instead of Option A. Recuerdos pins the maintained fork at
`a4b5ed2f219f863145c590563d56765b6a052763`, isolates per-connection token
files, and fails incomplete reads as uncovered with no tombstones. Its sync
binary is read-only/no-login; provisioning and create-only plan publishing
use separate binaries. The separate publisher is outside the history
transport and requires exact preview + explicit PWA confirmation; remote
template edits/deletes and machine control remain excluded. **No live call or
GM2 validation is claimed.** Owner-supervised V1/V3–V10/V12, CLI GM2 dry run,
and V2′ software-slot non-displacement still gate real-account production use;
failure blocks use and does not auto-select Option A. The fork's source-level
no-auto-reauth tests do not prove official-app session non-displacement.
ADR 0030 adds an opt-in, explicitly requested, bounded server-side
re-authentication path for remembered credentials; the sync binary remains
no-login and the software-slot validation gate stays open.

## 8. Kickoff checklist for any GMVoice adapter beyond the training slice

*(Retitled by ADR 0012: the training-history slice is governed by
discovery §§5–6 + ADR 0012/0021. This broader GMVoice checklist is not
authorization for GMVoice template writes, scheduling, WS control, or Coach
scope — all GMVoice capabilities remain excluded (discovery §12). ADR 0021's
Recuerdos-owned create-only publisher is a separate capability.)*

Inspect GMVoice repo/API → record base URL/versioning/auth → entity list
(workouts first) → external ID + updated_at semantics → deletion semantics
→ pagination/cursor mechanism → rate limits → timezone/unit fields →
map PII/credential handling. Only then amend this document with the
verified contract and open the adapter milestone. ROADMAP Milestone 8
exit criteria assume this checklist is completed and cited. *M10.0
(2026-12-12): this inspection is done for the training-history slice
only — see §7 and the discovery report; the checklist remains the gate
for any broader adapter.*

## 9. Health: native iOS acquisition app (ADR 0013 — proposed)

The evidenced health source for v1 is body-composition weigh-ins
acquired by an **existing native iOS application** over Bluetooth.
The rules above apply with these health-specific narrowings
(ADR 0013 D3–D5 as reconciled M10.1.1; synthesis + audit in
[health-domain-discovery.md](docs/health-domain-discovery.md) §12).
**Audited facts (openScale @ `d20dffa`, source read):** broadcast-only
variants C0/V20/V11/VF0; weight carriage + impedance (V20/C0) only;
parser-level kg/Ω normalization discarding raw unit/divider;
composition **calculated on the phone** by the `OkOkV2Lib` port from
weight + impedance + current profile (age/sex/height-cm) — never
reported by the scale; persisted UUID per measurement; `Date()` at
processing with no timezone stored; no slots, networking,
credentials, outbox, or retraction; whole-file JSON with silent
decode-failure data loss. Registry strings/scales are now
Conditional-Proposed-frozen (ADR 0014 D1; exactly one wire shape in
API_CONTRACT §3.6 — inventing beyond it would fabricate a contract).
Still unknown and not asserted: deployed-build identity, the pinned
client decimal formatter/golden vectors, and real-hardware behaviour
of the synthetic-test-only variants (owner-operated checks, U-38
narrowed — promotion gates, ADR 0014 D5).

- **Boundary:** the native app owns BLE discovery/pairing/connection,
  decoding, stable-reading detection, and local persistence. It
  pushes *completed events* to Recuerdos over the versioned
  ingestion contract (API_CONTRACT §3.6); Recuerdos owns permanent
  history. The PWA never performs Bluetooth. No shared database,
  no separate acquisition service, no plugin framework (§6 training
  note applies verbatim). *(Amended by ADR 0016: a second,
  server-side OkOK-cloud pull provider now exists beside this push
  path — see §11. "No OKOK cloud dependency" no longer holds.)*
- **Identity mapping (§2 narrowing applies):** the acquiring
  install's bound profile (plus an opaque device-slot label where a
  future client produces one — the audited app has neither slots nor
  profile selection) binds to one Recuerdos user by **subject
  confirmation only** (IntegrationMapping semantics + health
  digests, reverse uniqueness per slot where one exists).
  Attribution derives solely from the per-device credential bound
  to that mapping (exact slot-label match where produced, else
  bound-profile assertion) — never from email/name/login, payload
  fields, company ID, weight plausibility, or profile similarity.
  Ambiguous events (guest, foreign/mismatched slot, unbound person,
  non-matching bulk-buffer events) are rejected pre-storage with
  nothing stored — **no quarantine** (§2 training narrowing).
  Unmapping stops ingestion and revokes the credential; imported
  rows stay with their owner.
- **Sync model (§3 differs — push, not pull):** there are no
  cursors and no covered windows. The atomicity/idempotency unit
  is one event, keyed by the app-minted UUID + payload fingerprint
  (API_CONTRACT §1.5 applied to the ingestion operation); a
  different UUID with identical content is a distinct event
  (advisory possible-duplicate only). Absence from the app/device
  is never a deletion (ADR 0013 D4 `owner_deleted` only). The
  native-side durable outbox is specified in OFFLINE_AND_SYNC §13;
  it is not the browser outbox.
- **Normalization (§4 applies, as corrected):** the client delivers
  client-normalized kg/Ω direct values and **frozen client-calculated**
  composition outputs (per-value calculator provenance; the server
  never recalculates them) — there are no vendor-reported estimates
  in this pipeline. Timestamps: the audited instant travels as-is
  with local representation `unknown` until a future client captures
  verbatim local + zone + offset; UTC derived once where basis
  allows, household timezone fallback only for day attribution.
  Client-delivered value/unit retained beside exactly-one recorded
  representation conversion (integer-scaled; scales
  Conditional-Proposed-frozen in ADR 0014 D1.3, promotion gated on the
  client formatter pin + U-38 owner checks);
  unknown units never guessed; estimates bucketed by calculator
  provenance (DOMAIN_MODEL H-8). Raw BLE frames are never
  transmitted server-side; **no payload archive in v1 (U-51
  closed)**.
- **Failure/compatibility (§5 applies):** closed generic outcome
  taxonomy (API_CONTRACT §3.6); unknown contract major fails
  closed; raw upstream strings never reach storage/UI/logs beyond
  their generic class. The iOS app's own local history migrates by
  per-event replay preserving persisted UUIDs and measured instants
  with degraded provenance (U-45), only after the native persistence
  fix (decode-failure data loss is a release blocker) and explicit
  subject confirmation.

## 10. Kitchen: Grocy, Mealie, Cookidoo (M10.2 discovery — DEFERRED future exploration, M10.2.1; no adapter, no active milestone)

**Scope status (M10.2.1, owner clarification 2026-12-13):** Kitchen,
Grocy, Mealie and Cookidoo are **deferred future exploration**, not
near-term product scope and not part of any active integration
milestone. This deferral is **not** a decision to permanently
exclude Kitchen. Everything below is retained M10.2 research,
reclassified as historical/future-reference material: the verified
inspection facts remain useful if Kitchen is ever reopened, but the
proposed adapters, ownership model, Cookidoo pilot and Kitchen ADR
below are **inactive proposals**, not an active plan, and authorize
no code, credentials, inspection schedule or endpoint contract.
Reopening requires a fresh owner decision, inspection of the
owner's real instances (§8 checklist) and a Kitchen ADR opened at
that time. Research 2026-12-13 (discovery §6; sources in
[REFERENCES.md](REFERENCES.md) §5). **No kitchen contract is asserted
or implemented**; every rule in §§1–6 applies unchanged to any
future reopening. Verified inspection starting points (re-verify
per instance at any future kickoff, §8 checklist — no kickoff is
currently scheduled):

- **Grocy (stock candidate):** documented OpenAPI 3.1 in-repo
  (`grocy.openapi.json`); per-user `GROCY-API-KEY` (revocable/
  expiring); no `/v1` prefix or version string — pin via
  `GET /system/info`, fail closed on unknown shape. Verified surface:
  generic `objects/{entity}` CRUD (products, barcodes, locations,
  quantity units/conversions, shopping lists, recipes, meal_plan),
  `/stock` read + book/consume/transfer, shopping-list helpers,
  recipe fulfillment reads. Grocy products are SKUs, not normalized
  ingredients — Recuerdos mapping table required (§6.3 of discovery).
  *Historical M10.2 proposal, inactive:* a read-only minimal v1
  (info/stock/products/locations/units/shopping read) behind a
  server-side service-user key; writes deferred until idempotency
  semantics are inspected (unevidenced).
- **Mealie (recipe candidate):** documented OpenAPI 3.1 at
  `<instance>/docs`; long-lived UI-minted Bearer tokens inheriting the
  creating user's permissions (choose token owner deliberately; never
  store passwords). Verified surface: recipe CRUD + URL/HTML/ZIP
  import, foods/units masters, household mealplans (today/random/
  reorder-409/rules/iCal), household shopping lists/items, per-recipe
  nutrition, `extras` external-ID hook. **AGPL-3.0: API use only —
  never copy Mealie code.** No stock concept. *Historical M10.2
  proposal, inactive:* read-only (recipes/foods/units/mealplan/
  shopping reads) + Recuerdos-side mapping. No `/v1` versioning —
  pin instance version.
- **Cookidoo (reference-only candidate, adapter deferred):** **no
  public API exists** (High). Unofficial clients only
  ([miaucl/cookidoo-api](https://github.com/miaucl/cookidoo-api)
  mature/Ha-backed; DouweM + recode-software tiny/scope-limited — all
  MIT, all reverse-engineered). Verified-by-code operations: recipe
  read (ingredients/steps/nutrition), search, shopping CRUD, planner
  week, collections, custom recipes create/update/copy. Auth already
  broke once in 2026 (password grant disabled → OAuth2 PKCE public
  client, `.well-known/home` discovery); surfaces are unversioned and
  per-market. En-US TOS prohibits downloading content "by other
  technical means" and transfer to third parties (ES TOS unverified,
  U-62). *Historical recommendation (discovery §6.4), inactive:*
  defer; if ever pursued after a future reopening decision,
  read-only on-demand slice for ids already in the household plan via
  a fresh minimal fail-closed Go client, browser-OAuth preferred,
  credentials server-side only, no bulk catalogue mirror, no extra
  accounts, no subscription circumvention, no device monitoring.*

Ownership (*historical M10.2 proposal, inactive* — discovery §6.3;
owner decisions U-59…U-61 superseded by the M10.2.1 deferral,
SPECIFICATION_REVIEW §3k): Grocy would remain authoritative for
stock quantities (Recuerdos would hold only a stale-labelled
projection — never a second ledger); Mealie/source would remain
authoritative for household recipes (Recuerdos: reference +
labelled projection, human-confirmed ingredient mappings, never
auto-fuzzy-merge); Cookidoo would remain authoritative for
catalogue recipes (Recuerdos: reference + on-demand detail only).
Recuerdos-owned composition artifacts were proposed only for the
unified week plan and unified shopping list — exactly one writer
each, explicit user-action push to providers, Recuerdos fully
usable with every external down. Sync for kitchen was proposed as
live-read-or-labelled-stale per entity (discovery §5.2) — the
training window model and health push model do not transfer.
Kitchen visibility was *proposed* household-shared (K1/K2) with
private-to-author K3 notes — a new consent decision for a future
Kitchen ADR, not a copy of training/health owner-private rules,
and **not** an active permission scope (M10.2.1). No Kitchen ADR
number is reserved by M10.2/M10.2.1 (the M10.2 "proposed 0015"
label is historical); no adapter milestone opens before a fresh
owner reopening decision, that future ADR is Accepted, and instance
inspection (auth/versioning/deletion/idempotency on the owner's
real deployments) is recorded.

## 11. Health: OkOK cloud pull provider (ADR 0016)

ADR 0016 adds a second health acquisition provider beside the §9
openScale push path: a server-side client for the OkOK cloud API
(`intl.chips-cloud.com/v3`, semantics audited from GMVoice's retired
Python client). The §9 rules apply with these narrowings:

- **Identity:** a cloud link binds one OkOK `role_id` to the
  subject who entered the credentials, explicitly selected when the
  account has multiple roles. Attribution derives from the link,
  never from payload fields (§2/§9 narrowing, verbatim).
- **Credentials:** email/password exist only in a `0600` server-side
  secret file outside SQLite (keyed by link id; in-memory when no
  data dir is configured) — never in the DB, logs, or responses.
  OkOK has no token refresh, so the password is retained for
  re-login; MD5 is applied at login only.
- **Sync:** manual-only in v1, owner-triggered from Health
  Settings; 365-day initial backfill, then a 7-day-overlap refetch;
  deterministic UUIDv5 event ids keyed by `(role_id, cloud_id)`.
  Absence is never a deletion; sync mints no tombstones.
- **Provenance:** `origin_system='okok_cloud'`,
  `acquired_via='okok_cloud_api'`, `provenance_epoch='cloud'`, and
  the additive stamp vocabulary of ADR 0016 D2. Recuerdos owns its
  normalized copy; the cloud remains authoritative only for fields
  as reported. Unmapped provider fields ride bounded `extensions`;
  nothing is recalculated server-side.
- **OpenScale coexistence:** both providers may be active at once;
  the same weigh-in via both is kept twice and labelled by
  provenance (owner decision, ADR 0016 D6). Recuerdos remains fully
  usable with OkOK unreachable; failures park generically (D7).
- **Residual (probe done 2026-12-14, ADR 0016 addendum):**
  `weight_time` is a naive local datetime; cloud wall times carry
  the household zone for derivation (recorded per event). The
  stored household zone defaults to `UTC` until a settings surface
  exists — derivation is transparent either way.

## 12. M13 Speediance account/cloud Training integration (ADR 0021)

M13 implements the owner-requested account/cloud-only integration. This is a
source/deployment status record, **not** a claim of live compatibility:

- **Source and capability split:** `tools/speediance-cli` is pinned at
  `a4b5ed2f219f863145c590563d56765b6a052763`. Docker builds distinct
  provisioning, read-only sync (`recuerdos_readonly`), and publishing
  executables and verifies their hashes. Provisioning is explicit user action;
  sync never logs in or performs remote writes. No physical Gym Monster
  communication exists.
- **Connection and attribution:** credentials arrive for provisioning and
  are cleared from request state. By default they are not persisted; the
  resulting token is stored in a per-connection restrictive secret file
  outside SQLite; the external account ID and pinned region are bound to the
  owner-scoped connection row. Household member access to another owner's
  connection or history is hidden by server queries. Each Recuerdos user
  connects their own Speediance account.
- **Opt-in remembered credentials and automatic re-auth (ADR 0030, migration
  `00029`):** connect/reconnect accept `remember` (default `false`). When
  opted in, the email/password are stored encrypted (AES-256-GCM with a
  per-connection HKDF key and AAD binding household, user, connection and
  provider account) in `DATA_DIR/secrets/speediance/<id>/credentials.enc`
  (mode `0600`) using `SPEEDIANCE_CREDENTIAL_KEY` (base64 32 bytes; optional
  `SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS` for lazy rotation). Without a key the
  store fails closed (`422 credential_storage_unavailable`). Status exposes
  only `credential_storage`, `credentials_saved` and
  `connection.remember_credentials` booleans, never credential material.
  Missing/mismatched tokens or explicit provider auth rejections trigger at
  most one rate-limited (15 min per connection) credential-backed
  re-provisioning through the provisioning binary, verified against the
  bound external account/region; failures park as `auth_expired` without a
  loop. Read-only commands retry once; publishing retries once only on an
  explicit auth rejection, never on unknown outcomes. Reconnect with
  `remember: false`, disconnect and membership revocation delete stored
  credentials and tokens. The sync binary itself remains no-login.
- **Synchronization:** raw list responses are read in inclusive monthly
  windows with per-session detail fetches. Owner-scoped natural-key upserts
  are idempotent. Windows are covered only after complete list/detail
  processing and commit; failed windows remain uncovered. Full list/detail
  archives stay internal and are excluded from API/tool results. Sync is
  manual-only: the owner-selected range is fetched only after **Sync now**;
  connect, reconnect, startup, and periodic timers never initiate a sync. No
  account-local timezone or load-unit inference is claimed.
- **Current view (live, on-demand):** `GET /api/v1/training/current` runs the
  read-only capability binary on demand (`workouts --days N --json`, window
  capped at 31 days) and returns a recent-session digest plus the calendar
  reservations this account published (`scheduled_date >= today`, owner-
  scoped). No cache, no coverage window, no remote write. The cloud exposes
  no calendar-list endpoint, so programs scheduled inside the Speediance
  app itself stay invisible; the digest carries no per-exercise detail (the
  synced sidecar owns that). The PWA paints it as the Current card atop the
  Workouts tab — recent sessions with an as-of stamp, the engine document's
  planned week, and the reserved templates — above the synced history.
- **Plans and publishing:** Recuerdos owns editable local plan revisions.
  A separate publisher previews a create-only future template. The PWA
  requires the exact preview to match the selected schedule date and an
  explicit confirmation. Publishing reached the AI layer only through the
  proposal-gated `publish_plan` write (ADR 0021 D3's addendum: the M1c
  harness proposal gate captured it; the person's card confirmation is
  the explicit authorization); no remote template update, delete, or
  machine control is supported. A possibly completed remote write
  is parked and cannot be blindly retried or locally deleted; manual
  verification is required.
- **Validation boundary:** the owner-authorized Recuerdos test deployment is
  live, but no Speediance login, live API call, credentials, or physical device
  has been used by the implementation agent. GM2 compatibility, account region/device
  assumptions, and V2′ software-login session non-displacement are
  unverified. The owner's login/use is an explicitly accepted self-test, not
  evidence of compatibility or general production readiness. The owner
  reported the first 365-day sync failed incomplete; no window was covered.
  Recuerdos-specific egress policies have since been removed at the owner's
  request, and the owner has not yet reported a retry result.

## 13. openGym — the training plane (ADR 0022)

The house training plane is
[openGym](https://github.com/DuarteSantos8/openGym) (AGPL-3.0, self-hosted),
deployed as a sidecar on the homelab k8s cluster (`apps/home/opengym` +
`charts/opengym` in `argocd-apps-k8s`, pinned `1.4.7` by tag+digest,
LAN-only at `https://opengym.juancasa.party`, `./data` on a Velero-backed
PVC). openGym wins the training UI; Recuerdos stays the household brain and
the hub.

Boundary rules added (same spirit as §1):

- **Service, not library.** No openGym code is vendored into Recuerdos; the
  AGPL boundary stays clean and the Gym Visual media licence (openGym
  self-host only) is untouched.
- **Embedded, not re-implemented (ADR 0025).** openGym renders inside the
  PWA at `/training/opengym` — a same-site iframe under the training
  domain fed by a one-time top-level sign-in (the chart overrides the
  image's `frame-ancestors 'none'` to the Recuerdos origin). The
  authority matrix: history/weight/sidecar fields = Recuerdos,
  routines/plans/coach conversations = openGym, machine execution =
  Speediance. The seams are owned edge adapters — E2 inbound feed
  (scoped-token API, merge-safe PUT: the weight half as the server
  route `POST /api/v1/integrations/opengym/feed`, the history half as
  `speediance-cli opengym-push`, which upserts workouts by provenance
  note and keeps openGym-only workouts), E3 webhook receiver, E4
  publish adapter (`speediance-cli opengym-plan` turns openGym routines
  into frozen plan files for the M13 confirmed-publish `push`, customs
  skipped-and-counted), E5 sidecar enrichment (calories/HR/telemetry
  from M13's raw archive via the `speediance:<id>` provenance note) —
  never merged stores.
- **Speediance→openGym** runs through `speediance-cli opengym-export`
  (read-only — the M13 invariant holds; it ships in both CLI builds): the
  full history becomes **openGym's own export dialect** (a `WORKOUT_COLUMNS`
  subset — exact-id round-trip, same-day sessions stay separate) — one row
  per logged set, summary rows for totals-only sessions and watch/health
  records, `speediance:<training_id>` / `speediance:health:<record id>`
  provenance notes (Recuerdos' dedup key), day-idempotent under openGym's
  `mergeImport`. The exercise map (`internal/opengym/exercise-map.json`,
  embedded; `--map` overrides) is AI-curated in a rich-signal pass
  (`library --details`: muscles, equipment, kind, laterality) plus a
  thorough second pass on the first import's customs — **753 unique
  mapped names across 933 entries** (922 library + 11 session-only,
  including the cardio-summary names curated for push parity);
  unmapped names import as custom exercises, nothing drops. Freshness is
  on-demand: `remap-report` diffs the live library against the embedded map
  plus an embedded catalogue id set (unmapped/stale/aliased/retired/custom
  findings; the 2026-12-30 pass confirmed the map current — 0
  unmapped/stale/aliased, 11 retired names kept for history re-export).
  Cadence: one
  import click until the headless writer — `opengym-push` (E2b) — lands
  the same history into the state document by provenance note.
- **openGym→Recuerdos** runs through signed webhooks
  (`workout.started`, `workout.finished`, `workout.pr`, `weighin.logged`;
  `X-OpenGym-Signature` = `t=<secs>,v1=<hex>` HMAC-SHA256 over
  `<t>.<raw body>` + the stable delivery id as the idempotency key). The
  receiver shipped (ADR 0025 D3 E3): `POST
  /api/v1/integrations/opengym/webhook` verifies, dedups and mirrors the
  envelope verbatim into `opengym_webhook_events`. Operator step: add the
  webhook in openGym's Settings → Integrations (URL above) and put its
  signing secret in `OPENGYM_WEBHOOK_SECRET`; until then openGym events
  stop at openGym.
- **The AI Coach runs on pyroclast** (any OpenAI-compatible endpoint, keyless
  on the LAN) — ADR 0019's deferred k8s→desktop reachability becomes an
  operator rebind step (`PYROCLAST_BIND=0.0.0.0 PYROCLAST_ALLOW_LAN=1`) plus
  the endpoint in openGym's admin card (ADR 0022 D5).

First export (2026-12-29, live GM2/EU cloud): 576 rows — 37 resolved
sessions (18 program, 17 course, 2 free) + 35 watch/cardio summary rows;
88 of 97 exercise identities mapped (522 rows carrying an exercise id);
openGym's own importer reads it as 70 workouts / 571 sets / 517 matched /
9 customs; 4 old-era ids the cloud no longer serves in any namespace are
reported, not dropped. The owner imported it 2026-12-29. Live-cloud facts: EU region is load-bearing (the CLI default `Global`
hits the wrong cluster); GM2 session reads work at `device_type=1`; session
tokens live ≲3 days (the in-cluster M13 token expired — the owner's PWA
reconnect re-arms manual sync).

### 13.1 The vendored program (ADR 0026, landed)

The sidecar of §13 was a bridge, and ADR 0026 was the crossing: one app,
one store, one AI. openGym's pure-logic lib (catalogue, progression,
recovery, records, planning, weigh-ins — the experiences the owner loves)
is vendored at `web/src/vendor/opengym/` under an allowlist; their state
document is stored verbatim in Recuerdos' SQLite under a Go engine (rev/
write-ids/merge/sync-stamps ported), so Recuerdos is the source of truth:
the engine owns the document, the Mantine screens (summary/workouts/plans/
coach/settings) are its only UI, and the coach — a Go pipeline over
pyroclast — writes its accepted proposals into the same document.

The pod retired in the program's own order: the server-side mirror and the
one-shot seed at S3's end (the pod document froze at the seed it received,
rev 11), and the pod app, the embedded `/training/opengym` iframe section,
the scoped-token client and the webhook receiver at S5's close-out. The §13
seams that outlived the pod did so by changing store, not meaning: the E2a
weight feed merges the health store into the engine document (the same
merge logic, the engine's per-key write keeps the rest byte-identical —
the button is now the training settings' Weight feed), E4's `opengym-plan`
reads the document from the engine behind the identity login (`--engine`,
like `opengym-push`), and the webhook receiver's events table stays as the
archive it always was.

**Release-sync cadence.** An openGym release is absorbed deliberately, never
tracked live: `node scripts/sync-opengym.mjs --tag vX.Y.Z` vendors the new
lib subset + the generated data files at the pinned tag; `--check` is the
gate (it fails on any drift between the committed copies and the tag);
their passing test subset runs as the behavioural gate under our vitest;
the Go engine's catalogue (`server/internal/opengym/catalogue.json`) is
regenerated by `scripts/gen-opengym-catalogue.mjs` on every refresh — and
`--check` gates it too — so a data refresh can never leave the engine
serving a stale catalogue; and the behavioural deltas get their own
diff-ADR before the release is treated as landed. The speediance-cli binary pin regenerates inside the
digest-pinned `golang:1.27-bookworm` image whenever the CLI's bytes move —
CI's `sha256sum --check` gate catches drift in-image.

Retire list (done): Zepp watch relay, Strava, device-link, the pod.
Defer list (unchanged, ADR 0026 D6): push notifications (native-iOS
horizon), the Apple-HealthKit path, household profiles beyond 1:1.

## 14. Personal AI Harness integrations (Accepted — ADRs 0027–0029; M0 complete, M1a–M7 complete)

This section records integration boundaries for the
Personal AI Harness ([ADR 0027](docs/decisions/0027-personal-ai-harness-runtime.md),
[ADR 0028](docs/decisions/0028-personal-context-and-deletion-semantics.md),
[ADR 0029](docs/decisions/0029-evidence-coach-safety-and-evals.md)); the
ADRs are **Accepted (owner 2026-12-30)**. M0 is complete (measurements in
[docs/harness-m0-measurement.md](docs/harness-m0-measurement.md)); M1a is
complete (owner decisions #2/#4 recorded 2026-12-30; live-Pyroclast
smoke passed 2026-12-30): the backend runtime + HTTP surface exist, are
tested and smoke-verified. M1b is
complete (2026-12-30): the mobile-first chat UI exists and is e2e-tested.
M1c is complete (2026-12-30): write proposals through the ADR 0026 S5b
seam exist (five proposal-gated training writes; the resolve/decision
surface) and are e2e-tested. M2 is
complete (2026-12-30): the read-only exercise library/similarity —
deterministic attribute-driven ranking over the embedded Speediance
catalogue (`find_similar_exercises`, the 21-tool catalog) with
owner-scoped logged-history marks — exists and is e2e-tested; no new
remote connection (ADR 0021 unchanged). M3 is
complete (2026-12-30): Personal Context memory (ADR 0028) — the memory
plane (revision chains, live-only FTS5), the run-loop integration
(bounded injected block behind the egress rule; in-run `memory.search`;
`capture_memory` through the proposal seam — the catalog now stands at
23 tools), the deletion table with the asserted Litestream disclosure
and the M3b review UI — exists and is e2e-tested.
M4 is complete (2026-12-30): skills + Evidence Coach per ADR 0029
(§14.2/§14.3; the catalog stands at 25 tools). M5 is
complete (2026-12-30): FTS5 conversation/document search per ADR 0028
§2 — migration `00025` (`ai_message_fts` + `ai_evidence_fts`,
backfilled, write-path sync), the owner-scoped in-run
`conversation.search` tool and the `evidence.search` FTS5 upgrade (the
catalog stands at 26 tools); tool-only — no HTTP route, no new
dependency, no new external connection.
M6 is complete (2026-12-30): the MCP client per ADR 0027 D4 —
`github.com/modelcontextprotocol/go-sdk v1.9.1` pinned (the FIRST new
Go dependency of the M0–M7 sequence; a library dependency, not a
service), protocol `2026-07-28`, Streamable HTTP only, the owner's
allowlist (migration `00026`, runtime config — owner-only admin
routes, write-only credential), namespaced per-run tool merge (the
CORE catalog stays 26). The allowlisted MCP servers are the harness's
only new external connections — operator-configured and degradable (a
failed server contributes no tools; the run continues). The homelab
endpoint stays the only configured provider; no new service, broker or
plugin framework. All §1 boundary rules still apply; integrations stay
independent and degradable, with no shared store and no new service.
M7 is complete (2026-12-30): delegation/background review adds NO new
external connection — the reviewer is the same provider seam over the
existing run queue, and the review record is server-internal (it rides
the proposal/run payloads and the durable event trail; no new service,
no new dependency).

### 14.1 MCP client (M6, implemented 2026-12-30)

- **Dependency pin:** exactly `github.com/modelcontextprotocol/go-sdk
  v1.9.1`. Minimum Go **1.26.0**; `server/go.mod` declares **go 1.27** and
  must not be dropped below 1.26.0.
- **Protocol:** target **`2026-07-28`** — stateless requests/version
  metadata, `server/discover`, tools-only capability advertisement; reject
  unsupported protocol versions rather than guessing compatibility.
- **Transport/boundary:** **Streamable HTTP only**. Operator allowlist of
  servers; static server-side credentials (never shipped to the browser,
  never logged/returned). No stdio, no OAuth client flow, and Recuerdos is
  **not exposed as an MCP server** in this scope.
- **Tools:** namespace `mcp__<server>__<tool>`; annotations/results are
  **untrusted data**; pagination and result TTLs honored; no vector search
  or extensions. Every tool call passes the backend's typed registry,
  authorization and consent gates exactly like a native tool.
- **Resumption distinction (critical):** the Recuerdos app chat/run SSE is a
  separate contract with durable, ordered events and reconnect via
  `Last-Event-ID` replay/dedup. MCP `2026-07-28` does **not** support
  `Last-Event-ID` stream resumption — MCP streams have no replayable history;
  after a disconnect the MCP client re-subscribes/re-lists. Never reuse app
  SSE reconnect assumptions for MCP.
- **Admin/config:** the allowlist/config routes in
  [API_CONTRACT.md](API_CONTRACT.md) §3.7 are **registered (M6)** and
  owner-only (the household invitation precedent — a member gets 403;
  hidden ≡ missing); credentials stay write-only and no generic
  proxy/backdoor exists (the plane dials only allowlisted URLs).

*Implemented (M6, 2026-12-30):* the `MCPPlane` (per-server sessions +
listings, process state — the allowlist is the durable record) over
the pinned SDK; protocol `2026-07-28` negotiated via `server/discover`
with version rejection; the owner-only admin routes (migration
`00026`, write-only credential, payload-free audit, two-principal
scope belt); the run-level merge (namespaced tools join the run's tool
set per-run; the CORE catalog stays 26 — "26 core + allowlisted MCP
tools"); MCP tool arguments pass the harness's own schema-subset
validation (the typed-registry gate's MCP-shaped equivalent — the
registries re-check semantics for native tools); the allowlist IS the
trust/consent decision for M6 (recorded with the owner's decision —
no additional per-scope gate). Tests: SDK-stub protocol level
(namespace, untrusted rendering, real pagination, version rejection,
transport negatives, credential header), plane logic (TTL caching,
config-change re-dial, disconnect re-dial + re-list), admin CRUD
(auth enforcement, validation, scope belt, audit), run level
(integration, degradation, rebuild-per-run).

### 14.2 Skills (M4, implemented 2026-12-30)

`agentskills.io`-format skills are **untrusted instructions, not a security
boundary**: no scripts initially; permission metadata inside a skill is
advisory only; a skill cannot register tools, alter consent, bypass
validation, grant memory/tool access or override deterministic safety. The
backend owns tools, authorization, consent, schema validation and safety.
Skill text is untrusted against prompt injection like MCP/tool/RAG content.
Skills must not bypass the existing integration seams (GMVoice/Speediance/
openGym/health providers) — any external connection remains an explicit
allowlisted integration with its own consent and credentials.

### 14.3 Evidence Coach (M4, implemented 2026-12-30; ADR 0029 Accepted)

- **Upstream and licenses:** `0x2668/evidence-coach` — repository code MIT,
  repository text CC BY 4.0; quotations in its claims directory remain under
  their **publishers' copyright**, and source texts are not redistributed.
  The repository licenses cover the evidence-coach code/text only, **not**
  third-party research/publisher content.
- **Vendoring boundary (if/when adapted — not now):** attribution plus
  LICENSE/NOTICE at the vendored path (ADR 0026 vendored-lib pattern). Its
  claims become **typed evidence KB rows and server-side typed evidence
  tools** (`evidence.search`/`evidence.get`), not markdown the model reads;
  athlete personal memory becomes **Personal Context** (ADR 0028), not files
  in a skill directory. No new service, agent framework or vector database.
- **Copyright:** never full-text ingest or redistribute publisher research;
  the KB stores citation metadata, structured claim summaries and short
  attributed quotations only, governed by **per-source redistribution flags**
  and owner-approved quotation/redistribution limits. Exports honor the same
  flags. No web evidence initially; any future web evidence needs its own
  decision/consent review.
- **Tools and safety:** evidence access only through typed authorized tools —
  no raw SQL, no browser-supplied evidence. Server-owned deterministic
  hard-stop pre-screen runs before model generation; skills/model cannot
  override it; warnings require explicit acknowledgment before write
  proposals. Mechanical citation/provenance validation is separate from
  semantic support; verifier unavailable/failure repairs or refuses and is
  never labelled "verified". Enablement requires local-model evals on the
  actual configured Pyroclast model/quantization/shim with owner-approved
  thresholds (ADR 0029; TESTING_STRATEGY §2.2).
- Upstream's activity-file and Strava/Calendar connections, if ever landed,
  sit behind these integration seams and the MCP allowlist — never inside a
  skill.

### 14.4 Exercise library/similarity (M2, implemented 2026-12-30) — ADR 0021 unchanged

The exercise library/similarity slice (M2) is **read-only**: read-only
Speediance library capture through the existing provider boundary, mappings,
curated constraint tags and a deterministic similarity tool. It is **not**
part of M1a. No remote Speediance mutations, no new publishing path and no AI
publish tool are added; **ADR 0021's boundary is unchanged** (read-only
cloud history sync, separate exact-preview + explicit-confirm create-only
plan publishing, no remote update/delete/machine control), and the ADR 0026
S5b `ai.ToolProposal`/`ai.ToolPlanSink` proposal seam is reused for any
future write proposal. All exercise/library tools remain owner-scoped and
never expose another member's history or use household aggregates.
