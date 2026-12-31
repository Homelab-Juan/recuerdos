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

**D5′ implementation selection (2026-12-25; accepted for implementation by
[ADR 0021](0021-speediance-cloud-history-and-confirmed-plan-publishing.md), 2026-12-26):**
[docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md)
§§1.3/9.2 and the decision review following commit `4b06baaa` propose a conditional
**Option B′ (`SpeedianceCLIAdapter`)** as the MVP acquisition transport, using the
independently available `speediance/speediance-cli` behind this ADR's single
internal transport port (D2). The owner selected B′ for implementation. U-29's
production-validation gates remain open: GM2 checks V1/V3–V10/V12, the CLI GM2 dry run,
and the CLI-specific V2′ login-slot/non-displacement check are unverified, and
Speediance authentication is still **not validated**. Accepted D1–D4 and D6–D8
principles are unchanged. A refinement **D5″** (below) specifies that
no-auto-reauth mode as a **minimal maintained fork** of the pinned CLI with an explicit
read-only/no-login mode (preloaded token, no lazy login, code 91 fatal, no automatic
re-auth, frozen headers/JSON preserved, negative-assertion login tests); this behavior
is implemented in the pinned fork, while the GM2/session-slot gates remain unresolved.
Companion
ADRs: [ADR 0019](0019-ai-foundation-and-provider-classes.md) (U-20 split;
**Accepted 2026-12-28**) and Proposed
[ADR 0020](0020-cross-domain-training-health-side-by-side-analysis.md)
(U-54 side-by-side bundles).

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
  file_import | manual_entry`; **Proposed D5′ additive value:**
  `speediance_cli`), provenance only — **never part of
  identity**, so an A↔B/B′ switch re-keys nothing.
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
  - *Option B′ (`SpeedianceCLIAdapter`, Proposed D5′):* same reversible
    per-mapping secret custody rule; each active mapping gets its own
    `0600` secret file and isolated CLI config/token-cache path. The
    CLI's shared default `~/.cache/speediance/token.json` is never
    reused across mapped users. **Current CLI auth behavior is a gate, not
    an accepted fit:** v2.2.0 sends `App_type: SOFTWARE`
    (`internal/api/client.go:setHeaders`), lazily logs in when no token
    exists, and logs in again/retries once after code 91
    (`Client.request`). A new CLI-specific V2′ check must establish that
    this does not displace the official app; and before production use,
    a supported mode/version must park on auth expiry/displacement rather
    than silently re-authenticate. Until both hold, B′ is not safe to
    enable. Do not claim bike-slot behavior for the CLI without evidence.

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

#### D5′. Select Option B′ (`SpeedianceCLIAdapter`) for implementation; production use remains gated

**Status: Accepted for implementation by ADR 0021; owner-supervised production gates remain open.**
The maintained fork is based on upstream v2.2.0 (`c48c5a8`) and pinned in Recuerdos at
`a4b5ed2f219f863145c590563d56765b6a052763`. It provides read-only raw `--json` history,
range-window support, exit-code discipline, and the frozen provider wire contract. It is
not an authority or GMVoice, and remains unverified against Gym Monster 2.

**Implementation choice:** select B′ over Option A for this integration. Real-account
use remains conditional on **owner-supervised GM2 checks** (V1, V3–V10, V12 plus a
CLI GM2 dry run), and a **V2′ CLI login-slot / non-displacement check**. The CLI avoids a
GMVoice maintainer dependency, but its own login-slot behavior is not known to be safer:
v2.2.0 sends `App_type: SOFTWARE` and automatically logs in on first use and after code
91. The current CLI version therefore does **not** satisfy the required no-auto-relogin
behavior without a supported CLI change/mode. If any required check or behavior fails,
Training acquisition stays blocked; there is **no automatic fallback** to Option A.
Option A remains a possible later transport if the owner reopens that choice. None of
the checks is claimed passed, and Speediance authentication stays **unvalidated**.
The following are the binding B′ implementation rules:

1. One static server-side implementation behind the D2 port (pinned CLI binary invoked
   via `os/exec` with `context` timeout; `--json` stdout only; stderr captured only as
   a fail-closed diagnostic signal, never parsed as payload or forwarded raw into logs).
   CLI exit codes map to D4's closed generic error taxonomy; raw upstream codes/messages
   never reach storage or UI. The selected CLI release must support the no-auto-reauth
   behavior in V2′; unmodified v2.2.0 is not yet eligible.
2. Additive provenance vocabulary only: `acquired_via = 'speediance_cli'`, with the D2
   natural key and A↔B′ field-identical no-op re-import unchanged.
3. Per-mapping subject-confirmed binding and isolated `0600` secret + CLI cache paths
   (D3/B′ above); no inference from email/login/name, no shared token cache.
4. **CLI soft-fail coverage safeguard:** `fetchRecords` in the CLI turns any non-zero
   API code into an empty JSON list plus a stderr warning, while the command may still
   exit successfully. Therefore the adapter must capture stdout and stderr separately;
   an empty list accompanied by a warning, or any result for which the soft-fail cannot
   be ruled out, is **failed/uncovered**, never a covered window, and generates **zero
   tombstones**. Do not forward raw stderr upstream messages into logs or UI. The current
   human-warning output is not itself a stable machine error contract: before Option B′
   is enabled, either the wrapper must conservatively fail closed on warning-bearing
   sync calls, or the pinned CLI contract must provide a stable machine-readable
   success/error signal. A window is covered only after that signal confirms a complete
   bounded listing and all session upserts commit (D4). Adapter owns bounded chunking
   (`today --date` / `workouts --days`), ≥60 s spacing and the persisted concurrency-1
   lease; backfill budget is re-checked against multi-probe detail cost (V9).
5. CLI verbatim `info`/`detail` is normalized once by Recuerdos under a versioned
   `derivation_version` (D1/D4/D7): `completionMethod`, Vita `level`, side-array loads,
   ragged telemetry deferred (U-32), account-native kg/lb with no upstream conversion
   (V1), unverified reported units (V10), and load comparability buckets (T-8). The
   static GM1 `library.json` snapshot and `Versioncode` gating never imply catalogue
   deletion (D7/U-37).
6. CLI `push` (program creation/calendar reservation) is outside the read-only
   history transport. A separately scoped, explicitly confirmed, create-only
   publication capability is accepted by ADR 0021. Remote template edits/deletes and
   machine control remain excluded. Recuerdos never reads GMVoice's database/files or
   depends on GMVoice's gateway, WS control path, Android path, templates or Coach.

#### D5″. The B′ transport is a minimal maintained fork with an explicit read-only / no-login mode

**Status: Accepted implementation requirement by ADR 0021; V2′ owner validation remains open.** This amendment refines D5′: it
specifies *how* the required no-auto-reauth behavior is obtained. D5′ left the "supported
CLI change/mode" open and recorded that unmodified v2.2.0 is not eligible. The read-only
investigation at pinned `c48c5a8` (`git describe` = `v2.2.0-3-gc48c5a8`) confirms an
external wrapper alone cannot guarantee it: code 91 is handled inside `Client.request`
before the command returns, and lazy login fires whenever the cached token is empty, so no
existing flag/config/env suppresses either (`internal/api/client.go:217-237`;
`internal/cli/client.go:30-32`; `internal/config/config.go:15-23`). The smallest change
that yields a *guarantee* is a **minimal maintained fork** of the pinned CLI — not the
unmodified binary, and not a from-scratch direct API adapter.

**Required fork behavior (read-only / no-login mode):**

1. **Preloaded-token requirement — no lazy login.** The mode requires a preloaded cached
   token and never lazily logs in. A missing, corrupt or empty token cache is a hard
   config/auth failure (exit 2 auth / 78 config), never a silent `Login()`. Upstream logs in
   whenever `c.token == ""` (`internal/api/client.go:217-222`); the fork removes that path.
2. **Code 91 is a fatal, non-retriable auth error.** On `codeTokenExpired` (`91`,
   `internal/api/types.go:51-53`) the fork surfaces an auth-parked error and stops — it never
   calls `Login()` and never retries. Upstream re-authenticates and retries the same request
   once for both GET and POST (`internal/api/client.go:227-237`, pinned by
   `internal/api/client_test.go` `TestCode91TriggersReLogin`); the fork inverts this.
3. **No automatic re-authentication anywhere.** No lazy login, no code-91 re-login, no
   background token refresh. There is no refresh-token mechanism upstream — "refresh" is
   password re-login (`Token` is only `{token, user_id}`, `internal/auth/tokencache.go:12-16`)
   — and the fork performs none of it. Auth failure parks sync with a generic error (D3/D4),
   never a fallback credential and never a silent re-login.

   **Amended by [ADR 0030](0030-opt-in-speediance-credential-custody-and-auto-reauth.md)
   (2026-12-31).** The CLI/sync binary keeps this no-login guarantee unchanged.
   Recuerdos may, only when the owner explicitly opted into remembered
   credentials, invoke the separate provisioning binary once on an explicit
   provider authentication rejection or missing token, with a 15-minute
   per-connection rate limit, park on failure, and retry a read-only command
   at most once. Without that opt-in, auth failure still parks for manual
   reconnect.
4. **Frozen wire contract unchanged.** The fork preserves every request header byte-for-byte
   — including the hardcoded `App_type: SOFTWARE` (`internal/api/client.go:143`, pinned by
   `internal/api/client_test.go:139`), `Versioncode: 40400`, `Mobiledevices`, and the
   two-step login endpoints — plus the `--json` stdout contract, exit-code discipline and
   stderr separation (`CONTRIBUTING.md:11-15`; `GOAL.md` §2/§8). `App_type` is **not** made
   configurable; changing it would violate the frozen Android-parity contract.
5. **Regression tests proving no login on read.** Negative-assertion tests must prove the read
   commands (`workouts`, `today`, `session`, `library`, `push --dry-run` catalog resolution)
   issue **no** `/app/v2/login/verifyIdentity` or `/app/v2/login/byPass` call when a valid
   cached token is present, and that missing/corrupt/expired token fails safely without
   writing credentials or logging secrets. These are release blockers before acquisition is
   enabled.

**Preserved from D5′ (unchanged by this amendment):**

- **Per-mapping credential/cache isolation** (D3/B′): each active mapping keeps its own
  `0600` secret file and isolated CLI config/token-cache path; the shared default
  `~/.cache/speediance/token.json` is never reused across mapped users; no inference from
  email/login/name; unmapped/mismatched records rejected at ingestion.
- **Coverage safeguards** (D5′ rule 4): stdout/stderr captured separately; a soft-failed
  empty result or any result whose soft-fail cannot be ruled out is failed/uncovered, never a
  covered window, and generates zero tombstones; bounded chunking, ≥60 s spacing and the
  persisted concurrency-1 lease. The fork does not weaken this.
- **Publishing boundary** (D5′ rule 6, amended by ADR 0021): CLI `push` stays outside the
  read-only history transport. The separate publisher may create a future template only
  after exact preview + explicit user confirmation; machine control remains excluded. The
  read-only sync binary must not enable or imply `push`.

**Mandatory unverified gates (unchanged; block real-account production use):** GM2 compatibility and
**mobile session-slot non-displacement remain unverified.** A source-level no-login mode
removes the CLI's *automatic* re-login vector, but it does **not** prove that a software login
(`App_type: SOFTWARE`) — even an explicitly user-run `login` — avoids displacing or invalidating
the official Gym Monster 2 mobile-app session. Owner-supervised V2′ (software-slot
non-displacement) plus GM2 checks V1/V3–V10/V12 and the CLI GM2 dry run must still pass on the
real account before B′ is used in production. Speediance authentication stays
**unvalidated**. The implementation selection is recorded, but U-29's validation portion
remains open; this changes none of the Accepted D1–D4/D6–D8 principles.

**Alternatives rejected here:** (a) the unmodified CLI — cannot guarantee no unexpected login
(§ above); (b) a from-scratch direct API adapter — strongest control but duplicates the frozen
wire behavior, headers, endpoint dispatch and parsing, with the highest maintenance burden;
reserved for the case where upstream integration is unacceptable. The minimal fork is the
smallest change that yields the guarantee while preserving the frozen contract.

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

No AI is implemented by this ADR. When the AI milestone arrives, training
tools are gated on provider class + principal-derived scope authorization
(ADR 0019 D3, Accepted 2026-12-28 — external-provider calls additionally
require U-20 + explicit consent): read-only, deterministic, and
**principal-derived — a user is never a tool argument**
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
| U-29 transport A vs B / B′ | **B′ selected for implementation by ADR 0021; real-account validation remains open** — GM2 V1/V3–V10/V12 + CLI dry run + V2′ session non-displacement gate remain unverified; failure blocks real-account use and does not auto-select A |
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
| U-4 revoked-user end-state, U-8 per-user timezone, U-10/V10 units, U-20 AI provider (narrowed to external-provider selection by Accepted ADR 0019) | Unchanged, still open |
| V1–V12 (discovery §10) | All still open; V1/V2/V11 gate D5/U-31, V1/V3–V10/V12 + CLI GM2 dry run + **V2′** gate real-account use. The maintained fork implements no-auto-reauth for sync, but does **not** verify software-slot non-displacement; no live call was made |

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
- Test obligations carried forward: two-principal differential + hidden≡missing
  suites for every enabled Training route, tombstone-override non-resurrection,
  transport contract fixtures, and raw-payload containment assertions
  (SECURITY_AND_PRIVACY, TESTING_STRATEGY).
- Migration obligations for the future implementing milestone:
  A↔B switch must be a field-identical no-op re-import (D2 keying);
  derivation bumps are atomic per session and labelled in aggregates
  during transition; catalogue supersession (when built) must pin
  snapshot attribution and never delete on absence; unmapping must
  never re-attribute rows silently.
- ADR 0021 accepts B′ for implementation and a separate, narrow publication
  capability. It does not validate GM2 authentication or software-slot
  non-displacement. Production use remains gated on owner-supervised checks;
  failure blocks real-account use and does not auto-select Option A. The
  maintained sync fork is read-only/no-login, while the separate publisher is
  create-only, exact-previewed, and explicitly confirmed. Machine control and
  remote-template edits/deletes remain out of scope.
