# Data governance

- **Status:** policy *Proposed* (v1 defaults named below; flagged items
  need owner confirmation in SPECIFICATION_REVIEW). Applies to every
  domain: finance, workouts, health, AI outputs, integrations.
- Companions: [DOMAIN_MODEL.md](DOMAIN_MODEL.md) (fields/invariants),
  [SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md) (access/exports),
  [AI_ARCHITECTURE.md](AI_ARCHITECTURE.md) (consent),
  [INTEGRATIONS.md](INTEGRATIONS.md) (import provenance).

## 1. Ownership

- **Users own their private data.** Private accounts, transactions,
  categories, health measurements, and workouts are the owner's; no other
  principal (including the household owner in their admin capacity) gains
  read access through administration.
- **The household owns shared data jointly.** Shared records persist if
  one member leaves (SECURITY §5); neither member can unilaterally export
  the other's private data in the guise of a household export.
- The operator (host admin) is a custodian, not an owner: host access
  technically reaches the DB file, which is precisely why backups,
  secrets, and logs follow §§6–8 and why that residual risk is documented
  rather than denied (SECURITY T-12).

## 2. Provenance (required on every record)

| Field/concern | Rule |
|---|---|
| `source` | `manual | import | integration | ai | system` — always populated |
| `source_ref` | External system+ID, import file/batch ID, or AI insight ID where applicable |
| Actor | `created_by`/`updated_by` user IDs (server-set) |
| Times | `created_at`/`updated_at` server UTC; `transaction_date` business date; client hints untrusted (DOMAIN_MODEL §1.3) |
| Integration originals | Original value/unit/timezone retained beside canonical values (INTEGRATIONS §4) |
| Training origin (ADR 0012 D2, ADR 0021) | `origin_system` (author, e.g. `speediance`) + `acquired_via` (transport: `speediance_cli` for M13; future `gmvoice_api | direct_speediance | file_import | manual_entry`) + scoped `source_ref` (`speediance:<external_id>`); `via` is never part of identity. External account refs are server-side only (never DTOs/logs/exports) |
| Training versions/hashes | `contract_version`, `derivation_version`, list/detail payload hashes — internal change detection (no upstream `updated_at` exists for Speediance); hashes/versions travel in exports as provenance, raw payloads never do (§10) |
| Health origin (ADR 0013 D2/M10.1.1; strings ADR 0014 D1.4) | `origin_system` (acquisition ecosystem; Conditional-Proposed `okok`) + `acquired_via` (`native_ios_app \| manual_entry \| file_import \| integration`) + **per-value `calculation_location`/`calculator_id`/`decoder_id`** (`none`/`okok_v2lib_ios_port`/`okok_parser_ios`, legacy `unknown_legacy` pins — direct BLE values vs phone-calculated outputs are different authors, never conflated) + version axes (`contract_version`, `normalization_version`, `derivation_version`, never conflated) + subject-confirmed binding ref; `via` is never part of identity. Binding digests (subject/device/slot refs), device refs, and credentials are server-side only — never DTOs/logs/exports/AI (§§2, 6, 10) |
| Health values/snapshot | Client-delivered original value text + unit beside any normalized value (unknown unit stays unknown); client-calculated estimates labelled as such with calculator provenance, never renamed observations or provider assertions, and never recalculated server-side. Profile snapshot is frozen derivation-input PII (audited content: age/sex/height-cm only; no DOB/name/email); current profile never backfills it, and legacy snapshots stay `missing` (§3) |
| AI-generated | `source='ai'` + model/provider + cited `source_refs`; never indistinguishable from manual entry |

Provenance is part of the record's API representation (where authorized)
and of exports. Records without provenance do not exist in v1.

## 3. Units and currency semantics

- Money: integer minor units + ISO 4217 code; exponent per currency
  (DOMAIN_MODEL §1.2). No rounding modes are needed anywhere except
  display formatting and future FX (U-6) — both locale/currency-exponent
  driven, never float arithmetic.
- Health/workout quantities: canonical unit + original unit/value (§2);
  canonical systems *proposed*: mass g/kg, length m, duration s, energy
  kcal, UCUM codes for health kinds (U-10). Canonicalization happens once
  at ingestion/entry; reports use canonical values only. **Training
  exception (ADR 0012 D7):** provider-reported totals whose units are
  unverified (e.g. `calorie`, V10) are displayed **as reported**,
  labelled, beside canonical derived values — "canonical only" must never
  force silent conversion of an unverified unit. Training load
  comparability is bucketed by `(quantity, canonical unit, derivation
  rule incl. bilateral aggregation, origin device class)`
  (DOMAIN_MODEL §5.1/T-8); canonical load representation itself is U-31.
  **Health (ADR 0013 D2, M10.1.1):** units are now evidenced —
  weight kg, impedance Ω, percentages on a 0–100 scale, bone/lean
  mass kg, BMR client-reported kcal, visceral/metabolic-age unitless
  indexes. Canonical values will be integer-scaled per metric after
  exactly one recorded representation conversion at ingestion, with
  the client-delivered value/unit retained beside them — exact
  scales/rounding are Conditional-Proposed-frozen (ADR 0014 D1.3:
  ×1000/×10/×1, half-up at the normalized layer only; U-39, refining
  U-10 whose UCUM pin is resolved), pending the client
  `Float`→decimal formatting pin + golden vectors for promotion (the
  current client's kg/Ω `Float` values are
  client-normalized, and its raw frame unit/divider is discarded at
  parse time). Unknown units stay explicitly unknown — never
  invented; a core kind with an unknown unit rejects the whole event,
  while extension-surface values store reported-only with canonical
  NULL. `%`↔fraction conversion is unsafe without evidenced semantics;
  indexes carry canonical unit NULL (no conversion). Health
  comparability is bucketed by `(metric, value class, origin,
  calculation location/calculator or `unknown_legacy`, decoder,
  platform × variant, device class, segment/frequency, normalized
  unit, normalization_version, snapshot disposition)` (ADR 0014
  D1.5) — estimates never trend across
  providers/calculators (DOMAIN_MODEL H-8).
- Dates: business dates are timezone-free `YYYY-MM-DD`; period bucketing
  uses the household IANA timezone (U-8 for per-user override). Training
  sessions instead record the verbatim reported local start + the
  recorded timezone assumption per record; day/week attribution uses
  that recorded timezone, household timezone is fallback only
  (DOMAIN_MODEL §5.1.1, ADR 0012).

## 4. Retention

- **Financial/workout/health records:** retained until the owner deletes
  them. No automatic purge, archival tiers, or retention-based deletion
  in v1 (household-scale data; deletion governance in §5 is the only
  removal path).
- **Tombstones/idempotency rows:** retained at least as long as offline
  retries can arrive (OFFLINE_AND_SYNC) — proposed: for the life of the
  tombstoned/record series in v1; a purge horizon is *Unresolved* (U-17)
  and must never be shorter than maximal device offline periods the
  product supports.
- **Training payload archive (`SourcePayload`, DOMAIN_MODEL §5.1.6):**
  retained for the life of its parent session, **including while
  tombstoned** (resurrection/re-derivation may need it), under the same
  owner-only access as the session; it is never exported (§10). Exact
  scope/size/retention detail is U-34. Erasure cascades to the archive
  with the backup-rotation caveat of §5.
- **Health records + snapshots:** events/values/snapshots retained
  until the owner deletes them (tombstone first; hard purge is
  operator-run, §5). **Raw BLE frames are never transmitted to or
  stored server-side, and there is no ingestion-payload archive in
  v1 (U-51 closed, M10.1.1)** — the canonical event + client-delivered
  original metric values + provenance are the preserved record;
  local diagnostic frames stay bounded/ephemeral on-device.
  Profile-snapshot inputs are retained only to the extent
  re-derivation demonstrably needs them (minimum-necessary, U-47).
- **Audit/security logs:** retained server-side; period *proposed* ≥ 1 year
  online + in backups (U-24). Logs contain no payloads (SECURITY §8) so
  retention risk is low but nonzero (IPs, timings).
- **Harness conversations/runs (ADR 0027/0028, Accepted — implementation
  not started):** conversation messages, run events, tool-call metadata and
  tool-result payloads are retained until the owner deletes the conversation
  or an approved retention decision sets a shorter period (open: ADR 0028
  §Open decisions). Payload-free audit rows follow the audit retention above.
  **Context snapshots** store ordered refs + hashes, never memory text, are
  short-lived and cannot replay into a later run. Run transcripts are
  separate from audit rows and never collapsed into them.
- **Personal Context memory (ADR 0028, Accepted — M3 implemented):** active items and their
  revisions are retained until deleted, superseded or expired (`valid_until`);
  AI-inferred proposals stay pending until reviewed or rejected. Deletion
  leaves only a non-content propagation marker; FTS rows are derived and
  removed with the item. Superseded revision history is retained only if the
  owner permits history visibility, otherwise purged (open decision —
  M3 implements the purge branch as a recorded default).
- **Backups:** retention/rotation per DEPLOYMENT_AND_OPERATIONS (proposed
  daily × 14 + weekly × 8 *starting point*, U-25) on separate storage;
  expired backups are deleted from the replica backend, not merely
  unlinked locally.
- **Browser-local data:** governed by OFFLINE_AND_SYNC §§7–10 (eviction is
  a browser behaviour, not a retention policy; the server copy is the
  record of retention).

## 5. Deletion

- **Record deletion:** soft tombstone (`deleted_at`, revision bump,
  audit). Excluded from balances/reports/exports of *new* projections;
  retained for sync reconciliation while tombstones are retained (§4).
  Hard purge is a later, operator-run, audited operation — **not** part
  of v1 user flows (and never a silent side effect of sync).
- **Personal Context memory, conversations and derived harness data
  (ADR 0028, Accepted — M0 complete, M1a complete):** three
  operations never conflated, plus explicit derived-data rules:
  - **Memory deletion** purges the item, **all revisions and text**, and its
    FTS rows; only a **non-content deletion marker** remains for propagation.
    Snapshots containing its refs fail closed; dependency-linked summaries,
    derivatives and pending proposals are invalidated. The user may delete
    memory **without deleting the conversation**.
  - **Conversation deletion** purges messages, run-event payloads,
    tool-result payloads and conversation-derived summaries. **Payload-free
    audit metadata survives.** Pending AI proposals originating **solely**
    from that conversation are discarded; active **user-confirmed memory
    survives** with dangling message provenance detached/redacted.
  - **Edit/supersession** purges nothing immediately: an immutable **new
    revision** is linked by `supersedes`/`superseded_by`; the old revision is
    immediately excluded from injection/retrieval; derivatives from it are
    invalidated/rebuilt; old revision text remains **only if the owner
    permits history visibility**, otherwise purged. Conflicts are flagged,
    never silently overwritten.
  - **Derived-data invalidation:** deletion/supersession propagates
    immediately to retrieval/FTS rows, summaries, derivatives, pending
    proposals, context-snapshot resolution and SSE replay. An **active run**
    revalidates its refs against current authorization, existence, validity
    and supersession before **every model call, every tool call and the final
    commit**. A deleted/superseded/now-unauthorized ref fails the run closed
    with an explicit invalidation reason — never a silent mid-flight
    revision switch. Uncommitted output is discarded; already-streamed tokens
    are marked **retracted** in the UI and not committed; pending proposals
    from the run become **stale**. Retry starts a new run against current
    state.
  - **Copied personal data:** context snapshots store ordered refs + hashes,
    never memory text, are short-lived and cannot replay into a later run.
    Tool results referencing canonical data store the canonical ref + a
    bounded display excerpt; deletion/supersession of the source redacts the
    excerpt before future conversation reopen/SSE replay. **Transcript
    messages are personal data:** assistant messages and structured excerpts
    generated from linked sources record their source refs; when a source is
    deleted/superseded, linked generated content is excluded from future
    model context and purged or replaced with an invalidation placeholder.
    User-authored message text is conversation content, removed by
    message/conversation deletion, **not automatically by memory deletion**.
    Unlinked semantic paraphrases in free text cannot be reliably detected —
    this limitation is documented, never overstated.
  - **Compaction summaries / derived checkpoints (ADR 0032 D5):**
    conversation compaction produces versioned, immutable summary
    checkpoints with **entry-level provenance** — each entry carries its
    own refs to messages, tool results, evidence, memory and domain
    records (never one global reference list; unknown/invented refs reject
    the checkpoint). On source deletion/supersession an entry is precisely
    redacted **only when safe** (every affected entry's refs all gone and
    no live descendant carries the same entry id); otherwise the **whole
    checkpoint and all descendants are invalidated** and derived payload
    text is purged immediately — an invalidated checkpoint never returns
    active and the active head clears when it leaves. Message redaction
    and memory approve/revise/reject/delete propagate through the same
    walker inside their transactions: **Personal Context deletion cannot
    be bypassed through a summary**. Active runs revalidate checkpoint
    refs before every model call and the final commit. **Conversation
    deletion** removes checkpoints, entries, provenance and the head in
    the same complete deletion transaction. Summaries are **never
    promoted into Personal Context**, are **not FTS-indexed** (FTS5 over
    the immutable transcript remains the historical-recall mechanism) and
    are **untrusted derived data**. The Litestream limitation below
    applies unchanged to purged summary text.
- **User deletion:** v1 mechanics *Unresolved* (U-4): recommended shape —
  disable login + revoke sessions + revoke membership (SECURITY §5),
  retain private records inaccessible pending export/purge decision,
  keep shared records as household data. Full user hard-delete requires
  the export-then-purge governance below.
- **Training deletions (ADR 0012 D4) — four distinct kinds, never
  conflated:** `source_deleted` (absence inside a fully covered window;
  tombstone, auto-resurrects if re-listed) · `local_override` (owner
  tombstones an imported session; sync never resurrects it, explicit
  owner restore only) · `user_deleted` (owner deletes a Recuerdos-manual
  record) · `unreadable` detail (not a deletion). **Disconnecting a
  source or deleting it upstream never deletes canonical Recuerdos
  history**; disconnect stops sync, revokes the source credential at the
  source, and retains imported rows readable by their owner. Hard purge
  (incl. payload archive + children + feedback) is operator-run,
  audited, export-first — never a sync side effect.
- **Household deletion / instance wipe:** destructive, operator-only,
  export-first; no self-serve household deletion in v1 (single-household
  instance; the runbook is in DEPLOYMENT_AND_OPERATIONS).
- **Right-to-erasure posture:** because the instance is single-household
  and self-hosted, erasure = export (if wanted) → tombstones → scheduled
  hard purge of payload rows → backup expiry per rotation (backups age
  out; they are not edited in place). This limitation (backups retain
  deleted data until rotation) must be stated honestly wherever deletion
  is offered in UI.
- **Litestream exact limitation (ADR 0028 §6):** application deletion is
  **immediate in the primary DB and normal reads** — it is **NOT selective
  erasure from backups**. Litestream continuously replicates WAL/snapshots;
  replicas retain **historical states for configured retention**. There is no
  record-level purge; a **point-in-time restore within retention can resurrect
  deleted data**, and object-storage versioning/lifecycle may extend that
  window. The documented guarantee is: **"removed from live state
  immediately; remains in backup history until retention expires and may
  reappear after restore within that window."** Immediate backup erasure
  would require shortening retention or wiping older recovery points; a
  stronger guarantee needs a separate approved deletion-journal /
  restore-reconciliation design. SQLite may retain deleted bytes in **free
  pages/WAL** until secure delete/checkpoint/vacuum — the physical-purge
  policy is separate from backup retention. This exact limitation must be
  stated in the UI and docs wherever deletion is offered.

## 6. Consent and revocation

- External AI egress consent: per provider × scope, default-off,
  revocable instantly (AI_ARCHITECTURE §4).
- Health-data sharing beyond the owner: none in v1 to revoke (no shared
  health scope exists). Workout sharing likewise future/opt-in (no
  shared-workout scope exists in v1, ADR 0012 D2/D3).
- **Health deletion (ADR 0013 D4) — kinds never conflated:**
  `owner_deleted` (owner tombstones an imported event — the
  wrong-person/erroneous-reading remedy; re-delivery of the same
  event ID never resurrects it, explicit restore only) ·
  `manual_deleted` (owner deletes a Recuerdos-manual record; manual
  entry deferred past v1, U-49) · `source_retracted` **reserved** —
  exists only if a future client evidences an explicit
  credential-bound retraction (audit M10.1.1: the current app has
  none — local hard-delete only, U-58). **Absence never deletes:**
  a push source has no covered-window authority, so a weigh-in
  missing from a device/app, a disconnect, or upstream app deletion
  never tombstones Recuerdos history (deliberate departure from
  Training T-10). Wrong-person correction is tombstone by the
  recorded owner plus, where the event belongs to another subject,
  re-ingest under that subject's own binding with both subjects'
  confirmation — never a silent field update or move; value
  corrections are overlays above immutable reported values
  (feature U-50). Hard purge (event + values + snapshot + any
  archive) is operator-run, audited, export-first — never an
  ingest side effect.
- **Source-linking consent (training):** linking an external training
  account to a Recuerdos user is confirmed by the **data subject**
  (ADR 0012 D3) — a distinct act from AI egress consent and from
  household-owner administration, either of which alone is insufficient.
  Consent state (mapping state, credential issue/revoke) is server-side
  and audited payload-free; revocation/disconnect takes effect for new
  sync immediately (already-imported rows are retained per §5).
- **Health source-linking consent (ADR 0013 D3):** binding the
  acquiring install (its bound profile, plus an opaque device-slot
  label where the client produces one — the audited app has no
  slots today) to a Recuerdos user is confirmed by the **data
  subject** in their own session — a distinct act from AI egress
  consent and from household-owner administration. The per-device
  ingestion credential (shown once, digest-at-rest, revocable) is
  part of linking, not a separate consent, and grants no AI egress,
  no sharing, and no model-training eligibility. Unmap/disconnect
  stops ingestion and revokes the credential immediately; imported
  rows stay owner-readable. Vendor-app (OKOK) pairing/analytics
  consent never transfers to Recuerdos purposes. Mechanics U-41.
- Consent state is server-side, per user, audited on grant/revoke; the
  requesting user (not the household owner) holds consent over their
  private scope. Both members' consent is required to egress shared
  scope.
- **Personal Context memory (ADR 0028, Accepted — M3 implemented):** local/homelab use is
  scoped to the authenticated principal; external egress receives memory only
  with **explicit scope labels and consented items**. MCP/third-party tools
  and RAG **never receive memory** unless explicitly selected/permitted, and
  there is **no automatic memory creation** from tool/RAG output — AI
  proposals from any surface stay **pending review**. Memory consent is
  distinct from external-egress consent and from model-training eligibility
  (§9). The server derives visibility (`private | shared`), owner and scope;
  inferred items default to private, and AI cannot alter origin, visibility,
  confidence, consent or supersede/override a user-declared item without
  explicit user review. User confirmation creates a new `user_declared`
  revision linked to the inferred source (origin flips via a new revision,
  never by mutation).

## 7. Import provenance and manual-import rules

- Every import batch gets an ID; rows carry `source='import'` +
  batch ref + external/file ID where available. Re-importing the same
  file/batch is idempotent (no duplicates) — keyed by file hash +
  external row IDs where the format provides them.
- Imports land as **proposals/preview** where the format allows (user
  confirms mapping + scope) before becoming records; scope (shared vs
  private account) is explicit per target account — an import never
  guesses visibility.
- Import mistakes are corrected by normal tombstone/edit flows; there is
  no bulk-undo magic in v1 beyond per-batch listing (future).
- **Training imports (ADR 0012 D3/D4):** attribution derives solely from
  the server-side mapping bound to the credential; unmapped/mismatched
  records are **rejected at ingestion** (no quarantine copy). Rows
  excluded from Training v1 (phone-health imports, U-33) are excluded
  before any storage, payload archive included. Imports are idempotent
  by scoped natural key + payload hashes; manual-duplicate candidates
  are advisory links resolved only by the owner — never auto-merged
  (DOMAIN_MODEL §5.1.7). Re-importing under a different transport is a
  field-identical no-op, not a second record.
- **Health native-app ingestion (ADR 0013 D3–D5, M10.1.1):**
  attribution derives solely from the subject-confirmed binding
  bound to the device credential — exact slot-label match where the
  client produces one, otherwise the bound-profile assertion
  (accepted residual for the audited single-profile app); there is
  no shared/private scope choice and no scope guessing. Ambiguous
  events (foreign/mismatched slot, guest/no-profile once
  expressible, unbound person, non-matching bulk-history events)
  are **rejected at ingestion — nothing stored, no quarantine copy,
  no payload archive**. Deferred-kind and non-allowlisted fields
  (incl. raw MAC/`companyID`/raw frames) are stripped before storage
  (H-14). Ingestion is idempotent by client event UUID (audited:
  persisted measurement UUID, reused verbatim) + payload fingerprint
  (different UUID + same content is a distinct event;
  possible-duplicate flags are advisory, owner-resolved). Existing
  local-history migration replays per-event through the same
  endpoint preserving UUIDs, measured instants, and
  client-normalized values, with degraded provenance (snapshot/
  timezone/device/calculator `unknown_legacy`, never backfilled) —
  only after the native persistence fix and explicit subject
  confirmation (U-45). Manual-duplicate candidates are advisory
  only (DOMAIN_MODEL §5.2.4).

## 8. AI-generated data

- AI outputs are labelled (`source='ai'`, provider/model, timestamp,
  cited refs) in storage, UI, and exports. They are **excluded by
  default** from financial/health aggregates (an insight *about* spending
  is not spending). AI-suggested transactions become normal records only
  via user-confirmed mutation (source then records the confirming user +
  originating insight ref).
- AI-estimated health values (if ever offered) are flagged estimates,
  excluded from trend computations unless the user explicitly accepts
  them as measurements (then provenance records the acceptance).
- **AI-proposed Personal Context (ADR 0028, Accepted — M3 implemented):** origin
  `ai_inferred`, immutable and server-stamped; confidence applies only to
  inferred items (AI cannot raise it); provenance records source refs and
  originating run/message/tool/evidence; default visibility `private`;
  pending until explicit user review. Approval/rejection are user actions
  audited payload-free; the inferred label stays visible to model and user.
- **Evidence Coach outputs (ADR 0029, Accepted — not implemented):** every cited claim and
  figure carries a claim/source ref. Mechanical citation/provenance check
  (claim exists in run evidence set, source metadata matches, quoted span
  matches) proves **attribution only**, never semantic support; an answer is
  labelled "verified" only after a separate semantic-support verifier
  succeeds at the claimed strength, and verifier unavailability/failure
  repairs (bounded) or refuses rather than labelling "verified". Hard-stop
  rules and notices are server-owned (not model-authored).

## 9. Model-training eligibility (future, default OFF)

- **No data in v1 is eligible for model training/fine-tuning**, and no
  training infrastructure exists. Any future eligibility requires:
  separate, explicit, per-user opt-in (never bundled with AI consent),
  scope limitation to what that user consented, and a documented
  dataset/retention design — as its own milestone + ADR. Shared-scope
  data would additionally need both members' opt-in. Revocation stops
  future training runs; already-trained effects are disclosed as
  non-retractable at consent time.
- AI provider contracts must be checked for train-on-your-data terms
  before any external provider is enabled (AI_ARCHITECTURE §4, U-20).

## 10. Export and backup requirements (summary)

- Exports contain only the requester's authorized scope through normal
  projections (SECURITY §8), including provenance fields, in a documented
  open format (CSV/JSON *proposed*, U-26). Exports never contain password
  hashes, session/invite tokens, or other principals' private data.
  *M8:* no export endpoint is implemented yet; a future export must
  reuse the ADR 0010 projections (including single-leg plain
  inflow/outflow) and pass two-principal privacy tests before being
  enabled — unimplemented, not proven safe. A future training export
  carries normalized fields + provenance (origin/`via`, hashes,
  contract/derivation versions) for the requester's own scope only —
  **never** raw payloads, source credentials, or external account refs.
  A future health export (U-55, rides U-26) carries the requester's
  own normalized + original values with provenance (`origin_system`,
  `acquired_via`, calculation location/calculator/decoder,
  contract/normalization/derivation versions, payload hash) —
  **never** raw BLE frames/payloads, ingestion
  credentials or digests, external subject/device/slot refs, or
  other members' data. Ragged body-composition kinds must not be
  lossily flattened. No health export ships before the SECURITY §8
  two-principal gate.
- **Harness exports (ADR 0027/0028/0029, Accepted — not implemented):** a
  future Personal Context export carries the requester's authorized items
  with origin, provenance, confidence (inferred only), visibility, validity
  and revision links; shared items only through their server-derived shared
  scope and never another member's private data. A future conversation export
  carries only the requester's authorized conversation, with deleted or
  superseded source excerpts redacted/replaced and secrets excluded; context
  snapshots are ref-only and not exported as payloads. Evidence KB exports
  honor per-source redistribution flags and quotation limits. No harness
  export endpoint exists today; it must ship the SECURITY §8 two-principal
  gate first.
- Backups are complete-system (DB + config needed to restore service),
  on separate storage, access-controlled, restore-drill-verified
  (DEPLOYMENT_AND_OPERATIONS). A backup that has never been restored is
  assumed broken.

## 11. Unresolved governance decisions

U-4 (user/hard deletion end-state), U-8 (timezone override), U-10
(canonical health representations), U-17 (tombstone/idempotency horizon),
U-24/U-25 (log/backup retention periods), U-26 (export formats), and —
for training (ADR 0012) — U-31 (canonical load representation), U-32
(telemetry persistence), U-34 (payload-archive scope/retention), U-35
(correction-overlay feature), U-36 (offline working-set sizing), U-37
(catalogue sync), and — for health (ADR 0013 as reconciled M10.1.1) —
U-38 (narrowed; owner-operated checks remain), U-39 (canonical
representations, refining U-10), U-40 (origin/calculator registry
strings), U-42 (extensions), U-43 (timestamp rules), U-44 (validation
bounds), U-47 (snapshot encodings), U-48 (binding physical form),
U-50 (correction overlay), U-55 (export), U-57 (idempotency retention)
— see SPECIFICATION_REVIEW §3i (M10.1.2/ADR 0014) for current
dispositions; most are now Conditional-Proposed-frozen with promotion
or implementation gates only. U-51 (payload archive) is **closed**:
none in v1.
None of these block authoring the finance core; each blocks its own
feature.

**Harness/Personal Context governance decisions (ADR 0027–0029, Accepted —
owner 2026-12-30; M0 complete, M1a–M3 complete):** the ADR approval itself is
closed (owner 2026-12-30); the remaining decisions stay open — retention for
run/tool excerpts, context snapshots and payload-free audit rows; superseded
memory history visibility; shared-memory edit/delete rights; inferred default
visibility/review and confidence representation; whether any memory may be
copied into later conversation context; Litestream
retention/resurrection-window policy plus restore reconciliation/deletion
ledger and SQLite physical-purge policy (secure delete, checkpoint/vacuum
cadence); MCP allowlist/credential storage and future stdio/OAuth/server
exposure; Evidence Coach hard-stop/warning rule sets and localization,
semantic-verifier choice, owner-approved local-model eval thresholds, KB
curation/licensing and quotation/redistribution limits; whether any web
evidence ever lands (initially none). M3 records a **documented default**
for each open question it had to answer to ship (owner-only mutation of
shared items; the supersession purge branch; deferred retention/physical
purge with the exact Litestream disclosure asserted; provisional discrete
confidence labels on inferred items; snapshot refs-only making free reuse
moot; no pin flag; the capture/approval producer surface; the bounded
10-item deterministic injected block — see ADR 0028 "M3 documented
defaults"); the open list stays open and an owner confirmation may reverse
any of them.
