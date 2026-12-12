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
| Training origin (ADR 0012 D2) | `origin_system` (author, e.g. `speediance`) + `acquired_via` (transport: `gmvoice_api | direct_speediance | file_import | manual_entry`) + scoped `source_ref` (`speediance:<external_id>`); `via` is never part of identity. External account refs are server-side only (never DTOs/logs/exports) |
| Training versions/hashes | `contract_version`, `derivation_version`, list/detail payload hashes — internal change detection (no upstream `updated_at` exists for Speediance); hashes/versions travel in exports as provenance, raw payloads never do (§10) |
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
- **Audit/security logs:** retained server-side; period *proposed* ≥ 1 year
  online + in backups (U-24). Logs contain no payloads (SECURITY §8) so
  retention risk is low but nonzero (IPs, timings).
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

## 6. Consent and revocation

- External AI egress consent: per provider × scope, default-off,
  revocable instantly (AI_ARCHITECTURE §4).
- Health-data sharing beyond the owner: none in v1 to revoke (no shared
  health scope exists). Workout sharing likewise future/opt-in (no
  shared-workout scope exists in v1, ADR 0012 D2/D3).
- **Source-linking consent (training):** linking an external training
  account to a Recuerdos user is confirmed by the **data subject**
  (ADR 0012 D3) — a distinct act from AI egress consent and from
  household-owner administration, either of which alone is insufficient.
  Consent state (mapping state, credential issue/revoke) is server-side
  and audited payload-free; revocation/disconnect takes effect for new
  sync immediately (already-imported rows are retained per §5).
- Consent state is server-side, per user, audited on grant/revoke; the
  requesting user (not the household owner) holds consent over their
  private scope. Both members' consent is required to egress shared
  scope.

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
(catalogue sync) — see SPECIFICATION_REVIEW for impact and the milestone
each blocks. None of these block authoring the finance core; each blocks
its own feature.
